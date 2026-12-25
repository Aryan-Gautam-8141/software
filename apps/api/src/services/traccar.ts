import { config } from '../config.js';
import type { Vehicle } from '../types.js';

export interface TraccarWebhookPosition {
  position?: {
    id?: number;
    deviceId?: number;
    protocol?: string;
    deviceTime?: string;
    fixTime?: string;
    latitude?: number;
    longitude?: number;
    speed?: number; // knots in Traccar!
    course?: number;
    attributes?: Record<string, unknown>;
  };
  device?: {
    id?: number;
    name?: string;
    uniqueId?: string; // IMEI
    status?: string;
  };
}

/** Convert Traccar knots to km/h safely */
export function knotsToKmph(knots: number): number {
  return Math.round(knots * 1.852 * 10) / 10;
}

/** Check Traccar REST API health when TRACCAR_ENABLED=true */
export async function checkTraccarHealth(): Promise<{
  enabled: boolean;
  reachable: boolean;
  latencyMs: number;
  url: string;
  protocols: string[];
}> {
  const protocols = ['AIS-140 / NavIC (its :5170)', 'Concox / GT06 / Wetrack (:5023)', 'OsmAnd (:5055)'];
  if (!config.traccarEnabled) {
    return { enabled: false, reachable: false, latencyMs: 0, url: config.traccarBaseUrl, protocols };
  }
  const t0 = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${config.traccarBaseUrl}/api/server`, {
      signal: controller.signal,
      headers: config.traccarApiToken ? { Authorization: `Bearer ${config.traccarApiToken}` } : undefined,
    });
    clearTimeout(timer);
    return {
      enabled: true,
      reachable: res.ok,
      latencyMs: Date.now() - t0,
      url: config.traccarBaseUrl,
      protocols,
    };
  } catch {
    return {
      enabled: true,
      reachable: false,
      latencyMs: Date.now() - t0,
      url: config.traccarBaseUrl,
      protocols,
    };
  }
}

/** Look up or register a vehicle in Traccar so commands always have a valid numeric deviceId */
export async function syncDeviceToTraccar(vehicle: Vehicle): Promise<number | null> {
  if (!config.traccarEnabled || !config.traccarApiToken) return null;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.traccarApiToken}`,
  };
  try {
    const findRes = await fetch(
      `${config.traccarBaseUrl}/api/devices?uniqueId=${encodeURIComponent(vehicle.imei)}`,
      { headers }
    );
    if (findRes.ok) {
      const list = (await findRes.json()) as { id?: number }[];
      if (Array.isArray(list) && typeof list[0]?.id === 'number') {
        vehicle.traccarDeviceId = list[0].id;
        return list[0].id;
      }
    }
    const createRes = await fetch(`${config.traccarBaseUrl}/api/devices`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: `${vehicle.regNumber} (${vehicle.alias})`,
        uniqueId: vehicle.imei,
        model: vehicle.deviceModel,
        phone: vehicle.simNumber,
        category: vehicle.category.toLowerCase(),
      }),
    });
    if (createRes.ok) {
      const created = (await createRes.json()) as { id?: number };
      if (typeof created?.id === 'number') {
        vehicle.traccarDeviceId = created.id;
        return created.id;
      }
    }
  } catch {
    // Traccar unreachable
  }
  return null;
}

/** Optional dual-IP AIS-140 forwarder to State RTO / NIC backend */
export async function forwardAis140DualIp(vehicle: Vehicle, payload: unknown): Promise<boolean> {
  if (!vehicle.isAis140 || !config.ais140GovtForwardUrl) return false;
  try {
    const res = await fetch(config.ais140GovtForwardUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imei: vehicle.imei,
        vtsNumber: vehicle.vtsNumber,
        regNumber: vehicle.regNumber,
        hasNavic: vehicle.hasNavic,
        payload,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Send remote engine immobilize/resume command via Traccar REST API with mandatory deviceId */
export async function sendTraccarCommand(
  vehicle: Vehicle,
  commandType: 'engineStop' | 'engineResume' | 'custom',
  customData?: string
): Promise<{ sent: boolean; mode: 'TRACCAR_LIVE' | 'NO_GATEWAY'; error?: string }> {
  if (!config.traccarEnabled || !config.traccarApiToken) {
    return { sent: false, mode: 'NO_GATEWAY', error: 'Traccar gateway disabled or token not configured.' };
  }
  try {
    const deviceId = vehicle.traccarDeviceId ?? (await syncDeviceToTraccar(vehicle));
    if (!deviceId) {
      return { sent: false, mode: 'TRACCAR_LIVE', error: 'Could not resolve numeric Traccar deviceId for IMEI.' };
    }
    const res = await fetch(`${config.traccarBaseUrl}/api/commands/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.traccarApiToken}`,
      },
      body: JSON.stringify({
        deviceId,
        type: commandType,
        attributes: customData ? { data: customData } : {},
      }),
    });
    if (!res.ok) {
      return { sent: false, mode: 'TRACCAR_LIVE', error: `Traccar returned HTTP ${res.status}` };
    }
    return { sent: true, mode: 'TRACCAR_LIVE' };
  } catch (err) {
    return { sent: false, mode: 'TRACCAR_LIVE', error: err instanceof Error ? err.message : 'Traccar command failed' };
  }
}
