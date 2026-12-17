# -*- coding: utf-8 -*-
"""permanent_portfolio 的离线自检（不依赖网络）。

运行： python test_permanent_portfolio.py
也可用 pytest： pytest -q test_permanent_portfolio.py
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

import permanent_portfolio as pp


def _two_asset_prices(n=300, seed=7):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2020-01-01", periods=n)
    a = 100 * np.exp(np.cumsum(rng.normal(0.0004, 0.01, n)))
    b = 100 * np.exp(np.cumsum(rng.normal(0.0002, 0.004, n)))
    return pd.DataFrame({"股票": a, "现金": b}, index=idx)


# --------------------------------------------------------------------------- #
# 1. 单一资产 100% 权重时，组合必须完全复刻该资产的涨幅
# --------------------------------------------------------------------------- #
def test_single_asset_matches_price():
    prices = _two_asset_prices()
    r = pp.run_backtest(
        prices[["股票"]], weights={"股票": 1.0}, initial_capital=100_000,
        rebalance="none", fee_rate=0.0,
    )
    expected = 100_000 * prices["股票"].iloc[-1] / prices["股票"].iloc[0]
    assert abs(r.final_value - expected) < 1e-6, (r.final_value, expected)
    assert abs(r.total_return - (prices["股票"].iloc[-1] / prices["股票"].iloc[0] - 1)) < 1e-12


# --------------------------------------------------------------------------- #
# 2. 无调仓、无成本时，权重只能漂移，不能凭空改变收益
# --------------------------------------------------------------------------- #
def test_no_rebalance_drift_is_consistent():
    prices = _two_asset_prices()
    r = pp.run_backtest(
        prices, weights={"股票": 0.6, "现金": 0.4}, initial_capital=1.0,
        rebalance="none", fee_rate=0.0,
    )
    # 期末权重 = 各资产市值 / 总市值
    shares = np.array([0.6 / prices["股票"].iloc[0], 0.4 / prices["现金"].iloc[0]])
    expected_final = float(shares @ prices.iloc[-1].to_numpy())
    assert abs(r.final_value - expected_final) < 1e-9
    assert abs(r.weights.iloc[-1].sum() - 1.0) < 1e-9


# --------------------------------------------------------------------------- #
# 3. 调仓日权重必须回到目标；成本只会让净值变低
# --------------------------------------------------------------------------- #
def test_rebalance_resets_weights_and_costs_money():
    prices = _two_asset_prices()
    r_free = pp.run_backtest(prices, {"股票": 0.5, "现金": 0.5}, 100_000,
                             rebalance="quarterly", fee_rate=0.0)
    r_cost = pp.run_backtest(prices, {"股票": 0.5, "现金": 0.5}, 100_000,
                             rebalance="quarterly", fee_rate=0.001)
    for dt in r_free.rebalances["日期"]:
        w = r_free.weights.loc[dt]
        assert abs(w["股票"] - 0.5) < 1e-12 and abs(w["现金"] - 0.5) < 1e-12
    assert r_cost.final_value < r_free.final_value
    assert (r_cost.values <= r_free.values + 1e-9).all()


# --------------------------------------------------------------------------- #
# 4. 回撤与年度收益的数学一致性
# --------------------------------------------------------------------------- #
def test_drawdown_and_yearly_consistency():
    prices = _two_asset_prices()
    r = pp.run_backtest(prices, {"股票": 0.4, "现金": 0.6}, 1_000_000,
                        rebalance="annual", fee_rate=0.0)
    v = r.values.to_numpy()
    manual_mdd = float((v / np.maximum.accumulate(v) - 1).min())
    assert abs(r.max_drawdown - manual_mdd) < 1e-12

    compounded = float(np.prod(1 + r.yearly_returns.to_numpy()) - 1)
    assert abs(compounded - r.total_return) < 1e-10


# --------------------------------------------------------------------------- #
# 5. 起止时间与起始资金是真正生效的
# --------------------------------------------------------------------------- #
def test_date_and_capital_inputs():
    prices = pp.make_demo_prices("2018-01-01", "2022-12-31")
    r = pp.backtest_permanent_portfolio(
        "2019-01-01", "2021-12-31", 250_000, prices=prices,
        rebalance="annual", fee_rate=0.0,
    )
    assert str(r.values.index[0].date()) >= "2019-01-01"
    assert str(r.values.index[-1].date()) <= "2021-12-31"
    assert r.initial_capital == 250_000
    s1 = pp.backtest_permanent_portfolio("2019-01-01", "2021-12-31", 100,
                                         prices=prices, fee_rate=0.0)
    ratio = r.final_value / s1.final_value
    assert abs(ratio - 2500.0) < 1e-6  # 净值线性于起始资金


def test_empty_end_defaults_to_today():
    """结束日留空（表单不填 / 空串 / 空白）应回退到今天，而不是 NaT 崩溃。

    前端表单的 end 输入框默认空，`build_call` 会转成 None 传给内核。
    曾经这里直接 `pd.Timestamp(None).normalize()` 抛
    AttributeError: 'NaTType' object has no attribute 'normalize'。
    """
    prices = pp.make_demo_prices("2018-01-01", "2022-12-31")
    for end in (None, "", "   "):
        r = pp.backtest_permanent_portfolio(
            "2019-01-01", end, 100_000, prices=prices, fee_rate=0.0,
        )
        assert len(r.values) > 0, end
        assert r.values.index[-1] <= prices.index[-1] + pd.Timedelta(days=1), end

    # 空 start 必须给明确错误，不是底层 AttributeError
    try:
        pp.backtest_permanent_portfolio("", "2021-12-31", 100_000, prices=prices)
    except ValueError as e:
        assert "开始时间" in str(e), str(e)
    else:
        raise AssertionError("空 start 应抛 ValueError")


# --------------------------------------------------------------------------- #
# 6. 缺失数据 / 上市时间不同 / 非法参数
# --------------------------------------------------------------------------- #
def test_ragged_data_and_errors():
    prices = pp.make_demo_prices("2020-01-01", "2021-12-31")
    ragged = prices.copy()
    ragged.iloc[:50, 2] = np.nan  # 黄金前 50 天没有数据
    r = pp.backtest_permanent_portfolio("2020-01-01", "2021-12-31", 100_000,
                                        prices=ragged, fee_rate=0.0)
    assert r.values.index[0] >= prices.index[50]
    assert np.isfinite(r.final_value)

    for bad_call in (
        lambda: pp.backtest_permanent_portfolio("2021-01-01", "2020-01-01", 100_000, prices=prices),
        lambda: pp.backtest_permanent_portfolio("2020-01-01", "2021-01-01", 0, prices=prices),
        lambda: pp.run_backtest(prices, {"股票": 0.9}, 100_000),
        lambda: pp.run_backtest(prices, {"股票": 0.5, "现金": 0.5}, 100_000, rebalance="weekly"),
    ):
        try:
            bad_call()
        except ValueError:
            pass
        else:  # pragma: no cover
            raise AssertionError("应当抛出 ValueError")


# --------------------------------------------------------------------------- #
# 7. 报告能正常渲染
# --------------------------------------------------------------------------- #
def test_summary_renders():
    prices = pp.make_demo_prices("2020-01-01", "2023-12-31")
    r = pp.backtest_permanent_portfolio("2020-01-01", "2023-12-31", 100_000,
                                        prices=prices, rebalance="band", band=0.05)
    text = r.summary()
    assert "永久投资组合" in text
    assert "总收益率" in text and "最大回撤" in text
    d = r.to_dict()
    assert d["调仓次数"] == len(r.rebalances)
    assert np.isclose(sum(d["目标权重"].values()), 1.0)


# --------------------------------------------------------------------------- #
# 8. 收益贡献应能还原利润（扣除调仓成本后）
# --------------------------------------------------------------------------- #
def test_contributions_decompose_profit():
    prices = _two_asset_prices()
    r = pp.run_backtest(prices, {"股票": 0.6, "现金": 0.4}, 500_000,
                        rebalance="quarterly", fee_rate=0.0008)
    gross = float(r.contributions.sum())
    assert abs(gross - (r.metrics["profit"] + r.metrics["total_cost"])) < 1e-6

    r0 = pp.run_backtest(prices, {"股票": 0.6, "现金": 0.4}, 500_000,
                         rebalance="quarterly", fee_rate=0.0)
    assert abs(float(r0.contributions.sum()) - r0.metrics["profit"]) < 1e-6


# --------------------------------------------------------------------------- #
# 9. 行情缓存：命中缓存时不应再请求数据源
# --------------------------------------------------------------------------- #
def test_cache_avoids_repeat_requests():
    import shutil
    from pathlib import Path

    tmp = Path(".test_cache_tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    series = pp.make_demo_prices("2005-01-01", "2024-12-31")["股票"]
    calls = {"n": 0}

    def fake_fetch(symbol, start, end):
        calls["n"] += 1
        return series.copy()

    symbols = {"A": "etf:510300", "B": "etf:510301", "C": "etf:510302", "D": "etf:510303"}
    original = pp._akshare_one
    pp._akshare_one = fake_fetch  # type: ignore[assignment]
    try:
        p1 = pp.load_prices("akshare", "2015-01-01", "2024-12-31",
                            symbols=symbols, cache_dir=str(tmp))
        first = calls["n"]
        p2 = pp.load_prices("akshare", "2018-06-01", "2021-12-31",
                            symbols=symbols, cache_dir=str(tmp))
        again = calls["n"]
    finally:
        pp._akshare_one = original  # type: ignore[assignment]
        shutil.rmtree(tmp, ignore_errors=True)

    assert first == 4            # 首次：四个资产各请求一次
    assert again == first        # 第二次：全部命中缓存，零请求
    assert len(p1.columns) == 4 and len(p2) > 0
    assert abs(p1["A"].iloc[-1] - series.loc[:"2024-12-31"].iloc[-1]) < 1e-9


# --------------------------------------------------------------------------- #
# 12. 标的写法解析 & 货币基金按万份收益折算
# --------------------------------------------------------------------------- #
def test_spec_parsing():
    assert pp._parse_spec("fund:003376") == ("fund", "003376")
    assert pp._parse_spec("mmf:000198") == ("mmf", "000198")
    assert pp._parse_spec("510300") == ("etf", "510300")
    assert pp._parse_spec("etf:518880") == ("etf", "518880")
    try:
        pp._parse_spec("weird:123")
    except ValueError:
        pass
    else:  # pragma: no cover
        raise AssertionError("未知类型应抛 ValueError")


def test_money_fund_nav_from_daily_yield():
    """每万份收益 1 元 = 当日 0.01% 收益，据此复利还原净值。"""
    import sys
    import types

    dates = pd.bdate_range("2020-01-01", periods=250)
    fake_df = pd.DataFrame({
        "净值日期": dates,
        "每万份收益": [1.0] * 250,        # 每天万分之一
        "7日年化收益率": [3.65] * 250,
        "申购状态": ["开放申购"] * 250,
        "赎回状态": ["开放赎回"] * 250,
    })
    fake = types.ModuleType("akshare")
    fake.fund_money_fund_info_em = lambda symbol: fake_df  # type: ignore[attr-defined]
    original = sys.modules.get("akshare")
    sys.modules["akshare"] = fake
    try:
        nav = pp._mmf_one("000198", pd.Timestamp("2005-01-01"), pd.Timestamp("2025-12-31"))
    finally:
        if original is not None:
            sys.modules["akshare"] = original
        else:
            sys.modules.pop("akshare", None)

    assert len(nav) == 250
    total = nav.iloc[-1] / nav.iloc[0]
    expected = (1 + 1.0 / 10000) ** 249
    assert abs(total - expected) < 1e-9
    assert 0.025 < total - 1 < 0.0255    # 250 个交易日约 2.5%


# --------------------------------------------------------------------------- #
# 13. 不传权重时按资产等权
# --------------------------------------------------------------------------- #
def test_default_equal_weights():
    prices = pp.make_demo_prices("2020-01-01", "2021-12-31")
    r = pp.run_backtest(prices, None, 100_000, fee_rate=0.0)
    assert list(r.target_weights.index) == list(prices.columns)
    assert np.allclose(r.target_weights.to_numpy(), 0.25)


# --------------------------------------------------------------------------- #
# 14. 多标的按收益率链接（早期用备用标的补足，不产生假跳空）
# --------------------------------------------------------------------------- #
def test_stitch_links_by_returns():
    idx = pd.bdate_range("2020-01-01", periods=60)
    early = pd.Series(np.linspace(100, 160, 60), index=idx)      # 覆盖全程的备用标的
    late = pd.Series(np.linspace(100, 130, 30), index=idx[30:])  # 只覆盖后半段的主标的
    out = pp._stitch([late, early])                              # late 优先

    assert out.index[0] == idx[0]
    assert abs(out.iloc[0] - 100.0) < 1e-9
    # 主标的还没有数据的前 30 天，走备用标的的收益
    assert abs(out.iloc[30] / out.iloc[0] - early.iloc[30] / early.iloc[0]) < 1e-9
    # 主标的有数据之后，切换到主标的的收益
    assert abs(out.iloc[-1] / out.iloc[30] - late.iloc[-1] / late.iloc[0]) < 1e-9

    assert pp._parse_specs("fund:003376") == [("fund", "003376")]
    assert pp._parse_specs(["fund:003376", "etf:511010"]) == [
        ("fund", "003376"), ("etf", "511010")
    ]
    try:
        pp._parse_specs([])
    except ValueError:
        pass
    else:  # pragma: no cover
        raise AssertionError("空列表应抛 ValueError")


# --------------------------------------------------------------------------- #
# 15. 起点被数据日期限制时，必须说清楚是谁卡住的
# --------------------------------------------------------------------------- #
def test_early_start_is_explained():
    prices = pp.make_demo_prices("2015-01-01", "2020-12-31")
    late = prices.copy()
    late.loc[:"2017-01-01", "黄金"] = np.nan   # 黄金 2017 年才有数据

    r = pp.backtest_permanent_portfolio("2010-01-01", "2020-12-31", 100_000, prices=late)
    assert r.values.index[0] >= pd.Timestamp("2017-01-02")
    assert any("早于这些资产的首个数据日" in n and "黄金" in n for n in r.notes)
    assert r.requested_start == pd.Timestamp("2010-01-01")

    # 请求区间完全落在数据之外 → 明确报错，而不是悄悄返回别的区间
    try:
        pp.backtest_permanent_portfolio("2021-01-01", "2022-12-31", 100_000, prices=prices)
    except ValueError as exc:
        assert "没有任何价格数据" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("区间无数据应抛 ValueError")


# --------------------------------------------------------------------------- #
# 16. 「至少每 N 天调一次」+ 15/35 阈值，谁先满足谁触发
# --------------------------------------------------------------------------- #
def test_every_days_and_band():
    idx = pd.date_range("2020-01-01", periods=37, freq="MS")
    equal_w = {"A": .25, "B": .25, "C": .25, "D": .25}

    # (1) 价格完全不动：只有"到期"会触发，且间隔不短于 N 天
    flat = pd.DataFrame({k: np.full(len(idx), 100.0) for k in "ABCD"}, index=idx)
    r = pp.run_backtest(flat, equal_w, 100_000, every_days=365, fee_rate=0.0)
    assert len(r.rebalances) >= 2
    assert set(r.rebalances["原因"]) == {"到期"}
    gaps = r.rebalances["日期"].diff().dt.days.dropna()
    assert (gaps >= 365).all(), gaps

    # (2) 单只资产暴涨：35% 上限会在"到期"之前触发
    prices = pd.DataFrame({k: np.full(len(idx), 100.0) for k in "ABCD"}, index=idx)
    prices["A"] = 100.0 * 1.05 ** np.arange(len(idx))
    r2 = pp.run_backtest(prices, equal_w, 100_000, every_days=3650, fee_rate=0.0)
    first = r2.rebalances.iloc[0]
    assert first["原因"] == "阈值", first["原因"]
    assert (first["日期"] - idx[0]).days < 3650    # 比时间下限更早
    assert abs(r2.weights.loc[first["日期"], "A"] - 0.25) < 1e-12  # 拉回 1:1:1:1

    # (3) 参数校验
    try:
        pp.run_backtest(flat, equal_w, 100_000, every_days=0)
    except ValueError:
        pass
    else:  # pragma: no cover
        raise AssertionError("every_days=0 应抛 ValueError")


# --------------------------------------------------------------------------- #
# 17. 逐资产费率：场外基金（申购+赎回）比 ETF 佣金贵得多
# --------------------------------------------------------------------------- #
def test_per_asset_fees():
    idx = pd.date_range("2020-01-01", periods=3, freq="MS")
    prices = pd.DataFrame({"A": [100.0, 150.0, 150.0], "B": [100.0, 100.0, 100.0]},
                          index=idx)
    r = pp.run_backtest(prices, {"A": 0.5, "B": 0.5}, 100_000,
                        every_days=1, fee_rate=0.0, fee_rates={"A": 0.01})

    first = r.rebalances.iloc[0]
    # 第 2 期：A 涨 50% → 组合 12.5 万，权重 A=60%、B=40%
    # 成本 = 12.5 万 × (|−0.10| × 1% + |+0.10| × 0%) = 125 元
    assert abs(first["成本"] - 125.0) < 1e-9, first["成本"]
    assert abs(r.metrics["total_cost"] - r.rebalances["成本"].sum()) < 1e-9

    # 未列出的资产仍走 fee_rate
    r2 = pp.run_backtest(prices, {"A": 0.5, "B": 0.5}, 100_000,
                         every_days=1, fee_rate=0.01, fee_rates={"A": 0.0})
    assert abs(r2.rebalances.iloc[0]["成本"] - 125.0) < 1e-9

    # 拼错的资产名要报错
    try:
        pp.run_backtest(prices, {"A": 0.5, "B": 0.5}, 100_000, fee_rates={"不存在": 0.01})
    except ValueError:
        pass
    else:  # pragma: no cover
        raise AssertionError("未知资产应抛 ValueError")


# --------------------------------------------------------------------------- #
# 10. yfinance 的 MultiIndex 解析（用桩数据，不需要联网）
# --------------------------------------------------------------------------- #
def test_yfinance_parsing_with_stub():
    import sys
    import types

    idx = pd.bdate_range("2020-01-01", periods=5)
    fields = ["Open", "High", "Low", "Close", "Adj Close"]
    raw = pd.DataFrame(
        np.arange(50, dtype=float).reshape(5, 10),
        index=idx,
        columns=pd.MultiIndex.from_product([fields, ["SPY", "TLT"]]),
    )
    fake = types.ModuleType("yfinance")
    fake.download = lambda *a, **k: raw  # type: ignore[attr-defined]
    original = sys.modules.get("yfinance")
    sys.modules["yfinance"] = fake
    try:
        df = pp._yfinance_many({"股票": "SPY", "长期国债": "TLT"},
                               pd.Timestamp("2020-01-01"), pd.Timestamp("2020-01-10"))
        assert list(df.columns) == ["股票", "长期国债"], df.columns
        assert len(df) == 5
        assert np.isclose(df["股票"].iloc[0], 6.0)  # MultiIndex 中 ("Close","SPY") 是第 7 列

        # 空数据要给明确报错
        fake.download = lambda *a, **k: pd.DataFrame()
        try:
            pp._yfinance_many({"股票": "SPY"}, pd.Timestamp("2020-01-01"),
                              pd.Timestamp("2020-01-10"))
        except RuntimeError as exc:
            assert "限流" in str(exc) or "空数据" in str(exc)
        else:  # pragma: no cover
            raise AssertionError("空数据应当抛 RuntimeError")
    finally:
        if original is not None:
            sys.modules["yfinance"] = original
        else:
            sys.modules.pop("yfinance", None)


# --------------------------------------------------------------------------- #
# 11. 固定利率建模（货币基金类资产）
# --------------------------------------------------------------------------- #
def test_fixed_yields():
    prices = pp.make_demo_prices("2020-01-01", "2021-01-01")
    flat = prices.copy()
    flat["现金"] = 100.0  # 模拟"价格不涨"的货币基金
    r = pp.run_backtest(flat, {"股票": 0.5, "现金": 0.5}, 100_000,
                        rebalance="none", fee_rate=0.0, fixed_yields={"现金": 0.03})
    cash_ret = float(r.asset_returns["现金"])
    assert 0.028 < cash_ret < 0.032, cash_ret  # 一年约 3%
    assert any("恒定计息" in n for n in r.notes)

    try:
        pp.run_backtest(flat, {"股票": 1.0}, 100_000, fixed_yields={"不存在": 0.02})
    except ValueError:
        pass
    else:  # pragma: no cover
        raise AssertionError("未知资产应抛 ValueError")


# --------------------------------------------------------------------------- #
# 18. 缓存过期 + 行情站限流：必须回退到本地缓存，不能让回测「跑不出数据」
# --------------------------------------------------------------------------- #
def _make_price_cache(tmp, symbol="510300", end="2021-03-01"):
    from pathlib import Path

    idx = pd.bdate_range("2020-01-01", end)
    old = pd.Series(np.linspace(100.0, 130.0, len(idx)), index=idx)
    pp._write_cache(pp._cache_file(str(tmp), "akshare_etf", symbol), old)
    return old


def test_stale_cache_falls_back_when_rate_limited():
    import shutil
    from pathlib import Path

    tmp = Path(".test_cache_tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    old = _make_price_cache(tmp)

    def fake_fetch(symbol, start, end):
        raise ConnectionError("东方财富 push2 行情服务器断开了连接，当前 IP 被限流")

    original = pp._akshare_one
    pp._akshare_one = fake_fetch  # type: ignore[assignment]
    try:
        frame = pp.load_prices(
            "akshare", "2020-01-01", "2024-12-31",
            symbols={"A": "etf:510300"}, cache_dir=str(tmp),
            max_stale_days=0,        # 强制判定缓存过期
        )
    finally:
        pp._akshare_one = original  # type: ignore[assignment]
        shutil.rmtree(tmp, ignore_errors=True)

    assert len(frame) > 0 and "A" in frame.columns
    assert abs(frame["A"].iloc[-1] - old.iloc[-1]) < 1e-9   # 用的是旧缓存
    assert any("回退到本地缓存" in n for n in frame.attrs["notes"])


# --------------------------------------------------------------------------- #
# 19. 离线模式：一次网络请求都不许发
# --------------------------------------------------------------------------- #
def test_offline_mode_never_hits_network():
    import shutil
    from pathlib import Path

    tmp = Path(".test_cache_tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    old = _make_price_cache(tmp)

    def boom(*args, **kwargs):
        raise AssertionError("离线模式不应发起任何网络请求")

    hooks = ("_akshare_one", "_sina_one", "_fund_nav_one", "_mmf_one")
    saved = {h: getattr(pp, h) for h in hooks}
    for h in hooks:
        setattr(pp, h, boom)
    try:
        frame = pp.load_prices(
            "akshare", "2020-01-01", "2024-12-31",
            symbols={"A": "etf:510300"}, cache_dir=str(tmp),
            offline=True, max_stale_days=0,
        )
    finally:
        for h, fn in saved.items():
            setattr(pp, h, fn)
        shutil.rmtree(tmp, ignore_errors=True)

    assert abs(frame["A"].iloc[-1] - old.iloc[-1]) < 1e-9
    assert any("离线模式" in n for n in frame.attrs["notes"])


# --------------------------------------------------------------------------- #
# 20. 一旦限流，立即停止后续请求（继续撞墙只会延长封禁）
# --------------------------------------------------------------------------- #
def test_rate_limit_stops_further_requests():
    import shutil
    from pathlib import Path

    tmp = Path(".test_cache_tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    _make_price_cache(tmp, "510300")
    _make_price_cache(tmp, "518880")
    calls: list[str] = []

    def fake_fetch(symbol, start, end):
        calls.append(symbol)
        raise ConnectionError("当前 IP 被临时限流")

    original = pp._akshare_one
    pp._akshare_one = fake_fetch  # type: ignore[assignment]
    try:
        frame = pp.load_prices(
            "akshare", "2020-01-01", "2024-12-31",
            symbols={"A": "etf:510300", "B": "etf:518880"},
            cache_dir=str(tmp), max_stale_days=0,
        )
    finally:
        pp._akshare_one = original  # type: ignore[assignment]
        shutil.rmtree(tmp, ignore_errors=True)

    assert len(calls) == 1, calls                       # 第一个失败后立刻收手
    assert len(frame) > 0 and list(frame.columns) == ["A", "B"]  # 两个都靠缓存兜住


# --------------------------------------------------------------------------- #
# 21. 增量刷新时前复权基点变了，也不能产生假跳空
# --------------------------------------------------------------------------- #
def test_merge_series_aligns_rebased_prices():
    idx = pd.bdate_range("2020-01-01", periods=100)
    old = pd.Series(np.linspace(100.0, 120.0, 100), index=idx)
    overlap = idx[-10:]
    # 模拟分红后前复权基点整体缩到 1/3，并在末端多出 5 个新交易日
    tail = old.loc[overlap] / 3.0
    extra_idx = pd.bdate_range(overlap[-1], periods=6)[1:]
    extra = pd.Series(tail.iloc[-1] * np.array([1.01, 1.02, 1.03, 1.04, 1.05]),
                      index=extra_idx)
    merged = pp._merge_series(old, pd.concat([tail, extra]))

    ref = overlap[-1]
    assert abs(merged.loc[ref] - old.loc[ref]) < 1e-9          # 重叠日价格连续
    assert abs(merged.iloc[-1] / merged.loc[ref]
               - extra.iloc[-1] / tail.iloc[-1]) < 1e-9          # 新增段收益不变
    assert merged.index.is_monotonic_increasing and not merged.index.duplicated().any()


# --------------------------------------------------------------------------- #
# 22. 既没缓存又离线：给出明确错误，而不是抛个看不懂的异常
# --------------------------------------------------------------------------- #
def test_offline_without_cache_raises_clear_error():
    import shutil
    from pathlib import Path

    tmp = Path(".test_cache_tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    try:
        try:
            pp.load_prices("akshare", "2020-01-01", "2021-01-01",
                           symbols={"A": "etf:510300"}, cache_dir=str(tmp), offline=True)
        except RuntimeError as exc:
            assert "既没有本地缓存" in str(exc)
        else:
            raise AssertionError("应抛出 RuntimeError")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------------- #
# 23. auto 模式：第一个源挂了要继续试后面的源
# --------------------------------------------------------------------------- #
def test_auto_tries_all_sources():
    demo = pp.make_demo_prices("2020-01-01", "2021-12-31")
    original = pp.load_prices

    def stub(source, start, end, **kwargs):
        if source == "akshare":
            raise RuntimeError("东财限流")
        return demo

    pp.load_prices = stub  # type: ignore[assignment]
    try:
        r = pp.backtest_permanent_portfolio("2020-01-01", "2021-12-31", 100_000,
                                            source="auto")
    finally:
        pp.load_prices = original  # type: ignore[assignment]

    assert np.isfinite(r.total_return)
    assert any("数据源：sina" in n for n in r.notes)


# --------------------------------------------------------------------------- #
# 24. CLI 默认按 --rebalance 调仓，不再残留「每天调仓」
# --------------------------------------------------------------------------- #
def test_cli_default_rebalance_is_annual():
    import contextlib
    import io

    captured: dict = {}
    original = pp.backtest_permanent_portfolio

    def stub(*args, **kwargs):
        captured.update(kwargs)
        return pp.run_backtest(pp.make_demo_prices("2020-01-01", "2021-12-31"),
                               None, 100_000, fee_rate=0.0)

    pp.backtest_permanent_portfolio = stub  # type: ignore[assignment]
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            rc = pp.main([])
    finally:
        pp.backtest_permanent_portfolio = original  # type: ignore[assignment]

    assert rc == 0
    assert captured["every_days"] is None
    assert captured["rebalance"] == "annual"
    assert captured["offline"] is False and captured["refresh"] is False


# --------------------------------------------------------------------------- #
# 25 ~ 33. 全球经典指数长历史（source="classic"）——全部离线，只读本地缓存
# --------------------------------------------------------------------------- #
_CLASSIC_CACHE = Path(__file__).resolve().parent / ".pp_cache"


def _classic_prices(**kwargs):
    import long_history as lh
    return lh.build_prices(cache_dir=_CLASSIC_CACHE, **kwargs)


def test_classic_default_is_1926_four_assets():
    p = _classic_prices()
    assert list(p.columns) == list(pp.CLASSIC_ASSETS)
    assert p.index[0] == pd.Timestamp("1926-07-01")
    # Shiller 末行（2023-09）债券收益缺失，必须剔除，不能 fillna(1.0) 造一个月假收益
    assert p.index[-1] <= pd.Timestamp("2023-08-31")
    assert not p.isna().any().any()
    assert p.index.is_monotonic_increasing and not p.index.duplicated().any()
    assert (p.iloc[0] == 100.0).all()
    assert p.attrs["mode"] == "four"
    assert any("Shiller" in n for n in p.attrs["notes"])


def test_classic_three_asset_mode_reaches_1871():
    p = _classic_prices(start="1871-01-01", mode="three")
    assert list(p.columns) == ["股票", "长期国债", "黄金"]   # 1926 前没有短债序列
    assert p.index[0] == pd.Timestamp("1871-01-01")
    assert len(p) > 1800
    assert p.attrs["mode"] == "three"
    assert any("三资产变体" in n for n in p.attrs["notes"])


def test_classic_auto_mode_switches_by_start():
    early = _classic_prices(start="1900-01-01")
    late = _classic_prices(start="1971-01-01")
    assert early.attrs["mode"] == "three" and early.index[0].year == 1900
    assert late.attrs["mode"] == "four" and late.index[0].year == 1971


def test_classic_four_mode_rejects_too_early_start():
    try:
        _classic_prices(start="1900-01-01", mode="four")
    except ValueError as exc:
        assert "1926-07" in str(exc)
    else:
        raise AssertionError("四资产模式不应允许 1926-07 之前的起点")


def test_classic_drops_missing_bond_month():
    p = _classic_prices()
    assert pd.Timestamp("2023-09-01") not in p.index
    assert any("债券总回报缺失" in n for n in p.attrs["notes"])


def test_classic_notes_warn_about_gold_and_data_end():
    notes = " ".join(_classic_prices().attrs["notes"])
    assert "官方固定价" in notes          # 1971 前黄金不是自由市场价
    assert "最新到" in notes              # 末端比今天旧，必须如实说明
    assert "未计交易成本" in notes


def test_classic_source_via_load_prices():
    p = pp.load_prices("classic", "1926-07-01", "2026-11-11",
                       cache_dir=str(_CLASSIC_CACHE))
    assert list(p.columns) == list(pp.CLASSIC_ASSETS)
    assert p.attrs.get("notes") and p.attrs.get("starts")


def test_classic_backtest_through_main_program():
    r = pp.backtest_permanent_portfolio(
        "1926-07-01", "2026-11-11", 1_000_000,
        source="classic", fee_rate=0.0, cache_dir=str(_CLASSIC_CACHE),
    )
    assert np.isfinite(r.cagr) and 0.05 < r.cagr < 0.08
    assert r.metrics["periods_per_year"] == 12.0     # 月频，不能按 252 天年化
    assert any("classic" in n for n in r.notes)
    assert r.requested_end.date() > r.values.index[-1].date()   # 末端更早，已标注


def test_cli_classic_defaults():
    import contextlib
    import io

    captured: dict = {}
    original = pp.backtest_permanent_portfolio

    def stub(*args, **kwargs):
        captured["args"] = args
        captured.update(kwargs)
        return pp.run_backtest(pp.make_demo_prices("2020-01-01", "2021-12-31"),
                               None, 100_000, fee_rate=0.0)

    pp.backtest_permanent_portfolio = stub  # type: ignore[assignment]
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            rc = pp.main(["--source", "classic"])
    finally:
        pp.backtest_permanent_portfolio = original  # type: ignore[assignment]

    assert rc == 0
    assert captured["args"][0] == "1926-07-01"     # classic 默认起点更老
    assert captured["fee_rate"] == 0.0             # 长历史口径默认不计交易成本


def test_classic_refresh_failure_falls_back_to_cache():
    """耶鲁站常年不可达：刷新失败也不能把回测搞成「跑不出数据」。"""
    import urllib.request

    import long_history as lh

    original = urllib.request.urlopen

    def boom(*args, **kwargs):
        raise OSError("模拟耶鲁站不可达")

    notes: list[str] = []
    urllib.request.urlopen = boom  # type: ignore[assignment]
    try:
        path = lh._download(lh.SHILLER_URLS, "shiller_ie_data.xls",
                            refresh=True, cache_dir=_CLASSIC_CACHE, notes=notes)
    finally:
        urllib.request.urlopen = original  # type: ignore[assignment]

    assert path.exists() and path.stat().st_size > 1000
    assert any("回退本地缓存" in n for n in notes)


def test_classic_runs_without_xlrd():
    """复现用户环境：没有 xlrd 时也不能去碰 read_excel，应直接读 CSV 快照。"""
    original = pd.read_excel

    def boom(*args, **kwargs):
        raise ImportError("Missing optional dependency 'xlrd'")

    pd.read_excel = boom  # type: ignore[assignment]
    try:
        p = _classic_prices()
    finally:
        pd.read_excel = original  # type: ignore[assignment]

    assert list(p.columns) == list(pp.CLASSIC_ASSETS)
    assert p.index[0] == pd.Timestamp("1926-07-01")
    assert len(p) > 1100


def test_classic_builtin_csv_snapshot_is_valid():
    import long_history as lh

    assert lh._BUILTIN_SNAPSHOT.exists(), "项目必须自带 Shiller CSV 快照"
    out = lh._stock_bond_from_csv(lh._BUILTIN_SNAPSHOT)
    assert len(out) > 1800
    assert out.index[0] == pd.Timestamp("1871-01-01")
    assert out.index[-1] == pd.Timestamp("2023-09-01")
    assert int(out["bond_tr"].isna().sum()) == 1       # 末行缺失，由 build_prices 剔除


def test_classic_refresh_falls_back_to_snapshot_without_xlrd():
    """--refresh 时站不可达 + 没有 xlrd，也必须回退快照而不是整个回测挂掉。"""
    import urllib.request

    import long_history as lh

    orig_urlopen, orig_read_excel = urllib.request.urlopen, pd.read_excel

    def boom_net(*args, **kwargs):
        raise OSError("模拟耶鲁站不可达")

    def boom_xls(*args, **kwargs):
        raise ImportError("Missing optional dependency 'xlrd'")

    notes: list[str] = []
    urllib.request.urlopen = boom_net  # type: ignore[assignment]
    pd.read_excel = boom_xls  # type: ignore[assignment]
    try:
        out = lh.load_stock_bond(refresh=True, cache_dir=_CLASSIC_CACHE, notes=notes)
    finally:
        urllib.request.urlopen = orig_urlopen  # type: ignore[assignment]
        pd.read_excel = orig_read_excel  # type: ignore[assignment]

    assert len(out) > 1800
    assert any("回退本地 CSV 快照" in n for n in notes)


def test_split_detection_preserves_real_losses():
    """拆分还原不得抹掉真实暴跌：这是 20% 阈值版本的真实事故。"""
    cases = [
        (100.0, 70.0, 69.0, -30.0),      # 真实暴跌，必须保留
        (1.234, 0.9872, 0.99, -20.0),    # 创业板 -20% 跌停，必须保留
        (5.192, 1.015, 1.014, 0.0),      # 513100 真实拆分，必须还原
        (1.734, 0.886, 0.887, 0.0),      # 512480 真实拆分，必须还原
        (5.192, 1.60, 1.601, -69.18),    # 比例不规整，不得当作拆分
    ]
    for a, b, c, expected in cases:
        s = pd.Series([a, b, c, c * 1.01], index=pd.date_range("2024-01-01", periods=4))
        fixed, notes = pp._undo_sina_splits(s, "TEST")
        got = (float(fixed.iloc[1]) / float(fixed.iloc[0]) - 1) * 100
        assert abs(got - expected) < 0.5, (a, b, got, expected, notes)


def test_index_annualization_uses_calendar_span():
    """年化必须用真实日历跨度，不能用共同交易日数/252。"""
    import index_data as ix

    d = ix.compare(["sh000001", ".IXIC"], years=1)
    for r in d["rows"]:
        expected = ((1 + r["total"] / 100) ** (1 / 1.0) - 1) * 100
        assert abs(r["annual"] - expected) < 0.01, (r["id"], r["annual"], expected)
        assert 200 < r["per_year"] < 260, r["per_year"]


def test_stale_data_end_warning_is_explicit():
    """数据末端缺口必须给出明确警告，不能让用户误以为算到了请求结束日。"""
    idx = pd.bdate_range("2026-11-02", periods=8)
    prices = pd.DataFrame({
        "股票": np.linspace(100, 101, 8),
        "现金": np.linspace(100, 100.1, 8),
    }, index=idx)
    result = pp.backtest_permanent_portfolio(
        "2026-11-02", "2026-11-20", 1_000_000,
        prices=prices, rebalance="none",
    )
    warnings = [n for n in result.notes if "数据只到" in n and "早" in n]
    assert warnings, result.notes
    assert "9 天" in warnings[0], warnings[0]
    assert "没有包含" in warnings[0], warnings[0]


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in fns:
        fn()
        print(f"PASS  {fn.__name__}")
    print(f"\n全部 {len(fns)} 项自检通过。")
