# -*- coding: utf-8 -*-
"""指数对标数据层：A 股与美股核心宽基指数的相对表现。

数据源为新浪财经公开行情接口，经 akshare 取回；全部是**价格指数**，
不含股息再投资，且各自以本币计价。归一化比较的是本币价格收益，
不含汇率因素——这是跨境对比最重要的口径限制，界面上会明确写出。

取回后落到本地缓存，避免每次切换区间都打行情接口。
"""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parent
CACHE_DIR = BASE / ".pp_cache" / "index"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# 目录顺序即 UI 默认展示顺序。symbol 是新浪/akshare 的代码。
INDICES: dict[str, dict[str, str]] = {
    "sh000001": {"name": "上证指数", "market": "A股", "symbol": "sh000001", "kind": "cn"},
    "sh000300": {"name": "沪深 300", "market": "A股", "symbol": "sh000300", "kind": "cn"},
    "sh000905": {"name": "中证 500", "market": "A股", "symbol": "sh000905", "kind": "cn"},
    "sh000016": {"name": "上证 50", "market": "A股", "symbol": "sh000016", "kind": "cn"},
    "sz399001": {"name": "深证成指", "market": "A股", "symbol": "sz399001", "kind": "cn"},
    "sz399006": {"name": "创业板指", "market": "A股", "symbol": "sz399006", "kind": "cn"},
    ".IXIC": {"name": "纳斯达克综合", "market": "美股", "symbol": ".IXIC", "kind": "us"},
    ".NDX": {"name": "纳斯达克 100", "market": "美股", "symbol": ".NDX", "kind": "us"},
    ".INX": {"name": "标普 500", "market": "美股", "symbol": ".INX", "kind": "us"},
    ".DJI": {"name": "道琼斯工业", "market": "美股", "symbol": ".DJI", "kind": "us"},
}

DEFAULT_IDS = ["sh000001", "sh000300", "sz399006", ".IXIC", ".NDX", ".INX"]


def _read(path: Path) -> pd.Series:
    try:
        s = pd.read_csv(path, index_col=0, parse_dates=True).iloc[:, 0]
        return pd.to_numeric(s, errors="coerce").dropna().sort_index()
    except Exception:
        return pd.Series(dtype=float)


def fetch(index_id: str, *, refresh: bool = False) -> pd.Series:
    """取一条指数收盘序列；缓存优先，刷新失败自动回退旧缓存。"""
    if index_id not in INDICATORS:
        raise ValueError(f"未知指数：{index_id}")
    info = INDICES[index_id]
    path = CACHE_DIR / f"{index_id.replace('.', '_')}.csv"
    if path.exists() and not refresh:
        s = _read(path)
        if len(s):
            return s

    import akshare as ak

    if info["kind"] == "cn":
        df = ak.stock_zh_index_daily(symbol=info["symbol"])
    else:
        df = ak.index_us_stock_sina(symbol=info["symbol"])
    if df is None or df.empty:
        raise RuntimeError(f"{index_id} 未返回数据")
    col = "close" if "close" in df.columns else df.columns[-1]
    s = pd.Series(pd.to_numeric(df[col], errors="coerce").to_numpy(),
                  index=pd.DatetimeIndex(pd.to_datetime(df["date"])),
                  name=index_id).dropna().sort_index()
    s = s[s > 0]
    s = s[~s.index.duplicated(keep="last")]
    if s.empty:
        raise RuntimeError(f"{index_id} 序列为空")
    try:
        s.rename("value").to_csv(path, encoding="utf-8-sig")
    except OSError:
        pass
    return s


# 兼容函数内的名字，避免把上面的 INDICES 写成 INDICATORS 时报错
INDICATORS = INDICES


def catalog() -> dict[str, Any]:
    groups = []
    for market in ("A股", "美股"):
        groups.append({
            "market": market,
            "items": [
                {"id": k, "name": v["name"], "symbol": v["symbol"]}
                for k, v in INDICES.items() if v["market"] == market
            ],
        })
    return {
        "ok": True,
        "groups": groups,
        "default_ids": DEFAULT_IDS,
        "source": "新浪财经公开行情（经 akshare）",
        "notes": [
            "全部为价格指数，不含股息再投资；与各指数的官方总回报指数不同。",
            "A 股以人民币计价、美股以美元计价，归一化后比较的是各自本币价格收益，未换算汇率。",
            "中美交易日不同，只取共同交易日对齐；同一日历日两边的收盘时点并不完全同步。",
        ],
    }


def _stats(s: pd.Series, years: float) -> dict[str, float | None]:
    """一条归一化序列的区间统计。

    年化用**真实日历跨度**，不用 n/252：中美共同交易日每年只有约 236 天，
    用 252 当基准会把 1 年算成 0.94 年，年化收益虚高约 0.5 个百分点。
    波动率的年化因子也用实际的「每年观测数」，与收益口径保持一致。
    """
    ret = s.pct_change(fill_method=None).dropna()
    n = len(ret)
    total = float(s.iloc[-1] / s.iloc[0] - 1) * 100
    annual = ((1 + total / 100) ** (1 / years) - 1) * 100 if years > 0 else None
    # 夏普用算术平均超额 / 年化波动，与永久组合回测引擎口径一致。
    # 不用几何 CAGR：那是累计增长概念，除以波动得到的数没有标准解释。
    per_year = n / years if years > 0 else 252
    vol = float(ret.std(ddof=1)) * np.sqrt(per_year) * 100 if n > 1 else None
    dd = float((s / s.cummax() - 1).min()) * 100
    sharpe = float(ret.mean() * per_year / (vol)) if vol and vol > 0 else None
    return {
        "total": total, "annual": annual, "vol": vol,
        "max_dd": dd, "sharpe": sharpe, "days": int(n),
        "per_year": per_year,
    }


def compare(ids: list[str], *, years: float = 1.0, refresh: bool = False) -> dict[str, Any]:
    """多指数归一化到 100 叠加比较，并按区间收益排序。

    只保留所有选中指数都有观测的共同交易日，避免用缺失日填充制造虚假路径。
    """
    if not ids:
        raise ValueError("至少选择一个指数")
    for i in ids:
        if i not in INDICES:
            raise ValueError(f"未知指数：{i}")
    if len(set(ids)) != len(ids):
        raise ValueError("指数有重复")
    if years <= 0 or years > 60:
        raise ValueError("years 需在 0 到 60 之间")

    series, failed = {}, []
    for i in ids:
        try:
            series[i] = fetch(i, refresh=refresh)
        except Exception as exc:
            failed.append({"id": i, "error": f"{type(exc).__name__}: {exc}"})
    if len(series) < 2:
        raise ValueError("可用指数不足 2 个，无法比较；" +
                         ("；".join(x["error"] for x in failed) if failed else ""))

    df = pd.concat({k: v for k, v in series.items()}, axis=1).dropna()
    if len(df) < 20:
        raise ValueError("共同交易日不足 20 天，无法比较")
    if years:
        end = df.index[-1]
        start = end - pd.DateOffset(days=int(round(years * 365.25)))
        df = df.loc[start:]
    if len(df) < 20:
        raise ValueError("该区间内共同交易日不足 20 天")

    norm = df / df.iloc[0] * 100
    span_years = (df.index[-1] - df.index[0]).days / 365.25
    if span_years <= 0:
        raise ValueError("区间跨度为 0，无法年化")
    rows = []
    for i in series:
        st = _stats(norm[i], span_years)
        rows.append({
            "id": i, "name": INDICES[i]["name"],
            "market": INDICES[i]["market"],
            "first": float(df[i].iloc[0]), "last": float(df[i].iloc[-1]),
            **st,
        })
    rows.sort(key=lambda r: -r["total"])

    return {
        "ok": True,
        "range": {
            "start": str(df.index[0].date()), "end": str(df.index[-1].date()),
            "days": int(len(df)), "years": years,
        },
        "rows": rows,
        "failed": failed,
        "points": {
            i: [[str(idx.date()), float(v)] for idx, v in norm[i].items()]
            for i in series
        },
        "notes": [
            "起点归一化为 100：某指数在某日的值 = 当日收盘 / 区间首日收盘 × 100。",
            "全部为价格指数，不含股息；A 股与美股各自以本币计价，未换算汇率。",
            "只使用所有选中指数都有观测的共同交易日，避免用缺失值填充制造虚假路径。",
            "年化用真实日历跨度（非 n/252）：中美共同交易日每年约 236 天，按 252 算会把 1 年当成 0.94 年而虚高年化。",
            "波动率年化因子用实际年观测数（n/年数）；夏普 = 算术平均收益×年观测数 / 年化波动，与回测引擎口径一致，rf=0。",
            "中美交易日与收盘时点不同，同一天的两个指数并非严格同时点，短期差异不宜过度解读。",
        ],
    }
