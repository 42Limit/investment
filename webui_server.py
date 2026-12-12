# -*- coding: utf-8 -*-
"""宏观经济研究工作台 —— 本地服务。

启动：双击 start_backtest_ui.bat，或
      python webui_server.py

打开后浏览器访问 http://127.0.0.1:8765/ （端口被占用会自动顺延）。

页面路由
    /              宏观研究工作台（macro_ui.html）
    /backtest      永久投资组合回测（backtest_ui.html）
    /portfolio     持仓与学习工作台（index.html）

接口
    GET  /api/macro/catalog     指标目录与口径元数据
    GET  /api/macro/overview    全部指标最新读数快照
    GET  /api/macro/series      单指标序列（原值 / 同比 / 环比 / 分位）
    GET  /api/macro/cycle       增长×通胀象限定位与历史轨迹
    GET  /api/macro/compare     宏观序列与标普 500 的同期相关性
    GET  /api/meta              回测数据源与预设
    POST /api/backtest          调用真实 backtest_permanent_portfolio()

宏观数据全部来自 FRED 公开序列，不在前端另算一套，也不做任何插补外推。
"""

from __future__ import annotations

import json
import os
import socket
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE = Path(__file__).resolve().parent
os.chdir(BASE)
sys.path.insert(0, str(BASE))

try:
    import permanent_portfolio as pp
except Exception as exc:  # pragma: no cover
    print(f"无法导入 permanent_portfolio.py：{exc}", file=sys.stderr)
    raise

try:
    import macro_data as md
except Exception as exc:  # pragma: no cover
    print(f"无法导入 macro_data.py：{exc}", file=sys.stderr)
    raise

try:
    import index_data as ix
except Exception as exc:  # pragma: no cover
    print(f"无法导入 index_data.py：{exc}", file=sys.stderr)
    raise

MACRO_FILE = BASE / "macro_ui.html"
BACKTEST_FILE = BASE / "backtest_ui.html"
PORTFOLIO_FILE = BASE / "index.html"

# 允许直接访问的静态文件白名单，避免把目录里任何文件都暴露出去。
STATIC_FILES = {
    "/macro.css": ("macro.css", "text/css"),
    "/macro.js": ("macro.js", "application/javascript"),
    "/styles.css": ("styles.css", "text/css"),
    "/app.js": ("app.js", "application/javascript"),
    "/learn.js": ("learn.js", "application/javascript"),
    "/backtest-data.js": ("backtest-data.js", "application/javascript"),
}


def pick_port(preferred: int = 8765) -> int:
    for port in range(preferred, preferred + 30):
        sock = socket.socket()
        try:
            sock.bind(("127.0.0.1", port))
            sock.close()
            return port
        except OSError:
            sock.close()
    return preferred


def parse_holdings(params: dict):
    """把 UI 持仓表解析成 (symbols, weights)。

    表单格式（holdings 是 JSON 数组）：
        [{"name":"纳斯达克100ETF","symbol":"513100","weight":50}, ...]

    classic 源有自己的资产列，不接受自定义标的；其余源把每行原样传给函数的
    symbols / weights。权重不要求和为 100，函数内部会归一。
    """
    raw = params.get("holdings")
    if raw in (None, "", [], {}):
        return None, parse_legacy_weights(params.get("weights"))

    rows = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(rows, list) or not rows:
        return None, parse_legacy_weights(params.get("weights"))

    symbols, weights = {}, {}
    for i, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError(f"第 {i + 1} 行格式不对")
        name = str(row.get("name") or "").strip()
        symbol = str(row.get("symbol") or "").strip()
        weight = row.get("weight")
        if not name:
            raise ValueError(f"第 {i + 1} 行缺少资产名")
        if not symbol:
            raise ValueError(f"「{name}」缺少标的代码")
        if name in symbols:
            raise ValueError(f"资产名重复：{name}")
        try:
            w = float(weight)
        except (TypeError, ValueError):
            raise ValueError(f"「{name}」的权重不是数字：{weight!r}")
        if w < 0:
            raise ValueError(f"「{name}」的权重不能为负")
        symbols[name] = symbol
        weights[name] = w

    if not any(v > 0 for v in weights.values()):
        raise ValueError("权重之和必须大于 0")
    # permanent_portfolio._normalize_weights 要求权重和严格等于 1，
    # 所以这里把用户填的 50/15/10/9/1 这类比例统一归一成小数。
    total = sum(weights.values())
    weights = {k: v / total for k, v in weights.items()}
    return symbols, weights


def parse_legacy_weights(text: str | None):
    """兼容旧的纯 JSON 权重文本框（无自定义标的时用）。"""
    if not text or not text.strip():
        return None
    obj = json.loads(text)
    if not isinstance(obj, dict) or not obj:
        raise ValueError("目标权重需要是 JSON 对象")
    out = {}
    for key, value in obj.items():
        x = float(value)
        if x > 1:
            x /= 100.0
        if x < 0:
            raise ValueError(f"权重不能为负：{key}")
        out[str(key)] = x
    total = sum(out.values())
    if total <= 0:
        raise ValueError("权重之和必须大于 0")
    return {k: v / total for k, v in out.items()}


ALLOWED_SOURCES = {"classic", "fred", "akshare", "sina", "yfinance", "auto"}


def build_call(params: dict):
    """把表单值映射成 backtest_permanent_portfolio 的真实参数。"""
    source = params.get("source") or "classic"
    if source not in ALLOWED_SOURCES:
        raise ValueError(
            f"不支持的数据源：{source!r}；可选：{', '.join(sorted(ALLOWED_SOURCES))}。"
            "内置合成数据 demo 已从 UI 移除。"
        )
    preset = (params.get("preset") or "").strip() or None
    if source == "classic":
        start_default = "1926-07-01"
    elif source == "fred":
        start_default = "2020-01-01"
    else:
        start_default = "2015-01-01"
    start = (params.get("start") or "").strip() or start_default
    end = (params.get("end") or "").strip() or None
    capital = float(params.get("capital") or 1_000_000)

    fee_raw = params.get("fee")
    if fee_raw is None or str(fee_raw).strip() == "":
        fee_rate = 0.0 if source in ("classic", "fred") else 0.0003
    else:
        fee_rate = float(fee_raw)

    band = float(params.get("band") or 0.10)
    every_days_raw = str(params.get("every_days") or "").strip()
    every_days = int(every_days_raw) if every_days_raw else None

    symbols, weights = parse_holdings(params)
    if source == "classic" and symbols:
        raise ValueError("classic 源使用固定的四类资产，不支持自定义标的；请改用 akshare / sina / yfinance")

    cash_yield_raw = str(params.get("cash_yield") or "").strip()
    fixed_yields = None
    if cash_yield_raw:
        names = list(symbols) if symbols else (
            list(pp.CLASSIC_ASSETS) if source == "classic"
            else list(pp.PRESETS[preset or "cn"].keys())
        )
        cash_name = next((n for n in names if any(k in n for k in ("现金", "余额宝", "货币"))), None)
        if cash_name is None:
            raise ValueError("cash-yield 需要组合里有现金类资产（名称含 现金 / 余额宝 / 货币）")
        fixed_yields = {cash_name: float(cash_yield_raw)}

    cache_raw = str(params.get("cache_dir") or pp.DEFAULT_CACHE_DIR)
    if Path(cache_raw).is_absolute():
        raise ValueError("cache_dir 必须是相对路径，不接受绝对路径")

    return dict(
        start=start,
        end=end,
        initial_capital=capital,
        weights=weights,
        symbols=symbols,
        source=source,
        preset=preset,
        rebalance=params.get("rebalance") or "annual",
        band=band,
        fee_rate=fee_rate,
        risk_free=float(params.get("risk_free") or 0.0),
        fixed_yields=fixed_yields,
        every_days=every_days,
        use_cache=bool(params.get("use_cache", True)),
        cache_dir=str(BASE / cache_raw),
        offline=bool(params.get("offline", False)),
        refresh=bool(params.get("refresh", False)),
        max_stale_days=int(params.get("max_stale_days") or pp.DEFAULT_MAX_STALE_DAYS),
    )


def json_safe(obj):
    return json.loads(json.dumps(obj, ensure_ascii=False, default=float))


def run_backtest(params: dict) -> dict:
    kwargs = build_call(params)
    result = pp.backtest_permanent_portfolio(
        kwargs.pop("start"),
        kwargs.pop("end"),
        kwargs.pop("initial_capital"),
        **kwargs,
    )
    values = [[str(idx.date()), float(v)] for idx, v in result.values.items()]
    rebalances = [
        [str(row["日期"].date()), float(row["换手率"]), float(row["成本"]), str(row["原因"])]
        for _, row in result.rebalances.iterrows()
    ]
    return {
        "ok": True,
        "summary": result.summary(),
        "report": json_safe(result.to_dict()),
        "values": values,
        "rebalances": rebalances,
        "notes": [str(n) for n in result.notes],
        "call": {
            "source": params.get("source") or "classic",
            "rebalance": params.get("rebalance") or "annual",
            "fee_rate": kwargs.get("fee_rate"),
            "weights": kwargs.get("weights"),
            "symbols": kwargs.get("symbols"),
        },
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[webui] " + (fmt % args) + "\n")

    def _send(self, code: int, body: bytes, content_type: str):
        self.send_response(code)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code: int = 200):
        body = json.dumps(obj, ensure_ascii=False, default=float).encode("utf-8")
        self._send(code, body, "application/json")

    def _page(self, path: Path, missing: str):
        if not path.exists():
            self._send(500, f"缺少 {missing}".encode("utf-8"), "text/plain")
            return
        self._send(200, path.read_bytes(), "text/html")

    def _serve_static(self, path: str) -> bool:
        entry = STATIC_FILES.get(path)
        if not entry:
            return False
        name, ctype = entry
        f = BASE / name
        if not f.exists():
            self._send(404, f"缺少 {name}".encode("utf-8"), "text/plain")
            return True
        self._send(200, f.read_bytes(), ctype)
        return True

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = {k: v[0] for k, v in parse_qs(parsed.query).items()}

        if path in ("/", "/index.html", "/macro_ui.html"):
            self._page(MACRO_FILE, "macro_ui.html")
        elif path in ("/backtest", "/backtest_ui.html"):
            self._page(BACKTEST_FILE, "backtest_ui.html")
        elif path in ("/portfolio",):
            self._page(PORTFOLIO_FILE, "index.html")
        elif self._serve_static(path):
            return
        elif path == "/api/macro/catalog":
            self._macro(md.catalog)
        elif path == "/api/macro/overview":
            self._macro(md.overview)
        elif path == "/api/macro/cycle":
            self._macro(md.cycle_snapshot)
        elif path == "/api/macro/dashboard":
            self._macro(md.dashboard_series)
        elif path == "/api/macro/signals":
            self._macro(md.signals)
        elif path == "/api/macro/regimes":
            self._macro(md.regime_returns)
        elif path == "/api/macro/asset-quadrant":
            self._macro(md.asset_by_quadrant)
        elif path == "/api/index/catalog":
            self._json(ix.catalog())
        elif path == "/api/index/compare":
            ids_raw = query.get("ids") or ""
            ids = [x.strip() for x in ids_raw.split(",") if x.strip()]
            if not ids:
                ids = list(ix.DEFAULT_IDS)
            try:
                years = float(query.get("years") or 1.0)
            except ValueError:
                self._json({"ok": False, "error": "years 必须是数字"}, 400)
                return
            try:
                payload = ix.compare(
                    ids, years=years,
                    refresh=query.get("refresh") in ("1", "true", "True"),
                )
            except Exception as exc:
                self._json({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 400)
                return
            self._json(payload, 200)
        elif path == "/api/macro/compare":
            self._macro(md.macro_asset_compare)
        elif path == "/api/macro/series":
            sid = (query.get("id") or "").strip()
            if not sid:
                self._json({"ok": False, "error": "缺少参数 id"}, 400)
                return
            self._macro(
                md.series_payload, sid,
                start=(query.get("start") or "").strip() or None,
                end=(query.get("end") or "").strip() or None,
                refresh=query.get("refresh") in ("1", "true", "True"),
            )
        elif path == "/api/meta":
            self._json({
                "sources": {
                    name: {
                        "label": meta["label"],
                        "org": meta["org"],
                        "detail": meta["detail"],
                        "tier": meta["tier"],
                        "available": name in ALLOWED_SOURCES,
                    }
                    for name, meta in pp.SOURCE_META.items()
                },
                "presets": {
                    name: {"symbols": specs, "n_legs": len(specs)}
                    for name, specs in pp.PRESETS.items()
                },
                "allowed_sources": sorted(ALLOWED_SOURCES),
            })
        elif path == "/api/health":
            self._json({"ok": True, "python": sys.version.split()[0],
                        "numpy": getattr(__import__("numpy"), "__version__", "?"),
                        "pandas": getattr(__import__("pandas"), "__version__", "?")})
        elif path == "/favicon.ico":
            self._send(204, b"", "image/x-icon")
        else:
            self._send(404, b"Not found", "text/plain")

    def _macro(self, fn, *args, **kwargs):
        """宏观接口统一错误包装：失败也返回结构化 JSON，前端可展示原因。"""
        try:
            payload = fn(*args, **kwargs)
        except Exception as exc:
            self._json({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 400)
            return
        self._json(payload)

    def do_POST(self):
        path = urlparse(self.path).path
        if path != "/api/backtest":
            self._send(404, b"Not found", "text/plain")
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            params = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception as exc:
            self._json({"ok": False, "error": f"请求解析失败：{exc}"}, 400)
            return

        try:
            payload = run_backtest(params)
        except Exception as exc:
            payload = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        self._json(payload, 200 if payload.get("ok") else 400)


def main():
    port = pick_port()
    url = f"http://127.0.0.1:{port}/"
    print("=" * 62)
    print("宏观经济研究工作台 已启动")
    print("  研究台    " + url)
    print("  组合回测  " + url + "backtest")
    print("  持仓管理  " + url + "portfolio")
    print("  关闭服务  按 Ctrl+C")
    print("=" * 62)
    threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
