# -*- coding: utf-8 -*-
"""Playwright 接口自动化测试（真实 HTTP，不打 mock）。

运行： python test_api_playwright.py
需要 Playwright + Chromium（浏览器本测试不启动，仅用 APIRequestContext）。
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from playwright.sync_api import sync_playwright  # noqa: E402

from e2e.harness import Services, start_services  # noqa: E402

BASE: str = ""
PLAYWRIGHT = None
CTX = None


def req(method: str, path: str, **kwargs):
    return getattr(CTX, method)(path, **kwargs)


# --------------------------------------------------------------------------- #
# 接口测试
# --------------------------------------------------------------------------- #
def test_gateway_health():
    r = req("get", "/health")
    assert r.status == 200
    body = r.json()
    assert body["ok"] is True and body["service"] == "gateway"
    assert body["data_url"].startswith("http://")


def test_static_pages_served():
    for path, min_len in (("/", 5000), ("/backtest", 5000), ("/portfolio", 5000)):
        r = req("get", path)
        assert r.status == 200, path
        assert len(r.body()) > min_len, path


def test_static_whitelist_blocks_traversal():
    r = req("get", "/../../etc/passwd")
    assert r.status == 404


def test_macro_endpoints_contract():
    """宏观接口返回业务对象（网关透传，不包 data 层），逐接口校验关键字段。"""
    checks = {
        "/api/macro/overview": "rows",
        "/api/macro/cycle": "quadrant",
        "/api/macro/signals": "parts",
        "/api/macro/regimes": "ok",
        "/api/macro/asset-quadrant": "current",
        "/api/macro/compare": "items",
        "/api/macro/dashboard": "yields",
    }
    for path, key in checks.items():
        r = req("get", path)
        assert r.status == 200, (path, r.status, r.text()[:200])
        body = r.json()
        assert isinstance(body, dict) and key in body, (path, list(body)[:6])


def test_catalog_endpoints():
    r = req("get", "/api/macro/catalog")
    assert r.status == 200 and "groups" in r.json()
    r = req("get", "/api/index/catalog")
    assert r.status == 200 and isinstance(r.json(), dict)


def test_index_compare_returns_rows():
    r = req("get", "/api/index/compare", params={"ids": ".IXIC,sh000001", "years": 1})
    assert r.status == 200, r.text()[:200]
    rows = r.json()["rows"]
    assert len(rows) == 2
    for row in rows:
        assert "annual" in row and "total" in row and "sharpe" in row


def test_new_path_routing():
    r = req("get", "/api/data/overview")
    assert r.status == 200, r.text()[:200]
    assert "rows" in r.json()
    assert req("get", "/api/unknown/x").status == 404


def test_bad_params_return_400():
    r = req("get", "/api/macro/series", params={"id": "NOT_EXIST"})
    assert r.status == 400
    r = req("post", "/api/backtest", data={"source": "no_such_source"})
    assert r.status == 400


def test_backtest_sync_contract():
    """旧前端路径：POST 直接拿完整结果。"""
    payload = {
        "source": "sina", "preset": "cn_etf",
        "start": "2026-10-31", "end": "2026-11-20",
        "capital": "1000000", "rebalance": "none",
        "holdings": [], "offline": True,
    }
    r = req("post", "/api/backtest", data=payload)
    assert r.status == 200, r.text()[:300]
    body = r.json()
    assert body.get("ok") is True
    for key in ("summary", "report", "values", "rebalances", "notes"):
        assert key in body, key
    assert "总收益率" in body["summary"]


def test_backtest_empty_end_ok():
    """结束日留空（前端输入框默认空串）必须能跑，不能 NaT 崩溃。"""
    payload = {
        "source": "sina", "preset": "cn_etf",
        "start": "2026-10-31", "end": "",
        "capital": "1000000", "rebalance": "none",
        "holdings": [], "offline": True,
    }
    r = req("post", "/api/backtest", data=payload)
    assert r.status == 200, r.text()[:300]
    body = r.json()
    assert body.get("ok") is True, body.get("error")
    assert len(body.get("values", [])) > 0


def test_data_freshness_warning():
    """数据末端早于请求结束日时，notes 必须有醒目警告。"""
    payload = {
        "source": "sina", "preset": "cn_etf",
        "start": "2026-10-31", "end": "2026-12-31",
        "capital": "1000000", "rebalance": "none",
        "holdings": [], "offline": True,
    }
    r = req("post", "/api/backtest", data=payload)
    assert r.status == 200, r.text()[:300]
    notes = r.json()["notes"]
    assert any("数据只到" in n for n in notes), notes[:3]


CASES = [
    ("gateway_health", test_gateway_health),
    ("static_pages", test_static_pages_served),
    ("static_whitelist", test_static_whitelist_blocks_traversal),
    ("macro_contract", test_macro_endpoints_contract),
    ("catalogs", test_catalog_endpoints),
    ("index_compare", test_index_compare_returns_rows),
    ("new_path_routing", test_new_path_routing),
    ("bad_params_400", test_bad_params_return_400),
    ("backtest_contract", test_backtest_sync_contract),
    ("backtest_empty_end", test_backtest_empty_end_ok),
    ("data_freshness_warning", test_data_freshness_warning),
]


def main() -> int:
    global BASE, PLAYWRIGHT, CTX
    svc = start_services()
    BASE = svc.base_url
    try:
        with sync_playwright() as pw:
            PLAYWRIGHT = pw
            CTX = pw.request.new_context(base_url=BASE)
            from e2e.harness import run_cases
            failed = run_cases(CASES)
            print(f"\n{len(CASES) - failed}/{len(CASES)} 项接口测试通过")
            return 1 if failed else 0
    finally:
        svc.stop()


if __name__ == "__main__":
    sys.exit(main())
