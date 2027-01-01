'use client';

import type { Vehicle } from '@/lib/types';

/**
 * Vehicle illustration sprite (ported 2026-12-30 from vandetrack-portal
 * `VehicleIcon.tsx`, sprites in `apps/web/public/assets/vehicles/`).
 * These are 3/4 front-view photos — for drawer/card display ONLY, never as
 * rotating map markers (LiveMap's top-down SVG markers remain the source
 * of truth on the map).
 */
function resolveSpriteType(category: string): 'car' | 'tempo' | 'scooty' | 'bike' | 'truck' {
  const c = (category || '').toUpperCase();
  if (c.includes('SCOOTY') || c.includes('MOPED')) return 'scooty';
  if (c === 'BIKE' || c.includes('MOTORCYCLE')) return 'bike';
  if (c === 'TEMP_VAN' || c.includes('TEMPO') || c.includes('PICKUP') || c.includes('AUTO')) return 'tempo';
  if (c === 'CAR' || c === 'CAB' || c === 'EV' || c.includes('SEDAN') || c.includes('SUV')) return 'car';
  return 'truck'; // TRUCK, BUS, SCHOOL_BUS
}

function resolveSpriteState(status: string): 'running' | 'idle' | 'stopped' | 'unreachable' | 'inactive' {
  switch ((status || '').toUpperCase()) {
    case 'MOVING':
    case 'RUNNING':
      return 'running';
    case 'IDLE':
      return 'idle';
    case 'PARKED':
    case 'STOPPED':
      return 'stopped';
    case 'NO_DATA':
      return 'unreachable';
    case 'EXPIRED':
    case 'DISABLED':
    case 'INACTIVE':
      return 'inactive';
    default:
      return 'stopped';
  }
}

export default function VehicleStateIcon({ vehicle, size = 96 }: { vehicle: Vehicle; size?: number }) {
  const src = `/assets/vehicles/${resolveSpriteType(vehicle.category)}_${resolveSpriteState(vehicle.status)}.png`;
  return (
    <img
      src={src}
      alt={`${vehicle.regNumber} — ${vehicle.status}`}
      width={size}
      style={{ width: size, height: 'auto', maxHeight: 64, objectFit: 'contain' }}
      loading="lazy"
      draggable={false}
    />
  );
}
