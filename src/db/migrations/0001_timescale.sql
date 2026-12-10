-- TimescaleDB: hypertables, compression and retention-friendly settings.
CREATE EXTENSION IF NOT EXISTS timescaledb;
--> statement-breakpoint
SELECT create_hypertable('readings', by_range('ts', INTERVAL '7 days'), if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE readings SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id', timescaledb.compress_orderby = 'ts DESC');
--> statement-breakpoint
SELECT add_compression_policy('readings', INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('readings_1m', by_range('bucket', INTERVAL '30 days'), if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE readings_1m SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id', timescaledb.compress_orderby = 'bucket DESC');
--> statement-breakpoint
SELECT add_compression_policy('readings_1m', INTERVAL '60 days', if_not_exists => TRUE);
