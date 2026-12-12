"""加载现有计算内核，并把内核的数据基址指到统一位置。

现有 .py 在 server/ 的上一级；容器里也一并 COPY 到同一相对位置，
所以 parents[2] 就是数据根目录。
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from .config import ensure_kernel_paths  # noqa: E402

ensure_kernel_paths()


def load_macro():
    import macro_data
    return macro_data


def load_index():
    import index_data
    return index_data


def load_portfolio():
    import permanent_portfolio
    return permanent_portfolio
