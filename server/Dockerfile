# 所有服务共用同一镜像，通过 command 区分角色。
# 构建上下文是项目根目录，计算内核与静态前端都会被打进镜像。
FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    KERNEL_DATA_DIR=/data

WORKDIR /app

# 换国内 apt 源；只装 curl（内核取数用），依赖都是预编译 wheel 无需 gcc
RUN for f in /etc/apt/sources.list /etc/apt/sources.list.d/*.sources /etc/apt/sources.list.d/*.list; do \
        [ -f "$f" ] && sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' "$f"; \
    done; \
    apt-get update && apt-get install -y --no-install-recommends curl && \
    rm -rf /var/lib/apt/lists/*

COPY server/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple \
    -r /app/requirements.txt

# 计算内核与静态前端
COPY permanent_portfolio.py macro_data.py index_data.py long_history.py china_data.py gold_data.py /app/
COPY webui_server.py /app/
COPY classic_prices_four_1926.csv classic_prices_three_1871.csv shiller_ie_data.csv /app/
COPY macro_ui.html backtest_ui.html index.html /app/
COPY macro.css macro.js styles.css app.js learn.js backtest-data.js /app/

# 微服务代码
COPY server /app/server
COPY web/dist /app/web/dist

# long_history 用自身 __file__ 定位缓存到 /app/.pp_cache；
# 统一软链到挂载卷，保证缓存持久化在宿主机
RUN mkdir -p /data/.pp_cache && ln -sfn /data/.pp_cache /app/.pp_cache

WORKDIR /app/server
EXPOSE 8000 8001 8002

CMD ["uvicorn", "gateway.app:app", "--host", "0.0.0.0", "--port", "8000"]
