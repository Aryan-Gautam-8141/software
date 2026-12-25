import { Pool, type PoolClient } from 'pg';
import { config } from '../config.js';
import { createSeedState } from './seed.js';
import { getPersistenceMeta, loadStateFromDisk } from './repository.js';
import { getIstDateKey, recomputeDerivedKpis } from '../services/kpiMath.js';

export type AppState = ReturnType<typeof createSeedState>;

export const state: AppState = createSeedState();

let pgPool: Pool | null = null;
let loadedFromDisk = false;

function reconcileLoadedVehicles() {
  const todayIst = getIstDateKey();
  for (const v of state.vehicles) {
    if (!v.statsDateIst) v.statsDateIst = todayIst;
    if (v.todayMovingMin > 0 && v.todayKm > 0) {
      const impliedAvg = v.todayKm / (v.todayMovingMin / 60);
      const maxAllowed = Math.max(v.maxSpeedKmph || 0, 120);
      if (impliedAvg > maxAllowed * 1.15) {
        // Legacy pre-math-engine drift: restore physically consistent todayKm from avg*movingTime
        const safeAvg = v.avgSpeedKmph > 0 ? Math.min(v.avgSpeedKmph, maxAllowed) : 45;
        const correctedKm = Number(((safeAvg * v.todayMovingMin) / 60).toFixed(1));
        v.todayKm = correctedKm;
        if (v.overspeedKm > v.todayKm) v.overspeedKm = 0;
        if (v.category !== 'EV' && v.fuelConsumedL >= 0.1) {
          const expectedKmpl = v.category === 'CAR' ? 14 : v.category === 'TEMP_VAN' ? 5.5 : 4.2;
          v.fuelConsumedL = Number((correctedKm / expectedKmpl).toFixed(1));
        }
      }
    }
    recomputeDerivedKpis(v);
  }
}

export function initializeStore(): { mode: string; loadedFromDisk: boolean } {
  if (config.databaseUrl) {
    getPgPool();
    return { mode: 'POSTGRES_TIMESCALE_POSTGIS', loadedFromDisk: false };
  }
  loadedFromDisk = loadStateFromDisk(state);
  reconcileLoadedVehicles();
  return { mode: 'LOCAL_DISK_STORE', loadedFromDisk };
}

export function getPgPool(): Pool | null {
  if (!config.databaseUrl) return null;
  if (!pgPool) {
    pgPool = new Pool({ connectionString: config.databaseUrl, max: 12 });
  }
  return pgPool;
}

/** Execute a callback inside a Postgres client scoped to app.current_tenant_id for RLS enforcement */
export async function withTenantClient<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPgPool();
  if (!pool) throw new Error('DATABASE_URL not configured');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(): Promise<{
  mode: 'POSTGRES_TIMESCALE_POSTGIS' | 'LOCAL_DISK_STORE';
  connected: boolean;
  latencyMs: number;
  note: string;
  filePath?: string;
  lastSavedAt?: string | null;
}> {
  const pool = getPgPool();
  if (!pool) {
    const meta = getPersistenceMeta();
    return {
      mode: 'LOCAL_DISK_STORE',
      connected: true,
      latencyMs: 1,
      filePath: meta.filePath,
      lastSavedAt: meta.lastSavedAt,
      note: loadedFromDisk
        ? `Atomic JSON persistence active (restored from ${meta.filePath}). Set DATABASE_URL for TimescaleDB + PostGIS.`
        : `Atomic JSON persistence active (${meta.filePath}). Set DATABASE_URL for TimescaleDB + PostGIS.`,
    };
  }
  const t0 = Date.now();
  try {
    await pool.query('SELECT 1');
    return {
      mode: 'POSTGRES_TIMESCALE_POSTGIS',
      connected: true,
      latencyMs: Date.now() - t0,
      note: 'PostgreSQL / TimescaleDB / PostGIS pool connected with RLS.',
    };
  } catch (err) {
    return {
      mode: 'POSTGRES_TIMESCALE_POSTGIS',
      connected: false,
      latencyMs: Date.now() - t0,
      note: err instanceof Error ? err.message : 'Postgres connection failed',
    };
  }
}
