# -*- coding: utf-8 -*-
"""黄金因子层：上海金基准价 × 宏观驱动因子的实证关系。

设计原则（重要）：
  1. 影响方向和强度必须由真实历史数据算出来，不能写死权重。
  2. 每个因子同时给「理论符号」和「实证符号」，不一致时明确标记，
     让读者自己判断是数据噪声还是机制变了。
  3. 强度用标准化 beta（因子变动 1 个标准差 → 黄金月收益变动几个标准差）
     和 Pearson r 两个口径；beta 可跨因子比较，r 反映稳定性。
  4. 上海金是人民币计价，美元指数对它的影响既含金价美元端的负向、
     又含汇率端的正向，方向不先验断定，交给实证。
  5. 样本不足的因子（信用利差只有 2023-12 起）明确标注短样本，不给滚动值。

黄金价格：akshare spot_golden_benchmark_sge（上海黄金交易所基准价，早盘价）。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

import macro_data as md

BASE = Path(__file__).resolve().parent
CACHE_DIR = BASE / ".pp_cache" / "gold"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

ROLL_MONTHS = 60


def _gold_price() -> pd.Series:
    """上海金基准价（元/克），早盘价；带磁盘缓存。"""
    p = CACHE_DIR / "sge_gold.csv"
    if p.exists():
        s = pd.read_csv(p, index_col=0, parse_dates=True).iloc[:, 0]
        s = pd.to_numeric(s, errors="coerce").dropna().sort_index()
        if len(s):
            return s
    import akshare as ak
    df = ak.spot_golden_benchmark_sge()
    col = "早盘价" if "早盘价" in df.columns else df.columns[-1]
    s = pd.Series(pd.to_numeric(df[col], errors="coerce").to_numpy(),
                  index=pd.DatetimeIndex(pd.to_datetime(df["交易时间"])),
                  name="SGE").dropna().sort_index()
    s = s[~s.index.duplicated(keep="last")]
    try:
        s.rename("value").to_csv(p, encoding="utf-8-sig")
    except OSError:
        pass
    return s


def _monthly_last(s: pd.Series) -> pd.Series:
    return s.resample("ME").last().dropna()


def _factor_monthly(sid: str, transform: str) -> pd.Series:
    """把因子转成月度序列。transform: raw(水平) / diff(一阶差分)。"""
    s = _monthly_last(md.fetch(sid))
    return s.diff() if transform == "diff" else s


# 因子定义：id, 名称, 理论符号(+1 正向 / −1 负向 / 0 不确定), 序列, 变换, 解释
# 全部用「因子月度变化」对「黄金月度收益」——金融研究的标准设定。
# 用因子水平值对收益做相关会得到接近 0 的伪结果：利率 4% 这个水平本身
# 不驱动黄金涨跌，是利率「上升/下降」驱动。
FACTOR_SPEC = [
    ("real_rate", "实际利率（10Y）", -1, "DGS10", "diff",
     "名义 10Y − 盈亏平衡通胀的变化率，黄金作为零息资产的贴现率；理论负向。", "long"),
    ("usd", "美元广义汇率", 0, "DTWEXBGS", "diff",
     "上海金以人民币计价：美元金价端为负向，人民币汇率端为正向；方向交给实证。", "long"),
    ("breakeven", "通胀预期（10Y）", +1, "T10YIE", "diff",
     "盈亏平衡通胀率的变化，通胀对冲需求；理论正向。", "long"),
    ("fedfunds", "联邦基金利率", -1, "FEDFUNDS", "diff",
     "政策利率变化，影响持金机会成本；理论负向。", "long"),
    ("credit", "信用利差（OAS）", +1, "BAMLH0A0HYM2", "diff",
     "高收益债利差变化，避险需求；理论正向。仅 2023-12 起，样本短。", "short"),
]


def _factor_series(sid: str, transform: str) -> pd.Series:
    if transform == "yoy":
        return _monthly_last(md.fetch(sid)).pct_change(12, fill_method=None) * 100
    return _factor_monthly(sid, transform)


def _stats(gold_ret: pd.Series, fac_change: pd.Series) -> dict[str, Any]:
    """算全样本与滚动的 r / 标准化 beta。"""
    j = pd.concat([gold_ret.rename("g"), fac_change.rename("f")], axis=1).dropna()
    n = len(j)
    if n < 12:
        return {"n": n, "r": None, "beta": None, "rolling": []}
    r = float(j["g"].corr(j["f"]))
    # 标准化 beta：两个序列各自除以标准差后的回归斜率 = 相关系数 × (σg/σf)...
    # 这里直接对 z-score 回归，斜率 = r（因为 z-score 后方差均为 1），
    # 因此另给「原始量纲 beta」：因子变动 1 单位 → 黄金收益变动多少百分点。
    sd_f = float(j["f"].std(ddof=1))
    slope = float(np.cov(j["g"], j["f"], ddof=1)[0, 1] / (sd_f ** 2)) if sd_f > 0 else None
    roll = []
    if n >= ROLL_MONTHS + 12:
        rr = j["g"].rolling(ROLL_MONTHS, min_periods=36).corr(j["f"])
        roll = [[str(i.date()), float(v)] for i, v in rr.dropna().items()]
    return {
        "n": n,
        "start": str(j.index[0].date()),
        "end": str(j.index[-1].date()),
        "r": r,
        "beta_per_unit": slope,   # 因子 +1 单位 → 黄金月收益 +slope 个百分点
        "rolling": roll,
        "latest_r": roll[-1][1] if roll else None,
    }


def gold_factor_payload() -> dict[str, Any]:
    """黄金因子全景：价格位置 + 各因子的实证影响方向与强度。"""
    price = _gold_price()
    pmonth = _monthly_last(price)
    pret = pmonth.pct_change(fill_method=None) * 100

    factors = []
    for fid, name, theory, sid, transform, desc, span in FACTOR_SPEC:
        try:
            f = _factor_series(sid, transform)
            st = _stats(pret, f)
            latest = float(f.dropna().iloc[-1]) if f.dropna().size else None
            empirical = st["r"]
            # 方向判定：滚动最近 r 优先，否则全样本 r
            eff = st["latest_r"] if st["latest_r"] is not None else empirical
            if eff is None:
                direction = 0
            else:
                direction = 1 if eff > 0.05 else (-1 if eff < -0.05 else 0)
            aligned = None if (theory == 0 or eff is None) else (1 if np.sign(eff) == np.sign(theory) else 0)
            factors.append({
                "id": fid, "name": name, "theory_sign": theory,
                "series_id": sid, "transform": transform,
                "value": latest, "value_date": str(f.dropna().index[-1].date()) if f.dropna().size else None,
                "direction": direction, "aligned_with_theory": aligned,
                "strength": abs(eff) if eff is not None else None,
                "r": empirical, "latest_r": st["latest_r"],
                "beta_per_unit": st["beta_per_unit"], "n": st["n"],
                "start": st.get("start"), "end": st.get("end"),
                "rolling": st["rolling"], "short_sample": span == "short",
                "desc": desc,
            })
        except Exception as exc:
            factors.append({
                "id": fid, "name": name, "theory_sign": theory,
                "error": f"{type(exc).__name__}: {exc}", "direction": 0, "strength": None,
            })

    # 价格位置：当前在近 5 年月度序列里的分位
    recent = pmonth.loc[pmonth.index >= pmonth.index[-1] - pd.DateOffset(years=5)]
    pct = float(recent.rank(pct=True).iloc[-1] * 100) if len(recent) >= 12 else None
    yoy = float(pmonth.pct_change(12, fill_method=None).iloc[-1] * 100) if len(pmonth) > 12 else None

    return {
        "ok": True,
        "asset": "黄金（上海金基准价 · 人民币计价）",
        "price": {
            "value": float(price.iloc[-1]), "date": str(price.index[-1].date()),
            "unit": "元/克", "percentile_5y": pct, "yoy": yoy,
            "points": [[str(i.date()), float(v)] for i, v in pmonth.items()],
        },
        "factors": factors,
        "notes": [
            "方向与强度全部由真实历史数据计算：方向取最近 60 个月滚动相关系数的符号，强度取 |r|；理论符号仅作对照，不一致时单独标记。",
            "beta_per_unit 表示因子月度变化 1 个单位（利率为 1 个百分点、汇率为 1%）对应黄金月收益变动多少个百分点；用因子差分而非水平值对收益，避免接近 0 的伪结果。",
            "这是相关性归因，不是因果模型；黄金同时受避险、通胀、实际利率、汇率和央行购金驱动，单因子解释力有限。",
            "上海金以人民币计价，美元指数方向不先验假定，由实证决定；其与美元金价的逻辑不同。",
            "信用利差序列仅 2023-12 起（FRED 授权限制），样本约 3 年，强度结论不稳，已标 short_sample。",
            "本工具描述历史关系，不预测价格，也不构成投资建议。",
        ],
    }
