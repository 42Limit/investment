"""数据库层：任务记录 + 行情/宏观数据缓存表。

本地无 PostgreSQL 时自动回退 SQLite，保证代码可直接验证；
生产由 DATABASE_URL 指向 TimescaleDB。
"""
from __future__ import annotations

from sqlalchemy import (
    Column, DateTime, Integer, Numeric, String, Text, create_engine, func,
)
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    """声明式基类（SQLAlchemy 2.x 要求子类化，不能直接实例化）。"""
    pass

_engine = None
_SessionLocal = None


def _build_engine():
    url = settings.database_url
    kwargs: dict = {"echo": False, "future": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    return create_engine(url, **kwargs)


def get_engine():
    global _engine
    if _engine is None:
        _engine = _build_engine()
    return _engine


def get_session():
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(bind=get_engine(), autocommit=False, autoflush=False)
    return _SessionLocal()


class TaskRecord(Base):
    __tablename__ = "task_records"

    id = Column(String(64), primary_key=True)
    kind = Column(String(32), nullable=False, default="backtest")
    status = Column(String(16), default="PENDING", index=True)
    params_json = Column(Text, nullable=True)
    result_json = Column(Text, nullable=True)
    error = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class PricePoint(Base):
    """行情缓存点：series_id + 日期。

    默认用 postgres:16-alpine；若换 TimescaleDB 镜像，init.sql 会把它转成 hypertable。
    目前这张表只定义未写入，实际行情缓存在 .pp_cache 与 Redis。
    """

    __tablename__ = "price_points"

    id = Column(Integer, primary_key=True, autoincrement=True)
    series_id = Column(String(64), nullable=False, index=True)
    symbol = Column(String(32), nullable=True)
    trade_date = Column(DateTime, nullable=False, index=True)
    close = Column(Numeric(20, 8), nullable=False)
    source = Column(String(32), nullable=True)


class MetaInfo(Base):
    __tablename__ = "meta_info"

    key = Column(String(64), primary_key=True)
    value = Column(Text, nullable=True)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


def init_db() -> None:
    Base.metadata.create_all(bind=get_engine())
