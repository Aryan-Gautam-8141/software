import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { AppState } from './db.js';
import { saveAppStateToPg } from './pgRepository.js';

const STORE_FILENAME = 'vandetrack-store.json';
let saveTimer: NodeJS.Timeout | null = null;
let lastSavedAt: string | null = null;
let storeFilePath = path.join(config.dataDir, STORE_FILENAME);

export function getStoreFilePath(): string {
  return storeFilePath;
}

export function setStoreFilePath(customPath: string) {
  storeFilePath = customPath;
}

export function getPersistenceMeta() {
  return {
    filePath: storeFilePath,
    exists: fs.existsSync(storeFilePath),
    lastSavedAt,
  };
}

/** Synchronously load persisted state from disk into the mutable state object */
export function loadStateFromDisk(target: AppState): boolean {
  try {
    if (!fs.existsSync(storeFilePath)) return false;
    const raw = fs.readFileSync(storeFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppState>;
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
    lastSavedAt = new Date().toISOString();
    return true;
  } catch (err) {
    console.warn('[VandeTrack Store] Failed to load state from disk:', err instanceof Error ? err.message : err);
    return false;
  }
}

/** Atomically write state JSON to disk via temp file + rename */
export function saveStateToDiskSync(source: AppState): void {
  try {
    const dir = path.dirname(storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${storeFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(source, null, 2), 'utf8');
    fs.renameSync(tmpPath, storeFilePath);
    lastSavedAt = new Date().toISOString();
  } catch (err) {
    console.warn('[VandeTrack Store] Failed to persist state to disk:', err instanceof Error ? err.message : err);
  }
}

/** Debounced persistence save (writes to Postgres snapshot when DATABASE_URL is set, else atomic disk JSON) */
export function scheduleSaveState(source: AppState, delayMs = 800): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (config.databaseUrl) {
      void saveAppStateToPg(source).then((ok) => {
        if (ok) lastSavedAt = new Date().toISOString();
      });
    } else {
      saveStateToDiskSync(source);
    }
  }, delayMs);
}

/** Cancel pending timer and flush state immediately (used on SIGINT/SIGTERM, financial writes & tests) */
export function flushStateSave(source: AppState): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (config.databaseUrl) {
    void saveAppStateToPg(source).then((ok) => {
      if (ok) lastSavedAt = new Date().toISOString();
    });
  } else {
    saveStateToDiskSync(source);
  }
}
