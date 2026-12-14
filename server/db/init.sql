-- 数据库初始化：建表。
-- 用 postgres:16-alpine 时无 timescaledb 扩展，建表照常进行；
-- 若换回 TimescaleDB 镜像，下面的 DO 块会自动启用扩展并转 hypertable。
DO $$
BEGIN
    BEGIN
        CREATE EXTENSION IF NOT EXISTS timescaledb;
    EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE '跳过 timescaledb 扩展：%', SQLERRM;
    END;
END $$;

CREATE TABLE IF NOT EXISTS task_records (
    id VARCHAR(64) PRIMARY KEY,
    kind VARCHAR(32) NOT NULL DEFAULT 'backtest',
    status VARCHAR(16) DEFAULT 'PENDING',
    params_json TEXT,
    result_json TEXT,
    error TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_task_records_status ON task_records (status);

CREATE TABLE IF NOT EXISTS price_points (
    id SERIAL PRIMARY KEY,
    series_id VARCHAR(64) NOT NULL,
    symbol VARCHAR(32),
    trade_date TIMESTAMP NOT NULL,
    close NUMERIC(20, 8) NOT NULL,
    source VARCHAR(32)
);
CREATE INDEX IF NOT EXISTS idx_price_points_series_date
    ON price_points (series_id, trade_date DESC);

CREATE TABLE IF NOT EXISTS meta_info (
    key VARCHAR(64) PRIMARY KEY,
    value TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- price_points 转 hypertable（时序分区）
DO $$
BEGIN
    PERFORM create_hypertable('price_points', 'trade_date', if_not_exists => TRUE);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'hypertable 转换跳过：%', SQLERRM;
END $$;
