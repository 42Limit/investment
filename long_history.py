# -*- coding: utf-8 -*-
"""全球经典指数长历史：永久投资组合（月频、总回报口径）。

定位
----
不再局限 A 股老基金 / 场内 ETF，改用永久组合最经典、历史最长的四条底层序列：

    股票      S&P 500 名义总回报      Shiller（耶鲁）ie_data：Real Total Return × CPI   1871.01 起
    长期国债   美国长期国债总回报       Shiller ie_data：Monthly Total Bond Returns       1871.01 起
    黄金      LBMA 定盘价（USD/oz）   datasets/gold-prices monthly.csv                  1833.01 起
    现金      1 个月短期国库券         Kenneth French 数据图书馆 RF 列                   1926.07 起

三个关键起点（由数据本身决定，不是参数）
----------------------------------------
    1871-01  股票 / 债券 / 黄金三腿可回溯，但现金无序列 → 三资产变体（各 1/3）
    1926-07  四腿齐全，标准的 Harry Browne 永久组合（各 25%）—— 学术上最常用的起点
    1971-01  金价自由浮动之后，四腿的经济含义最可比

必须知道的坑
------------
* 1971 年前黄金是官方固定价（1934–1971 约 35 美元/盎司），不是自由市场价。
  那段黄金腿几乎不波动，1871 / 1926 起点的回测会低估黄金的分散作用。
* French 的 RF 只到 1926.07，更早的年份无法构成标准四资产组合，只能切三资产变体。
* Shiller 数据末端取决于本地 xls 缓存（当前到 2023-09）；耶鲁站常年不可达，
  刷新失败会自动回退缓存并在报告里注明末端，绝不伪造近几年的行情。
* 数据为月频、总回报口径，不含交易成本、管理费、税负，也不是任何一只可交易基金
  的真实净值。不要把它当成实盘可得收益。
* Shiller 原始文件是 .xls（读它要 ``xlrd``）。因此项目自带一份
  ``shiller_ie_data.csv`` 纯文本快照，运行时默认读它，**不装 xlrd 也能跑**；
  只有 ``--refresh`` 重建快照时才需要 Excel 解析库，失败还会自动回退快照。

用法
----
    python long_history.py                          # 1926-07 起，标准四资产
    python long_history.py --start 1871-01          # 自动切三资产变体
    python long_history.py --start 1971-01 --mode four
    python long_history.py --compare                # 三个起点横向对比
    python long_history.py --refresh --save prices.csv
"""

from __future__ import annotations

import argparse
import io
import sys
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

import permanent_portfolio as pp

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"}

SHILLER_URLS = (
    "https://www.econ.yale.edu/~shiller/data/ie_data.xls",
    "http://www.econ.yale.edu/~shiller/data/ie_data.xls",
)
GOLD_URL = "https://cdn.jsdelivr.net/gh/datasets/gold-prices@main/data/monthly.csv"
FRENCH_URL = ("https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
              "F-F_Research_Data_Factors_CSV.zip")

CACHE = Path(pp.DEFAULT_CACHE_DIR)

SHILLER_XLS = "shiller_ie_data.xls"
#: 纯 CSV 快照：把 .xls 解析结果固化下来，运行时就不需要 xlrd 了
SHILLER_CSV = "shiller_ie_data.csv"
_BUILTIN_SNAPSHOT = Path(__file__).resolve().parent / SHILLER_CSV

#: 由各条底层序列的真实起点决定
EARLIEST_ANY = pd.Timestamp("1871-01-01")    # Shiller 数据最早
EARLIEST_FOUR = pd.Timestamp("1926-07-01")   # French RF 最早，四资产严格起点
GOLD_FLOAT = pd.Timestamp("1971-01-01")      # 布雷顿森林体系解体、金价自由浮动

FOUR_ASSETS = ("股票", "长期国债", "黄金", "现金")
THREE_ASSETS = ("股票", "长期国债", "黄金")

SOURCES: dict[str, tuple[str, str]] = {
    "股票": ("S&P 500 名义总回报", "Shiller ie_data，1871.01 起"),
    "长期国债": ("美国长期国债总回报", "Shiller ie_data，1871.01 起"),
    "黄金": ("LBMA 黄金定盘价 USD/oz", "datasets/gold-prices，1833.01 起"),
    "现金": ("1 个月短期国库券", "Kenneth French RF，1926.07 起"),
}


# --------------------------------------------------------------------------- #
# 下载与缓存：缓存优先 → 联网刷新 → 刷新失败回退旧缓存
# --------------------------------------------------------------------------- #
def _download(
    url: str | tuple[str, ...],
    name: str,
    refresh: bool = False,
    cache_dir: str | Path | None = None,
    notes: list[str] | None = None,
) -> Path:
    """和主程序同样的三级取数策略，避免某个站抽风就整个回测跑不出数据。"""
    cache = Path(cache_dir) if cache_dir is not None else CACHE
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / name
    if path.exists() and not refresh:
        return path

    urls = (url,) if isinstance(url, str) else url
    errors: list[str] = []
    for candidate in urls:
        try:
            req = urllib.request.Request(candidate, headers=UA)
            with urllib.request.urlopen(req, timeout=15) as resp:
                payload = resp.read()
            if len(payload) < 200:
                raise RuntimeError(f"返回内容过短（{len(payload)} bytes），可能是错误页")
            # 原子写：绝不能用半截响应覆盖掉原本完好的缓存
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_bytes(payload)
            tmp.replace(path)
            return path
        except Exception as exc:  # noqa: BLE001 - 逐个 URL 尝试，最后统一回退
            errors.append(f"{type(exc).__name__}: {str(exc)[:80]}")

    if path.exists():
        if notes is not None:
            notes.append(
                f"{name} 在线刷新失败（{'；'.join(errors[:2])}），已回退本地缓存，"
                f"数据末端可能不是最新"
            )
        return path
    raise RuntimeError(f"{name} 没有本地缓存，且下载失败：{'；'.join(errors)}")


# --------------------------------------------------------------------------- #
# 各数据源
# --------------------------------------------------------------------------- #
_STOCK_BOND_COLS = ("stock_real_tr", "cpi", "bond_tr")


def _stock_bond_from_xls(path: Path) -> pd.DataFrame:
    """解析 Shiller 原始 .xls。只有重建 CSV 快照时才需要 xlrd >= 2.0.1。"""
    try:
        raw = pd.read_excel(path, sheet_name="Data", header=None)
    except ImportError as exc:
        raise RuntimeError(
            "读取 Shiller 原始 .xls 需要 xlrd，但当前环境没装。正常用法不需要它："
            "项目自带的 shiller_ie_data.csv 是纯 CSV，pandas 直接可读。"
            "若快照丢失，用装了 xlrd 的解释器跑一次 long_history.py 即可自动重建，"
            "或 pip install 'xlrd>=2.0.1'。"
        ) from exc

    body = raw.iloc[8:].copy()          # 前 8 行是标题
    body[0] = pd.to_numeric(body[0], errors="coerce")
    body = body.dropna(subset=[0])

    def _month(v: float) -> pd.Timestamp:
        # Shiller 的日期是 YYYY.MM 浮点：Excel 把 "1871.10" 存成 1871.1，
        # 所以 1871.1 是 10 月而不是 1 月。补足两位再拆，否则每年 10 月会错位。
        text = f"{v:.2f}"
        year, month = text.split(".")
        return pd.Timestamp(year=int(year), month=int(month), day=1)

    idx = body[0].map(_month)
    out = pd.DataFrame({
        "stock_real_tr": pd.to_numeric(body[9], errors="coerce").to_numpy(),
        "cpi": pd.to_numeric(body[4], errors="coerce").to_numpy(),
        "bond_tr": pd.to_numeric(body[17], errors="coerce").to_numpy(),
    }, index=pd.DatetimeIndex(idx, name="date"))
    out = out[~out.index.duplicated(keep="last")].sort_index()
    return out.dropna(how="all")


def _stock_bond_from_csv(path: Path) -> pd.DataFrame:
    """读 CSV 快照：纯 pandas，不依赖 xlrd / openpyxl 等任何 Excel 库。"""
    df = pd.read_csv(path)
    missing = set(_STOCK_BOND_COLS) - set(df.columns)
    if "date" not in df.columns or missing:
        raise RuntimeError(
            f"Shiller CSV 快照格式不对（{path}）：缺少 {sorted(missing) or ['date']} 列"
        )
    out = df.set_index("date")
    out.index = pd.DatetimeIndex(pd.to_datetime(out.index), name="date")
    out = out[list(_STOCK_BOND_COLS)].apply(pd.to_numeric, errors="coerce")
    out = out[~out.index.duplicated(keep="last")].sort_index()
    return out.dropna(how="all")


def _write_stock_bond_csv(out: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    out.reset_index().to_csv(tmp, index=False, encoding="utf-8",
                             date_format="%Y-%m-%d")
    tmp.replace(path)


def _find_stock_bond_snapshot(cache: Path) -> Path | None:
    """缓存目录里没有快照时，回退到随代码自带的那份。"""
    local = cache / SHILLER_CSV
    if local.exists():
        return local
    if _BUILTIN_SNAPSHOT.exists():
        return _BUILTIN_SNAPSHOT
    return None


def load_stock_bond(
    refresh: bool = False,
    cache_dir: str | Path | None = None,
    notes: list[str] | None = None,
) -> pd.DataFrame:
    """Shiller 数据集 → 月度「股票名义总回报」与「债券总回报因子」原始列。

    优先读 CSV 快照（零外部依赖）；只有 ``refresh`` 或快照缺失时才解析 .xls，
    解析成功还会写回一份 CSV，让下一次在任意 Python 环境都能免依赖运行。
    """
    cache = Path(cache_dir) if cache_dir is not None else CACHE
    snapshot = _find_stock_bond_snapshot(cache)
    if snapshot is not None and not refresh:
        return _stock_bond_from_csv(snapshot)

    try:
        path = _download(SHILLER_URLS, SHILLER_XLS, refresh, cache, notes)
        out = _stock_bond_from_xls(path)
        _write_stock_bond_csv(out, cache / SHILLER_CSV)
        return out
    except Exception as exc:  # noqa: BLE001 - 缺 xlrd / 站不可达时统一回退快照
        if snapshot is not None:
            if notes is not None:
                notes.append(
                    f"Shiller 原始数据刷新/解析失败（{type(exc).__name__}: "
                    f"{str(exc)[:90]}），已回退本地 CSV 快照"
                )
            return _stock_bond_from_csv(snapshot)
        raise


def load_gold(
    refresh: bool = False,
    cache_dir: str | Path | None = None,
    notes: list[str] | None = None,
) -> pd.Series:
    """LBMA 定盘价（USD/oz），月频。"""
    path = _download(GOLD_URL, "gold_monthly.csv", refresh, cache_dir, notes)
    df = pd.read_csv(path)
    date_col = next(c for c in df.columns if "date" in str(c).lower())
    price_col = next(c for c in df.columns if "price" in str(c).lower())
    s = pd.Series(
        pd.to_numeric(df[price_col], errors="coerce").to_numpy(),
        index=pd.to_datetime(df[date_col].astype(str).str.strip()).values,
        name="黄金",
    )
    return s.dropna().sort_index()


def load_cash(
    refresh: bool = False,
    cache_dir: str | Path | None = None,
    notes: list[str] | None = None,
) -> pd.Series:
    """1 个月国库券月度收益（%），来自 Kenneth French 数据图书馆的 RF 列。"""
    path = _download(FRENCH_URL, "french_factors.zip", refresh, cache_dir, notes)
    zf = zipfile.ZipFile(io.BytesIO(path.read_bytes()))
    text = zf.read(zf.namelist()[0]).decode("latin-1")

    rows: list[tuple[str, float]] = []
    lines = text.splitlines()
    header_i = next((i for i, ln in enumerate(lines) if "Mkt-RF" in ln and "RF" in ln), None)
    if header_i is None:
        raise RuntimeError("French 数据里找不到表头（Mkt-RF, RF）")

    for line in lines[header_i + 1:]:
        parts = [p.strip() for p in line.strip().split(",")]
        if len(parts) < 5 or not parts[0].isdigit() or len(parts[0]) != 6:
            if rows:
                break
            continue
        rows.append((parts[0], float(parts[4])))

    if not rows:
        raise RuntimeError("未能从 French 数据里解析出 RF 列")
    idx = pd.to_datetime([r[0] for r in rows], format="%Y%m") + pd.offsets.MonthBegin(0)
    return pd.Series([r[1] for r in rows], index=idx, name="现金").sort_index()


# --------------------------------------------------------------------------- #
# 组装
# --------------------------------------------------------------------------- #
def build_prices(
    start: Any = EARLIEST_FOUR,
    end: Any = None,
    *,
    mode: str = "auto",
    refresh: bool = False,
    cache_dir: str | Path | None = None,
) -> pd.DataFrame:
    """拼出月度净值表（每列起始值归一化到 100）。

    参数
    ----
    start, end : str / date / Timestamp
        回测起止（含）。默认 1926-07-01，即标准四资产组合的最早起点。
    mode : {"auto", "four", "three"}
        ``four``  = 标准永久组合（股票/长期国债/黄金/现金 各 25%），最早 1926-07；
        ``three`` = 无现金腿的三资产变体（各 1/3），可回溯到 1871-01；
        ``auto``  = start 早于 1926-07 时自动切 ``three``，否则 ``four``。
    refresh : bool
        强制联网刷新三份原始数据；任一失败自动回退本地缓存。
    cache_dir : str / Path
        原始数据缓存目录，默认 ``.pp_cache``。

    返回
    ----
    DataFrame
        列 = 资产，行 = 月初日期，值 = 归一化净值。``attrs`` 里带
        ``notes`` / ``starts`` / ``ends`` / ``mode`` / ``sources``，
        主程序会把这些提示原样带到回测报告末尾。
    """
    notes: list[str] = []
    core = load_stock_bond(refresh, cache_dir, notes)
    gold = load_gold(refresh, cache_dir, notes)
    cash = load_cash(refresh, cache_dir, notes)

    start_ts = pd.Timestamp(start) if start is not None else EARLIEST_FOUR
    end_ts = pd.Timestamp(end) if end is not None else None

    if mode == "auto":
        mode = "four" if start_ts >= EARLIEST_FOUR else "three"
    if mode not in ("four", "three"):
        raise ValueError(f"mode 只能是 auto / four / three，收到 {mode!r}")
    if mode == "four" and start_ts < EARLIEST_FOUR:
        raise ValueError(
            f"标准四资产组合最早只能到 {EARLIEST_FOUR.date()}：1 个月国库券序列从 1926-07 才有。"
            f"想更早请用 mode='three'（三资产变体，各 1/3），或不传 mode 让它自动切换"
        )

    frame = pd.DataFrame(index=core.index)
    # 股票：真实总回报 × CPI = 名义总回报（含股息再投资）
    frame["股票"] = core["stock_real_tr"] * core["cpi"]
    # 债券/现金：收益因子连乘。末行的 NaN 必须剔除，不能用 fillna(1.0)
    # 假装「那个月零收益」——那会凭空造出一个不存在的月份。
    frame["长期国债"] = core["bond_tr"].dropna().cumprod().reindex(frame.index)
    frame["现金"] = (1.0 + cash.dropna() / 100.0).cumprod().reindex(frame.index)
    frame["黄金"] = gold.reindex(frame.index).ffill()

    cols = list(FOUR_ASSETS if mode == "four" else THREE_ASSETS)
    full = frame[cols]
    starts = {c: full[c].dropna().index[0] for c in cols if full[c].notna().any()}
    ends = {c: full[c].dropna().index[-1] for c in cols if full[c].notna().any()}
    full = full.dropna(how="any")
    if full.empty:
        raise ValueError("四条序列没有共同的有效月份，无法组装净值表")

    bad_bond = core.index[core["bond_tr"].isna()]
    if len(bad_bond):
        notes.append(
            f"Shiller 有 {len(bad_bond)} 个月的债券总回报缺失"
            f"（最末一处 {pd.Timestamp(bad_bond[-1]).date()}），"
            f"已剔除这些月份，不再按「零收益」补值"
        )

    data_end = full.index[-1]
    # 不传 end 时按「今天」判断新鲜度，否则用户会误以为结果已经更新到当下
    effective_end = end_ts if end_ts is not None else pd.Timestamp.today().normalize()
    if data_end < effective_end - pd.Timedelta(days=40):
        notes.append(
            f"长历史数据最新到 {data_end.date()}，晚于该日的月份无数据；"
            f"回测实际截止 {data_end.date()}（Shiller 数据集更新较慢，报告区间即真实区间）"
        )

    sliced = full.loc[start_ts:end_ts]
    if sliced.empty:
        raise ValueError(
            f"{start_ts.date()} ~ {end_ts.date() if end_ts else '数据末端'} 区间内没有数据；"
            f"可用区间是 {full.index[0].date()} ~ {data_end.date()}"
        )

    out = sliced / sliced.iloc[0] * 100.0

    notes.insert(0, "数据源：Shiller（耶鲁）+ LBMA 金价 + Kenneth French RF；月频、总回报口径、未计交易成本")
    if mode == "three":
        notes.append(
            "1926-07 之前没有 1 个月国库券序列，已切换为三资产变体"
            "（股票/长期国债/黄金 各 1/3），这不是标准的 25%×4 永久组合"
        )
    if sliced.index[0] < GOLD_FLOAT:
        notes.append(
            "1971 年前黄金为官方固定价（1934–1971 约 35 美元/盎司），并非自由市场价；"
            "该段黄金腿几乎不波动，会低估黄金的分散作用"
        )
    notes.append("长历史口径不含管理费、税负与滑点，也不是任何可交易基金的真实净值，仅供研究")

    out.attrs["notes"] = notes
    out.attrs["starts"] = starts
    out.attrs["ends"] = ends
    out.attrs["mode"] = mode
    out.attrs["sources"] = {c: SOURCES[c] for c in cols}
    return out


def describe(prices: pd.DataFrame) -> str:
    """逐腿列出覆盖区间、月数、年化，以及各自的数据来源。"""
    lines = ["数据区间与来源（月频 / 总回报口径）："]
    for name in prices.columns:
        s = prices[name]
        years = (s.index[-1] - s.index[0]).days / 365.25
        cagr = (s.iloc[-1] / s.iloc[0]) ** (1 / years) - 1 if years > 0 else np.nan
        label, source = SOURCES.get(name, (name, "-"))
        lines.append(
            f"  {pp._pad(name, 10)} {s.index[0].date()} ~ {s.index[-1].date()}  "
            f"{len(s):4d} 个月  年化 {cagr:+7.2%}   {label}"
        )
        lines.append(f"    {'':10s} 来源：{source}")
    mode_text = ("四资产各 25%" if prices.attrs.get("mode", "four") == "four"
                 else "三资产各 1/3，无现金腿")
    lines.append(f"  组合模式：{prices.attrs.get('mode', 'four')}（{mode_text}）")
    return "\n".join(lines)


def _compare(refresh: bool, cache_dir: str | None, capital: float, fee: float) -> int:
    """三个经典起点横向对比，直观看「往老靠」会改变什么。"""
    cases = (
        ("1871 三资产变体", "1871-01-01", "three"),
        ("1926 标准四资产", "1926-07-01", "four"),
        ("1971 金价市场化", "1971-01-01", "four"),
    )
    rows: list[tuple[str, str, str, int, float, float, float, float, int]] = []
    for label, start, mode in cases:
        try:
            prices = build_prices(start, mode=mode, refresh=refresh, cache_dir=cache_dir)
            r = pp.run_backtest(prices, weights=None, initial_capital=capital,
                                rebalance="annual", fee_rate=fee)
        except Exception as exc:  # noqa: BLE001
            print(f"{label} 计算失败：{exc}", file=sys.stderr)
            continue
        m = r.metrics
        rows.append((label, str(prices.index[0].date()), str(prices.index[-1].date()),
                     len(prices), m["cagr"], m["ann_vol"], m["max_drawdown"],
                     m["sharpe"], m["n_rebalances"]))

    print("=" * 86)
    print("不同起点的经典永久组合（每年调仓 / 无交易成本 / 月频总回报口径）")
    print("=" * 86)
    header = (f"{pp._pad('起点', 18)}{pp._pad('实际区间', 26, 'right')}"
              f"{pp._pad('月数', 7, 'right')}{pp._pad('年化', 10, 'right')}"
              f"{pp._pad('波动', 10, 'right')}{pp._pad('最大回撤', 12, 'right')}"
              f"{pp._pad('夏普', 8, 'right')}{pp._pad('调仓', 7, 'right')}")
    print(header)
    print("-" * 86)
    for label, s, e, n, cagr, vol, mdd, sharpe, nreb in rows:
        print(f"{pp._pad(label, 18)}{pp._pad(f'{s} ~ {e}', 26, 'right')}"
              f"{pp._pad(n, 7, 'right')}{pp._pad(f'{cagr:+.2%}', 10, 'right')}"
              f"{pp._pad(f'{vol:.2%}', 10, 'right')}{pp._pad(f'{mdd:.2%}', 12, 'right')}"
              f"{pp._pad(f'{sharpe:.2f}', 8, 'right')}{pp._pad(nreb, 7, 'right')}")
    print("-" * 86)
    print("注意：1871 那行是三资产变体（无现金腿），且 1971 年前金价为官方固定价，")
    print("      与 1926 / 1971 的标准四资产组合并非同一策略，不可直接比较优劣。")
    print("      三行末端都受 Shiller 缓存限制，详见各自行的数据提示。")
    return 0 if rows else 2


# --------------------------------------------------------------------------- #
# 命令行
# --------------------------------------------------------------------------- #
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="全球经典指数长历史：永久投资组合回测（月频，1926 / 1871 起）"
    )
    parser.add_argument("--start", default=str(EARLIEST_FOUR.date()),
                        help="开始日期，默认 1926-07-01（标准四资产最早）；更早自动切三资产变体")
    parser.add_argument("--end", default=None, help="结束日期，默认取数据末端")
    parser.add_argument("--mode", default="auto", choices=["auto", "four", "three"],
                        help="four=标准四资产；three=无现金腿三资产变体；auto=按起点自动选")
    parser.add_argument("--capital", type=float, default=1_000_000, help="起始资金")
    parser.add_argument("--rebalance", default="annual",
                        choices=list(pp._REBALANCE_MODES), help="再平衡方式")
    parser.add_argument("--fee", type=float, default=0.0,
                        help="单边费率，长历史建议 0（数据本身不含交易成本）")
    parser.add_argument("--every-days", type=int, default=None,
                        help="至少每 N 天调仓一次（与阈值同时生效）")
    parser.add_argument("--refresh", action="store_true",
                        help="尝试联网刷新三份原始数据，失败自动回退缓存")
    parser.add_argument("--cache-dir", default=None, help="原始数据缓存目录，默认 .pp_cache")
    parser.add_argument("--compare", action="store_true",
                        help="横向对比 1871 / 1926 / 1971 三个起点")
    parser.add_argument("--save", default=None, help="把月度净值导出到 CSV")
    args = parser.parse_args(argv)

    if args.compare:
        return _compare(args.refresh, args.cache_dir, args.capital, args.fee)

    try:
        prices = build_prices(args.start, args.end, mode=args.mode,
                              refresh=args.refresh, cache_dir=args.cache_dir)
    except Exception as exc:
        print(f"数据准备失败：{exc}", file=sys.stderr)
        return 2

    print(describe(prices))
    print()
    result = pp.run_backtest(
        prices, weights=None, initial_capital=args.capital,
        rebalance=args.rebalance, fee_rate=args.fee,
        every_days=args.every_days, notes=list(prices.attrs.get("notes", [])),
    )
    print(result.summary())

    if args.save:
        prices.to_csv(args.save, encoding="utf-8-sig")
        print(f"\n月度净值已导出：{args.save}")
    return 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # pragma: no cover
            pass
    raise SystemExit(main())
