"""共享配置：所有微服务读同一套环境变量，本地与容器行为一致。"""
from __future__ import annotations

import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parents[1] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: str = "development"
    secret_key: str = "dev-only-secret-change-me"
    api_key: str = "dev-only-key-change-me"

    database_url: str = "sqlite:///./research_local.db"
    # 本地开发时各服务用独立 SQLite 文件，避免并发建表冲突；生产留空走 database_url
    data_db_url: str = ""
    compute_db_url: str = ""
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str = "redis://localhost:6379/1"
    celery_result_backend: str = "redis://localhost:6379/2"

    data_service_url: str = "http://127.0.0.1:8001"
    compute_service_url: str = "http://127.0.0.1:8002"

    cache_ttl_market: int = 3600
    cache_ttl_macro: int = 21600
    max_stale_days: int = 30
    rate_limit_per_minute: int = 120

    static_dir: str = ""

    # 计算内核的数据根目录：容器里指向挂载的 /data
    kernel_data_dir: str = ""


def get_settings() -> Settings:
    return Settings()


settings = get_settings()


def kernel_base() -> Path:
    """计算内核读取 CSV / 缓存的根目录。

    本地开发未设置时回退到项目根目录（现有单机行为）；
    容器里设置 KERNEL_DATA_DIR=/data，由 docker-compose 挂载。
    """
    if settings.kernel_data_dir:
        return Path(settings.kernel_data_dir)
    return Path(__file__).resolve().parents[2]


def ensure_kernel_paths() -> None:
    """把内核模块里依赖 __file__ 的基址改成统一目录。

    permanent_portfolio / macro_data / index_data 顶层都有 BASE 常量，
    直接赋值即可，无需改动原文件，保证单机版不受影响。
    """
    base = kernel_base()
    base.mkdir(parents=True, exist_ok=True)
    # webui_server 的 BASE 决定 build_call 里 cache_dir 的绝对路径，必须一起重定向
    for mod_name in ("permanent_portfolio", "macro_data", "index_data", "long_history", "webui_server"):
        try:
            import importlib
            mod = importlib.import_module(mod_name)
            if hasattr(mod, "BASE"):
                mod.BASE = base
        except ImportError:
            continue
