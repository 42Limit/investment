"""统一响应结构与缓存抽象。缓存优先 Redis，不可用时降级到进程内字典。"""
from __future__ import annotations

import json
import time
from typing import Any

from .config import settings

try:
    import redis as _redis
except ImportError:  # pragma: no cover
    _redis = None


class Cache:
    """带 TTL 的缓存。Redis 可用时走 Redis；否则降级进程内 dict。"""

    def __init__(self) -> None:
        self._local: dict[str, tuple[float, str]] = {}
        self._client = None
        if _redis is not None:
            try:
                self._client = _redis.from_url(settings.redis_url, socket_connect_timeout=1)
                self._client.ping()
            except Exception:
                self._client = None

    @property
    def backend(self) -> str:
        return "redis" if self._client else "memory"

    def get(self, key: str) -> Any | None:
        try:
            if self._client:
                raw = self._client.get(key)
                return json.loads(raw) if raw else None
        except Exception:
            pass
        hit = self._local.get(key)
        if not hit:
            return None
        expire, raw = hit
        if expire < time.time():
            self._local.pop(key, None)
            return None
        return json.loads(raw)

    def set(self, key: str, value: Any, ttl: int) -> None:
        raw = json.dumps(value, ensure_ascii=False, default=str)
        try:
            if self._client:
                self._client.setex(key, ttl, raw)
                return
        except Exception:
            pass
        self._local[key] = (time.time() + ttl, raw)

    def delete(self, key: str) -> None:
        try:
            if self._client:
                self._client.delete(key)
        except Exception:
            pass
        self._local.pop(key, None)


cache = Cache()


def ok(data: Any, **meta: Any) -> dict[str, Any]:
    return {"ok": True, "data": data, "meta": meta}


def fail(message: str, code: int = 400) -> dict[str, Any]:
    return {"ok": False, "error": message, "code": code}
