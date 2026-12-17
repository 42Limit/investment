# -*- coding: utf-8 -*-
"""一键运行全部自动化测试：内核自检 + 微服务单测 + Playwright 接口/UI + 生产鉴权。

运行： python run_all_tests.py
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

SERVER = Path(__file__).resolve().parent
ROOT = SERVER.parent
PY = sys.executable

SUITES = [
    ("内核自检（41）", ROOT / "test_permanent_portfolio.py", ROOT),
    ("微服务单测（21）", SERVER / "test_microservices.py", SERVER),
    ("Playwright 接口（10）", SERVER / "e2e" / "test_api_playwright.py", SERVER),
    ("Playwright UI（12）", SERVER / "e2e" / "test_ui_playwright.py", SERVER),
    ("生产鉴权（24）", SERVER / "test_production_auth.py", SERVER),
]


def main() -> int:
    failed = []
    for name, script, cwd in SUITES:
        print(f"\n{'=' * 60}\n{name}\n{'=' * 60}")
        r = subprocess.run([PY, str(script)], cwd=str(cwd))
        if r.returncode != 0:
            failed.append(name)
    print(f"\n{'=' * 60}")
    if failed:
        print(f"失败套件：{'、'.join(failed)}")
        return 1
    print(f"全部 {len(SUITES)} 套测试通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
