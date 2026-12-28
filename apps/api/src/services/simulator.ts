import type { Server as SocketServer } from 'socket.io';
import { config } from '../config.js';
import { state } from '../store/db.js';
import { scheduleSaveState } from '../store/repository.js';
import { CORRIDORS } from '../store/seed.js';
import {
  findNearestDistanceOnRoute,
  loadRealRoadCorridors,
  samplePointAtDistance,
  type RoadPolyline,
} from './roadRouting.js';
import { ingestTelemetry } from './telemetryPipeline.js';

let simTimer: NodeJS.Timeout | null = null;

interface VehicleMotionState {
  distM: number;
  direction: 1 | -1;
}

const motionMap = new Map<string, VehicleMotionState>();
const TICK_MS = 2000;
// Visual demo pace multiplier so real highway motion is clearly observable on map zoom 5–13
const DEMO_PACE_MULTIPLIER = 3;

/**
 * Optional highway simulator that follows REAL OSRM road polylines (no straight-line cutting!).
 * OFF by default (`ENABLE_SIMULATOR=false`) so only real GPS devices move unless explicitly enabled.
 * Automatically yields any vehicle that has received a real hardware/Traccar packet.
 */
export function startLiveSimulator(io: SocketServer) {
  if (!config.simulatorEnabled) {
    console.log('[VandeTrack Simulator] Disabled (ENABLE_SIMULATOR=false). Waiting for real AIS-140 / GT06 hardware.');
    return;
  }
  if (simTimer) return;

  // Ensure seeded route-based demo vehicles are MOVING immediately
  const nowIso = new Date().toISOString();
  let demoCount = 0;
  for (const v of state.vehicles) {
    if (v.routeKey && !v.hasRealHardwareStream && !v.immobilized) {
      v.status = 'MOVING';
      v.lastUpdate = nowIso;
      if (!v.telemetry.speedKmph || v.telemetry.speedKmph < 20) {
        v.telemetry.speedKmph = v.category === 'EV' ? 56 : v.category === 'TEMP_VAN' ? 78 : 62;
      }
      v.telemetry.ignition = true;
      demoCount += 1;
    }
  }
  console.log(`[VandeTrack Simulator] Enabled (ENABLE_SIMULATOR=true). Loading real road geometry for ${demoCount} demo vehicles...`);

  let roadMap: Map<string, RoadPolyline> | null = null;

  void loadRealRoadCorridors(CORRIDORS).then((loaded) => {
    roadMap = loaded;

    // Upgrade the seeded NH-48 corridor geofence line to the FULL high-precision road polyline!
    const nh48Route = loaded.get('jaipurDelhi');
    const nh48Fence = state.geofences.find((g) => g.id === 'gf-4');
    if (nh48Fence && nh48Route && nh48Route.source === 'OSRM') {
      nh48Fence.points = nh48Route.points;
      scheduleSaveState(state);
    }

    // Snap each moving demo vehicle onto its exact starting point on the real road
    for (const v of state.vehicles) {
      if (!v.routeKey || v.hasRealHardwareStream || v.immobilized) continue;
      const route = loaded.get(v.routeKey);
      if (!route || route.totalDistM <= 0) continue;
      const startDist = findNearestDistanceOnRoute(route, { lat: v.telemetry.lat, lng: v.telemetry.lng });
      motionMap.set(v.id, { distM: startDist, direction: 1 });
      const pt = samplePointAtDistance(route, startDist, 1);
      v.telemetry.lat = pt.lat;
      v.telemetry.lng = pt.lng;
      v.telemetry.heading = pt.heading;
    }
    console.log('[VandeTrack Simulator] All demo vehicles snapped to real roads.');
  });

  simTimer = setInterval(() => {
    if (!roadMap) return;

    for (const v of state.vehicles) {
      if (v.status !== 'MOVING' || !v.routeKey || v.immobilized || v.hasRealHardwareStream) continue;
      const route = roadMap.get(v.routeKey);
      if (!route || route.totalDistM <= 10) continue;

      let motion = motionMap.get(v.id);
      if (!motion) {
        motion = {
          distM: findNearestDistanceOnRoute(route, { lat: v.telemetry.lat, lng: v.telemetry.lng }),
          direction: 1,
        };
        motionMap.set(v.id, motion);
      }

      const speedDelta = (Math.random() - 0.48) * 4;
      const baseSpeed = v.category === 'EV' ? 56 : v.category === 'CAR' ? 42 : v.category === 'TEMP_VAN' ? 72 : 64;
      const maxDemoSpeed = v.routeKey === 'jaipurDelhi' ? 78 : 88;
      const nextSpeed = Math.round(Math.max(26, Math.min(maxDemoSpeed, (v.telemetry.speedKmph || baseSpeed) + speedDelta)));

      // Advance by exact distance in meters along the real road polyline (ping-pong at endpoints — zero teleporting!)
      const deltaM = ((nextSpeed * 1000) / 3600) * (TICK_MS / 1000) * DEMO_PACE_MULTIPLIER;
      let nextDist = motion.distM + deltaM * motion.direction;
      if (nextDist >= route.totalDistM) {
        nextDist = route.totalDistM - (nextDist - route.totalDistM);
        motion.direction = -1;
      } else if (nextDist <= 0) {
        nextDist = Math.abs(nextDist);
        motion.direction = 1;
      }
      motion.distM = Math.max(0, Math.min(route.totalDistM, nextDist));

      const pt = samplePointAtDistance(route, motion.distM, motion.direction);

      const expectedKmpl = v.category === 'CAR' ? 14 : v.category === 'TEMP_VAN' ? 5.5 : 4.2;
      const fuelBurnL = v.category === 'EV' ? 0 : (deltaM / 1000) / expectedKmpl;
      const fuelLiters =
        v.category !== 'EV' && v.telemetry.fuelCapacity > 0
          ? v.telemetry.fuelLiters > 6
            ? Number(Math.max(4, v.telemetry.fuelLiters - fuelBurnL).toFixed(3))
            : v.telemetry.fuelCapacity * 0.85 // realistic refill cycle in long-running demo
          : v.telemetry.fuelLiters;
      const socPct =
        typeof v.telemetry.socPct === 'number' && v.telemetry.socPct > 12
          ? Number((v.telemetry.socPct - 0.03).toFixed(1))
          : v.telemetry.socPct;
      const tempC =
        typeof v.telemetry.tempC === 'number' && v.category === 'TEMP_VAN'
          ? Number((3.0 + Math.sin(Date.now() / 15000) * 1.4).toFixed(1))
          : v.telemetry.tempC;

      ingestTelemetry(io, {
        imei: v.imei,
        source: 'SIMULATOR',
        lat: pt.lat,
        lng: pt.lng,
        heading: pt.heading,
        speedKmph: nextSpeed,
        ignition: true,
        fuelLiters,
        socPct,
        tempC,
        elapsedSecOverride: (TICK_MS / 1000) * DEMO_PACE_MULTIPLIER,
      });
    }
  }, TICK_MS);
}

export function stopLiveSimulator() {
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
}
