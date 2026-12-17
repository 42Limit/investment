# -*- coding: utf-8 -*-
"""永久投资组合（Permanent Portfolio）回测。

理论来源：Harry Browne《Fail-Safe Investing》。
默认配置为四个资产各 25%：

    - 股票（进攻 / 抗通缩）
    - 长期国债（抗通缩）
    - 黄金（抗通胀）
    - 现金（抗紧缩）

核心入口::

    from permanent_portfolio import backtest_permanent_portfolio

    r = backtest_permanent_portfolio("2015-01-01", "2024-12-31", 1_000_000)
    print(r.total_return)   # 累计收益率
    print(r.cagr)           # 年化收益率
    print(r.summary())      # 完整报告

典型调用方式：

1) 直接跑默认组合（沪深300 / 黄金 / 7-10年国开债 / 余额宝，各 25%）::

       backtest_permanent_portfolio("2015-01-01", "2025-10-30", 1_000_000)

   不需要额外参数：余额宝的收益会自动从「每万份收益」还原成净值，
   7-10 年国开债用指数基金 003376 的累计净值，都不会出现"现金不赚钱"的低估。

2) 用内置合成数据（离线可用，仅用于演示，不是真实行情）::

       backtest_permanent_portfolio("2015-01-01", "2024-12-31", 100_000, source="demo")

2b) 再平衡规则：至少每 N 天拉回一次，同时 15% / 35% 越界即调::

       backtest_permanent_portfolio("2015-01-01", "2025-10-30", 1_000_000,
                                    every_days=365, band=0.10)

3) 换数据源 / 换标的::

       # A 股 ETF：东财前复权（首选）；东财限流时改走新浪（未复权）
       backtest_permanent_portfolio("2015-01-01", "2025-10-30", 100_000,
                                    source="akshare", preset="cn")
       # 美股：SPY / TLT / GLD / BIL
       backtest_permanent_portfolio("2015-01-01", "2025-10-30", 100_000,
                                    source="yfinance", preset="us")
       # 自定义标的：etf=场内行情、fund=场外基金净值、mmf=货币基金
       backtest_permanent_portfolio("2015-01-01", "2025-10-30", 100_000,
                                    symbols={"300": "etf:510300",
                                             "黄金": "etf:518880",
                                             "国开债": "fund:003376",
                                             "现金": "mmf:000198"})

   下载到的行情会缓存到 ``.pp_cache/``，重复回测不会再次请求数据源——这既是提速，
   也是避免被行情站限流的关键。

4) 自己准备数据（最灵活，推荐实盘使用）::

       prices = pd.read_csv("mydata.csv", index_col=0, parse_dates=True)
       backtest_permanent_portfolio("2015-01-01", "2024-12-31", 100_000, prices=prices)

``prices`` 的格式：索引是日期，每一列是一个资产的净值/复权价格，例如::

                 沪深300    黄金     7-10年国开债   余额宝
    2015-01-05   100.0    100.00     100.00      100.00
    2015-01-06   ......
"""

from __future__ import annotations

import argparse
import contextlib
import io
import re
import sys
import unicodedata
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np
import pandas as pd

__all__ = [
    "DEFAULT_WEIGHTS",
    "DEFAULT_MAX_STALE_DAYS",
    "PRESETS",
    "SOURCE_META",
    "CLASSIC_ASSETS",
    "BacktestResult",
    "backtest_permanent_portfolio",
    "run_backtest",
    "load_prices",
    "make_demo_prices",
]

TRADING_DAYS = 252

#: 默认组合：四个资产等权（各 25%）
DEFAULT_WEIGHTS: dict[str, float] = {
    "沪深300": 0.25,
    "黄金": 0.25,
    "7-10年国开债": 0.25,
    "余额宝": 0.25,
}

#: 标的写法：``etf:`` 场内行情、``fund:`` 场外基金累计净值、``mmf:`` 货币基金（按万份收益折算）
PRESETS: dict[str, dict[str, str]] = {
    # A 股：易方达沪深300ETF联接A（累计净值含分红）/ 黄金ETF /
    #       广发中债7-10年国开债指数A / 天弘余额宝
    "cn": {
        "沪深300": "fund:110020",
        "黄金": "etf:518880",
        # 003376 从 2016-09 才有净值，更早的年份用国债 ETF 511010 的收益接上
        "7-10年国开债": ["fund:003376", "etf:511010"],
        "余额宝": "mmf:000198",
    },
    # A 股宽基 ETF 版：全部场内，费率低、数据自上市日起
    "cn_etf": {
        "沪深300": "etf:510300",
        "黄金": "etf:518880",
        "国债": "etf:511010",
        "货币": "etf:511880",
    },
    # 美股：标普500 / 20年期以上美债 / 黄金 / 短期国债
    "us": {"股票": "SPY", "长期国债": "TLT", "黄金": "GLD", "现金": "BIL"},
    # 美股经典 60/40 的简化两腿版（股票 + 长债）
    "us_6040": {"股票": "SPY", "长期国债": "TLT"},
    # FRED 宏观三腿：官方统计序列，不含黄金（FRED 黄金序列已下架，不造假补齐）
    "fred_macro": {
        "SP500（股价指数）": "SP500",
        "DGS10（10年期国债收益率）": "DGS10",
        "DTB3（3个月国库券收益率）": "DTB3",
    },
    # 纳斯达克综合指数，FRED 官方序列自 1971-02-05 起（= 指数发布日）。
    # 注意：513100 是 2013 年才上市的 ETF，想要 1971 年起的历史必须用指数本身。
    "nasdaq": {"纳斯达克综合": "NASDAQCOM"},
    "nasdaq_100": {"纳斯达克100": "NASDAQ100"},
}

#: 数据源的机构出处与口径，供 UI 展示；不能当行情数字用，只是来源标注。
SOURCE_META: dict[str, dict[str, str]] = {
    "classic": {
        "label": "全球长历史（学术一手）",
        "org": "Shiller / LBMA / Kenneth French",
        "detail": "S&P 500 真实总回报×CPI、美国长期国债总回报、LBMA 金价、1 个月国库券 RF；月频总回报口径，1926-07 起，数据末端 2023-08。",
        "tier": "一手",
    },
    "fred": {
        "label": "FRED 宏观序列（官方一手）",
        "org": "美国圣路易斯联邦储备银行",
        "detail": "SP500 股价指数 / DGS10 十年期国债收益率 / DTB3 三月期国库券收益率；价格口径非总回报，FRED 黄金序列已下架，故仅三腿。",
        "tier": "一手",
    },
    "akshare": {
        "label": "A 股行情（第三方聚合）",
        "org": "东方财富",
        "detail": "场内 ETF 前复权价、场外基金累计净值、货币基金万份收益还原；需安装 akshare，可能被限流，缓存优先。",
        "tier": "第三方",
    },
    "sina": {
        "label": "A 股 ETF（第三方备选）",
        "org": "新浪财经",
        "detail": "仅 A 股 ETF 未复权收盘价，东财限流时的备选；需安装 akshare。注意：未复权价在 ETF 分红除息日会产生假跌，收益率与最大回撤会被扭曲，结果仅供参考；需要复权口径请用 akshare 源。",
        "tier": "第三方",
    },
    "yfinance": {
        "label": "美股 ETF（第三方聚合）",
        "org": "Yahoo Finance",
        "detail": "SPY / TLT / GLD / BIL 等美股 ETF；需安装 yfinance，可能触发限流。",
        "tier": "第三方",
    },
    "auto": {
        "label": "自动择优",
        "org": "东财 → 新浪 → Yahoo",
        "detail": "按 akshare → sina → yfinance 顺序尝试，第一个成功即采用；适合不确定哪个源可用时。",
        "tier": "聚合",
    },
}

_REBALANCE_MODES = ("none", "annual", "quarterly", "monthly", "band")

#: 全球经典指数长历史（``source="classic"``）的资产名。
#: 数据由 long_history.py 提供：S&P 500 名义总回报 / 美国长期国债 / LBMA 金价 /
#: 1 个月短期国库券，月频总回报口径，最早 1926-07（更早为三资产变体）。
CLASSIC_ASSETS = ("股票", "长期国债", "黄金", "现金")


# --------------------------------------------------------------------------- #
# 小工具：让中文表格对齐（东亚宽字符按 2 个字符宽度计算）
# --------------------------------------------------------------------------- #
def _dwidth(text: Any) -> int:
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in str(text))


def _pad(text: Any, width: int, align: str = "left") -> str:
    text = str(text)
    gap = max(0, width - _dwidth(text))
    if align == "right":
        return " " * gap + text
    if align == "center":
        left = gap // 2
        return " " * left + text + " " * (gap - left)
    return text + " " * gap


def _pct(x: Any, digits: int = 2) -> str:
    try:
        if x is None or not np.isfinite(float(x)):
            return "n/a"
    except (TypeError, ValueError):
        return "n/a"
    return f"{float(x) * 100:+.{digits}f}%"


def _plain_pct(x: Any, digits: int = 2) -> str:
    try:
        if x is None or not np.isfinite(float(x)):
            return "n/a"
    except (TypeError, ValueError):
        return "n/a"
    return f"{float(x) * 100:.{digits}f}%"


def _money(x: Any) -> str:
    try:
        if x is None or not np.isfinite(float(x)):
            return "n/a"
        return f"{float(x):,.2f}"
    except (TypeError, ValueError):
        return "n/a"


# --------------------------------------------------------------------------- #
# 结果对象
# --------------------------------------------------------------------------- #
@dataclass
class BacktestResult:
    """回测结果。

    主要属性
    --------
    values          : 每日组合净值（元），索引为日期
    weights         : 每日各资产实际权重（调仓后）
    contributions   : 各资产对总收益的贡献（元，按市值变动口径，未扣调仓成本）
    asset_returns   : 各资产在整个区间的自身涨幅
    metrics         : 指标字典（total_return / cagr / sharpe / max_drawdown ...）
    yearly_returns  : 分年度收益率
    rebalances      : 调仓记录（日期 / 换手率 / 成本）
    """

    initial_capital: float
    target_weights: pd.Series
    values: pd.Series
    weights: pd.DataFrame
    contributions: pd.Series
    asset_returns: pd.Series
    metrics: dict[str, Any]
    yearly_returns: pd.Series
    rebalances: pd.DataFrame
    notes: list[str] = field(default_factory=list)
    requested_start: pd.Timestamp | None = None
    requested_end: pd.Timestamp | None = None

    # ---- 常用指标的快捷访问 ------------------------------------------------
    @property
    def total_return(self) -> float:
        """累计收益率。"""
        return self.metrics["total_return"]

    @property
    def cagr(self) -> float:
        """年化收益率（几何平均）。"""
        return self.metrics["cagr"]

    @property
    def max_drawdown(self) -> float:
        """最大回撤（负数）。"""
        return self.metrics["max_drawdown"]

    @property
    def final_value(self) -> float:
        """期末资产总值。"""
        return self.metrics["final_value"]

    # ---- 导出 --------------------------------------------------------------
    def to_dict(self) -> dict[str, Any]:
        idx = self.values.index
        return {
            "开始": str(idx[0].date()),
            "结束": str(idx[-1].date()),
            "期初资金": self.initial_capital,
            "期末资产": self.final_value,
            "metrics": dict(self.metrics),
            "目标权重": {str(k): float(v) for k, v in self.target_weights.items()},
            "资产期间收益": {str(k): float(v) for k, v in self.asset_returns.items()},
            "资产收益贡献": {str(k): float(v) for k, v in self.contributions.items()},
            "年度收益": {str(k): float(v) for k, v in self.yearly_returns.items()},
            "调仓次数": int(len(self.rebalances)),
        }

    # ---- 文本报告 ----------------------------------------------------------
    def _rebalance_text(self) -> str:
        n = self.metrics["n_rebalances"]
        if not n:
            return "0 次"
        counts = self.rebalances["原因"].value_counts()
        detail = "、".join(f"{k} {v}" for k, v in counts.items())
        return f"{n} 次（{detail}）"

    def summary(self) -> str:
        m = self.metrics
        idx = self.values.index
        lines: list[str] = []
        lines.append("=" * 64)
        lines.append("永久投资组合（Permanent Portfolio）回测报告")
        lines.append("=" * 64)

        rows = [
            ("回测区间", f"{idx[0].date()} → {idx[-1].date()}（{m['years']:.2f} 年）"),
        ]
        if (self.requested_start is not None
                and self.requested_start + pd.Timedelta(days=7) < idx[0]):
            rows.append(
                ("请求区间", f"{self.requested_start.date()} → "
                            f"{(self.requested_end or idx[-1]).date()}"
                            f"（数据起点更晚，已顺延，原因见末尾提示）")
            )
        rows += [
            ("期初资金", f"{_money(self.initial_capital)} 元"),
            ("期末资产", f"{_money(m['final_value'])} 元"),
            ("累计盈利", f"{_money(m['final_value'] - self.initial_capital)} 元"),
            ("总收益率", _pct(m["total_return"])),
            ("年化收益率", _pct(m["cagr"])),
            ("年化波动率", _plain_pct(m["ann_vol"])),
            ("夏普比率", f"{m['sharpe']:.2f}（无风险利率 {m['risk_free'] * 100:.2f}%）"),
            ("最大回撤", f"{m['max_drawdown'] * 100:.2f}%"
                         f"（{m['max_dd_start']} → {m['max_dd_end']}）"),
            ("卡玛比率", f"{m['calmar']:.2f}" if np.isfinite(m["calmar"]) else "n/a"),
            ("调仓规则", m.get("rebalance_rule", "n/a")),
            ("日胜率" if m["period_unit"] == "日" else f"{m['period_unit']}胜率",
             _plain_pct(m["win_rate"], 1)),
            ("最佳 / 最差单" + m["period_unit"],
             f"{_pct(m['best_day'])} / {_pct(m['worst_day'])}"),
            ("调仓次数", self._rebalance_text()),
            ("累计交易成本", f"{_money(m['total_cost'])} 元"
                             f"（占期初资金 {_plain_pct(m['cost_ratio'])}）"),
        ]
        for label, value in rows:
            lines.append(f"{_pad(label, 16)}{value}")

        # 各资产表现
        lines.append("-" * 64)
        lines.append("各资产表现")
        header = f"  {_pad('资产', 12)}{_pad('目标权重', 10, 'right')}{_pad('期末权重', 10, 'right')}" \
                 f"{_pad('期间涨幅', 12, 'right')}{_pad('收益贡献', 12, 'right')}"
        lines.append(header)
        last_w = self.weights.iloc[-1]
        contrib = self.contributions
        total_contrib = float(contrib.sum()) or 1.0
        for name in self.target_weights.index:
            end_w = last_w.get(name, np.nan)
            share = float(contrib.get(name, 0.0)) / total_contrib * 100
            lines.append(
                f"  {_pad(name, 12)}"
                f"{_pad(_plain_pct(self.target_weights[name], 1), 10, 'right')}"
                f"{_pad(_plain_pct(end_w, 1), 10, 'right')}"
                f"{_pad(_pct(self.asset_returns.get(name)), 12, 'right')}"
                f"{_pad(f'{share:.1f}%', 12, 'right')}"
            )

        # 年度收益
        if len(self.yearly_returns):
            lines.append("-" * 64)
            lines.append("年度收益")
            items = [f"{y} {_pct(v)}" for y, v in self.yearly_returns.items()]
            for i in range(0, len(items), 5):
                lines.append("  " + "   ".join(items[i:i + 5]))

        if self.notes:
            lines.append("-" * 64)
            lines.append("提示")
            for note in self.notes:
                lines.append(f"  * {note}")

        lines.append("=" * 64)
        return "\n".join(lines)


# --------------------------------------------------------------------------- #
# 数据准备
# --------------------------------------------------------------------------- #
def _to_timestamp(value: Any) -> pd.Timestamp:
    """把日期入参转成 tz-naive Timestamp；空值/NaT 给出明确错误而不是底层 AttributeError。"""
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ValueError("日期不能为空")
    ts = pd.Timestamp(value)
    if pd.isna(ts):
        raise ValueError(f"无法识别的日期：{value!r}")
    return ts.tz_localize(None) if ts.tzinfo is not None else ts


def _normalize_weights(weights: Mapping[str, float] | None, names: Sequence[str]) -> pd.Series:
    """权重归一化；不给权重时按组合里的资产**等权**（永久组合的默认 25%×4）。"""
    if weights is None:
        names = list(names)
        if not names:
            raise ValueError("无法确定资产列表，请显式传入 weights")
        weights = {name: 1.0 / len(names) for name in names}
    w = pd.Series(dict(weights), dtype=float)
    if (w < 0).any():
        raise ValueError("权重不能为负数")
    total = float(w.sum())
    if not np.isclose(total, 1.0, atol=1e-6):
        raise ValueError(f"权重之和必须为 1（当前 {total:.6f}）")
    return w / total


def _prepare_prices(
    prices: pd.DataFrame,
    start: pd.Timestamp,
    end: pd.Timestamp,
    min_obs: int = 2,
    known_starts: Mapping[str, Any] | None = None,
) -> tuple[pd.DataFrame, list[str]]:
    """清洗并截取价格数据：处理时区、重复日期、缺失值、资产起始日不一致等。"""
    notes: list[str] = []
    df = prices.copy()

    if df.columns.duplicated().any():
        raise ValueError("价格数据中存在重复列名，请先重命名")
    if df.empty:
        raise ValueError("价格数据为空")

    if not isinstance(df.index, pd.DatetimeIndex):
        try:
            df.index = pd.to_datetime(df.index)
        except Exception as exc:  # pragma: no cover - 仅防御
            raise ValueError("价格数据的索引无法转换为日期") from exc
    if df.index.tz is not None:
        df.index = df.index.tz_localize(None)
    df.index = df.index.normalize()

    df = df[~df.index.duplicated(keep="last")].sort_index()
    df = df.apply(pd.to_numeric, errors="coerce")

    # 各资产真实的"首个数据日"：缓存路径由调用方传入完整历史的起点，
    # 自己传 prices 时就用这张表本身推断（必须在按区间截取之前算）
    if known_starts:
        first_valid = pd.Series(
            {name: pd.Timestamp(day) for name, day in known_starts.items() if name in df.columns}
        )
    else:
        first_valid = df.apply(lambda s: s.first_valid_index()).dropna()

    df = df.loc[start:end]
    df = df.dropna(axis=1, how="all")
    if df.empty:
        raise ValueError(
            f"在 {start.date()} ~ {end.date()} 区间内没有任何价格数据，请检查日期或数据源"
        )

    # 前瞻填充：停牌/非交易日沿用最近一次有效价格。
    # 注意：这只应覆盖个别缺失日。末端整体停更的问题由 max_stale_days
    # 和报告里的「行情最新到 …」提示负责，不能在这里按资产截断——
    # 不同标的披露节奏本就不同（ETF 当日、场外基金 T+1、货币基金 T+2），
    # 强行截到各自最早末端会把正常的数据节奏误判成异常。
    df = df.ffill()

    # 各资产起始日可能不同（例如 ETF 上市较晚），统一到共同起点
    common_start = first_valid.max() if len(first_valid) else df.index[0]
    if common_start > start + pd.Timedelta(days=7):
        late = first_valid[first_valid > start + pd.Timedelta(days=7)].sort_values()
        detail = "、".join(f"{name}（{day.date()} 起）" for name, day in late.items())
        notes.append(
            f"你请求的起点 {start.date()} 早于这些资产的首个数据日：{detail}；"
            f"实际回测从 {common_start.date()} 开始"
        )
        df = df.loc[common_start:]
    elif common_start > df.index[0]:
        df = df.loc[common_start:]

    if df.isna().any().any():
        notes.append("个别资产在区间内缺少数据，已用最近有效值填平")
        df = df.ffill().bfill()

    if (df.to_numpy() <= 0).any():
        raise ValueError("价格数据中存在 0 或负值，无法计算收益率")

    if len(df) < min_obs:
        raise ValueError(f"清洗后有效数据不足 {min_obs} 条，无法回测")
    return df, notes


# --------------------------------------------------------------------------- #
# 数据源适配器
# --------------------------------------------------------------------------- #
DEFAULT_CACHE_DIR = ".pp_cache"
_FETCH_START = pd.Timestamp("2005-01-01")  # 首次抓取从更早开始，之后任意子区间都能命中缓存

#: 缓存末端允许滞后于「请求结束日」的最大天数。
DEFAULT_MAX_STALE_DAYS = 30


def _pick_columns(df: pd.DataFrame, symbol: str) -> tuple[str, str]:
    """从行情表里找出日期列和收盘价列（兼容东财/新浪的不同列名）。"""
    date_col = next(
        (c for c in df.columns if "日期" in str(c) or str(c).lower() in ("date", "时间")), None
    )
    close_col = next(
        (c for c in df.columns
         if str(c) == "收盘" or str(c).lower() in ("close", "adj close", "adj_close")),
        None,
    )
    if date_col is None or close_col is None:
        raise RuntimeError(f"{symbol} 返回的数据列不符合预期：{list(df.columns)}")
    return date_col, close_col


def _to_series(df: pd.DataFrame, symbol: str) -> pd.Series:
    date_col, close_col = _pick_columns(df, symbol)
    s = pd.Series(
        pd.to_numeric(df[close_col], errors="coerce").to_numpy(),
        index=pd.to_datetime(df[date_col]),
        name=symbol,
    )
    return s.dropna().sort_index()


def _undo_sina_splits(s: pd.Series, symbol: str, threshold: float = 0.40
                      ) -> tuple[pd.Series, list[str]]:
    """还原新浪未复权价里的份额拆分/折算跳空。

    新浪 ETF 接口给的是未复权收盘价，ETF 做份额拆分（如 1 拆 5）时价格会
    腰斩，但持有人份额同步增加，市值并没有跌——这是口径跳空，不是行情。

    判定必须同时满足三个条件，宁可漏修也绝不误修：
      1. 单日跌幅 > threshold（默认 40%，远高于任何 A 股 ETF 的 20% 涨跌停，
         因此真实跌停不会被误判）；
      2. 跳空比例接近规整的拆分比（1.5/2/2.5/3/4/5/10 等，容差 8%）；
      3. 跳空后次日价格紧贴跳空当日（±3%），符合拆分后价格立即稳定的特征；
         真实暴跌后通常继续大幅波动。

    只有三条全中才按比例还原；否则保留原始价格并在 notes 里给出警告，
    绝不把真实亏损抹掉。这是历史教训：早期版本只用 20% 跌幅阈值，
    把 -30% 的真实暴跌和创业板的 -20% 跌停都当成拆分抹平了。
    """
    if s is None or len(s) < 3:
        return s, []
    rets = s.pct_change()
    bad = rets[rets < -threshold]
    if bad.empty:
        return s, []

    out = s.astype(float).copy()
    notes: list[str] = []
    cum = 1.0
    common_ratios = (1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0)
    for date, ret in bad.items():
        pos = out.index.get_loc(date)
        if pos == 0:
            continue
        ratio = float(out.iloc[pos - 1] / out.iloc[pos])
        if not np.isfinite(ratio) or ratio <= 1.05:
            continue

        near = min(common_ratios, key=lambda r: abs(r - ratio))
        ratio_ok = abs(ratio - near) / near <= 0.08
        next_ok = False
        if pos + 1 < len(out):
            nxt = float(out.iloc[pos + 1])
            cur = float(out.iloc[pos])
            next_ok = cur > 0 and abs(nxt / cur - 1) <= 0.03

        if not (ratio_ok and next_ok):
            notes.append(
                f"「{symbol}」{date.date()} 单日 {ret * 100:.1f}%，跌幅异常但未满足"
                "拆分判定条件（比例不规整或次日价格未企稳），按真实行情保留，"
                "请自行核对是否有拆分/折算公告"
            )
            continue

        out.iloc[pos:] *= ratio
        cum *= ratio
        notes.append(
            f"「{symbol}」{date.date()} 单日 {ret * 100:.1f}%，比例 1:{ratio:.2f}"
            f"（接近 1:{near:g}）且次日企稳，判定为份额拆分/折算，已还原为连续净值；"
            "具体拆分公告请以基金管理人披露为准"
        )
    if cum != 1.0:
        notes.append(
            f"「{symbol}」累计还原 {sum('判定为份额拆分' in n for n in notes)} 次口径跳空，"
            f"总缩放系数 {cum:.3f}"
        )
    return out, notes


def _akshare_one(symbol: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.Series:
    """用 akshare 抓取单只 ETF 的复权收盘价（单次请求，失败时如实抛出原因）。"""
    try:
        import akshare as ak  # 延迟导入，未安装时不影响其它功能
    except ImportError as exc:
        raise RuntimeError("未安装 akshare，请先执行 pip install akshare") from exc

    fn = getattr(ak, "fund_etf_hist_em", None) or getattr(ak, "fund_etf_hist", None)
    if fn is None:
        raise RuntimeError("当前 akshare 版本缺少 fund_etf_hist_em 接口，请升级：pip install -U akshare")

    s8, e8 = start.strftime("%Y%m%d"), end.strftime("%Y%m%d")
    try:
        df = fn(symbol=symbol, period="daily", start_date=s8, end_date=e8, adjust="qfq")
    except TypeError:  # 老版本没有 adjust 参数
        try:
            df = fn(symbol=symbol, period="daily", start_date=s8, end_date=e8)
        except Exception as exc:
            raise RuntimeError(f"akshare 获取 {symbol} 失败：{exc}") from exc
    except Exception as exc:
        raise RuntimeError(f"akshare 获取 {symbol} 失败：{exc}") from exc

    if df is None or not len(df):
        raise RuntimeError(f"akshare 返回了 {symbol} 的空数据（代码是否正确 / 区间是否早于上市日？）")
    return _to_series(df, symbol)


def _sina_symbol(code: str) -> str:
    """把 6 位代码转成新浪需要的 sh/sz 前缀形式。"""
    code = str(code).strip().lower()
    if code.startswith(("sh", "sz")):
        return code
    if not code.isdigit() or len(code) != 6:
        raise RuntimeError(f"新浪源只支持 6 位 A 股代码：{code!r}")
    return ("sh" if code[0] in "56" else "sz") + code


def _sina_one(symbol: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.Series:
    """用新浪财经抓取 ETF 日线（东财限流时的备选源；为**未复权**收盘价）。"""
    try:
        import akshare as ak
    except ImportError as exc:
        raise RuntimeError("新浪源同样基于 akshare，请先执行 pip install akshare") from exc

    fn = getattr(ak, "fund_etf_hist_sina", None)
    if fn is None:
        raise RuntimeError("当前 akshare 版本缺少 fund_etf_hist_sina 接口，请升级：pip install -U akshare")
    try:
        df = fn(symbol=_sina_symbol(symbol))
    except Exception as exc:
        raise RuntimeError(f"新浪源获取 {symbol} 失败：{exc}") from exc

    if df is None or not len(df):
        raise RuntimeError(f"新浪源返回了 {symbol} 的空数据")
    s = _to_series(df, symbol)
    return s.loc[start:end]


def _curl_bytes(url: str, timeout: int = 30) -> bytes:
    """用 curl 取 HTTP 内容。

    某些 Windows 环境下 urllib 走系统代理会挂起（CONNECT 超时），而 curl 正常。
    curl 不可用时回退 urllib。只用于 FRED 公开 CSV，不涉及认证信息。
    """
    import shutil
    import subprocess

    if shutil.which("curl"):
        proc = subprocess.run(
            ["curl", "-sS", "-L", "--max-time", str(timeout), url],
            capture_output=True, timeout=timeout + 8,
        )
        if proc.returncode == 0 and proc.stdout and len(proc.stdout) > 100:
            return proc.stdout
        raise RuntimeError(f"curl 取数失败：{(proc.stderr or b'').decode('utf-8', 'replace')[:120]}")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _fred_one(series_id: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.Series:
    """从 FRED 拉一条公开序列，收益率列按日复利转成净值。

    FRED 提供的是观测值本身：SP500 是指数点位，DGS10 / DTB3 是年化收益率（%）。
    回测需要可复利的净值，因此收益率序列按 (1 + rate/100/252) 逐日复利；
    指数序列直接用点位。两者都**不是总回报口径**，报告 notes 会标注。
    """
    series_id = str(series_id).strip()
    if not series_id or not re.fullmatch(r"[A-Za-z0-9_]+", series_id):
        raise RuntimeError(f"FRED series id 不合法：{series_id!r}")
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}"
    raw = _curl_bytes(url)
    text = raw.decode("utf-8-sig", errors="replace")
    if "<html" in text[:400].lower() or "observation_date" not in text:
        raise RuntimeError(
            f"FRED {series_id} 没有返回 CSV（该序列可能已下架或被拦截）：{text[:80]!r}"
        )
    frame = pd.read_csv(io.StringIO(text))
    date_col, value_col = frame.columns[0], frame.columns[1]
    s = pd.Series(
        pd.to_numeric(frame[value_col], errors="coerce").to_numpy(),
        index=pd.DatetimeIndex(pd.to_datetime(frame[date_col])),
        name=series_id,
    ).dropna().sort_index()
    s = s[~s.index.duplicated(keep="last")]
    if s.empty:
        raise RuntimeError(f"FRED {series_id} 序列为空")
    # FRED 收益率序列（年化 %）→ 按日复利转成净值；指数点位原样保留
    if series_id in _FRED_RATE_SERIES:
        returns = s / 100.0 / 252.0
        s = (1.0 + returns).cumprod() * 100.0
    return s.loc[start:end]


_FRED_RATE_SERIES = {"DGS10", "DTB3", "DGS1", "DGS3MO", "FEDFUNDS"}


def _load_fred(start: pd.Timestamp, end: pd.Timestamp, *, symbols: Mapping[str, str] | None = None,
               preset: str | None = None, use_cache: bool = True, cache_dir: str = DEFAULT_CACHE_DIR,
               offline: bool = False, refresh: bool = False,
               max_stale_days: int = DEFAULT_MAX_STALE_DAYS) -> pd.DataFrame:
    """FRED 数据源：官方宏观序列，缓存优先，失败回退。"""
    code_map = dict(symbols) if symbols else dict(PRESETS[preset or "fred_macro"])
    if any(not isinstance(v, str) for v in code_map.values()):
        raise ValueError("FRED 源的标的必须是单个 series id 字符串，不支持列表")

    cached: dict[str, pd.Series | None] = {}
    loaded: dict[str, pd.Series] = {}
    for sid in code_map.values():
        cached[sid] = _read_cache_any(_cache_file(cache_dir, "fred", sid)) if use_cache else None

    errors: list[str] = []
    stale: list[str] = []
    for sid in code_map.values():
        old = cached[sid]
        if old is not None and not refresh and _cache_is_fresh(old, end, max_stale_days):
            loaded[sid] = old
            continue
        if offline:
            if old is not None:
                loaded[sid] = old
                stale.append(f"{sid}（截至 {old.index.max().date()}）")
            else:
                errors.append(f"{sid}: 离线模式且无本地缓存")
            continue
        fetch_start = start if old is None else max(start, old.index.max() - pd.Timedelta(days=7))
        try:
            fresh = _fred_one(sid, fetch_start, end)
            merged = _merge_series(old, fresh)
            loaded[sid] = merged
            if use_cache:
                _write_cache(_cache_file(cache_dir, "fred", sid), merged)
        except Exception as exc:
            errors.append(f"{sid}: {exc}")
            if old is not None:
                loaded[sid] = old
                stale.append(f"{sid}（截至 {old.index.max().date()}）")

    absent = [sid for sid in code_map.values() if sid not in loaded]
    if absent:
        raise RuntimeError(
            f"FRED 以下序列取不到：{'、'.join(absent)}。{'；'.join(errors[:4])}"
        )

    frame = pd.DataFrame({name: loaded[sid].loc[start:end] for name, sid in code_map.items()}).sort_index()
    frame = frame.dropna(how="all")
    notes = [
        "数据来源：FRED（美国圣路易斯联邦储备银行）公开序列，官方一手统计。",
        "口径提醒：SP500 / NASDAQCOM / NASDAQ100 为股价指数点位，DGS10 / DTB3 为年化收益率"
        "按日复利折算的净值；均非总回报口径，不含股息再投资，不可与 classic 的总回报口径直接比较收益高低。",
        "纳斯达克综合指数（NASDAQCOM）自 1971-02-05 起，纳斯达克100（NASDAQ100）自 1986-01-02 起；"
        "ETF 513100 是 2013 年才上市的基金，不是指数本身，历史长度不同。",
        "FRED 黄金序列（GOLDAMGBD228NLBM）已下架，本源不提供黄金腿，未用任何数据补齐。",
    ]
    if offline:
        notes.append("离线模式：仅使用本地缓存，未发起网络请求")
    if stale:
        notes.append("以下序列已回退到本地缓存：" + "、".join(stale) + "；联网后加 refresh=True 更新")
    frame.attrs["notes"] = notes
    return frame


_SPEC_KINDS = ("etf", "fund", "mmf")


def _parse_spec(spec: str) -> tuple[str, str]:
    """解析标的写法：``etf:510300`` / ``fund:003376`` / ``mmf:000198``，不带前缀默认按 ETF。"""
    text = str(spec).strip()
    if ":" in text:
        kind, code = text.split(":", 1)
        kind, code = kind.strip().lower(), code.strip()
        if kind not in _SPEC_KINDS:
            raise ValueError(
                f"未知标的类型 {kind!r}，只支持 etf / fund / mmf，例如 fund:003376"
            )
        return kind, code
    return "etf", text


def _parse_specs(value: Any) -> list[tuple[str, str]]:
    """一个资产可以给单个标的，也可以给**按优先级排列的列表**（前面的优先）。

    列表的含义是「前一个没有数据的时段，用后一个的收益补足」，例如::

        {"7-10年国开债": ["fund:003376", "etf:511010"]}

    003376 从 2016-09 才有净值，更早的年份就用国债 ETF 511010 的收益接上，
    这样想回测到 2015 年就不会被单只基金的成立日卡住。
    """
    if isinstance(value, str):
        return [_parse_spec(value)]
    if isinstance(value, (list, tuple)):
        if not value:
            raise ValueError("标的列表不能为空")
        return [_parse_spec(str(v)) for v in value]
    raise TypeError(f"标的必须是字符串或字符串列表，收到 {type(value).__name__}")


def _stitch(series_list: Sequence[pd.Series]) -> pd.Series:
    """把多个序列按收益率链接成一条曲线（前面的优先，缺数据的时段用后面的补）。

    只链接**收益率**、不拼接价格水平，所以切换标的当天不会出现假的跳空。
    """
    series_list = [s for s in series_list if s is not None and len(s)]
    if not series_list:
        raise RuntimeError("没有任何可用的行情数据")
    if len(series_list) == 1:
        return series_list[0]

    frame = pd.concat(series_list, axis=1, sort=True)
    values = frame.to_numpy(dtype=float)
    rets = np.full_like(values, np.nan)
    rets[1:] = values[1:] / values[:-1] - 1.0
    # bfill 保留列顺序：前面的标的能用就用，缺数据的时段才退到后面的标的
    picked = pd.DataFrame(rets, index=frame.index).bfill(axis=1).iloc[:, 0].fillna(0.0)
    return (1.0 + picked).cumprod() * 100.0


def _fund_nav_one(code: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.Series:
    """场外基金累计净值（债券指数基金这类只有场外份额的标的走这条）。"""
    try:
        import akshare as ak
    except ImportError as exc:
        raise RuntimeError("未安装 akshare，请先执行 pip install akshare") from exc

    fn = getattr(ak, "fund_open_fund_info_em", None)
    if fn is None:
        raise RuntimeError("当前 akshare 版本缺少 fund_open_fund_info_em，请升级 akshare")
    try:
        df = fn(symbol=code, indicator="累计净值走势")
    except Exception as exc:
        raise RuntimeError(f"获取基金 {code} 累计净值失败：{exc}") from exc
    if df is None or not len(df):
        raise RuntimeError(f"基金 {code} 没有净值数据（代码是否正确？）")

    date_col = next((c for c in df.columns if "日期" in str(c)), df.columns[0])
    value_col = next(
        (c for c in df.columns if "累计净值" in str(c) or "单位净值" in str(c)),
        df.columns[-1],
    )
    s = pd.Series(
        pd.to_numeric(df[value_col], errors="coerce").to_numpy(),
        index=pd.to_datetime(df[date_col]),
    )
    return s.dropna().sort_index()


def _mmf_one(code: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.Series:
    """货币基金：把「每万份收益」逐日复利折算成累计净值（余额宝就是货币基金）。

    货币基金的净值恒为 1.0000，收益只体现为每日万份收益，直接用价格回测等于假设
    现金不赚钱。这里按 ``nav_t = nav_{t-1} * (1 + 万份收益 / 10000)`` 还原真实回报。
    """
    try:
        import akshare as ak
    except ImportError as exc:
        raise RuntimeError("未安装 akshare，请先执行 pip install akshare") from exc

    fn = getattr(ak, "fund_money_fund_info_em", None)
    if fn is None:
        raise RuntimeError("当前 akshare 版本缺少 fund_money_fund_info_em，请升级 akshare")
    try:
        # akshare 该接口内部按年翻页会打 tqdm 进度条，首次抓取约 30 秒，这里静音掉
        with contextlib.redirect_stderr(io.StringIO()):
            df = fn(symbol=code)
    except Exception as exc:
        raise RuntimeError(f"获取货币基金 {code} 收益失败：{exc}") from exc
    if df is None or not len(df):
        raise RuntimeError(f"货币基金 {code} 没有数据（代码是否正确？）")

    date_col = next((c for c in df.columns if "日期" in str(c)), df.columns[0])
    ret_col = next((c for c in df.columns if "万份收益" in str(c)), None)
    if ret_col is None:
        raise RuntimeError(f"货币基金 {code} 返回的列不符合预期：{list(df.columns)}")

    daily = pd.Series(
        pd.to_numeric(df[ret_col], errors="coerce").to_numpy(),
        index=pd.to_datetime(df[date_col]),
    ).dropna().sort_index()
    if daily.empty:
        raise RuntimeError(f"货币基金 {code} 的「每万份收益」全为空")

    nav = 100.0 * (1.0 + daily / 10000.0).cumprod()
    return (nav / nav.iloc[0] * 100.0).loc[start:end]


def _yfinance_many(code_map: Mapping[str, str], start: pd.Timestamp, end: pd.Timestamp) -> pd.DataFrame:
    """用 yfinance 一次性批量抓取（多标的合并成 1~2 个请求，避免被限流）。"""
    try:
        import yfinance as yf  # 延迟导入
    except ImportError as exc:
        raise RuntimeError("未安装 yfinance，请先执行 pip install yfinance") from exc

    tickers = list(code_map.values())
    try:
        raw = yf.download(
            tickers,
            start=start.strftime("%Y-%m-%d"),
            end=(end + pd.Timedelta(days=1)).strftime("%Y-%m-%d"),
            auto_adjust=True,
            progress=False,
            threads=False,
        )
    except Exception as exc:
        raise RuntimeError(f"yfinance 下载失败：{exc}") from exc

    if raw is None or raw.empty:
        raise RuntimeError(
            "yfinance 返回空数据。常见原因：Yahoo 对当前出口 IP 限流"
            "（报错里若出现 YFRateLimitError），请稍后重试或换用其它数据源。"
        )

    if isinstance(raw.columns, pd.MultiIndex):
        level0 = raw.columns.get_level_values(0)
        if "Close" not in level0:
            raise RuntimeError(f"yfinance 返回的列不符合预期：{list(raw.columns)[:6]}")
        closes = raw["Close"]
    else:
        closes = raw["Close"] if "Close" in raw.columns else raw.iloc[:, :1]
    if isinstance(closes, pd.Series):
        closes = closes.to_frame()

    inv = {code: name for name, code in code_map.items()}
    out = {}
    for ticker in closes.columns:
        name = inv.get(str(ticker))
        if name is None:
            continue
        s = pd.to_numeric(closes[ticker], errors="coerce").dropna()
        if len(s):
            out[name] = s
    if not out:
        raise RuntimeError("yfinance 未取到任何有效收盘价，请检查代码是否正确")
    return pd.DataFrame(out).sort_index()


# ---- 本地缓存（避免重复请求把数据源打成限流） ---------------------------- #
#: 出现这些字样/异常时，判定为「数据源限流或不通」，立刻停止后续同接口请求。
#: 东财被限流后继续重试只会延长封禁时间，这一点在它的报错里也写得很清楚。
_RATE_LIMIT_MARKERS = (
    "限流", "RemoteDisconnected", "Connection aborted", "连接", "Max retries",
    "超时", "timed out", "Too Many Requests", "429", "Read timed out",
)


def _cache_file(cache_dir: str, source: str, symbol: str) -> Path:
    safe = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in symbol)
    return Path(cache_dir) / f"{source}_{safe}.csv"


def _read_cache_any(path: Path) -> pd.Series | None:
    """读取缓存里的**全历史**，不判断新鲜度（离线兜底和增量更新都要用）。"""
    if not path.exists():
        return None
    try:
        s = pd.read_csv(path, index_col=0, parse_dates=True).iloc[:, 0]
    except Exception:
        return None
    s = pd.to_numeric(s, errors="coerce").dropna()
    if s.empty:
        return None
    idx = pd.DatetimeIndex(s.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    s.index = idx.normalize()
    return s[~s.index.duplicated(keep="last")].sort_index()


def _cache_is_fresh(s: pd.Series | None, end: pd.Timestamp, max_stale_days: int) -> bool:
    """缓存是否覆盖了请求终点附近。

    判定基准是「缓存末端 vs 请求的结束日」而不是文件修改时间——前者才代表
    数据本身够不够用。请求历史区间时，一份更新到今天的全历史缓存当然算命中。
    """
    if s is None or s.empty:
        return False
    return s.index.max() >= end - pd.Timedelta(days=int(max_stale_days))


def _read_cache(path: Path, start: pd.Timestamp, end: pd.Timestamp,
                max_stale_days: int = DEFAULT_MAX_STALE_DAYS) -> pd.Series | None:
    """缓存足够新就返回全历史，过旧或缺失返回 None（保留原有的对外接口）。"""
    s = _read_cache_any(path)
    return s if _cache_is_fresh(s, end, max_stale_days) else None


def _merge_series(old: pd.Series | None, new: pd.Series | None) -> pd.Series:
    """把增量抓到的新数据接到本地全历史上，重叠日以新数据为准。

    前复权价格会随分红/份额变化整体改变基准，直接拼接会在接缝处出现假跳空。
    因此先用「最后一个重叠交易日」把新段落等比缩放到旧缓存的基准上再合并。
    """
    if old is None or old.empty:
        if new is None or new.empty:
            raise RuntimeError("没有可用的行情数据")
        return new
    if new is None or new.empty:
        return old
    common = old.index.intersection(new.index)
    if len(common):
        ref = common.max()
        base_old, base_new = float(old.loc[ref]), float(new.loc[ref])
        if (np.isfinite(base_old) and np.isfinite(base_new)
                and base_old > 0 and base_new > 0):
            new = new * (base_old / base_new)
    combined = pd.concat([old, new]).sort_index()
    return combined[~combined.index.duplicated(keep="last")]


def _is_rate_limit(exc: BaseException) -> bool:
    text = f"{type(exc).__name__}: {exc}"
    return any(marker in text for marker in _RATE_LIMIT_MARKERS)


def _write_cache(path: Path, series: pd.Series) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        series.rename("close").to_csv(path, encoding="utf-8-sig")
    except OSError:
        pass  # 缓存写不进去不影响回测


def load_prices(
    source: str,
    start: Any,
    end: Any,
    *,
    preset: str | None = None,
    symbols: Mapping[str, str] | None = None,
    use_cache: bool = True,
    cache_dir: str = DEFAULT_CACHE_DIR,
    offline: bool = False,
    refresh: bool = False,
    max_stale_days: int = DEFAULT_MAX_STALE_DAYS,
) -> pd.DataFrame:
    """按指定数据源下载各资产的价格/净值，返回宽表（列=资产，行=日期）。

    ``symbols`` 的取值支持三种写法：``etf:510300``（场内行情）、``fund:003376``
    （场外基金累计净值）、``mmf:000198``（货币基金，按万份收益还原回报）。

    ``source="classic"`` 是另一条路径：交给 ``long_history.py`` 组装全球经典指数
    长历史（S&P 500 / 美国长期国债 / 黄金 / 短期国库券，月频总回报口径），
    此时忽略 ``preset`` / ``symbols``；起点早于 1926-07 时自动切三资产变体。

    取数分三级：缓存命中 → 增量联网刷新 → 刷新失败回退到本地缓存。
    只有「既没有缓存、联网也拿不到」才报错，避免行情站临时限流时，
    明明本地存着全历史数据却一条结果都跑不出来。
    """
    start_ts, end_ts = _to_timestamp(start), _to_timestamp(end)

    if source == "demo":
        return make_demo_prices(start_ts, end_ts)
    if source == "classic":
        # 延迟导入：long_history 顶层会 import 本模块，放在函数里才不会形成循环。
        # 它自己有一套「缓存优先 → 刷新失败回退」的长历史取数逻辑。
        from long_history import build_prices as _build_classic
        return _build_classic(start_ts, end_ts, mode="auto",
                              refresh=refresh, cache_dir=cache_dir)
    if source == "fred":
        return _load_fred(start_ts, end_ts, symbols=symbols, preset=preset,
                          use_cache=use_cache, cache_dir=cache_dir,
                          offline=offline, refresh=refresh,
                          max_stale_days=max_stale_days)
    if source not in ("akshare", "sina", "yfinance"):
        raise ValueError(
            f"未知数据源：{source!r}，可选 fred / akshare / sina / yfinance / classic"
        )

    code_map = dict(symbols) if symbols else dict(
        PRESETS[preset or ("us" if source == "yfinance" else "cn")]
    )
    specs = {name: _parse_specs(spec) for name, spec in code_map.items()}
    if source == "yfinance" and any(
        kind != "etf" for spec_list in specs.values() for kind, _ in spec_list
    ):
        raise ValueError("fund: / mmf: 这类场外标的只能用 A 股数据源，不能配 yfinance")

    def _tag(kind: str) -> str:
        # 场外基金固定走天天基金接口，与 etf 的 source 无关，缓存键也统一
        return f"{source}_{kind}" if kind == "etf" else f"emfund_{kind}"

    keys: list[tuple[str, str]] = []
    for spec_list in specs.values():
        for key in spec_list:
            if key not in keys:
                keys.append(key)

    # 1) 先读缓存（按标的去重）。够新就直接用；不够新也留着当兜底。
    cached: dict[tuple[str, str], pd.Series | None] = {}
    loaded: dict[tuple[str, str], pd.Series] = {}
    need_fetch: list[tuple[str, str]] = []
    for kind, code in keys:
        key = (kind, code)
        old = _read_cache_any(_cache_file(cache_dir, _tag(kind), code)) if use_cache else None
        cached[key] = old
        if old is not None and not refresh and _cache_is_fresh(old, end_ts, max_stale_days):
            loaded[key] = old
        else:
            need_fetch.append(key)

    fetch_errors: list[str] = []
    rate_limited = False

    # 2) 补抓。已有旧缓存时只抓「末端前一周至今」的增量，不再每次从 2005 年
    #    全量重抓；刷新也只发很小的请求，这是不再被行情站限流的关键。
    if need_fetch and not offline:
        def _fetch_one(kind: str, code: str, fetch_start: pd.Timestamp) -> pd.Series:
            if kind == "etf":
                fetch = _akshare_one if source == "akshare" else _sina_one
                return fetch(code, fetch_start, end_ts)
            if kind == "fund":
                return _fund_nav_one(code, fetch_start, end_ts)
            return _mmf_one(code, fetch_start, end_ts)

        # yfinance 走批量接口，一次请求拿全部标的
        yf_codes = [code for kind, code in need_fetch if kind == "etf"] \
            if source == "yfinance" else []
        if yf_codes:
            try:
                frame = _yfinance_many({code: code for code in yf_codes},
                                       min(start_ts, _FETCH_START), end_ts)
                for code in frame.columns:
                    key = ("etf", str(code))
                    merged = _merge_series(cached.get(key), frame[code])
                    loaded[key] = merged
                    if use_cache:
                        _write_cache(_cache_file(cache_dir, _tag("etf"), str(code)), merged)
            except Exception as exc:
                fetch_errors.append(f"yfinance: {exc}")
                rate_limited = rate_limited or _is_rate_limit(exc)
            need_fetch = [k for k in need_fetch if not (k[0] == "etf" and k[1] in yf_codes)]

        for kind, code in need_fetch:
            key = (kind, code)
            if rate_limited:
                # 已被限流就别继续撞墙：继续请求只会延长封禁时间
                fetch_errors.append(f"{kind}:{code}: 数据源已限流，跳过后续请求")
                continue
            old = cached.get(key)
            if old is not None:
                fetch_start = max(min(start_ts, _FETCH_START),
                                  old.index.max() - pd.Timedelta(days=7))
            else:
                fetch_start = min(start_ts, _FETCH_START) if use_cache else start_ts
            try:
                merged = _merge_series(old, _fetch_one(kind, code, fetch_start))
                loaded[key] = merged
                if use_cache:
                    _write_cache(_cache_file(cache_dir, _tag(kind), code), merged)
            except Exception as exc:
                fetch_errors.append(f"{kind}:{code}: {exc}")
                rate_limited = rate_limited or _is_rate_limit(exc)

    # 3) 刷新失败 / 限流 / 离线：统一回退到本地已有缓存，而不是让整个回测挂掉
    stale_used: list[str] = []
    for key, old in cached.items():
        if key not in loaded and old is not None:
            loaded[key] = old
            stale_used.append(f"{key[0]}:{key[1]}（截至 {old.index.max().date()}）")

    absent = [f"{kind}:{code}" for kind, code in keys if (kind, code) not in loaded]
    if absent:
        detail = "\n  ".join(fetch_errors[:8]) or "离线模式，且缓存目录里没有这些标的"
        raise RuntimeError(
            f"以下标的既没有本地缓存、也没能在线取到：{'、'.join(absent)}\n  {detail}\n"
            "可联网跑一次以建立缓存，或改用 source=\"demo\" / 自行传入 prices=DataFrame。"
        )

    # 4) 按预设顺序组装；一个资产给了多个标的时按收益率链接
    columns: dict[str, pd.Series] = {}
    notes: list[str] = []
    if offline:
        notes.append("离线模式：仅使用本地缓存行情，未发起任何网络请求")
    if stale_used:
        notes.append(
            "在线行情未能更新，以下标的已回退到本地缓存：" + "、".join(stale_used)
            + "；如需最新数据，联网后加 refresh=True / --refresh"
        )
    for name, spec_list in specs.items():
        full_parts = [loaded[(kind, code)] for kind, code in spec_list]
        parts = [s.loc[start_ts:end_ts] for s in full_parts]
        if not any(len(p) for p in parts):
            ranges = "、".join(
                f"{p.index[0].date()} ~ {p.index[-1].date()}" for p in full_parts if len(p)
            )
            raise ValueError(
                f"「{name}」在 {start_ts.date()} ~ {end_ts.date()} 区间内没有数据；"
                f"该标的有数据的范围是 {ranges or '无'}，请把开始时间改到该区间内"
            )
        columns[name] = _stitch(parts)
        if len(spec_list) > 1 and len(parts[0]):
            primary_start = parts[0].index[0]
            if columns[name].index[0] < primary_start:
                notes.append(
                    f"「{name}」在 {primary_start.date()} 之前没有数据，"
                    f"用 {spec_list[1][1]} 的收益补足（久期/品种可能不同，仅供早期参考）"
                )

    frame = pd.DataFrame(columns).sort_index().loc[start_ts:end_ts]

    # 新浪是未复权价，份额拆分会造成假的暴跌。无论数据来自在线抓取还是
    # 本地缓存，统一在这里还原，避免旧缓存把错误继续带下去。
    if source == "sina":
        for name in list(frame.columns):
            fixed, split_notes = _undo_sina_splits(frame[name].dropna(), name)
            fixed = fixed.reindex(frame.index)
            if split_notes:
                # 已还原的序列首段可能有 NaN，用复利链接后的值补回不破坏收益率
                frame[name] = fixed
                notes.extend(split_notes)

    # 货币基金按自然日披露（含周末），会把非交易日带进索引；
    # 只保留有场内行情的日子，避免把 365 天/年 混进 252 天/年 的年化口径
    etf_cols = [
        n for n, spec_list in specs.items()
        if spec_list[0][0] == "etf" and n in frame.columns
    ]
    if etf_cols:
        frame = frame.dropna(subset=etf_cols, how="all")

    # 数据末端的缺口警告统一放在 backtest_permanent_portfolio 里，
    # 对在线取数和直接传 prices 两条路径都能生效。
    frame.attrs["notes"] = notes
    frame.attrs["starts"] = {
        name: min(p.index[0] for p in (loaded[(k, c)] for k, c in spec_list) if len(p))
        for name, spec_list in specs.items()
    }
    frame.attrs["ends"] = {
        name: max(p.index[-1] for p in (loaded[(k, c)] for k, c in spec_list) if len(p))
        for name, spec_list in specs.items()
    }
    return frame


def make_demo_prices(
    start: Any = "2015-01-01",
    end: Any = "2024-12-31",
    seed: int = 20240101,
) -> pd.DataFrame:
    """生成用于离线演示的**合成**净值曲线（几何布朗运动，非真实行情）。"""
    idx = pd.bdate_range(_to_timestamp(start), _to_timestamp(end))
    if len(idx) < 2:
        raise ValueError("演示数据的时间区间过短")
    rng = np.random.default_rng(seed)
    specs = {  # 资产: (年化收益, 年化波动)
        "股票": (0.080, 0.200),
        "长期国债": (0.040, 0.085),
        "黄金": (0.050, 0.160),
        "现金": (0.018, 0.002),
    }
    dt = 1.0 / TRADING_DAYS
    data: dict[str, np.ndarray] = {}
    for name, (mu, sigma) in specs.items():
        shocks = rng.standard_normal(len(idx))
        shocks -= shocks.mean()  # 去掉抽样均值，让实现收益贴合设定漂移
        log_ret = (mu - 0.5 * sigma ** 2) * dt + sigma * np.sqrt(dt) * shocks
        data[name] = 100.0 * np.exp(np.cumsum(log_ret))
    return pd.DataFrame(data, index=idx)


# --------------------------------------------------------------------------- #
# 回测引擎
# --------------------------------------------------------------------------- #
def _calendar_flags(index: pd.DatetimeIndex, mode: str) -> np.ndarray:
    """标记每个调仓周期的第一个交易日（首日不调仓，因为首日就是建仓）。"""
    flags = np.zeros(len(index), dtype=bool)
    if mode in ("none", "band") or len(index) < 2:
        return flags
    period = index.to_period({"annual": "Y", "quarterly": "Q", "monthly": "M"}[mode])
    flags[1:] = period[1:] != period[:-1]
    return flags


def _simulate(
    prices: pd.DataFrame,
    target: np.ndarray,
    initial_capital: float,
    rebalance: str,
    band: float,
    fee_rate: float,
    every_days: int | None = None,
    fees: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, list[dict[str, Any]]]:
    """逐日推进的组合净值模拟。

    每日按“期初权重 × 当日收益”加权得到组合收益，权重随涨跌自然漂移；
    触发调仓时把权重拉回目标，并按双边成交额扣减费用。

    调仓触发条件（满足任一）：
      * 日历规则（rebalance = annual / quarterly / monthly）
      * 阈值：任一资产权重偏离目标超过 ``band``（对 25% 等权即 15%~35%）
      * 时间下限：距离上次调仓满 ``every_days`` 天

    给了 ``every_days`` 后，策略就是「到期必调 + 越界即调」，此时忽略日历规则。

    成本按**逐资产费率**算：``成本 = 市值 × Σ(|Δw_i| × fee_i)``，
    ``fees`` 为每只资产的单边费率数组，缺省时全部用 ``fee_rate``。

    返回：(每日净值, 每日调仓后权重, 每日各资产贡献, 调仓日志)
    """
    arr = prices.to_numpy(dtype=float)
    n, k = arr.shape
    fee_vec = np.full(k, float(fee_rate)) if fees is None else np.asarray(fees, dtype=float)

    rets = np.zeros((n, k))
    rets[1:] = arr[1:] / arr[:-1] - 1.0

    # 设了时间下限就用"到期 + 阈值"的混合规则，不再走日历
    calendar_mode = "none" if every_days is not None else rebalance
    flags = _calendar_flags(prices.index, calendar_mode)
    use_band = rebalance == "band" or every_days is not None

    values = np.empty(n)
    weights_hist = np.empty((n, k))
    contrib = np.zeros((n, k))
    log: list[dict[str, Any]] = []

    value = float(initial_capital)
    w = target.copy()
    last_rebalance = 0

    for t in range(n):
        if t:
            day_contrib = w * rets[t]
            gross = 1.0 + float(day_contrib.sum())
            if gross <= 0:
                raise ValueError(f"{prices.index[t].date()} 组合净值归零，数据异常")
            contrib[t] = value * day_contrib  # 金额口径：期初市值 × 当日涨跌
            value *= gross
            w = w * (1.0 + rets[t]) / gross

        values[t] = value
        weights_hist[t] = w

        hit_band = use_band and t > 0 and float(np.abs(w - target).max()) > band
        hit_time = (
            every_days is not None
            and t > last_rebalance
            and (prices.index[t] - prices.index[last_rebalance]).days >= every_days
        )
        if not (flags[t] or hit_band or hit_time):
            continue

        delta = target - w
        turnover = float(np.abs(delta).sum())  # 买入+卖出占总资产比例
        cost = value * float((np.abs(delta) * fee_vec).sum())  # 逐资产费率
        value -= cost
        values[t] = value
        w = target.copy()
        weights_hist[t] = w
        last_rebalance = t
        log.append(
            {
                "日期": prices.index[t],
                "换手率": turnover,
                "成本": cost,
                "原因": "阈值" if hit_band else ("到期" if hit_time else "定期"),
            }
        )

    return values, weights_hist, contrib, log


def _max_drawdown(values: pd.Series) -> tuple[float, str, str]:
    arr = values.to_numpy(dtype=float)
    running_max = np.maximum.accumulate(arr)
    dd = arr / running_max - 1.0
    trough_pos = int(dd.argmin())
    peak_pos = int(arr[: trough_pos + 1].argmax())
    return (
        float(dd[trough_pos]),
        str(values.index[peak_pos].date()),
        str(values.index[trough_pos].date()),
    )


def _periods_per_year(index: pd.DatetimeIndex) -> float:
    """按索引的稀疏程度推断每年多少个观测，用于年化波动/夏普（日频→252，月频→12）。"""
    if len(index) < 3:
        return float(TRADING_DAYS)
    gaps = pd.Series(index).diff().dt.days.dropna()
    gap = float(gaps.median())
    if gap <= 3:
        return 252.0
    if gap <= 10:
        return 52.0
    if gap <= 20:
        return 26.0
    if gap <= 45:
        return 12.0
    if gap <= 100:
        return 4.0
    return 1.0


def _period_unit(ppy: float) -> str:
    return {252: "日", 52: "周", 26: "双周", 12: "月", 4: "季", 1: "年"}.get(int(round(ppy)), "期")


def _compute_metrics(
    values: pd.Series,
    initial_capital: float,
    risk_free: float,
    rebalances: pd.DataFrame,
    total_cost: float,
) -> dict[str, Any]:
    idx = values.index
    final_value = float(values.iloc[-1])
    total_return = final_value / initial_capital - 1.0

    years = (idx[-1] - idx[0]).days / 365.25
    if years <= 0:
        years = len(values) / TRADING_DAYS
    cagr = (final_value / initial_capital) ** (1.0 / years) - 1.0 if years > 0 else np.nan

    daily = values.pct_change().dropna()
    ppy = _periods_per_year(idx)
    std = float(daily.std(ddof=1)) if len(daily) > 1 else np.nan
    ann_vol = std * np.sqrt(ppy) if np.isfinite(std) else np.nan
    excess = float(daily.mean()) * ppy - risk_free if len(daily) else np.nan
    sharpe = excess / ann_vol if ann_vol and np.isfinite(ann_vol) and ann_vol > 0 else np.nan

    mdd, dd_start, dd_end = _max_drawdown(values)
    calmar = cagr / abs(mdd) if mdd < 0 and np.isfinite(cagr) else np.nan

    return {
        "years": float(years),
        "initial_capital": float(initial_capital),
        "final_value": final_value,
        "profit": final_value - initial_capital,
        "total_return": float(total_return),
        "cagr": float(cagr),
        "ann_vol": float(ann_vol),
        "sharpe": float(sharpe),
        "risk_free": float(risk_free),
        "max_drawdown": mdd,
        "max_dd_start": dd_start,
        "max_dd_end": dd_end,
        "calmar": float(calmar),
        "win_rate": float((daily > 0).mean()) if len(daily) else np.nan,
        "best_day": float(daily.max()) if len(daily) else np.nan,
        "worst_day": float(daily.min()) if len(daily) else np.nan,
        "periods_per_year": float(ppy),
        "period_unit": _period_unit(ppy),
        "n_rebalances": int(len(rebalances)),
        "total_cost": float(total_cost),
        "cost_ratio": float(total_cost / initial_capital) if initial_capital else np.nan,
        "n_days": int(len(values)),
    }


def _yearly_returns(values: pd.Series, initial_capital: float) -> pd.Series:
    """按自然年计算收益；跨年处用上一年最后一天的净值作为基准。"""
    frame = pd.DataFrame({"v": values})
    frame["year"] = frame.index.year
    out: dict[int, float] = {}
    prev = float(initial_capital)
    for year, group in frame.groupby("year", sort=True):
        last = float(group["v"].iloc[-1])
        out[int(year)] = last / prev - 1.0 if prev else np.nan
        prev = last
    return pd.Series(out, dtype=float)


def _apply_fixed_yields(prices: pd.DataFrame, fixed_yields: Mapping[str, float]) -> pd.DataFrame:
    """把指定资产替换成「按年化固定利率计息」的净值序列。

    货币基金/现金类资产的分红常以份额折算形式发放，价格序列看起来几乎不涨，
    直接用价格回测会严重低估收益。这类资产可以用 ``fixed_yields={"现金": 0.02}``
    按年化 2% 恒定计息来建模。
    """
    out = prices.copy()
    unknown = [name for name in fixed_yields if name not in out.columns]
    if unknown:
        raise ValueError(f"fixed_yields 中的资产不在组合里：{unknown}；现有资产：{list(out.columns)}")

    base = out.index[0]
    days = (out.index - base).days.to_numpy(dtype=float)
    for name, rate in fixed_yields.items():
        rate = float(rate)
        if not -0.5 < rate < 1.0:
            raise ValueError(f"{name} 的年化利率 {rate} 不合理")
        out[name] = 100.0 * np.exp(rate * days / 365.25)
    return out


def _band_text(target: pd.Series, band: float) -> str:
    """把"偏离阈值"翻译成人话：等权时直接说上下限（如 15% / 35%）。"""
    k = len(target)
    if k and np.allclose(target.to_numpy(), 1.0 / k, atol=1e-9):
        return f"跌破 {1.0 / k - band:.0%} 或涨破 {1.0 / k + band:.0%} 即调"
    return f"偏离目标超 {band:.0%} 即调"


def run_backtest(
    prices: pd.DataFrame,
    weights: Mapping[str, float] | None = None,
    initial_capital: float = 1_000_000.0,
    *,
    rebalance: str = "annual",
    band: float = 0.10,
    fee_rate: float = 0.0003,
    fee_rates: Mapping[str, float] | None = None,
    risk_free: float = 0.0,
    fixed_yields: Mapping[str, float] | None = None,
    every_days: int | None = None,
    notes: Sequence[str] | None = None,
) -> BacktestResult:
    """在已准备好的价格宽表上运行回测（不涉及数据下载）。"""
    if initial_capital <= 0:
        raise ValueError("起始资金必须大于 0")
    if rebalance not in _REBALANCE_MODES:
        raise ValueError(f"rebalance 只支持 {_REBALANCE_MODES}")
    if not 0 <= fee_rate < 0.1:
        raise ValueError("fee_rate 应在 [0, 0.1) 之间")
    if every_days is not None and int(every_days) < 1:
        raise ValueError("every_days 必须是正整数（天）")

    target = _normalize_weights(weights, list(prices.columns))
    missing = [name for name in target.index if name not in prices.columns]
    if missing:
        raise ValueError(f"价格数据缺少以下资产列：{missing}；现有列：{list(prices.columns)}")
    if len(prices) < 2:
        raise ValueError("价格数据不足两行")

    fees = None
    if fee_rates:
        unknown = [name for name in fee_rates if name not in target.index]
        if unknown:
            raise ValueError(f"fee_rates 里的资产不在组合中：{unknown}")
        fees = np.array([float(fee_rates.get(name, fee_rate)) for name in target.index])
        if ((fees < 0) | (fees >= 0.1)).any():
            raise ValueError("fee_rates 的每个费率应在 [0, 0.1) 之间")

    prices = prices.loc[:, list(target.index)].astype(float)
    notes = list(notes or [])

    if fixed_yields:
        prices = _apply_fixed_yields(prices, fixed_yields)
        for name, rate in fixed_yields.items():
            notes.append(f"「{name}」按年化 {float(rate):.2%} 恒定计息，已忽略其行情价格")

    values, w_hist, contrib, log = _simulate(
        prices, target.to_numpy(dtype=float), float(initial_capital),
        rebalance, float(band), float(fee_rate),
        int(every_days) if every_days is not None else None,
        fees,
    )

    value_series = pd.Series(values, index=prices.index, name="组合净值")
    weight_frame = pd.DataFrame(w_hist, index=prices.index, columns=target.index)
    rebalances = pd.DataFrame(log, columns=["日期", "换手率", "成本", "原因"])
    total_cost = float(rebalances["成本"].sum()) if len(rebalances) else 0.0

    contributions = pd.Series(contrib.sum(axis=0), index=target.index, name="收益贡献")
    asset_returns = (prices.iloc[-1] / prices.iloc[0] - 1.0).rename("期间涨幅")

    metrics = _compute_metrics(
        value_series, float(initial_capital), float(risk_free), rebalances, total_cost
    )
    if every_days is not None:
        metrics["rebalance_rule"] = (f"满 {int(every_days)} 天必调 · "
                                     f"{_band_text(target, band)}")
    elif rebalance == "band":
        metrics["rebalance_rule"] = _band_text(target, band)
    else:
        metrics["rebalance_rule"] = {
            "annual": "每年调回目标权重",
            "quarterly": "每季调回目标权重",
            "monthly": "每月调回目标权重",
            "none": "买入后不再调仓",
        }[rebalance]

    return BacktestResult(
        initial_capital=float(initial_capital),
        target_weights=target,
        values=value_series,
        weights=weight_frame,
        contributions=contributions,
        asset_returns=asset_returns,
        metrics=metrics,
        yearly_returns=_yearly_returns(value_series, float(initial_capital)),
        rebalances=rebalances,
        notes=notes,
    )


# --------------------------------------------------------------------------- #
# 主入口
# --------------------------------------------------------------------------- #
def backtest_permanent_portfolio(
    start: Any,
    end: Any,
    initial_capital: float = 1_000_000.0,
    *,
    weights: Mapping[str, float] | None = None,
    source: str = "auto",
    prices: pd.DataFrame | None = None,
    preset: str | None = None,
    symbols: Mapping[str, str] | None = None,
    rebalance: str = "annual",
    band: float = 0.10,
    fee_rate: float = 0.0003,
    fee_rates: Mapping[str, float] | None = None,
    risk_free: float = 0.0,
    fixed_yields: Mapping[str, float] | None = None,
    every_days: int | None = None,
    use_cache: bool = True,
    cache_dir: str = DEFAULT_CACHE_DIR,
    offline: bool = False,
    refresh: bool = False,
    max_stale_days: int = DEFAULT_MAX_STALE_DAYS,
) -> BacktestResult:
    """永久投资组合回测：给定起止时间与起始资金，返回组合净值与收益率指标。

    参数
    ----
    start, end : str / date / datetime
        回测起止日期（含）。例如 ``"2015-01-01"``。
    initial_capital : float
        起始资金，默认 100 万。
    weights : dict, 可选
        目标权重。不传就按组合里的资产**等权**（默认四个资产各 25%）。
    prices : DataFrame, 可选
        直接给价格宽表（列=资产名，索引=日期，值为复权价/净值）。
        给了 ``prices`` 就忽略 ``source``，这是最推荐的实盘用法。
    source : {"auto", "demo", "fred", "akshare", "sina", "yfinance", "classic"}
        数据源。``demo`` 用内置合成数据（离线可用，仅演示）；
        ``fred`` = 美国圣路易斯联储公开宏观序列（SP500 / DGS10 / DTB3，官方一手、
        价格口径），通过 curl 取数，配合预设 fred_macro 构成三腿组合；
        ``akshare``（东方财富，前复权）、``sina``（新浪，未复权，东财限流时的备选）
        面向 A 股 ETF；``yfinance`` 面向美股。都需要联网并安装 akshare / yfinance。
        ``classic`` = 全球经典指数长历史（S&P 500 名义总回报 / 美国长期国债 /
        LBMA 金价 / 1 个月短期国库券），月频、总回报口径，默认从 1926-07 起，
        起点更早时自动切成无现金腿的三资产变体（1871 起）。数据来自本地
        Shiller / gold-prices / Kenneth French 缓存，不依赖行情站实时接口。
        ``auto`` 按 akshare → sina → yfinance 依次尝试（不含 classic）。
        ``fund:`` / ``mmf:`` 这类场外标的固定走天天基金接口，与 ``source`` 无关。
    preset : {"cn", "us"}, 可选
        标的预设。``cn``（默认）= 沪深300ETF / 黄金ETF / 7-10年国开债指数基金 / 余额宝；
        ``us`` = SPY / TLT / GLD / BIL。
    symbols : dict, 可选
        自定义 ``{资产名: 标的}``，优先级高于 ``preset``。标的写法：
        ``etf:510300``（场内行情）、``fund:003376``（场外基金累计净值）、
        ``mmf:000198``（货币基金，按每万份收益还原回报），不带前缀默认按 ETF。
        也可以给**列表**表示"前面的标的缺数据时用后面的补"，例如
        ``{"7-10年国开债": ["fund:003376", "etf:511010"]}``，这样基金成立日之前的
        年份不会被截断（按收益率链接，不会产生假跳空）。
    rebalance : {"annual", "quarterly", "monthly", "band", "none"}
        再平衡方式，默认每年一次；``band`` 表示权重偏离阈值时才调仓。
    band : float
        ``rebalance="band"`` 时的偏离阈值，默认 0.10。
        四个资产等权（25%）时，0.10 就等价于经典的 **15% / 35%** 上下限。
    every_days : int, 可选
        **至少每多少天调仓一次**。设了它，策略变成「到期必调 + 越界即调」：
        距上次调仓满 ``every_days`` 天就强制拉回目标权重，同时任一资产权重
        偏离目标超过 ``band`` 也会立刻调仓，两者谁先满足谁触发。
        此时忽略 ``rebalance`` 里的日历规则。
    fee_rate : float
        单边交易费率，默认 0.0003（万三），按买卖双边成交额计。
        适用于场内 ETF；场外基金请用 ``fee_rates``。
    fee_rates : dict, 可选
        按资产指定单边费率，未列出的资产仍用 ``fee_rate``。
        支付宝/天天基金买的场外基金，成本是「申购费 + 赎回费」，比 ETF 佣金高得多，
        例如 ``{"沪深300": 0.0012, "黄金": 0.0012, "7-10年国开债": 0.0008, "余额宝": 0.0}``。
        注意：基金的**管理费/托管费已经含在累计净值里**，不要再加到费率上。
    risk_free : float
        计算夏普比率用的年化无风险利率，默认 0。
    fixed_yields : dict, 可选
        一般不用的兜底手段：用「年化恒定利率」替掉某些资产的价格序列，例如
        ``{"某资产": 0.02}``。正常路径下余额宝已经按万份收益还原成真实回报，
        只有在数据源残缺、又只想粗略估算时才需要它。
    use_cache : bool
        是否把下载到的行情缓存到本地（默认 True）。缓存目录里保存的是单只标的的
        全历史收盘价，重复回测不会再请求数据源——这也是避免被行情站限流的关键。
    cache_dir : str
        缓存目录，默认当前目录下的 ``.pp_cache``。
    offline : bool
        只用本地缓存、完全不联网。断网 / 行情站限流时最稳，默认 False。
    refresh : bool
        忽略缓存新鲜度强制联网刷新（只抓增量，不会全量重下）。默认 False。
        注意刷新失败时仍会自动回退到旧缓存，不会让回测跑不出结果。
    max_stale_days : int
        缓存末端允许滞后于请求结束日的最大天数，默认 30。设小了会让每次运行
        都去联网刷新，反而容易触发限流；想强制更新请用 ``refresh``。

    返回
    ----
    BacktestResult
        ``.total_return`` / ``.cagr`` / ``.max_drawdown`` / ``.values`` / ``.summary()``

    示例
    ----
    >>> r = backtest_permanent_portfolio("2020-01-01", "2024-12-31", 100_000, source="demo")
    >>> round(float(r.total_return), 4) == round(r.final_value / 100_000 - 1, 4)
    True
    """
    # end 留空表示"跑到最新可得数据"，回退到今天；不把它当 NaT 传给下游。
    if end is None or (isinstance(end, str) and not end.strip()):
        end = pd.Timestamp.today().normalize()
    if start is None or (isinstance(start, str) and not start.strip()):
        raise ValueError("开始时间不能为空")
    start_ts, end_ts = _to_timestamp(start).normalize(), _to_timestamp(end).normalize()
    if end_ts <= start_ts:
        raise ValueError("结束时间必须晚于开始时间")
    if initial_capital is None or float(initial_capital) <= 0:
        raise ValueError("起始资金必须大于 0")

    notes: list[str] = []
    used_source: str | None = None

    if prices is not None:
        raw = prices
    else:
        src = (source or "auto").lower()
        if src == "auto":
            if preset == "us":
                chain: tuple[str, ...] = ("yfinance",)
            elif preset == "cn":
                chain = ("akshare", "sina")
            else:
                chain = ("akshare", "sina", "yfinance")
            tried: list[str] = []
            raw = None
            for cand in chain:
                try:
                    raw = load_prices(cand, start_ts, end_ts, preset=preset,
                                      symbols=symbols,
                                      use_cache=use_cache, cache_dir=cache_dir,
                                      offline=offline, refresh=refresh,
                                      max_stale_days=max_stale_days)
                    notes.append(f"数据源：{cand}")
                    used_source = cand
                    break
                except Exception as exc:
                    # 每个源都可能因为自己的缓存缺口失败，别因为第一个源失败
                    # 就放弃——后面的源说不定缓存是齐的。全部失败再统一报错。
                    tried.append(f"{cand}: {exc}")
            if raw is None:
                raise RuntimeError(
                    "自动获取行情失败（已尝试：" + "、".join(chain) + "）\n  "
                    + "\n  ".join(tried)
                    + "\n可改用 source=\"demo\" 先跑通，或自行传入 prices=DataFrame。"
                )
        elif src == "demo":
            raw = make_demo_prices(start_ts, end_ts)
            notes.append("使用内置合成数据演示，结果不代表真实市场表现")
        elif src == "classic":
            raw = load_prices("classic", start_ts, end_ts,
                              use_cache=use_cache, cache_dir=cache_dir,
                              offline=offline, refresh=refresh,
                              max_stale_days=max_stale_days)
            notes.append("数据源：classic（全球经典指数长历史，月频总回报口径）")
            used_source = src
        elif src == "fred":
            raw = load_prices("fred", start_ts, end_ts, preset=preset, symbols=symbols,
                              use_cache=use_cache, cache_dir=cache_dir,
                              offline=offline, refresh=refresh,
                              max_stale_days=max_stale_days)
            notes.append("数据源：fred（圣路易斯联储公开序列，非总回报口径）")
            used_source = src
        elif src in ("akshare", "sina", "yfinance"):
            raw = load_prices(src, start_ts, end_ts, preset=preset, symbols=symbols,
                              use_cache=use_cache, cache_dir=cache_dir,
                              offline=offline, refresh=refresh,
                              max_stale_days=max_stale_days)
            notes.append(f"数据源：{src}")
            used_source = src
        else:
            raise ValueError(f"不支持的数据源：{source!r}")

    prep, prep_notes = _prepare_prices(
        raw, start_ts, end_ts,
        known_starts=raw.attrs.get("starts") if isinstance(raw, pd.DataFrame) else None,
    )
    notes.extend(raw.attrs.get("notes", []) if isinstance(raw, pd.DataFrame) else [])
    notes.extend(prep_notes)

    if used_source == "sina":
        notes.append("走新浪的 ETF 为未复权收盘价，分红未计入（无分红品种不受影响）")

    result = run_backtest(
        prep,
        weights=weights,
        initial_capital=float(initial_capital),
        rebalance=rebalance,
        band=band,
        fee_rate=fee_rate,
        fee_rates=fee_rates,
        risk_free=risk_free,
        fixed_yields=fixed_yields,
        every_days=every_days,
        notes=notes,
    )
    result.requested_start = start_ts
    result.requested_end = end_ts
    # 数据末端缺口检查放在这里，对「在线取数」和「直接传 prices」两条路径都生效。
    # 缺口会让收益数字看起来正常却少算一段行情，必须显式告诉用户。
    if len(result.values):
        data_end = result.values.index.max()
        gap_days = (end_ts - data_end).days
        if gap_days > 3:
            result.notes.append(
                f"⚠ 数据只到 {data_end.date()}，比你请求的结束日 {end_ts.date()} 早 "
                f"{gap_days} 天。报告里的总收益、区间收益都只算到 {data_end.date()}，"
                f"没有包含之后 {gap_days} 天的行情；若那段涨跌大，数字会和真实持仓对不上。"
                f"联网点「刷新行情」更新缓存后再跑，或用 --refresh。"
            )
    return result


# --------------------------------------------------------------------------- #
# 命令行
# --------------------------------------------------------------------------- #
def _is_interactive() -> bool:
    try:
        return bool(sys.stdin.isatty() and sys.stdout.isatty())
    except Exception:  # pragma: no cover - 仅防御
        return False


def _maybe_pause(argv_list: Sequence[str], failed: bool, force: bool = False) -> None:
    """双击运行时窗口会瞬间关闭，这里等一次回车；普通命令行调用不会打扰。"""
    if not (force or (_is_interactive() and (failed or not argv_list))):
        return
    try:
        input("\n按回车键退出…")
    except (EOFError, KeyboardInterrupt):
        pass


def main(argv: Sequence[str] | None = None) -> int:
    argv_list = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(
        description="永久投资组合回测（默认 source=classic：S&P 500 / 美国长期国债 / "
                    "黄金 / 短期国库券长历史，各 25%；--source akshare 可跑 A 股组合）"
    )
    parser.add_argument("--start", default=None,
                        help="开始日期 YYYY-MM-DD（classic 默认 1926-07-01，fred 默认 2020-01-01，其余默认 2015-01-01）")
    parser.add_argument("--end", default="2018-01-01", help="结束日期 YYYY-MM-DD")
    parser.add_argument("--capital", type=float, default=1_000_000, help="起始资金")
    parser.add_argument("--source", default="akshare",
                        choices=["auto", "demo", "fred", "akshare", "sina", "yfinance", "classic"],
                        help="数据源；classic = 全球经典指数长历史，fred = 圣路易斯联储宏观序列")
    parser.add_argument("--preset", default=None, choices=list(PRESETS), help="行情代码预设")
    parser.add_argument("--rebalance", default="annual",
                        choices=list(_REBALANCE_MODES), help="再平衡频率")
    parser.add_argument("--band", type=float, default=0.10, help="阈值再平衡的偏离容忍度")
    parser.add_argument("--every-days", type=int, default=None,
                        help="至少每 N 天调仓一次（与 --band 同时生效，谁先满足谁触发）；"
                             "不传则按 --rebalance 的日历规则")
    parser.add_argument("--fee", type=float, default=None,
                        help="单边交易费率（classic 默认 0，其余默认 0.0003）")
    parser.add_argument("--risk-free", type=float, default=0.0, help="年化无风险利率")
    parser.add_argument("--cash-yield", type=float, default=None,
                        help="（一般不用）现金仓位按该年化利率恒定计息，如 0.02")
    parser.add_argument("--no-cache", action="store_true", help="不读写本地行情缓存")
    parser.add_argument("--cache-dir", default=DEFAULT_CACHE_DIR, help="行情缓存目录")
    parser.add_argument("--offline", action="store_true",
                        help="只用本地缓存，完全不联网（断网/行情站限流时最稳）")
    parser.add_argument("--refresh", action="store_true",
                        help="忽略缓存新鲜度强制联网更新（只抓增量，失败自动回退旧缓存）")
    parser.add_argument("--max-stale-days", type=int, default=DEFAULT_MAX_STALE_DAYS,
                        help="缓存允许滞后于结束日的最大天数，默认 30")
    parser.add_argument("--csv", default=None, help="把每日净值导出到该 CSV")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出核心结果")
    parser.add_argument("--pause", action="store_true", help="结束后等待回车（双击运行时用）")
    args = parser.parse_args(argv_list)
    if args.offline and args.refresh:
        parser.error("--offline 与 --refresh 不能同时使用")
    if args.max_stale_days < 0:
        parser.error("--max-stale-days 不能为负数")

    # classic 是月频长历史，默认起点和费率都跟日频 ETF 那套不一样
    is_classic = args.source == "classic"
    default_start = ("1926-07-01" if is_classic else
                     "2020-01-01" if args.source == "fred" else "2015-01-01")
    start = args.start or default_start
    fee_rate = args.fee if args.fee is not None else (
        0.0 if is_classic or args.source == "fred" else 0.0003
    )

    fixed_yields = None
    if args.cash_yield is not None:
        names = list(CLASSIC_ASSETS) if is_classic else list(PRESETS[args.preset or "cn"])
        cash_name = next(
            (n for n in names if any(k in n for k in ("现金", "余额宝", "货币"))), None
        )
        if cash_name is None:
            print("--cash-yield 需要组合里有现金类资产（名称含 现金 / 余额宝 / 货币）",
                  file=sys.stderr)
            return 2
        fixed_yields = {cash_name: args.cash_yield}

    try:
        print(f"正在读取行情数据（数据源：{args.source}）…", file=sys.stderr, flush=True)
        result = backtest_permanent_portfolio(
            start, args.end, args.capital,
            source=args.source, preset=args.preset,
            rebalance=args.rebalance, band=args.band,
            fee_rate=fee_rate, risk_free=args.risk_free,
            fixed_yields=fixed_yields,
            every_days=args.every_days,
            use_cache=not args.no_cache, cache_dir=args.cache_dir,
            offline=args.offline, refresh=args.refresh,
            max_stale_days=args.max_stale_days,
        )
    except Exception as exc:
        print(f"回测失败：{exc}", file=sys.stderr, flush=True)
        _maybe_pause(argv_list, failed=True, force=args.pause)
        return 2

    if args.json:
        import json
        print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2, default=float))
    else:
        print(result.summary())

    if args.csv:
        result.values.to_frame("组合净值").to_csv(args.csv, encoding="utf-8-sig")
        unit = "月度净值" if is_classic else "每日净值"
        print(f"\n{unit}已导出：{args.csv}")

    _maybe_pause(argv_list, failed=False, force=args.pause)
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # pragma: no cover
            pass
    raise SystemExit(main())
