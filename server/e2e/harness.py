"""e2e 测试基础设施：管理三个 uvicorn 服务的生命周期。

不依赖 pytest，两个测试文件都通过 import 复用同一套启动/清理逻辑。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = SERVER_DIR.parent
PY = sys.executable

PORTS = {"gateway": 8200, "data": 8201, "compute": 8202}


@dataclass
class Services:
    base_url: str
    procs: list[subprocess.Popen] = field(default_factory=list)
    tmpdir: Path | None = None

    def health(self) -> bool:
        try:
            with urllib.request.urlopen(f"{self.base_url}/health", timeout=2) as r:
                return json.load(r).get("ok") is True
        except Exception:
            return False

    def stop(self) -> None:
        for p in self.procs:
            try:
                p.terminate()
            except Exception:
                pass
        for p in self.procs:
            try:
                p.wait(timeout=5)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass
        self.procs.clear()
        if self.tmpdir:
            for db in self.tmpdir.glob("*.db*"):
                try:
                    db.unlink()
                except OSError:
                    pass


def start_services(timeout: int = 60) -> Services:
    """启动 data / compute / gateway 三个服务，阻塞到网关健康或超时。"""
    tmp = Path(tempfile.mkdtemp(prefix="research_e2e_"))
    env = os.environ.copy()
    env.update({
        "ENVIRONMENT": "development",
        "DATABASE_URL": f"sqlite:///{tmp / 'gateway.db'}",
        "DATA_DB_URL": f"sqlite:///{tmp / 'data.db'}",
        "COMPUTE_DB_URL": f"sqlite:///{tmp / 'compute.db'}",
        "REDIS_URL": "redis://127.0.0.1:6399/0",
        "CELERY_BROKER_URL": "memory://",
        "CELERY_RESULT_BACKEND": "cache+memory://",
        "KERNEL_DATA_DIR": str(ROOT_DIR),
        "DATA_SERVICE_URL": f"http://127.0.0.1:{PORTS['data']}",
        "COMPUTE_SERVICE_URL": f"http://127.0.0.1:{PORTS['compute']}",
    })

    procs: list[subprocess.Popen] = []
    specs = [
        ("data_service.app:app", PORTS["data"]),
        ("compute_service.app:app", PORTS["compute"]),
        ("gateway.app:app", PORTS["gateway"]),
    ]
    for module, port in specs:
        log = (tmp / f"{module.replace(':', '_').replace('.', '_')}.log").open("w", encoding="utf-8")
        p = subprocess.Popen(
            [PY, "-m", "uvicorn", module, "--host", "127.0.0.1", "--port", str(port),
             "--log-level", "warning"],
            cwd=str(SERVER_DIR), env=env, stdout=log, stderr=subprocess.STDOUT,
        )
        procs.append(p)

    svc = Services(base_url=f"http://127.0.0.1:{PORTS['gateway']}", procs=procs, tmpdir=tmp)

    def url_health(port: int) -> bool:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as r:
                return json.load(r).get("ok") is True
        except Exception:
            return False

    deadline = time.time() + timeout
    while time.time() < deadline:
        # 三个服务都要真正 health 才算就绪：网关先起来不代表后端已 listen
        if all(url_health(port) for port in PORTS.values()):
            return svc
        if any(p.poll() is not None for p in procs):
            break
        time.sleep(0.5)
    detail = ""
    for f in tmp.glob("*.log"):
        detail += f"\n--- {f.name} ---\n" + f.read_text(encoding="utf-8", errors="replace")[-2000:]
    svc.stop()
    raise RuntimeError(f"服务启动失败：{detail}")


def run_cases(cases: list[tuple[str, object]]) -> int:
    """运行 [(名称, 无参函数), ...]，返回失败数。"""
    failed = 0
    for name, fn in cases:
        try:
            fn()
            print(f"PASS  {name}")
        except Exception as exc:
            failed += 1
            print(f"FAIL  {name}: {type(exc).__name__}: {exc}")
    return failed
