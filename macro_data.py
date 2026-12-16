# -*- coding: utf-8 -*-
"""宏观研究数据层：FRED（美国圣路易斯联邦储备银行）公开序列。

只做一件事：把 FRED 的真实观测值取回来，配上清楚的口径元数据。
不生成、不外推、不补齐任何缺失值。取数走 curl 子进程——本机
urllib 经系统代理会 CONNECT 超时，curl 正常（已实测）。

所有指标来源均为 FRED，属官方一手统计；具体定义以 FRED 页面为准。
"""

from __future__ import annotations

import io
import json
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parent
CACHE_DIR = BASE / ".pp_cache" / "macro"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}


# ---------------------------------------------------------------------------
# 指标目录：分类 / 名称 / 单位 / 频率 / 口径说明
# ---------------------------------------------------------------------------
INDICATORS: dict[str, dict[str, str]] = {
    # 产出
    "GDPC1": {"group": "产出", "name": "实际 GDP", "unit": "十亿美元（2017 年价）",
              "freq": "季度", "desc": "经通胀调整后的国内生产总值，衡量经济总产出规模。"},
    "A191RL1Q225SBEA": {"group": "产出", "name": "实际 GDP 增速", "unit": "% 环比折年率",
              "freq": "季度", "desc": "实际 GDP 相对上季度的增长率，折算为年率。"},
    "INDPRO": {"group": "产出", "name": "工业生产指数", "unit": "指数（2017=100）",
              "freq": "月度", "desc": "制造业、采矿业和公用事业的产出总量指数。"},
    "RSAFS": {"group": "产出", "name": "零售销售额", "unit": "百万美元（季调）",
              "freq": "月度", "desc": "零售商销售额，反映居民消费强弱。"},
    # 通胀
    "CPIAUCSL": {"group": "通胀", "name": "CPI 消费者物价指数", "unit": "指数（1982-84=100，季调）",
              "freq": "月度", "desc": "一篮子消费品和服务的价格水平。"},
    "CPILFESL": {"group": "通胀", "name": "核心 CPI", "unit": "指数（1982-84=100，季调）",
              "freq": "月度", "desc": "剔除食品和能源的 CPI，反映基础通胀趋势。"},
    "DCOILWTICO": {"group": "通胀", "name": "WTI 原油价格", "unit": "美元/桶",
              "freq": "日度", "desc": "西德克萨斯中质原油现货价格，输入性通胀的重要来源。"},
    # 就业
    "UNRATE": {"group": "就业", "name": "失业率", "unit": "%",
              "freq": "月度", "desc": "失业人口占劳动力的比例。"},
    "PAYEMS": {"group": "就业", "name": "非农就业人数", "unit": "千人（季调）",
              "freq": "月度", "desc": "农业以外部门的就业总人数。"},
    "SAHMREALTIME": {"group": "就业", "name": "Sahm 衰退指标", "unit": "百分点（实时口径）",
              "freq": "月度", "desc": "失业率三个月均值相对过去 12 个月低点的上升幅度；达到 0.50 是常用的衰退触发线。"},
    "U6RATE": {"group": "就业", "name": "U6 广义失业率", "unit": "%",
              "freq": "月度", "desc": "含边际劳动力与因经济原因兼职者，比官方失业率覆盖更广的闲置劳动力口径。"},
    # 利率与货币
    "FEDFUNDS": {"group": "利率与货币", "name": "联邦基金利率", "unit": "% 年化",
              "freq": "月度", "desc": "银行间隔夜拆借利率，美联储政策利率的核心指标。"},
    "DGS10": {"group": "利率与货币", "name": "10 年期国债收益率", "unit": "% 年化",
              "freq": "日度", "desc": "美国十年期国债的到期收益率，长期利率基准。"},
    "DGS2": {"group": "利率与货币", "name": "2 年期国债收益率", "unit": "% 年化",
              "freq": "日度", "desc": "美国两年期国债的到期收益率，对政策利率敏感。"},
    "T10Y2Y": {"group": "利率与货币", "name": "期限利差（10Y−2Y）", "unit": "百分点",
              "freq": "日度", "desc": "长债与短债收益率之差，倒挂常被视为衰退信号之一。"},
    "M2SL": {"group": "利率与货币", "name": "M2 货币供应量", "unit": "十亿美元（季调）",
              "freq": "月度", "desc": "流通中现金、活期存款及其他可迅速转换的存款总额。"},
    "DGS3MO": {"group": "利率与货币", "name": "3 个月国债收益率", "unit": "% 年化",
               "freq": "日度", "desc": "短期无风险利率基准，与 10 年期之差是常用的衰退信号。"},
    "DGS1": {"group": "利率与货币", "name": "1 年期国债收益率", "unit": "% 年化",
             "freq": "日度", "desc": "美国 1 年期国债到期收益率，短端利率。"},
    "DGS5": {"group": "利率与货币", "name": "5 年期国债收益率", "unit": "% 年化",
             "freq": "日度", "desc": "美国 5 年期国债到期收益率，中段利率。"},
    "DGS7": {"group": "利率与货币", "name": "7 年期国债收益率", "unit": "% 年化",
             "freq": "日度", "desc": "美国 7 年期国债到期收益率，与 7–10 年期中长债基金直接相关。"},
    "DGS30": {"group": "利率与货币", "name": "30 年期国债收益率", "unit": "% 年化",
              "freq": "日度", "desc": "美国 30 年期国债到期收益率，超长端利率。"},
    "T10YIE": {"group": "利率与货币", "name": "10 年盈亏平衡通胀率", "unit": "% 年化",
               "freq": "日度", "desc": "名义国债与同期限通胀保值国债的收益率之差，反映市场长期通胀预期。"},
    "T5YIE": {"group": "利率与货币", "name": "5 年盈亏平衡通胀率", "unit": "% 年化",
              "freq": "日度", "desc": "五年期通胀预期，比 10 年期对短期政策变化更敏感。"},
    # 房地产与市场
    "PCEPILFE": {"group": "通胀", "name": "核心 PCE 物价指数", "unit": "指数（2017=100，季调）",
                 "freq": "月度", "desc": "剔除食品与能源的个人消费支出物价指数，是美联储 2% 通胀目标正式盯住的口径。"},
    "PCEPI": {"group": "通胀", "name": "PCE 物价指数", "unit": "指数（2017=100，季调）",
              "freq": "月度", "desc": "个人消费支出物价总指数，美联储通胀目标所依据的整体口径。"},
    "BAMLH0A0HYM2": {"group": "利率与货币", "name": "高收益债信用利差（OAS）", "unit": "% 年化",
                     "freq": "日度", "desc": "ICE 美国高收益公司债相对同期限国债的期权调整利差；信用压力上升时走阔，常先于股市反映衰退风险。"},
    "GDPPOT": {"group": "产出", "name": "潜在 GDP", "unit": "十亿美元（2017 年价，CBO 估算）",
               "freq": "季度", "desc": "国会预算办公室对经济充分就业时可产出水平的估算，含预测期；产出缺口 = 实际 GDP / 潜在 GDP − 1。"},
    "JTSJOL": {"group": "就业", "name": "职位空缺数", "unit": "千人（季调）",
               "freq": "月度", "desc": "劳动力需求侧指标；与失业率配合可看贝弗里奇曲线，判断就业市场松紧。"},
    "CES0500000003": {"group": "就业", "name": "平均时薪增速", "unit": "美元/小时（季调）",
                      "freq": "月度", "desc": "私营部门非管理岗平均每小时工资，同比可观察工资—物价螺旋压力。"},
    "CSUSHPINSA": {"group": "房地产与市场", "name": "Case-Shiller 房价指数", "unit": "指数（Jan 2000=100，季调）",
              "freq": "月度", "desc": "美国主要城市独栋住宅价格指数。"},
    "DTWEXBGS": {"group": "房地产与市场", "name": "美元广义贸易加权汇率", "unit": "指数",
              "freq": "日度", "desc": "美元对主要贸易伙伴货币的加权平均汇率。"},
    "SP500": {"group": "房地产与市场", "name": "标普 500 指数", "unit": "点",
              "freq": "日度", "desc": "美国大盘股价格指数；FRED 仅提供 2016-11 以来的观测。"},
    "UMCSENT": {"group": "房地产与市场", "name": "消费者信心指数", "unit": "指数",
              "freq": "月度", "desc": "密歇根大学消费者情绪调查，反映居民预期。"},
}

GROUP_ORDER = ["产出", "通胀", "就业", "利率与货币", "房地产与市场"]
SOURCE_NAME = "FRED · U.S. Bureau of Economic Analysis / Census / BLS / Federal Reserve Board 等"
SOURCE_URL = "https://fred.stlouisfed.org/series/"

# 已经是百分比的序列（利率、增速、失业率、利差）。这类指标不能算「同比百分比」，
# 否则会把 5% 到 6% 的变化说成 +20%；正确口径是百分点差（pp）。
RATE_SERIES = {
    "A191RL1Q225SBEA", "UNRATE", "FEDFUNDS", "DGS10", "DGS2", "T10Y2Y",
    "DGS3MO", "T10YIE", "T5YIE", "SAHMREALTIME", "U6RATE",
    "DGS1", "DGS5", "DGS7", "DGS30", "BAMLH0A0HYM2",
}

# 按频率换算「同比」需要回溯的期数。
YOY_PERIODS = {"日度": 252, "月度": 12, "季度": 4}
# 滚动分位窗口：十年左右的历史，兼顾稳定性和对结构变化的响应。
RANK_WINDOW = {"日度": 750, "月度": 120, "季度": 40}


def _curl_bytes(url: str, timeout: int = 30) -> bytes:
    if shutil.which("curl"):
        p = subprocess.run(["curl", "-sS", "-L", "--max-time", str(timeout), url],
                           capture_output=True, timeout=timeout + 8)
        if p.returncode == 0 and p.stdout and len(p.stdout) > 100:
            return p.stdout
        raise RuntimeError(f"curl 取数失败：{(p.stderr or b'').decode('utf-8', 'replace')[:100]}")
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch(series_id: str, *, refresh: bool = False) -> pd.Series:
    """取一条 FRED 序列；缓存优先，刷新失败回退旧缓存。"""
    if series_id not in INDICATORS:
        raise ValueError(f"未知指标：{series_id}")
    path = CACHE_DIR / f"{series_id}.csv"
    if path.exists() and not refresh:
        s = _read(path)
        if len(s):
            return s

    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}"
    text = _curl_bytes(url).decode("utf-8-sig", errors="replace")
    if "observation_date" not in text or "<html" in text[:300].lower():
        if path.exists():
            return _read(path)
        raise RuntimeError(f"FRED {series_id} 未返回 CSV，该序列可能已下架或被拦截")
    df = pd.read_csv(io.StringIO(text))
    if len(df.columns) < 2:
        raise RuntimeError(f"FRED {series_id} 返回格式异常：{list(df.columns)}")
    s = pd.Series(pd.to_numeric(df.iloc[:, 1], errors="coerce").to_numpy(),
                  index=pd.DatetimeIndex(pd.to_datetime(df.iloc[:, 0])),
                  name=series_id).dropna().sort_index()
    s = s[~s.index.duplicated(keep="last")]
    if s.empty:
        raise RuntimeError(f"FRED {series_id} 序列为空")
    _write(path, s)
    return s


def _read(path: Path) -> pd.Series:
    try:
        s = pd.read_csv(path, index_col=0, parse_dates=True).iloc[:, 0]
        return pd.to_numeric(s, errors="coerce").dropna().sort_index()
    except Exception:
        return pd.Series(dtype=float)


def _write(path: Path, s: pd.Series) -> None:
    try:
        s.rename("value").to_csv(path, encoding="utf-8-sig")
    except OSError:
        pass


def meta(series_id: str) -> dict[str, Any]:
    d = dict(INDICATORS[series_id])
    d["id"] = series_id
    d["source"] = SOURCE_NAME
    d["url"] = SOURCE_URL + series_id
    return d


def catalog() -> dict[str, Any]:
    groups = []
    for g in GROUP_ORDER:
        groups.append({
            "group": g,
            "items": [meta(k) for k, v in INDICATORS.items() if v["group"] == g],
        })
    return {
        "groups": groups,
        "source": SOURCE_NAME,
        "note": "全部观测值来自 FRED 公开序列，属官方一手统计。不同指标的发布频率、单位与季调口径不同，横向比较前须先对齐。",
        "count": len(INDICATORS),
    }


def series_payload(series_id: str, *, start: str | None = None, end: str | None = None,
                   refresh: bool = False) -> dict[str, Any]:
    s = fetch(series_id, refresh=refresh)
    full_start, full_end = str(s.index[0].date()), str(s.index[-1].date())
    if start:
        s = s.loc[start:]
    if end:
        s = s.loc[:end]
    if s.empty:
        raise ValueError(f"{series_id} 在请求区间内没有观测值；可用区间 {full_start} ~ {full_end}")
    info = meta(series_id)
    freq = info["freq"]
    is_rate = series_id in RATE_SERIES
    periods = YOY_PERIODS.get(freq, 12)
    window = RANK_WINDOW.get(freq, 120)

    # 派生口径按指标性质分开：
    #   比率型（利率/失业率/增速）→ 同比、环比都是「百分点差」；
    #   水平型（物价/产出/指数）  → 同比、环比都是「百分比变化」。
    # 混用会让读者把利率从 4% 到 5% 读成「涨了 25%」，这是错的。
    if is_rate:
        yoy = s.diff(periods)
        mom = s.diff()
        yoy_unit = "百分点"
        mom_unit = "百分点"
    else:
        yoy = s.pct_change(periods, fill_method=None) * 100
        mom = s.pct_change(fill_method=None) * 100
        yoy_unit = "%"
        mom_unit = "%"

    # 滚动历史分位：当前值在过去 window 期观测里排在什么位置（0~100）。
    # Series.rank 没有 window 参数，必须走 rolling。
    # 水平型指标（CPI 指数、GDP 总量等）长期单调上行，对原值算分位永远是 99，
    # 没有信息量——改用同比（百分比变化）算分位；比率型指标（利率、失业率）对原值算。
    min_periods = max(6, window // 3)
    rank_base = s if is_rate else yoy
    rank = rank_base.rolling(window, min_periods=min_periods).rank(pct=True) * 100

    points = [[str(idx.date()), float(v)] for idx, v in s.items()]
    yoy_points = [[str(idx.date()), float(v)] for idx, v in yoy.dropna().items()]
    mom_points = [[str(idx.date()), float(v)] for idx, v in mom.dropna().items()]
    rank_points = [[str(idx.date()), float(v)] for idx, v in rank.dropna().items()]

    return {
        "ok": True,
        "meta": info,
        "kind": "rate" if is_rate else "level",
        "range": {"start": str(s.index[0].date()), "end": str(s.index[-1].date()),
                  "full_start": full_start, "full_end": full_end, "n": len(s)},
        "latest": {
            "date": str(s.index[-1].date()),
            "value": float(s.iloc[-1]),
            "yoy": float(yoy.iloc[-1]) if np.isfinite(yoy.iloc[-1]) else None,
            "mom": float(mom.iloc[-1]) if np.isfinite(mom.iloc[-1]) else None,
            "percentile": float(rank.iloc[-1]) if np.isfinite(rank.iloc[-1]) else None,
        },
        "units": {"value": info["unit"], "yoy": yoy_unit, "mom": mom_unit,
                  "percentile": "分位（0~100）"},
        "points": points,
        "yoy": yoy_points,
        "mom": mom_points,
        "percentile": rank_points,
        "notes": [
            f"来源：{info['source']}，指标 {series_id}。",
            f"频率：{freq}；单位：{info['unit']}；数据末端 {full_end}。",
            ("该序列本身以百分比计量，同比与环比均按百分点差（pp）计算，不作比率化处理。"
             if is_rate else
             f"同比回溯 {periods} 期、环比回溯 1 期，均按百分比变化计算。"),
            f"历史分位为最近 {window} 期滚动排序，属派生值而非 FRED 原始数据；比率型指标按原值、水平型指标按同比计算；样本不足 {min_periods} 期时不给分位。",
            "不同指标的频率、单位与季调口径不同，不可直接横向比较绝对数值。",
        ],
    }


# ---------------------------------------------------------------------------
# 周期定位方法论（v2）：产出缺口 + 滚动阈值
#
# v1 用「实际 GDP 增速 vs 全样本中位数」「CPI 同比 vs 全样本中位数」划分象限。
# 那有一个实质缺陷：潜在增速与通胀中枢会结构性漂移——美国 GDP 增速中位数
# 从 1947–73 的 3.8% 降到 2008 年后的 2.5%，CPI 从 3.5% 降到 2.2%。用一条
# 1947 年至今的固定中位数，会把低增长时代的复苏期一律误判成「放缓」。
#
# v2 改用宏观上正确的冷热变量：
#   增长——产出缺口 = 实际 GDP / 潜在 GDP − 1（CBO GDPPOT）。
#          缺口为正说明经济在潜在产出之上运行（真「热」），为负则有闲置产能。
#          潜在 GDP 含 CBO 预测值，必须截到实际 GDP 的最后观测，防止拿预测当实际。
#   通胀——核心 PCE 同比（美联储 2% 目标正式口径），与 CPI 同比并列展示。
#   阈值——滚动窗口中位数（默认 20 年季度），让分界随结构漂移；同时给出
#          固定 2% 通胀目标作为参照。
# 若 GDPPOT 取数失败，回退到「GDP 同比 vs 滚动中位数」，并在输出里标明口径。
# ---------------------------------------------------------------------------

QUAD_MAP = {
    (True, True): "过热",
    (True, False): "复苏",
    (False, True): "滞胀",
    (False, False): "衰退压力",
}
TREND_QUARTERS = 80  # 滚动阈值窗口：80 季度 = 20 年


def _output_gap() -> pd.Series | None:
    """产出缺口（%）：实际 GDP 相对潜在 GDP 的偏离。截到实际数据末端。"""
    try:
        actual = fetch("GDPC1")
        pot = fetch("GDPPOT")
    except Exception:
        return None
    j = pd.concat([actual.rename("a"), pot.rename("p")], axis=1).dropna()
    j = j.loc[:actual.index[-1]]          # 砍掉 CBO 的预测期
    j = j[j["p"] > 0]
    if len(j) < 20:
        return None
    return (j["a"] / j["p"] - 1) * 100


def _gdp_yoy() -> pd.Series:
    """实际 GDP 同比（%），比环比折年率平稳，适合判断中期增长方向。"""
    g = fetch("GDPC1")
    return (g.pct_change(4, fill_method=None) * 100).dropna()


def _core_pce_yoy() -> pd.Series:
    p = fetch("PCEPILFE")
    return (p.pct_change(12, fill_method=None) * 100).dropna()


def _rolling_median(s: pd.Series, window: int, minp: int) -> pd.Series:
    """截止当前时点、最近 window 期的中位数；不引入未来信息。"""
    return s.rolling(window, min_periods=minp).median()


def gthr_at(gseries: pd.Series, ts) -> float:
    w = gseries.loc[:ts]
    return float(w.tail(TREND_QUARTERS).median()) if len(w) >= 20 else np.nan


def cthr_at(cseries: pd.Series, ts) -> float:
    w = cseries.loc[:ts]
    return float(w.tail(TREND_QUARTERS * 3).median()) if len(w) >= 60 else np.nan


def _cycle_basis() -> dict[str, Any]:
    """统一算好冷热判定所需的序列、滚动阈值与最新象限。

    cycle_snapshot / regime_returns / asset_by_quadrant 三处共用这一份，
    避免各自算一套阈值导致口径不一致。
    """
    gap = _output_gap()                       # 季度，%
    gdp_yoy = _gdp_yoy()                      # 季度，%
    core = _core_pce_yoy()                    # 月度，%
    cpi = (fetch("CPIAUCSL").pct_change(12, fill_method=None) * 100).dropna()

    if gap is not None and len(gap) >= TREND_QUARTERS // 2:
        growth_basis = "产出缺口"
        gseries = gap
    else:
        growth_basis = "GDP 同比（缺口不可用，回退）"
        gseries = gdp_yoy

    # 滚动阈值；用扩展窗口的前段保证早期也有值，但不引入未来信息：
    # 每个时点的阈值 = 截止该时点的最近 TREND_QUARTERS 期中位数。
    g_latest = float(gseries.iloc[-1]); g_thr = gthr_at(gseries, gseries.index[-1])
    c_latest = float(core.iloc[-1]);    c_thr = cthr_at(core, core.index[-1])
    growth_hot = g_latest >= g_thr
    inflation_hot = c_latest >= c_thr
    quadrant = QUAD_MAP[(growth_hot, inflation_hot)]

    # 按季度对齐的象限标签（Q-1 归属用）：增长缺口按季度末月，通胀取该季末月同比。
    cpi_period = cpi.index.to_period("M")
    core_period = core.index.to_period("M")
    quad_by_q: dict[Any, str] = {}
    for ts, gval in gseries.items():
        end = (ts + pd.DateOffset(months=2)).to_period("M")
        hit = core[core_period == end]
        if hit.empty or not np.isfinite(hit.iloc[-1]):
            hit = cpi[cpi_period == end]
        if hit.empty or not np.isfinite(hit.iloc[-1]):
            continue
        gt = gthr_at(gseries, ts)
        ct = cthr_at(core, hit.index[-1])
        if not (np.isfinite(gt) and np.isfinite(ct)):
            continue
        quad_by_q[ts.to_period("Q")] = QUAD_MAP[(bool(gval >= gt), bool(hit.iloc[-1] >= ct))]

    return {
        "quadrant": quadrant,
        "growth_hot": growth_hot,
        "inflation_hot": inflation_hot,
        "growth_basis": growth_basis,
        "g_latest": g_latest, "g_threshold": g_thr,
        "c_latest": c_latest, "c_threshold": c_thr,
        "c_basis": "核心 PCE 同比",
        "output_gap": gap,
        "gdp_yoy": gdp_yoy,
        "core": core, "cpi": cpi,
        "quad_by_q": quad_by_q,
    }


def cycle_snapshot() -> dict[str, Any]:
    """用产出缺口 × 核心通胀把经济放到四象限里（v2）。

    这是描述性定位，不是预测，也不是投资建议。缺数据时明确说明。
    保留 v1 的全部字段（gdp_growth / cpi_yoy / trajectory 等）供前端兼容，
    但判定口径改为产出缺口与核心 PCE，阈值改为滚动窗口中位数。
    """
    b = _cycle_basis()
    gap, gdp_yoy, core, cpi = b["output_gap"], b["gdp_yoy"], b["core"], b["cpi"]
    gseries = gap if gap is not None else gdp_yoy
    g_med, c_med = b["g_threshold"], b["c_threshold"]

    growth = "扩张" if b["growth_hot"] else "放缓"
    inflation = "通胀偏高" if b["inflation_hot"] else "通胀偏低"
    quadrant = QUAD_MAP[(b["growth_hot"], b["inflation_hot"])]

    # 轨迹：每季一点；横轴用核心 PCE 同比，辅以 CPI。绝不把季度 ffill 成月度。
    cpi_period = cpi.index.to_period("M")
    core_period = core.index.to_period("M")
    trajectory = []
    for ts, gval in gseries.items():
        end_period = (ts + pd.DateOffset(months=2)).to_period("M")
        hit = core[core_period == end_period]
        src = "核心PCE"
        if hit.empty or not np.isfinite(hit.iloc[-1]):
            hit = cpi[cpi_period == end_period]
            src = "CPI"
        if hit.empty or not np.isfinite(hit.iloc[-1]):
            continue
        gt, ct = gthr_at(gseries, ts), cthr_at(core, hit.index[-1])
        label = f"{ts.year}Q{(ts.month - 1) // 3 + 1}"
        q = QUAD_MAP[(bool(gval >= gt), bool(hit.iloc[-1] >= ct))] if np.isfinite(gt) and np.isfinite(ct) else None
        trajectory.append([
            str(end_period.to_timestamp().date()),
            float(hit.iloc[-1]), float(gval), label, src, q,
        ])

    counts = {v: 0 for v in QUAD_MAP.values()}
    for _, _, _, _, _, q in trajectory:
        if q in counts:
            counts[q] += 1

    g_actual = fetch("GDPC1")
    return {
        "ok": True,
        "date": str(gseries.index[-1].date()),
        # 兼容旧字段：gdp_growth 现在放 GDP 同比（而非环比折年率），含义见 notes
        "gdp_growth": float(gdp_yoy.iloc[-1]),
        "gdp_growth_qoq": float(fetch("A191RL1Q225SBEA").iloc[-1]),
        "gdp_threshold": g_med,
        "output_gap": b["g_latest"] if b["growth_basis"] == "产出缺口" else None,
        "core_pce_yoy": b["c_latest"],
        "cpi_yoy": float(cpi.iloc[-1]),
        "cpi_yoy_date": str(cpi.index[-1].date()),
        "cpi_threshold": c_med,
        "inflation_basis": b["c_basis"],
        "growth_basis": b["growth_basis"],
        "growth": growth,
        "inflation": inflation,
        "quadrant": quadrant,
        "gdp_history": [[str(i.date()), float(v)] for i, v in gseries.items()],
        "cpi_yoy_history": [[str(i.date()), float(v)] for i, v in cpi.items()],
        "core_pce_history": [[str(i.date()), float(v)] for i, v in core.items()],
        "trajectory": trajectory,
        "trajectory_freq": "季度",
        "recent_window": 12,
        "release_lag": "约 1 个月",
        "quadrant_counts": counts,
        "trajectory_span": [trajectory[0][3], trajectory[-1][3]] if trajectory else None,
        "notes": [
            "v2 定位方法：增长看产出缺口（实际 GDP / CBO 潜在 GDP − 1），通胀看核心 PCE 同比——这是宏观上判断经济冷热的标准变量，不是增速自身的历史排位。",
            f"阈值改为滚动 {TREND_QUARTERS} 季度中位数，随经济结构漂移；当前增长阈值 {g_med:.2f}%、通胀阈值 {c_med:.2f}%。全样本固定中位数会把低增长时代的复苏误判成放缓。",
            "通胀另有美联储 2% 目标作为参照；历史中位数阈值是描述性分界，不是政策目标。",
            "潜在 GDP 是 CBO 估算且含预测值，已截取到实际 GDP 末端，不用预测冒充实际。",
            f"GDP 最新观测 {str(g_actual.index[-1].date())}（季度），通胀为月度，时点必然不同；GDP 初值滞后发布约 1 个月，本图不适合实时择时。",
            "trajectory 每条为 [日期, 通胀同比, 增长口径值, 季度标签, 通胀来源, 象限]；象限名称是描述性标签，不构成预测或投资建议。",
        ],
    }



def overview() -> dict[str, Any]:
    """一次取回全部指标的最新读数，供概览表使用。

    任一指标取数失败不阻断整体，失败项单独标记，绝不用估算值填补。
    """
    rows, failed = [], []
    for sid, info in INDICATORS.items():
        try:
            p = series_payload(sid)
        except Exception as exc:
            failed.append({"id": sid, "name": info["name"], "error": f"{type(exc).__name__}: {exc}"})
            continue
        L = p["latest"]
        rows.append({
            "id": sid, "name": info["name"], "group": info["group"],
            "unit": info["unit"], "freq": info["freq"], "desc": info["desc"],
            "kind": p["kind"],
            "date": L["date"], "value": L["value"],
            "yoy": L["yoy"], "mom": L["mom"], "percentile": L["percentile"],
            "n": p["range"]["n"], "full_start": p["range"]["full_start"],
            "full_end": p["range"]["full_end"],
        })
    order = {g: i for i, g in enumerate(GROUP_ORDER)}
    rows.sort(key=lambda r: (order.get(r["group"], 99), r["id"]))
    return {
        "ok": True,
        "rows": rows,
        "failed": failed,
        "groups": GROUP_ORDER,
        "count": len(rows),
        "source": SOURCE_NAME,
        "notes": [
            "「同比」「环比」按指标性质分别给出百分比变化或百分点差，见各行单位列。",
            "「历史分位」为最新值在最近 N 期滚动样本中的位置（0 最低、100 最高）：比率型指标按原值、水平型指标按同比计算。",
            "所有数值均为 FRED 原始观测或由其直接派生，不含任何插补、外推或估算。",
        ],
    }


# 与权益资产做同期相关时，各指标的取值变换。
#   raw  —— 本身就是比率（利率、增速、失业率），直接用原值
#   yoy  —— 水平型序列，取同比，避免趋势项造成的伪相关
COMPARE_SPEC = [
    ("CPIAUCSL", "CPI 同比", "yoy"),
    ("CPILFESL", "核心 CPI 同比", "yoy"),
    ("PCEPILFE", "核心 PCE 同比", "yoy"),
    ("BAMLH0A0HYM2", "高收益债信用利差", "raw"),
    ("A191RL1Q225SBEA", "实际 GDP 增速", "raw"),
    ("UNRATE", "失业率", "raw"),
    ("FEDFUNDS", "联邦基金利率", "raw"),
    ("DGS10", "10 年期国债收益率", "raw"),
    ("T10Y2Y", "期限利差 10Y−2Y", "raw"),
    ("DCOILWTICO", "WTI 原油价格同比", "yoy"),
    ("DTWEXBGS", "美元指数同比", "yoy"),
    ("M2SL", "M2 同比", "yoy"),
    ("CSUSHPINSA", "房价指数同比", "yoy"),
    ("UMCSENT", "消费者信心指数", "raw"),
]

SHILLER_CSV = BASE / "shiller_ie_data.csv"


def _equity_returns() -> dict[str, dict[str, Any]]:
    """两个权益基准的月度总回报（%）。

    long   —— Shiller 1871 起的实际总回报指数 × CPI 还原的名义总回报；
              数据文件止于 2023-09，胜在样本长，败在不新鲜。
    recent —— FRED SP500，2016-11 起，价格指数不含股息，但更新到最新。

    两个基准口径不同（总回报 vs 价格），因此并列展示而不是拼接；
    读者可以直接比较同一指标在两个样本期里的相关系数是否稳定。
    """
    out: dict[str, dict[str, Any]] = {}

    if SHILLER_CSV.exists():
        df = pd.read_csv(SHILLER_CSV)
        df["date"] = pd.to_datetime(df["date"], errors="coerce")
        df = df.dropna(subset=["date"]).set_index("date").sort_index()
        df["stock_real_tr"] = pd.to_numeric(df["stock_real_tr"], errors="coerce")
        df["cpi"] = pd.to_numeric(df["cpi"], errors="coerce")
        nominal = (df["stock_real_tr"] * df["cpi"]).dropna()
        ret = nominal.pct_change(fill_method=None) * 100
        ret = ret.dropna()
        ret = ret[~ret.index.duplicated(keep="last")]
        if len(ret) > 120:
            out["long"] = {
                "label": "长样本 · Shiller 名义总回报",
                "detail": "Shiller 月度数据（stock_real_tr × CPI，含股息）",
                "span": f"{ret.index[0].date()} ~ {ret.index[-1].date()}",
                "end": str(ret.index[-1].date()),
                "basis": "总回报",
                "stale": True,
                "returns": _floor(ret, "M"),
            }

    sp = fetch("SP500")
    ret_recent = sp.resample("ME").last().pct_change(fill_method=None) * 100
    ret_recent = _floor(ret_recent.dropna(), "M")
    if len(ret_recent) > 24:
        out["recent"] = {
            "label": "近样本 · FRED 标普 500",
            "detail": "FRED SP500（价格指数，不含股息）",
            "span": f"{ret_recent.index[0].date()} ~ {ret_recent.index[-1].date()}",
            "end": str(ret_recent.index[-1].date()),
            "basis": "价格指数",
            "stale": False,
            "returns": ret_recent,
        }
    return out


def _floor(s: pd.Series, rule: str) -> pd.Series:
    """把索引归一到月/季起点。

    Shiller 与 FRED 的月度序列用月初标记，而日频序列 resample('ME') 会得到月末标记；
    不归一会导致两者交集为空——这是最容易踩的对齐陷阱。
    """
    s = s.copy()
    s.index = s.index.to_period(rule).to_timestamp()
    s = s[~s.index.duplicated(keep="last")]
    return s.sort_index()


def _macro_monthly(series_id: str, transform: str) -> pd.Series:
    """把一条宏观序列整理成可与权益收益对齐的月度序列。"""
    info = INDICATORS[series_id]
    s = fetch(series_id)
    if info["freq"] in ("日度", "季度"):
        s = s.resample("ME").last()
    s = s.dropna()
    if transform == "yoy":
        n = 4 if info["freq"] == "季度" else 12
        s = s.pct_change(n, fill_method=None) * 100
    return _floor(s.dropna(), "M")


def _quarterly_returns(eq_m: pd.Series) -> pd.Series:
    """把月度收益复合为季度收益，用于和季度指标对齐。"""
    q = eq_m.resample("QE").apply(lambda x: ((1 + x / 100).prod() - 1) * 100)
    return _floor(q.dropna(), "Q")


def dashboard_series(years: int = 15, start: str | None = None, end: str | None = None) -> dict[str, Any]:
    """概览页用的两张对照图：收益率曲线与通胀。

    日频序列按月取末值再下发，避免概览页为两个小图拉取上兆的原始点。
    这是同一条序列的抽样，不是重新构造。
    start / end（YYYY-MM-DD）可指定自定义时间窗口；不传则取最近 years 年。
    """
    def monthly(sid: str) -> pd.Series:
        s = fetch(sid)
        if INDICATORS[sid]["freq"] == "日度":
            s = s.resample("ME").last()
        return _floor(s.dropna(), "M")

    def pack(d: dict[str, pd.Series]) -> dict[str, Any]:
        common_end = min(s.index[-1] for s in d.values())
        if end:
            common_end = min(common_end, pd.Timestamp(end))
        if start:
            start_ts = pd.Timestamp(start)
        else:
            start_ts = common_end - pd.DateOffset(years=years)
        out = {}
        for label, s in d.items():
            sub = s.loc[start_ts:common_end]
            out[label] = [[str(i.date()), float(v)] for i, v in sub.items()]
        return {"series": out, "start": str(start_ts.date()), "end": str(common_end.date())}

    maturities = {
        "3 个月": "DGS3MO", "1 年期": "DGS1", "2 年期": "DGS2",
        "5 年期": "DGS5", "7 年期": "DGS7", "10 年期": "DGS10", "30 年期": "DGS30",
    }
    yields = {label: monthly(sid) for label, sid in maturities.items()}
    cpi = monthly("CPIAUCSL")
    core = monthly("CPILFESL")
    cpi_yoy = (cpi.pct_change(12, fill_method=None) * 100).dropna()
    core_yoy = (core.pct_change(12, fill_method=None) * 100).dropna()

    return {
        "ok": True,
        "years": years,
        "yields": pack(yields),
        "inflation": pack({"CPI 同比": cpi_yoy, "核心 CPI 同比": core_yoy}),
        "notes": [
            "收益率：美国国债 3 个月、1 年、2 年、5 年、7 年、10 年、30 年到期收益率，按月初观测展示，单位 %。",
            "通胀：CPI 与核心 CPI 的同比增速，按月初观测展示，单位 %。",
            "日频序列按月取末值展示，仅为抽样降采样，未改变观测口径。",
        ],
    }


def macro_asset_compare() -> dict[str, Any]:
    """宏观序列与权益资产的同期相关性，双基准并列 + 滚动稳定性。

    相关不等于因果，也不含领先滞后关系。
    """
    benches = _equity_returns()
    items, failed = [], []

    for sid, label, transform in COMPARE_SPEC:
        try:
            m = _macro_monthly(sid, transform)
        except Exception as exc:
            failed.append({"id": sid, "error": f"{type(exc).__name__}: {exc}"})
            continue

        freq = INDICATORS[sid]["freq"]
        quarterly = freq == "季度"
        unit = "季度" if quarterly else "月度"
        row: dict[str, Any] = {
            "id": sid, "macro": label, "transform": transform,
            "unit": unit, "corr": {}, "rolling": {}, "lead_lag": {},
        }

        for key, bench in benches.items():
            eq = _quarterly_returns(bench["returns"]) if quarterly else bench["returns"]
            mq = _floor(m.resample("QE").last().dropna(), "Q") if quarterly else m
            joined = pd.concat([mq.rename("macro"), eq.rename("eq")], axis=1).dropna()
            if len(joined) < 12:
                row["corr"][key] = None
                continue

            corr = float(joined["macro"].corr(joined["eq"]))
            row["corr"][key] = {
                "r": corr, "n": int(len(joined)),
                "start": str(joined.index[0].date()), "end": str(joined.index[-1].date()),
            }

            # 滚动窗口：月度 60 期（5 年），季度 20 期（5 年）。
            # 看系数是否随时间漂移，比单个全样本数字更有信息量。
            win = 20 if quarterly else 60
            roll = joined["macro"].rolling(win, min_periods=int(win * 0.8)).corr(joined["eq"])
            row["rolling"][key] = [
                [str(i.date()), float(v)] for i, v in roll.dropna().items()
            ]

            # 领先滞后结构：k>0 表示宏观指标领先权益 k 期（用 macro[t-k] 对 eq[t]）。
            # 宏观研究里最有价值的往往是领先关系，同期相关看不到。
            max_lag = 12 if not quarterly else 6
            lags = []
            for k in range(-max_lag, max_lag + 1):
                if k == 0:
                    r = corr
                else:
                    r = float(joined["macro"].shift(k).corr(joined["eq"]))
                lags.append([k, r if np.isfinite(r) else None])
            valid = [(k, r) for k, r in lags if r is not None]
            best = max(valid, key=lambda x: abs(x[1])) if valid else None
            row["lead_lag"][key] = {
                "lags": lags,
                "best_lag": best[0] if best else None,
                "best_r": best[1] if best else None,
                "interpretation": (
                    "宏观领先权益" if best and best[0] > 0 else
                    ("宏观滞后于权益" if best and best[0] < 0 else "同期最强")
                ) if best else None,
            }

        if not any(v for v in row["corr"].values()):
            failed.append({"id": sid, "error": "两个基准下样本都不足"})
            continue
        items.append(row)

    def sort_key(x):
        vals = [v["r"] for v in x["corr"].values() if v]
        return -max((abs(v) for v in vals), default=0)

    items.sort(key=sort_key)
    return {
        "ok": True,
        "items": items,
        "failed": failed,
        "benches": {
            key: {k: v for k, v in b.items() if k != "returns"}
            for key, b in benches.items()
        },
        "notes": [
            "两个权益基准口径不同：Shiller 为含股息总回报但止于 2023-09；FRED SP500 更新到最新但不含股息，且仅 2016-11 起。两者并列，不拼接。",
            "相关性 = 权益月/季度收益与宏观指标同期取值的 Pearson 相关系数；滚动窗口为 5 年。",
            "水平型序列（物价、货币、油价、美元、房价）先取同比以避免共同趋势造成的伪相关；比率型序列（利率、失业率、增速、利差）用原值。",
            "若两个基准的系数符号相反或量级差异很大，说明结论对样本期高度敏感，不应据此下判断。",
            "lead_lag 给出 k=−12…+12 期相关系数：k>0 表示宏观指标领先权益 k 期（用 macro[t−k] 对 eq[t]）；best_lag 是绝对值最大的那个 lag。领先相关不等于因果，也不能直接当作交易信号。",
            "同期相关与领先相关都不等于因果；宏观与资产常共同受第三因素（政策、流动性）驱动。",
        ],
    }


# ---------------------------------------------------------------------------
# 研究信号：实际利率 / Sahm Rule / 收益率曲线 / 数据新鲜度
# ---------------------------------------------------------------------------

def _episodes(flags: pd.Series) -> list[dict[str, Any]]:
    """把布尔序列转成连续为真的区间列表。"""
    out: list[dict[str, Any]] = []
    start = None
    for ts, v in flags.items():
        if bool(v) and start is None:
            start = ts
        elif not bool(v) and start is not None:
            out.append({"start": str(start.date()), "end": str(ts.date())})
            start = None
    if start is not None:
        out.append({"start": str(start.date()), "end": str(flags.index[-1].date())})
    return out


def signals() -> dict[str, Any]:
    """四个有明确金融含义的宏观信号，全部由 FRED 原始序列直接计算。"""
    out: dict[str, Any] = {"ok": True, "parts": {}}
    errors: list[str] = []

    def need(*ids: str) -> bool:
        for sid in ids:
            if sid not in INDICATORS:
                errors.append(f"缺少指标定义：{sid}")
                return False
        return True

    def monthly(sid: str) -> pd.Series:
        s = fetch(sid)
        if INDICATORS[sid]["freq"] == "日度":
            s = s.resample("ME").last()
        return _floor(s.dropna(), "M")

    # ---- 实际利率 = 名义 10Y − 10 年盈亏平衡通胀率 --------------------------
    if need("DGS10", "T10YIE"):
        try:
            nom, be = monthly("DGS10"), monthly("T10YIE")
            j = pd.concat([nom.rename("nom"), be.rename("be")], axis=1).dropna()
            j["real"] = j["nom"] - j["be"]
            j = j.loc[j.index >= j.index[-1] - pd.DateOffset(years=15)]
            out["parts"]["real_rate"] = {
                "nominal": float(j["nom"].iloc[-1]),
                "breakeven": float(j["be"].iloc[-1]),
                "real": float(j["real"].iloc[-1]),
                "date": str(j.index[-1].date()),
                "points": [[str(i.date()), float(r["real"])] for i, r in j.iterrows()],
                "notes": [
                    "10 年期实际利率 = 10 年期名义国债收益率 − 10 年期盈亏平衡通胀率（T10YIE）。",
                    "盈亏平衡通胀率含通胀风险溢价，不等同于市场对未来通胀的无偏预测。",
                    "实际利率是贴现率的核心组成，与长久期资产估值负相关；这是会计恒等式，不是因果结论。",
                ],
            }
        except Exception as exc:
            errors.append(f"实际利率：{type(exc).__name__}: {exc}")

    # ---- Sahm Rule 衰退指标 ------------------------------------------------
    if need("SAHMREALTIME"):
        try:
            sahm = monthly("SAHMREALTIME")
            eps = _episodes(sahm >= 0.5)
            out["parts"]["sahm"] = {
                "value": float(sahm.iloc[-1]),
                "date": str(sahm.index[-1].date()),
                "threshold": 0.5,
                "triggered": bool(sahm.iloc[-1] >= 0.5),
                "points": [[str(i.date()), float(v)] for i, v in sahm.items()],
                "episodes": eps[-6:],
                "notes": [
                    "Sahm Rule：失业率三个月移动平均相对过去 12 个月最低点的上升幅度。",
                    "原论文触发线为 0.50 个百分点；该序列为 FRED 提供的实时口径（SAHMREALTIME），不使用事后修订数据。",
                    "触发只是历史经验规律，不等于衰退已被确认；NBER 的衰退认定由专门委员会发布，滞后很久。",
                ],
            }
        except Exception as exc:
            errors.append(f"Sahm Rule：{type(exc).__name__}: {exc}")

    # ---- 收益率曲线 --------------------------------------------------------
    if need("DGS3MO", "DGS2", "DGS10"):
        try:
            m3, y2, y10 = monthly("DGS3MO"), monthly("DGS2"), monthly("DGS10")
            j = pd.concat([m3.rename("m3"), y2.rename("y2"), y10.rename("y10")], axis=1).dropna()
            j["s10_3m"] = j["y10"] - j["m3"]
            j["s10_2y"] = j["y10"] - j["y2"]
            eps = _episodes(j["s10_3m"] < 0)
            for e in eps:
                a = pd.Timestamp(e["start"]); b = pd.Timestamp(e["end"])
                e["months"] = int(round((b - a).days / 30.44)) + 1
            recent = j.loc[j.index >= j.index[-1] - pd.DateOffset(years=15)]
            out["parts"]["curve"] = {
                "m3": float(j["m3"].iloc[-1]), "y2": float(j["y2"].iloc[-1]),
                "y10": float(j["y10"].iloc[-1]),
                "spread_10y3m": float(j["s10_3m"].iloc[-1]),
                "spread_10y2y": float(j["s10_2y"].iloc[-1]),
                "date": str(j.index[-1].date()),
                "inverted": bool(j["s10_3m"].iloc[-1] < 0),
                "points": [[str(i.date()), float(r["s10_3m"]), float(r["s10_2y"])]
                           for i, r in recent.iterrows()],
                "inversions": eps[-8:],
                "notes": [
                    "期限利差 = 10 年期收益率 − 3 个月（或 2 年）收益率，负值为倒挂。",
                    "美国 10Y−3M 倒挂历史上多次先于衰退出现，但时滞不稳定，也存在假信号。",
                    "曲线由货币政策预期、期限溢价和供需共同决定，不能只解释为增长预测。",
                ],
            }
        except Exception as exc:
            errors.append(f"收益率曲线：{type(exc).__name__}: {exc}")

    # ---- 数据新鲜度 --------------------------------------------------------
    rows = []
    all_dates = []
    FORECAST_SERIES = {"GDPPOT"}  # CBO 潜在 GDP 含预测期，不能当"最新实际观测"基准
    for sid, info in INDICATORS.items():
        try:
            s = fetch(sid)
            d = s.index[-1]
            if sid not in FORECAST_SERIES:
                all_dates.append(d)
            rows.append({"id": sid, "name": info["name"], "group": info["group"],
                         "freq": info["freq"], "date": str(d.date()),
                         "forecast_tail": sid in FORECAST_SERIES})
        except Exception as exc:
            rows.append({"id": sid, "name": info["name"], "group": info["group"],
                         "freq": info["freq"], "date": None,
                         "error": f"{type(exc).__name__}: {exc}"})
    if all_dates:
        asof = max(all_dates)
        # FRED 月度序列用月初标记（2026-10-01 代表整个 10 月），季度同理
        # （2026-07-01 代表 Q3）。直接从标记日算滞后会系统性高估约一个
        # 月；应先换算到观测期结束，再和最新观测日比较。
        limit = {"日度": 10, "月度": 25, "季度": 60}
        for r in rows:
            if not r["date"]:
                r["lag_days"] = None
                continue
            d = pd.Timestamp(r["date"])
            if r["freq"] == "月度":
                d = d + pd.DateOffset(months=1)
            elif r["freq"] == "季度":
                d = d + pd.DateOffset(months=3)
            lag = (asof - d).days
            r["lag_days"] = int(lag)
            r["stale"] = bool(lag > limit.get(r["freq"], 25))
        out["parts"]["freshness"] = {
            "asof": str(asof.date()),
            "rows": rows,
            "thresholds": limit,
            "notes": [
                "滞后天数从观测期结束日算到本表最新观测日：FRED 月度/季度序列以月初标记，已换算到月末/季末，避免高估约一个月。",
                "不同频率的正常发布节奏不同：日度 >10 天、月度 >25 天、季度 >60 天视为滞后。",
                "潜在 GDP（GDPPOT）含 CBO 预测到 2036 年，已从「最新实际观测」基准中排除，否则会把所有序列误判为滞后十年；该条本身也不参与滞后比较。",
                "滞后不等于数据错误，但跨指标比较时应确认时点是否对齐。",
            ],
        }

    # ---- 货币政策立场：实际政策利率 + 泰勒规则 ------------------------------
    if need("FEDFUNDS", "PCEPILFE", "GDPC1", "GDPPOT"):
        try:
            ff = monthly("FEDFUNDS")                       # 名义政策利率，%
            inf = (fetch("PCEPILFE").pct_change(12, fill_method=None) * 100).dropna()  # 核心 PCE 同比
            gap = _output_gap()                            # 产出缺口，%
            j = pd.concat([ff.rename("ff"), inf.rename("inf")], axis=1).dropna()
            real_policy = j["ff"] - j["inf"]               # 实际政策利率（用当期核心通胀）
            j = j.loc[j.index >= j.index[-1] - pd.DateOffset(years=15)]
            rp = real_policy.reindex(j.index)

            # 泰勒规则（1993 经典式）：i* = r* + π + 0.5(π−π*) + 0.5·产出缺口
            # r*=2%、π*=2% 为常用中性假设；产出缺口是季度，前推到月末对齐。
            r_star, pi_star = 2.0, 2.0
            gap_m = gap.resample("ME").last().reindex(j.index.union(gap.resample("ME").last().index)).ffill() if gap is not None else None
            taylor = None
            stance = None
            if gap_m is not None:
                g_aligned = gap_m.reindex(j.index)
                taylor = r_star + j["inf"] + 0.5 * (j["inf"] - pi_star) + 0.5 * g_aligned
                taylor = taylor.dropna()
                if len(taylor):
                    stance = float(j["ff"].reindex(taylor.index).iloc[-1] - taylor.iloc[-1])
            out["parts"]["policy"] = {
                "date": str(j.index[-1].date()),
                "fed_funds": float(j["ff"].iloc[-1]),
                "core_pce_yoy": float(j["inf"].iloc[-1]),
                "real_policy_rate": float(rp.dropna().iloc[-1]),
                "neutral_assumption": {"r_star": r_star, "pi_star": pi_star},
                "taylor_rate": float(taylor.iloc[-1]) if taylor is not None and len(taylor) else None,
                "stance_pp": stance,
                "points": [[str(i.date()), float(v)] for i, v in rp.dropna().items()],
                "notes": [
                    "实际政策利率 = 联邦基金利率 − 核心 PCE 同比；衡量货币政策实际松紧，比单看名义利率更有意义。",
                    "用当期通胀而非预期通胀，属事后口径；通胀回落时实际利率会机械上升，解读需注意。",
                    "泰勒规则：i* = r* + π + 0.5(π−2%) + 0.5×产出缺口，取 r*=2%、π*=2% 为中性假设。",
                    "stance_pp = 联邦基金利率 − 泰勒建议值；正数表示政策比规则建议更紧，负数更松。规则只是参照，不是 prescribe。",
                ],
            }
        except Exception as exc:
            errors.append(f"政策立场：{type(exc).__name__}: {exc}")

    # ---- 信用利差（高收益债 OAS）-------------------------------------------
    if need("BAMLH0A0HYM2"):
        try:
            oas = monthly("BAMLH0A0HYM2")
            j = oas.loc[oas.index >= oas.index[-1] - pd.DateOffset(years=15)]
            val = float(oas.iloc[-1])
            hist = float(oas.median())
            hi = float(oas.quantile(0.90))
            eps = _episodes(oas >= hi)
            out["parts"]["credit"] = {
                "value": val, "date": str(oas.index[-1].date()),
                "median": hist, "stress_line": hi,
                "stressed": bool(val >= hi),
                "points": [[str(i.date()), float(v)] for i, v in j.items()],
                "episodes": eps[-6:],
                "notes": [
                    "ICE 美国高收益债期权调整利差（OAS），相对同期限国债的额外补偿；信用压力上升时走阔。",
                    "压力线取全样本 90% 分位；越过压力线说明高收益债市场要求显著更高的风险补偿。",
                    "信用利差常先于股市反映衰退风险，但也会因流动性冲击短期跳升，不等同于违约潮。",
                ],
            }
        except Exception as exc:
            errors.append(f"信用利差：{type(exc).__name__}: {exc}")

    # ---- 就业市场松紧：职位空缺 / 失业率（贝弗里奇视角）--------------------
    if need("JTSJOL", "UNRATE"):
        try:
            jv = monthly("JTSJOL")
            ur = monthly("UNRATE")
            j = pd.concat([jv.rename("j"), ur.rename("u")], axis=1).dropna()
            ratio = j["j"] / j["u"]                     # 每 1% 失业对应的空缺数
            out["parts"]["labor"] = {
                "date": str(j.index[-1].date()),
                "openings": float(j["j"].iloc[-1]),
                "unrate": float(j["u"].iloc[-1]),
                "openings_per_unemployed_pct": float(ratio.iloc[-1]),
                "points": [[str(i.date()), float(v)] for i, v in ratio.loc[ratio.index >= ratio.index[-1] - pd.DateOffset(years=15)].items()],
                "notes": [
                    "贝弗里奇曲线视角：职位空缺 / 失业率衡量每单位失业对应的岗位需求；越高说明就业市场越紧。",
                    "空缺数与失业率口径不同（存量 vs 比率），比值仅作趋势参照，不是严格的经济学比率。",
                    "空缺回落而失业率未升，可能意味着匹配效率下降，而非劳动力市场走弱；需结合时薪增速判断。",
                ],
            }
        except Exception as exc:
            errors.append(f"就业松紧：{type(exc).__name__}: {exc}")

    # ---- 综合衰退信号计分板 ------------------------------------------------
    try:
        indicators = []
        # 1) Sahm 触发
        sahm_part = out["parts"].get("sahm")
        if sahm_part:
            indicators.append({"key": "sahm", "name": "Sahm 规则", "fired": bool(sahm_part["triggered"]),
                               "value": sahm_part["value"], "threshold": sahm_part["threshold"],
                               "detail": "失业率三个月均值较 12 个月低点上升 ≥0.50pp"})
        # 2) 收益率曲线倒挂
        curve_part = out["parts"].get("curve")
        if curve_part:
            indicators.append({"key": "curve", "name": "期限利差倒挂", "fired": bool(curve_part["inverted"]),
                               "value": curve_part["spread_10y3m"], "threshold": 0,
                               "detail": "10Y−3M 利差为负（历史上多次先于衰退）"})
        # 3) 信用利差压力
        credit_part = out["parts"].get("credit")
        if credit_part:
            indicators.append({"key": "credit", "name": "信用利差压力", "fired": bool(credit_part["stressed"]),
                               "value": credit_part["value"], "threshold": credit_part["stress_line"],
                               "detail": "高收益债 OAS 越过历史 90% 分位"})
        # 4) 产出缺口转负
        b = _cycle_basis()
        indicators.append({"key": "output_gap", "name": "产出缺口为负", "fired": bool(b["g_latest"] < 0),
                           "value": b["g_latest"], "threshold": 0,
                           "detail": "实际 GDP 低于潜在产出，存在闲置产能"})
        fired = sum(1 for x in indicators if x["fired"])
        n = len(indicators)
        level = "高" if fired >= 3 else ("中" if fired == 2 else ("低" if fired == 1 else "无"))
        out["parts"]["recession_score"] = {
            "fired": fired, "total": n, "level": level,
            "indicators": indicators,
            "notes": [
                "计分板把四个成熟信号并列展示，每个信号独立判断，合计只表示「同时亮灯的个数」，不是衰退概率。",
                "历史经验中单一信号常有假阳性（如 2019 年曲线倒挂后未立即衰退），多信号共振才更值得关注。",
                "各信号发布频率不同、时点不同；这是描述性汇总，不构成预测或投资建议。",
            ],
        }
    except Exception as exc:
        errors.append(f"衰退计分板：{type(exc).__name__}: {exc}")

    out["errors"] = errors
    return out


def _bootstrap_ci(vals: pd.Series, fn, n_boot: int = 2000, seed: int = 7):
    """对季度收益序列做有放回自助抽样，给统计量的 95% 置信区间。"""
    a = np.asarray(vals, dtype=float)
    if len(a) < 8:
        return (None, None)
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(n_boot):
        sample = rng.choice(a, size=len(a), replace=True)
        try:
            out.append(fn(sample))
        except Exception:
            pass
    if not out:
        return (None, None)
    return (float(np.percentile(out, 2.5)), float(np.percentile(out, 97.5)))


def _annualized(v):
    v = np.asarray(v, dtype=float)
    if len(v) == 0 or np.any(v <= -1):
        return float('nan')
    return (float(np.prod(1 + v)) ** (4 / len(v)) - 1) * 100


def regime_returns() -> dict[str, Any]:
    """永久组合在不同宏观象限下的历史季度表现。

    每季收益归属于**上一季度**的象限（Q-1 象限 → Q 收益），
    这是投资时钟研究的标准滞后一期设定。注意这不是严格可交易的策略回测：
    Q-1 的 GDP 通常在 Q 季的第二个月才发布，Q 季初约一个月内该信息尚不可得。
    详见 notes。
    """
    try:
        import permanent_portfolio as pp
        result = pp.backtest_permanent_portfolio(
            "1947-01-01", "2023-08-01", 1_000_000,
            source="classic", rebalance="annual", fee_rate=0.0,
        )
        nav = result.values.dropna()
    except Exception as exc:
        return {"ok": False, "error": f"回测失败：{type(exc).__name__}: {exc}"}

    mret = nav.pct_change(fill_method=None).dropna()
    qret = ((1 + mret).resample("QE").prod() - 1).dropna()
    # 去掉首尾不完整的季度：回测起点/终点不在季末，不足 3 个月的
    # 季度收益和完整季度不可比。
    counts = mret.resample("QE").count()
    qret = qret[counts.reindex(qret.index) == 3]

    # 与周期定位共用同一套 v2 象限标签（产出缺口 + 滚动阈值），
    # 避免三处各自用全样本中位数造成口径漂移。
    basis = _cycle_basis()
    quad_by_q = basis["quad_by_q"]

    rows = []
    for name in ("复苏", "过热", "滞胀", "衰退压力"):
        picks = []
        for ts, ret in qret.items():
            q = ts.to_period("Q") - 1  # 上一季度象限，避免前视
            if quad_by_q.get(q) == name:
                picks.append(float(ret))
        if len(picks) < 8:
            continue
        s = pd.Series(picks)
        annual = _annualized(s.values)
        lo, hi = _bootstrap_ci(s, _annualized)
        rows.append({
            "quadrant": name, "n": len(picks),
            "annualized": annual,
            "annualized_ci95": [lo, hi],
            "avg_quarter": float(s.mean()) * 100,
            "vol": float(s.std(ddof=1)) * 100,
            "win_rate": float((s > 0).mean()) * 100,
            "worst": float(s.min()) * 100,
        })

    return {
        "ok": True,
        "span": f"{qret.index[0].date()} ~ {qret.index[-1].date()}",
        "portfolio": "永久组合 · classic 月频总回报数据 · 年度再平衡 · 零费率",
        "rows": rows,
        "notes": [
            "收益按滞后一期象限归类（Q-1 象限 → Q 收益），比用当季象限更保守；但 Q-1 的 GDP 通常在 Q 季第二个月才发布，Q 季初约一个月内该信息尚不可得，因此这不是严格可实时执行的策略回测。",
            "象限判定 v2：产出缺口（实际/潜在 GDP−1）判断冷热、核心 PCE 同比判断通胀，阈值为滚动 20 年中位数，随经济结构漂移。",
            "年化收益由该象限内季度收益几何平均换算；annualized_ci95 是对季度收益做 2000 次有放回自助抽样得到的年化收益 95% 置信区间——区间越宽说明样本越不可靠。",
            "各象限样本量不等且跨越不同年代，不能把差异直接归因于宏观环境；未计交易成本与税费。",
            "这是历史归因描述，不是可交易策略，也不构成投资建议。",
        ],
    }


def asset_by_quadrant() -> dict[str, Any]:
    """按增长×通胀象限归因四类资产的历史表现。

    用 classic 数据集的股票 / 长期国债 / 黄金 / 现金月频总回报指数，
    同一数据源、同一口径，可直接横向比较。每季收益归属于**上一季度**
    的象限，避免把当季末才确认的 GDP 用在当季收益上。

    这是历史统计归因：回答「在这个象限里，历史上哪类资产表现相对好」，
    不回答「现在该买什么」。不构成预测，也不构成投资建议。
    """
    try:
        cp = BASE / "classic_prices_four_1926.csv"
        if not cp.exists():
            raise RuntimeError("缺少 classic_prices_four_1926.csv")
        df = pd.read_csv(cp, encoding="utf-8-sig", index_col=0, parse_dates=True)
        needed = ["股票", "长期国债", "黄金", "现金"]
        missing = [c for c in needed if c not in df.columns]
        if missing:
            raise RuntimeError(f"classic 数据缺少列：{missing}")
        df = df[needed].apply(pd.to_numeric, errors="coerce").dropna()
        df = df[df > 0].sort_index()
        mret = df.pct_change(fill_method=None).dropna()
    except Exception as exc:
        return {"ok": False, "error": f"资产数据读取失败：{type(exc).__name__}: {exc}"}

    qret = ((1 + mret).resample("QE").prod() - 1).dropna()
    counts = mret.resample("QE").count()
    qret = qret[(counts.reindex(qret.index) == 3).all(axis=1)]

    # 当前象限
    try:
        cy = cycle_snapshot()
    except Exception as exc:
        return {"ok": False, "error": f"周期定位失败：{type(exc).__name__}: {exc}"}

    # 共用 v2 象限标签（产出缺口 + 核心 PCE + 滚动阈值）
    basis = _cycle_basis()
    quad_by_q = basis["quad_by_q"]

    order = ("复苏", "过热", "滞胀", "衰退压力")
    matrix: dict[str, list[dict[str, Any]]] = {q: [] for q in order}
    for ts in qret.index:
        q = ts.to_period("Q") - 1
        label = quad_by_q.get(q)
        if label not in matrix:
            continue
        for asset in needed:
            matrix[label].append({
                "asset": asset, "ret": float(qret.at[ts, asset]),
                "quarter": str(ts.date()), "from_quarter": str(q),
            })

    def summarize(items: list[dict[str, Any]], asset: str) -> dict[str, Any] | None:
        vals = pd.Series([x["ret"] for x in items if x["asset"] == asset])
        cvals = pd.Series([x["ret"] for x in items if x["asset"] == "现金"])
        if len(vals) < 8:
            return None
        annual = _annualized(vals.values)
        lo, hi = _bootstrap_ci(vals, _annualized)
        vol = float(vals.std(ddof=1)) * np.sqrt(4) * 100
        # 无风险利率用同期现金收益，而不是 0。否则现金自己波动极小、
        # 夏普会被算到 3 以上，看起来比股票还"优"，那是口径造成的假象。
        excess = vals - cvals.reindex(vals.index)
        cash_annual = (float((1 + cvals).prod()) ** (4 / len(cvals)) - 1) * 100
        sharpe = float(excess.mean() * 4 / (vals.std(ddof=1) * np.sqrt(4))) \
            if vals.std(ddof=1) > 0 else None
        return {
            "asset": asset, "n": int(len(vals)),
            "annualized": annual,
            "annualized_ci95": [lo, hi],
            "avg_quarter": float(vals.mean()) * 100,
            "vol_annual": vol,
            "win_rate": float((vals > 0).mean()) * 100,
            "worst": float(vals.min()) * 100,
            "sharpe": sharpe,
            "excess_annual": annual - cash_annual,
            "sharpe_note": "夏普按季度算术超额×4 / 年化波动；超额收益列是几何年化之差，两者算法不同不可直接换算",
        }

    full = {
        q: [r for a in needed if (r := summarize(items, a))]
        for q, items in matrix.items()
    }
    for q in full:
        full[q].sort(key=lambda r: -r["annualized"])

    current = cy["quadrant"]
    return {
        "ok": True,
        "current": {
            "quadrant": current,
            "date": cy["date"],
            "growth": cy["growth"], "inflation": cy["inflation"],
            "gdp_growth": cy["gdp_growth"], "cpi_yoy": cy["cpi_yoy"],
        },
        "span": f"{qret.index[0].date()} ~ {qret.index[-1].date()}",
        "source": "classic_prices_four_1926.csv · 月频总回报指数（含股息与利息再投资）",
        "assets": needed,
        "quadrants": order,
        "by_quadrant": full,
        "notes": [
            "本表回答的是：在当前象限里，四类资产历史上哪个表现更好。它不预测未来，也不构成投资建议。",
            "每季收益按滞后一期象限归类（Q-1 → Q），比同期归因保守；但 Q-1 的 GDP 在 Q 季第二个月才发布，Q 季初约一个月内信息尚不可得，因此本表是历史统计归因，不是可实时执行的策略。",
            "象限判定 v2：产出缺口判断冷热、核心 PCE 同比判断通胀，阈值为滚动 20 年中位数（非全样本固定值）。",
            "年化由该象限季度收益几何平均换算；annualized_ci95 为 2000 次自助抽样的 95% 置信区间，区间跨 0 说明该优势在统计上不可靠。波动按 √4 年化；超额与夏普以同期现金为无风险基准。",
            "classic 数据到 2023-08，象限定位到最新观测；历史归因区间与当前时点并不重合。",
            "各象限样本跨越不同年代、样本量不等，且有幸存者与数据源偏差；不要把历史排序当成未来规律。",
            "四类资产都是总回报口径，但股票/黄金/国债/现金的风险来源完全不同，波动与回撤不可直接等同看待。",
        ],
    }
