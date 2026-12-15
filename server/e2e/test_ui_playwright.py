# -*- coding: utf-8 -*-
"""Playwright UI 自动化测试（真实 Chromium 交互）。

运行： python test_ui_playwright.py
覆盖三个页面：研究台 /、回测工作台 /backtest、持仓看板 /portfolio。
"""
from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from playwright.sync_api import sync_playwright  # noqa: E402

from e2e.harness import start_services  # noqa: E402

BASE: str = ""
BROWSER = None
PAGE = None
JS_ERRORS: list[str] = []


def new_page():
    global PAGE, JS_ERRORS
    ctx = BROWSER.new_context(viewport={"width": 1500, "height": 1000})
    page = ctx.new_page()
    JS_ERRORS = []
    page.on("pageerror", lambda e: JS_ERRORS.append(str(e)))
    PAGE = page
    return page


def goto(path: str):
    PAGE.goto(BASE + path, wait_until="networkidle", timeout=60000)


def assert_no_js_errors():
    assert not JS_ERRORS, f"页面 JS 报错：{JS_ERRORS[:3]}"


# --------------------------------------------------------------------------- #
# 研究台
# --------------------------------------------------------------------------- #
def test_research_dashboard_loads():
    page = new_page()
    goto("/")
    assert page.title()
    assert page.locator('button[data-view="overview"]').count() == 1
    # 概览视图有实际内容（KPI 或图表）
    assert page.locator("svg").count() > 0 or page.locator(".kpi").count() > 0
    assert_no_js_errors()


def test_research_view_switching():
    page = new_page()
    goto("/")
    views = ["series", "cycle", "signals", "allocation", "cross", "index", "dict", "overview"]
    for v in views:
        btn = page.locator(f'button[data-view="{v}"]')
        assert btn.count() == 1, v
        btn.click()
        page.wait_for_timeout(300)
        assert_no_js_errors()


def test_research_index_view_has_table():
    page = new_page()
    goto("/")
    page.locator('button[data-view="index"]').click()
    page.wait_for_timeout(1500)
    # 指数对标至少渲染出一个表格或图表
    assert page.locator("table").count() > 0 or page.locator("svg").count() > 0
    assert_no_js_errors()


# --------------------------------------------------------------------------- #
# 回测工作台
# --------------------------------------------------------------------------- #
def test_backtest_page_loads_with_holdings():
    page = new_page()
    goto("/backtest")
    # 默认不预置示例持仓
    assert page.locator("#hold-rows .hold-row").count() == 0
    assert page.locator("#run").is_visible()
    # 可以手动加一行
    page.locator("#add-hold").click()
    assert page.locator("#hold-rows .hold-row").count() == 1
    assert_no_js_errors()


def test_asset_name_autocomplete():
    """资产名输入「纳」应弹出包含纳斯达克的候选，点选后代码自动填入。"""
    page = new_page()
    goto("/backtest")
    page.locator("#add-hold").click()
    name_input = page.locator("#hold-rows .hold-row").first.locator(".h-name")
    name_input.fill("纳")
    page.wait_for_timeout(300)
    choices = page.locator("#hold-rows .hold-row").first.locator(".hold-choice:visible")
    assert choices.count() >= 1, "输入「纳」应弹出联想候选"
    text = " ".join(choices.all_inner_texts())
    assert "纳斯达克" in text, text
    choices.first.click()
    row = page.locator("#hold-rows .hold-row").first
    assert "纳斯达克" in row.locator(".h-name").input_value()
    assert row.locator(".h-sym").input_value().strip(), "点选后标的代码应自动填入"
    assert_no_js_errors()


def test_symbol_autocomplete():
    """标的代码框输入「黄金」也应弹出候选。"""
    page = new_page()
    goto("/backtest")
    page.locator("#add-hold").click()
    page.locator("#add-hold").click()
    sym = page.locator("#hold-rows .hold-row").nth(1).locator(".h-sym")
    sym.fill("黄金")
    page.wait_for_timeout(300)
    choices = page.locator("#hold-rows .hold-row").nth(1).locator(".hold-choice:visible")
    assert choices.count() >= 1, "代码框输入「黄金」应弹出候选"
    assert_no_js_errors()


def test_weight_sum_updates():
    page = new_page()
    goto("/backtest")
    page.locator("#add-hold").click()
    w = page.locator("#hold-rows .hold-row").first.locator(".h-w")
    before = page.locator("#weight-sum").inner_text()
    w.fill("60")
    page.wait_for_timeout(200)
    after = page.locator("#weight-sum").inner_text()
    assert before != after, f"改权重后合计应变化：{before} -> {after}"
    assert "合计" in after and "60" in after, after
    assert_no_js_errors()


def test_preset_fills_holdings():
    page = new_page()
    goto("/backtest")
    page.locator("#preset").select_option("cn")
    page.wait_for_timeout(300)
    names = page.locator("#hold-rows .h-name").evaluate_all("els => els.map(e => e.value)")
    joined = " ".join(names)
    assert "沪深300" in joined and "黄金" in joined, names
    assert_no_js_errors()


def test_backtest_runs_and_renders_report():
    """选离线数据源跑一次回测，报告区应出现指标卡片。"""
    page = new_page()
    goto("/backtest")
    page.locator("#source").select_option("sina")
    page.locator("#preset").select_option("cn_etf")
    page.locator("#start").fill("2026-10-31")
    page.locator("#end").fill("2026-11-20")
    page.locator('label.check:has-text("offline") input').check()
    page.locator("#run").click()
    # 回测可能几秒，等报告卡片出现
    page.locator("#hero .hero").first.wait_for(state="visible", timeout=60000)
    assert page.locator("#hero .hero").count() >= 4
    text = page.locator("#hero").inner_text()
    assert "%" in text, text[:200]
    assert_no_js_errors()


def test_api_key_injected_into_post():
    """URL 带 api_key 时，回测 POST 应带上 X-API-Key 请求头。"""
    page = new_page()
    seen: list[str] = []

    def capture(route):
        seen.append(route.request.headers.get("x-api-key", ""))
        route.continue_()

    page.route("**/api/backtest", capture)
    goto("/backtest?api_key=test-key-123")
    page.locator("#source").select_option("sina")
    page.locator("#start").fill("2026-10-31")
    page.locator("#end").fill("2026-11-20")
    page.locator('label.check:has-text("offline") input').check()
    page.locator("#run").click()
    page.wait_for_timeout(1500)
    assert seen and seen[0] == "test-key-123", seen
    assert_no_js_errors()


def test_backtest_error_has_copy_button():
    """非法参数触发错误提示，且带复制按钮。"""
    page = new_page()
    goto("/backtest")
    page.locator("#start").fill("not-a-date")
    page.locator("#run").click()
    err = page.locator("#error")
    err.wait_for(state="visible", timeout=30000)
    assert err.locator(".error-msg").count() == 1
    assert err.locator("#error-copy").count() == 1
    assert_no_js_errors()


# --------------------------------------------------------------------------- #
# 持仓看板
# --------------------------------------------------------------------------- #
def test_portfolio_page_loads():
    page = new_page()
    goto("/portfolio")
    assert page.locator("#nav").count() == 1
    assert page.locator("#page-title").inner_text()
    assert_no_js_errors()


CASES = [
    ("dashboard_loads", test_research_dashboard_loads),
    ("view_switching", test_research_view_switching),
    ("index_view_table", test_research_index_view_has_table),
    ("backtest_page_loads", test_backtest_page_loads_with_holdings),
    ("asset_name_autocomplete", test_asset_name_autocomplete),
    ("symbol_autocomplete", test_symbol_autocomplete),
    ("weight_sum", test_weight_sum_updates),
    ("preset_fills", test_preset_fills_holdings),
    ("backtest_runs", test_backtest_runs_and_renders_report),
    ("api_key_injected", test_api_key_injected_into_post),
    ("error_copy_button", test_backtest_error_has_copy_button),
    ("portfolio_loads", test_portfolio_page_loads),
]


def main() -> int:
    global BASE, BROWSER
    svc = start_services()
    BASE = svc.base_url
    try:
        with sync_playwright() as pw:
            BROWSER = pw.chromium.launch(headless=True)
            try:
                from e2e.harness import run_cases
                failed = run_cases(CASES)
                print(f"\n{len(CASES) - failed}/{len(CASES)} 项 UI 测试通过")
                return 1 if failed else 0
            finally:
                BROWSER.close()
    finally:
        svc.stop()


if __name__ == "__main__":
    sys.exit(main())
