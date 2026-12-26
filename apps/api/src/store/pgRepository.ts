import { getPgPool, withTenantClient, type AppState } from './db.js';
import type { AlertItem, TelemetryPoint, Vehicle } from '../types.js';

const SNAPSHOT_KEY = 'vandetrack_primary_state';

/** Ensure the PostgreSQL JSONB snapshot table exists for durable CRUD state across restarts */
export async function ensurePgSnapshotTable(): Promise<boolean> {
  const pool = getPgPool();
  if (!pool) return false;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vt_app_state (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    return true;
  } catch (err) {
    console.warn('[VandeTrack PG] Snapshot table init failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

/** Load durable CRUD state from PostgreSQL into memory on server boot */
export async function loadAppStateFromPg(target: AppState): Promise<boolean> {
  const pool = getPgPool();
  if (!pool) return false;
  try {
    await ensurePgSnapshotTable();
    const res = await pool.query<{ payload: Partial<AppState> }>(
      `SELECT payload FROM vt_app_state WHERE id = $1`,
      [SNAPSHOT_KEY]
    );
    const parsed = res.rows[0]?.payload;
    if (!parsed || typeof parsed !== 'object') return false;
    for (const key of Object.keys(target) as (keyof AppState)[]) {
      const val = parsed[key];
      if (val !== undefined) {
        if (Array.isArray(target[key]) && Array.isArray(val)) {
          (target as Record<string, unknown>)[key] = val;
        } else if (
          target[key] &&
          typeof target[key] === 'object' &&
          !Array.isArray(target[key]) &&
          val &&
          typeof val === 'object' &&
          !Array.isArray(val)
        ) {
          (target as Record<string, unknown>)[key] = { ...target[key], ...val };
        }
      }
    }
    return true;
  } catch (err) {
    console.warn('[VandeTrack PG] Failed to load state from Postgres:', err instanceof Error ? err.message : err);
    return false;
  }
}

/** Atomically upsert full CRUD state into PostgreSQL JSONB */
export async function saveAppStateToPg(source: AppState): Promise<boolean> {
  const pool = getPgPool();
  if (!pool) return false;
  try {
    await ensurePgSnapshotTable();
    await pool.query(
      `INSERT INTO vt_app_state (id, payload, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
      [SNAPSHOT_KEY, JSON.stringify(source)]
    );
    return true;
  } catch (err) {
    console.warn('[VandeTrack PG] Failed to save state to Postgres:', err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * Parameterized PostgreSQL + TimescaleDB + PostGIS repository adapters.
 * Automatically active when DATABASE_URL is configured; strictly scoped
 * through `withTenantClient(tenantId, ...)` so recursive RLS policies apply.
 */

export function buildInsertPositionSql(vehicleId: string, point: TelemetryPoint, odometerKm: number) {
  return {
    text: `INSERT INTO positions (
      recorded_at, vehicle_id, geom, speed_kmph, heading, ignition, ac_on, door_open,
      charging, odometer_km, external_voltage, battery_pct, satellites, fuel_liters,
      temp_c, humidity_pct, address_cache, sensors
    ) VALUES (
      $1::timestamptz, $2::uuid,
      ST_SetSRID(ST_MakePoint($3::double precision, $4::double precision), 4326)::geography,
      $5::numeric, $6::numeric, $7::boolean, $8::boolean, $9::boolean,
      $10::boolean, $11::numeric, $12::numeric, $13::numeric, $14::int, $15::numeric,
      $16::numeric, $17::numeric, $18::text, $19::jsonb
    )
    ON CONFLICT (recorded_at, vehicle_id) DO NOTHING`,
    values: [
      point.recordedAt,
      vehicleId,
      point.lng,
      point.lat,
      point.speedKmph,
      point.heading,
      point.ignition,
      point.acOn,
      point.doorOpen,
      point.charging,
      odometerKm,
      point.externalVoltage,
      point.batteryPct,
      point.satellites,
      point.fuelLiters,
      point.tempC ?? null,
      point.humidityPct ?? null,
      point.geofenceRelative || point.address,
      JSON.stringify({ socPct: point.socPct ?? null }),
    ],
  };
}

export async function persistPositionPg(vehicle: Vehicle, point: TelemetryPoint): Promise<boolean> {
  if (!getPgPool()) return false;
  try {
    const query = buildInsertPositionSql(vehicle.id, point, vehicle.odometerKm);
    await withTenantClient(vehicle.tenantId, (client) => client.query(query.text, query.values));
    return true;
  } catch (err) {
    console.warn('[VandeTrack PG] Position write skipped:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function persistAlertPg(alert: AlertItem): Promise<boolean> {
  if (!getPgPool()) return false;
  try {
    await withTenantClient(alert.tenantId, (client) =>
      client.query(
        `INSERT INTO alerts (
          tenant_id, vehicle_id, event_type, category, severity, title, message,
          lat, lng, ack_status, delivery_status, created_at
        ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::timestamptz)`,
        [
          alert.tenantId,
          alert.vehicleId,
          alert.type,
          alert.category,
          alert.severity,
          alert.title,
          alert.subtitle,
          alert.lat,
          alert.lng,
          alert.ackStatus,
          JSON.stringify({ channels: alert.channels }),
          alert.createdAt,
        ]
      )
    );
    return true;
  } catch (err) {
    console.warn('[VandeTrack PG] Alert write skipped:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function checkPgRlsReady(): Promise<{
  enabled: boolean;
  rlsTables: string[];
  policiesCount: number;
  error?: string;
}> {
  const pool = getPgPool();
  if (!pool) {
    return { enabled: false, rlsTables: [], policiesCount: 0 };
  }
  try {
    const tablesRes = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity = true ORDER BY tablename`
    );
    const polRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM pg_policies WHERE schemaname = 'public'`
    );
    return {
      enabled: true,
      rlsTables: tablesRes.rows.map((r) => r.tablename),
      policiesCount: Number(polRes.rows[0]?.cnt || 0),
    };
  } catch (err) {
    return {
      enabled: true,
      rlsTables: [],
      policiesCount: 0,
      error: err instanceof Error ? err.message : 'RLS query failed',
    };
  }
}
