#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
reverse-bridge.py — 反向桥：公司电脑主动外连，个人电脑借道。

为什么需要它：
    正向方案（corp-bridge.py proxy）要个人电脑主动连公司电脑的 8888 端口，
    但公司电脑的 Windows 防火墙默认拒绝一切入站，而你又不想改防火墙规则。
    把这个方向反过来就没有入站问题了——出站连接 Windows 默认放行。

拓扑：

    harness ──127.0.0.1:8888──> 个人电脑(server) ──反向隧道──> 公司电脑(client) ──> 中转站

两个角色：

    个人电脑（harness 所在的机器）：
        python reverse-bridge.py server

    公司电脑（连着公司 VPN、能访问中转站的那台）：
        python reverse-bridge.py client --server <个人电脑IP>:9999

    个人电脑 IP 会在 server 启动时打印出来，形如 192.168.137.2。

只用标准库，Python 3.8+。Ctrl+C 结束，不留任何常驻改动。
"""

from __future__ import annotations

import argparse
import ipaddress
import queue
import socket
import sys
import threading
import time

VERSION = "1.0"
BUF = 65536
WORKER_WAIT = 20          # server 等一个空闲 tunnel 的最长时间（秒）
JOB_ACK_TIMEOUT = 20      # server 等 client 回 OK/ERR 的时间（秒）
RECONNECT_DELAY = 1.0     # client 断线后多久重连

_print_lock = threading.Lock()


def log(fmt: str, *args) -> None:
    ts = time.strftime("%H:%M:%S")
    msg = fmt % args if args else fmt
    with _print_lock:
        print("[%s] %s" % (ts, msg), flush=True)


# ------------------------------------------------------------------ 工具函数


def read_line(sock: socket.socket, limit: int = 1024) -> str:
    """逐字节读到换行。握手阶段用，避免把后续的隧道数据读多了。"""
    buf = bytearray()
    while len(buf) < limit:
        try:
            b = sock.recv(1)
        except OSError:
            break
        if not b:
            break
        if b == b"\n":
            break
        buf += b
    return buf.decode("latin-1").strip()


def split_hostport(text: str, default_port: int) -> tuple[str, int]:
    text = text.strip()
    if text.startswith("["):                       # [::1]:443
        host, _, rest = text[1:].partition("]")
        port = rest[1:] if rest.startswith(":") else ""
        return host, int(port) if port else default_port
    if text.count(":") == 1:
        host, _, port = text.partition(":")
        return host, int(port) if port else default_port
    if ":" in text:                                # 裸 IPv6
        return text, default_port
    return text, default_port


def dial(host: str, port: int, timeout: float = 15.0):
    try:
        return socket.create_connection((host, port), timeout=timeout)
    except OSError as exc:
        log("!! 连不上上游 %s:%d —— %s", host, port, exc)
        return None


def pipe_both(a: socket.socket, b: socket.socket) -> None:
    """全双工搬运，任一方向断开就两边一起收工。"""
    def pump(src: socket.socket, dst: socket.socket) -> None:
        try:
            while True:
                data = src.recv(BUF)
                if not data:
                    break
                dst.sendall(data)
        except OSError:
            pass
        finally:
            for s in (src, dst):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

    t = threading.Thread(target=pump, args=(b, a), daemon=True)
    t.start()
    pump(a, b)
    t.join(timeout=30)
    for s in (a, b):
        try:
            s.close()
        except OSError:
            pass


def is_lan(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return addr.is_private or addr.is_loopback or addr.is_link_local


def guess_lan_ips() -> list[str]:
    """尽量列出本机的局域网 IPv4。"""
    found: list[str] = []
    try:
        addrs = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        for info in addrs:
            ip = info[4][0]
            if ip not in found and is_lan(ip) and not ip.startswith("127."):
                found.append(ip)
    except OSError:
        pass
    # 补一个"默认出口地址"，热点的对外地址常在这里出现
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.settimeout(0.3)
        probe.connect(("8.8.8.8", 80))
        ip = probe.getsockname()[0]
        probe.close()
        if ip and ip not in found and not ip.startswith("127."):
            found.append(ip)
    except OSError:
        pass
    return found


# ------------------------------------------------------------- server（个人电脑）


class Server:
    def __init__(self, proxy_port: int, tunnel_port: int,
                 proxy_bind: str, tunnel_bind: str) -> None:
        self.proxy_port = proxy_port
        self.tunnel_port = tunnel_port
        self.proxy_bind = proxy_bind
        self.tunnel_bind = tunnel_bind
        self.idle: "queue.Queue[socket.socket]" = queue.Queue()
        self.active = 0
        self._active_lock = threading.Lock()

    # ---- 空闲隧道池

    def accept_workers(self) -> None:
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            srv.bind((self.tunnel_bind, self.tunnel_port))
        except OSError as exc:
            log("!! 隧道端口 %d 绑定失败：%s", self.tunnel_port, exc)
            log("   换个端口：--tunnel-port 9998")
            sys.exit(1)
        srv.listen(64)
        log("隧道监听 %s:%d（等公司电脑连进来）", self.tunnel_bind, self.tunnel_port)
        while True:
            try:
                conn, addr = srv.accept()
            except OSError:
                break
            peer = addr[0]
            if not is_lan(peer):
                log("拒绝隧道来源 %s（非内网）", peer)
                conn.close()
                continue
            conn.settimeout(120)
            if read_line(conn).upper() != "HELLO":
                conn.close()
                continue
            conn.settimeout(None)
            self.idle.put(conn)
            log("公司电脑连进来了（%s），空闲通道 +1（现共 %d 条）", peer, self.idle.qsize())

    def take_worker(self):
        try:
            return self.idle.get(timeout=WORKER_WAIT)
        except queue.Empty:
            return None

    # ---- 开一条通往 host:port 的隧道

    def open_tunnel(self, host: str, port: int):
        conn = self.take_worker()
        if conn is None:
            return None, "没有可用的隧道（公司电脑那边的 client 掉线了？）"
        try:
            conn.settimeout(JOB_ACK_TIMEOUT)
            conn.sendall(("JOB %s %d\n" % (host, port)).encode("latin-1"))
            resp = read_line(conn, 512)
            if resp.split(" ", 1)[0].upper() != "OK":
                conn.close()
                return None, resp or "client 没有回应"
            conn.settimeout(None)
            return conn, ""
        except OSError as exc:
            conn.close()
            return None, str(exc)

    # ---- 给 harness 用的 HTTP 代理

    def handle_client(self, client: socket.socket, addr) -> None:
        peer = addr[0]
        if not is_lan(peer) and peer not in ("127.0.0.1", "::1"):
            log("拒绝代理来源 %s", peer)
            client.close()
            return
        client.settimeout(120)
        try:
            rf = client.makefile("rb")
            first = rf.readline(16384)
            if not first:
                client.close()
                return
            parts = first.decode("latin-1").strip().split()
            if len(parts) != 3:
                client.sendall(b"HTTP/1.1 400 Bad Request\r\n\r\n")
                client.close()
                return
            method, target, version = parts

            headers: list[bytes] = []
            while True:
                line = rf.readline(16384)
                if line in (b"\r\n", b"\n", b""):
                    break
                headers.append(line)

            if method.upper() == "CONNECT":
                host, port = split_hostport(target, 443)
                upstream, err = self.open_tunnel(host, port)
                if upstream is None:
                    log("502 %s:%d —— %s", host, port, err)
                    client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
                    client.close()
                    return
                client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                client.settimeout(None)
                self._bump(1)
                log("%s ──CONNECT──> %s:%d", peer, host, port)
                pipe_both(client, upstream)
                self._bump(-1)
                return

            low = target.lower()
            if not low.startswith(("http://", "https://")):
                client.sendall(b"HTTP/1.1 400 Bad Request\r\n\r\n")
                client.close()
                return
            scheme, rest = target.split("://", 1)
            hostport, _, path = rest.partition("/")
            host, port = split_hostport(hostport, 443 if scheme.lower() == "https" else 80)

            upstream, err = self.open_tunnel(host, port)
            if upstream is None:
                log("502 %s:%d —— %s", host, port, err)
                client.sendall(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
                client.close()
                return

            out = [("%s /%s %s\r\n" % (method, path, version)).encode("latin-1")]
            for line in headers:
                name = line.split(b":", 1)[0].strip().lower()
                if name in (b"proxy-connection", b"proxy-authorization"):
                    continue
                out.append(line)
            out.append(b"\r\n")
            upstream.sendall(b"".join(out))

            client.settimeout(None)
            self._bump(1)
            log("%s ──%s──> %s:%d/%s", peer, method, host, port, path.split("?")[0])
            pipe_both(client, upstream)
            self._bump(-1)
        except (OSError, ValueError) as exc:
            log("代理连接异常（%s）：%s", peer, exc)
            try:
                client.close()
            except OSError:
                pass

    def _bump(self, delta: int) -> None:
        with self._active_lock:
            self.active += delta

    def serve_proxy(self) -> None:
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            srv.bind((self.proxy_bind, self.proxy_port))
        except OSError as exc:
            log("!! 代理端口 %d 绑定失败：%s", self.proxy_port, exc)
            log("   换个端口：--port 8889")
            sys.exit(1)
        srv.listen(64)
        log("HTTP 代理监听 %s:%d（给 harness 用）", self.proxy_bind, self.proxy_port)
        while True:
            try:
                client, addr = srv.accept()
            except OSError:
                break
            threading.Thread(target=self.handle_client, args=(client, addr),
                             daemon=True).start()


def cmd_server(args) -> int:
    print("=" * 62)
    print(" reverse-bridge %s — server（个人电脑）" % VERSION)
    print("=" * 62)
    print(" harness 的代理地址： http://127.0.0.1:%d" % args.port)
    print(" 公司电脑 client 要连：")
    for ip in guess_lan_ips():
        print("     --server %s:%d" % (ip, args.tunnel_port))
    print()
    print(" 首次运行若弹 Windows 防火墙，选「允许」（这是你自己的电脑）。")
    print(" Ctrl+C 结束。")
    print("=" * 62)

    srv = Server(args.port, args.tunnel_port, args.bind, args.tunnel_bind)
    threading.Thread(target=srv.accept_workers, daemon=True).start()
    try:
        srv.serve_proxy()
    except KeyboardInterrupt:
        pass
    print("\n已停止。")
    return 0


# ------------------------------------------------------------- client（公司电脑）


def client_worker(host: str, port: int, server_ip: str, server_port: int) -> None:
    """一条常驻连接：连上个人电脑 → 等 JOB → 拨上游 → 搬运 → 重连。"""
    while True:
        sock = None
        upstream = None
        try:
            sock = socket.create_connection((server_ip, server_port), timeout=10)
            sock.sendall(b"HELLO\n")
            sock.settimeout(None)

            job = read_line(sock, 512)
            if not job:
                time.sleep(RECONNECT_DELAY)
                continue
            parts = job.split()
            if len(parts) != 3 or parts[0].upper() != "JOB":
                log("收到无法理解的指令：%r", job)
                continue
            target_host = parts[1]
            target_port = int(parts[2])

            upstream = dial(target_host, target_port)
            if upstream is None:
                sock.sendall(b"ERR upstream unreachable\n")
                continue
            sock.sendall(b"OK\n")
            log("─> %s:%d", target_host, target_port)
            pipe_both(sock, upstream)
        except OSError as exc:
            log("隧道异常：%s", exc)
            time.sleep(RECONNECT_DELAY)
        finally:
            for s in (sock, upstream):
                if s is not None:
                    try:
                        s.close()
                    except OSError:
                        pass


def cmd_client(args) -> int:
    server_ip, server_port = split_hostport(args.server, 9999)

    print("=" * 62)
    print(" reverse-bridge %s — client（公司电脑）" % VERSION)
    print("=" * 62)
    print(" 连到个人电脑： %s:%d" % (server_ip, server_port))
    print(" 并发通道数  ： %d" % args.workers)
    print(" 出站连接，不需要改防火墙。Ctrl+C 结束。")
    print("=" * 62)

    for i in range(args.workers):
        threading.Thread(target=client_worker, daemon=True,
                         args=("", 0, server_ip, server_port)).start()

    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass
    print("\n已停止。")
    return 0


# ------------------------------------------------------------------ 入口


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="reverse-bridge",
        description="反向桥：公司电脑主动外连，个人电脑借它的网络。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="个人电脑： python reverse-bridge.py server\n"
               "公司电脑： python reverse-bridge.py client --server 192.168.137.2:9999\n",
    )
    parser.add_argument("--version", action="version", version="reverse-bridge " + VERSION)
    sub = parser.add_subparsers(dest="mode", required=True)

    sp = sub.add_parser("server", help="在个人电脑上跑：开本地 HTTP 代理 + 等隧道接入")
    sp.add_argument("--port", type=int, default=8888, help="代理端口，默认 8888")
    sp.add_argument("--bind", default="127.0.0.1", help="代理监听地址，默认只本机")
    sp.add_argument("--tunnel-port", type=int, default=9999, help="隧道端口，默认 9999")
    sp.add_argument("--tunnel-bind", default="0.0.0.0", help="隧道监听地址")
    sp.set_defaults(func=cmd_server)

    cp = sub.add_parser("client", help="在公司电脑上跑：主动连个人电脑并转发")
    cp.add_argument("--server", required=True, help="个人电脑地址，例如 192.168.137.2:9999")
    cp.add_argument("--workers", type=int, default=8, help="并发通道数，默认 8")
    cp.set_defaults(func=cmd_client)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)