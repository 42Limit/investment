# -*- coding: utf-8 -*-
"""中国宏观数据层：只在可靠源取数，取不到就明确报错，绝不拿旧数据冒充最新。

数据源分工：
  - 中国国债收益率（2/5/10/30Y、10Y−2Y）：akshare bond_zh_us_rate，更新及时
  - 人民币兑美元：FRED DEXCHUS（akshare 的汇率接口需 api_key，不可用）
  - 官方制造业 PMI：akshare macro_china_pmi_yearly（更新有滞后，标注末端）

M2 / 社融：akshare 对应接口返回的多是 2008 年旧快照，不可靠，故不接入。
所有序列落盘缓存到 .pp_cache/china/，失败时回退旧缓存并在输出里标记。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

BASE = Path(__file__).resolve().parent
CACHE_DIR = BASE / ".pp_cache" / "china"
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _read_cache(name: str) -> pd.Series | None:
    p = CACHE_DIR / f"{name}.csv"
    if not p.exists():
        return None
    try:
        s = pd.read_csv(p, index_col=0, parse_dates=True).iloc[:, 0]
        return pd.to_numeric(s, errors="coerce").dropna().sort_index()
    except Exception:
        return None


def _write_cache(name: str, s: pd.Series) -> None:
    try:
        s.rename("value").to_csv(CACHE_DIR / f"{name}.csv", encoding="utf-8-sig")
    except OSError:
        pass


def _fred_series(series_id: str) -> pd.Series:
    from macro_data import _curl_bytes
    text = _curl_bytes(
        f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}"
    ).decode("utf-8-sig", errors="replace")
    if "observation_date" not in text or "<html" in text[:300].lower():
        raise RuntimeError(f"FRED {series_id} 未返回 CSV")
    df = pd.read_csv(pd.io.common.StringIO(text))
    s = pd.Series(pd.to_numeric(df.iloc[:, 1], errors="coerce").to_numpy(),
                  index=pd.DatetimeIndex(pd.to_datetime(df.iloc[:, 0])),
                  name=series_id).dropna().sort_index()
    if s.empty:
        raise RuntimeError(f"FRED {series_id} 为空")
    return s[~s.index.duplicated(keep="last")]


def _loads(name: str, fetcher, *, refresh: bool = False) -> tuple[pd.Series | None, str | None]:
    cached = _read_cache(name)
    if cached is not None and not refresh:
        return cached, None
    err = None
    try:
        s = fetcher()
        if s is not None and len(s):
            _write_cache(name, s)
            return s, None
        err = "取数返回空序列"
    except Exception as exc:
        err = f"{type(exc).__name__}: {exc}"
    if cached is not None:
        return cached, f"取数失败，使用缓存：{err}"
    return None, err


_BOND_DF = None


def _bond_df():
    """模块内缓存 akshare 债券表，避免五列各拉一次。"""
    global _BOND_DF
    if _BOND_DF is None:
        import akshare as ak
        _BOND_DF = ak.bond_zh_us_rate(start_date="20100101")
    return _BOND_DF


def _bond_series(col: str):
    """从 akshare 中国/美国债券表取一列。"""
    df = _bond_df()
    if col not in df.columns:
        raise RuntimeError(f"债券表缺少列 {col}")
    s = pd.Series(df[col].to_numpy(), index=pd.DatetimeIndex(pd.to_datetime(df["日期"])),
                  name=col)
    return s.dropna().sort_index()


def _pmi_series():
    import akshare as ak
    df = ak.macro_china_pmi_yearly()
    row = df[df["商品"] == "中国官方制造业PMI"] if "商品" in df.columns else df
    s = pd.Series(row["今值"].to_numpy(), index=pd.DatetimeIndex(pd.to_datetime(row["日期"])),
                  name="PMI")
    return s.dropna().sort_index()


SERIES_SPEC = [
    ("cn10y", "中国 10 年期国债收益率", lambda: _bond_series("中国国债收益率10年"), "% 年化", "akshare · 中国债券信息网"),
    ("cn2y", "中国 2 年期国债收益率", lambda: _bond_series("中国国债收益率2年"), "% 年化", "akshare · 中国债券信息网"),
    ("cn5y", "中国 5 年期国债收益率", lambda: _bond_series("中国国债收益率5年"), "% 年化", "akshare · 中国债券信息网"),
    ("cn30y", "中国 30 年期国债收益率", lambda: _bond_series("中国国债收益率30年"), "% 年化", "akshare · 中国债券信息网"),
    ("cn_curve", "中国 10Y−2Y 期限利差", lambda: _bond_series("中国国债收益率10年-2年"), "百分点", "akshare · 中国债券信息网"),
    ("cny_usd", "人民币兑美元汇率", lambda: _fred_series("DEXCHUS"), "元/美元", "FRED · Board of Governors"),
    ("cn_pmi", "中国官方制造业 PMI", _pmi_series, "指数（50=荣枯线）", "akshare · 国家统计局"),
]


def china_payload(refresh: bool = False) -> dict[str, Any]:
    """返回中国宏观序列；某条失败不影响其他条，失败项明确标记。"""
    out: dict[str, Any] = {"ok": True, "series": {}, "errors": []}
    for sid, name, fetcher, unit, source in SERIES_SPEC:
        s, err = _loads(sid, fetcher, refresh=refresh)
        if err:
            out["errors"].append({"id": sid, "name": name, "error": err})
        if s is None or s.empty:
            continue
        out["series"][sid] = {
            "id": sid, "name": name, "unit": unit, "source": source,
            "date": str(s.index[-1].date()),
            "value": float(s.iloc[-1]),
            "n": int(len(s)),
            "points": [[str(i.date()), float(v)] for i, v in s.items()],
            "error": err,
        }
    out["notes"] = [
        "中国国债收益率来自 akshare bond_zh_us_rate（中国债券信息网口径），与 FRED 美国国债口径不同，不可直接比较绝对值。",
        "人民币兑美元来自 FRED DEXCHUS（1 美元兑多少人民币），数值上升表示人民币贬值。",
        "PMI 更新有滞后，末端日期可能显著早于债券收益率；跨序列比较须先对齐时点。",
        "M2 与社融未接入：akshare 对应接口当前返回的多是 2008 年旧快照，不可靠，宁缺勿滥。",
        "取数失败时回退到磁盘缓存，并在该条 error 字段说明；缓存也不存在则该条缺失。",
    ]
    return out
