'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Battery,
  Calendar,
  Clock,
  Crosshair,
  Droplets,
  ExternalLink,
  Flame,
  Fuel,
  Gauge,
  Lock,
  MapPin,
  ParkingSquare,
  Phone,
  Play,
  Radio,
  RefreshCw,
  Share2,
  ShieldCheck,
  Snowflake,
  Thermometer,
  Timer,
  Unlock,
  Waypoints,
  Zap,
} from 'lucide-react';
import type { Vehicle } from '@/lib/types';
import { formatAgo, formatMinutes, statusBgClass } from '@/lib/format';
import VehicleStateIcon from './VehicleStateIcon';

interface LiveDrawerProps {
  vehicle: Vehicle;
  onClose: () => void;
  onPlayback: (v: Vehicle) => void;
  onImmobilize: (v: Vehicle) => void;
  onShare: (v: Vehicle) => void;
  onCallDriver: (v: Vehicle) => void;
  onPing: (vehicleId: string) => void;
  onToggleSafeParking: (v: Vehicle) => void;
  onOpenGeofences: () => void;
  onLocateVehicle?: (v: Vehicle) => void;
  onPeekChange?: (peek: boolean) => void;
}

function formatIstDateKey(dt: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function getRollingDatePills(): { label: string; iso: string }[] {
  const out: { label: string; iso: string }[] = [];
  const nowMs = Date.now();
  for (let i = 0; i < 5; i++) {
    const dt = new Date(nowMs - i * 86400 * 1000);
    const iso = formatIstDateKey(dt);
    const label =
      i === 0
        ? 'Today'
        : i === 1
          ? 'Yesterday'
          : dt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
    out.push({ label, iso });
  }
  return out;
}

export interface PeriodStats {
  vehicleId?: string;
  date: string;
  source: 'LIVE_COUNTERS' | 'HISTORY_DERIVED';
  todayKm: number;
  todayMovingMin: number;
  todayIdleMin: number;
  todayParkedMin: number;
  avgSpeedKmph: number;
  maxSpeedKmph: number;
  overspeedKm: number;
  stopsCount: number;
  fuelConsumedL: number;
  fuelFillL: number;
  fuelTheftL: number;
  mileageKmpl: number;
  pointCount?: number;
}

export default function LiveDrawer({
  vehicle,
  periodStats,
  onClose,
  onPlayback,
  onImmobilize,
  onShare,
  onCallDriver,
  onPing,
  onToggleSafeParking,
  onOpenGeofences,
  onLocateVehicle,
  onPeekChange,
  onSelectDate,
}: LiveDrawerProps & { periodStats?: PeriodStats | null; onSelectDate?: (isoDate: string) => void }) {
  const datePills = useMemo(() => getRollingDatePills(), []);
  const [activeDate, setActiveDate] = useState(datePills[0].iso);
  const [mobileMinimized, setMobileMinimized] = useState(false);
  const toggleMobilePeek = () => {
    const next = !mobileMinimized;
    setMobileMinimized(next);
    onPeekChange?.(next);
  };

  // Reset selected historical date whenever switching to a different vehicle (prevents cross-vehicle stat mixing!)
  useEffect(() => {
    setActiveDate(datePills[0].iso);
    setMobileMinimized(false);
    onPeekChange?.(false);
  }, [vehicle.id, datePills, onPeekChange]);

  const tel = vehicle.telemetry;
  const isTodaySelected = activeDate === datePills[0].iso;
  const statsMatchesVehicle =
    Boolean(periodStats) &&
    periodStats!.date === activeDate &&
    (!periodStats!.vehicleId || periodStats!.vehicleId === vehicle.id);
  const s = !isTodaySelected && statsMatchesVehicle && periodStats ? periodStats : vehicle;
  const hasValidCoords =
    Number.isFinite(tel.lat) &&
    Number.isFinite(tel.lng) &&
    !(Math.abs(tel.lat) < 0.0001 && Math.abs(tel.lng) < 0.0001);
  const isLiveTelemetry = vehicle.status === 'MOVING' || vehicle.status === 'IDLE';
  const liveBadge = isLiveTelemetry
    ? { label: 'LIVE', cls: 'bg-vt-green text-white', pulse: true }
    : vehicle.status === 'PARKED'
      ? { label: 'STANDBY', cls: 'bg-[#1976d2] text-white', pulse: false }
      : { label: 'OFFLINE', cls: 'bg-red-600 text-white', pulse: false };

  const mileageLabel =
    vehicle.category === 'EV'
      ? 'EV'
      : s.mileageKmpl > 0
      ? `${s.mileageKmpl.toFixed(1)} km/L`
      : '—';

  // Exact mathematically derived 23-tile Live KPI Grid
  const tiles = [
    { label: 'Playback', value: `${s.todayKm.toFixed(1)} km`, icon: Play, onClick: () => onPlayback(vehicle) },
    { label: 'Avg. Speed', value: `${Math.round(s.avgSpeedKmph)} km/h`, icon: Gauge },
    { label: 'Max Speed', value: `${Math.round(s.maxSpeedKmph)} km/h`, icon: Activity },
    { label: 'Overspeed KM', value: `${s.overspeedKm.toFixed(1)} km`, icon: Flame },
    { label: 'Moving Time', value: formatMinutes(s.todayMovingMin), icon: Timer },
    { label: 'Parked', value: formatMinutes(s.todayParkedMin), icon: ParkingSquare },
    { label: 'Idling', value: formatMinutes(s.todayIdleMin), icon: Clock },
    { label: 'No. of Stops', value: String(s.stopsCount), icon: MapPin },
    { label: 'Built-In Bat.', value: `${tel.batteryPct}%`, icon: Battery },
    { label: 'Primary Eng.', value: tel.ignition ? 'ON' : 'OFF', icon: Zap },
    { label: 'Secondary Eng.', value: vehicle.secondaryEngineOn ? 'ON' : 'OFF', icon: Zap },
    { label: 'A/C Status', value: tel.acOn ? 'ON' : 'OFF', icon: Snowflake },
    { label: 'Fuel Cons.', value: vehicle.category === 'EV' ? 'EV' : `${s.fuelConsumedL.toFixed(1)} L`, icon: Fuel },
    { label: 'Fuel Fill', value: vehicle.category === 'EV' ? 'EV' : `${s.fuelFillL.toFixed(1)} L`, icon: Droplets },
    { label: 'Fuel Theft', value: vehicle.category === 'EV' ? 'EV' : `${s.fuelTheftL.toFixed(1)} L`, icon: Flame },
    { label: 'Mileage', value: mileageLabel, icon: Gauge },
    { label: 'Ext. Voltage', value: `${tel.externalVoltage.toFixed(1)} V`, icon: Zap },
    { label: 'GeoFence', value: 'Events', icon: Waypoints, onClick: onOpenGeofences },
    { label: 'Call Driver', value: vehicle.driverName?.split(' ')[0] || 'Call', icon: Phone, onClick: () => onCallDriver(vehicle) },
    { label: 'Sat. Status', value: `${tel.satellites} Sat`, icon: Radio },
    { label: 'Temp. Sensor', value: tel.tempC != null ? `${tel.tempC}°C` : '—', icon: Thermometer },
    { label: 'Humidity', value: tel.humidityPct != null ? `${tel.humidityPct}%` : '—', icon: Droplets },
    { label: 'EV SOC', value: tel.socPct != null ? `${tel.socPct}%` : '—', icon: Battery },
  ];

  return (
    <div className="flex h-full max-h-[inherit] flex-col overflow-hidden rounded-t-3xl border border-vt-line bg-vt-bg shadow-2xl lg:rounded-2xl">
      {/* VandeTrack Solid Green Sub-Header */}
      <div className="flex flex-col bg-vt-green text-white">
        <div className="flex justify-center pt-1.5 lg:hidden">
          <button
            type="button"
            onClick={toggleMobilePeek}
            aria-label={mobileMinimized ? 'Expand vehicle details' : 'Minimize vehicle details'}
            className="h-1.5 w-12 rounded-full bg-white/40"
          />
        </div>
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 lg:py-3">
          <div className="flex min-w-0 items-center gap-2">
            <button onClick={onClose} className="flex min-w-0 items-center gap-2 text-sm font-bold hover:opacity-90">
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span className="truncate">Live · {vehicle.regNumber}</span>
            </button>
            {onLocateVehicle && (
              <button
                type="button"
                onClick={() => onLocateVehicle(vehicle)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-white transition hover:bg-white/30"
                title="Jump to Vehicle Current Location"
                aria-label="Current Location"
              >
                <Crosshair className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {vehicle.isAis140 && (
              <span className="hidden items-center gap-1 rounded-full bg-vt-orange px-2 py-0.5 text-[10px] font-bold text-white sm:flex">
                <ShieldCheck className="h-3 w-3" /> AIS-140
              </span>
            )}
            <button
              type="button"
              onClick={toggleMobilePeek}
              className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold hover:bg-white/25 lg:hidden"
            >
              {mobileMinimized ? 'Expand' : 'Peek Map'}
            </button>
            <button
              onClick={() => onPing(vehicle.id)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              title="Quick Ping Refresh"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className={`${mobileMinimized ? 'hidden lg:block' : ''} flex-1 space-y-3 overflow-y-auto overscroll-contain p-3`}>
        {/* Top Live Summary Card (Fleettrack style with REC, ODO, Freshness Pill) */}
        <div className="vt-card relative p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${liveBadge.cls}`}>
                  <span className={`h-1.5 w-1.5 rounded-full bg-white ${liveBadge.pulse ? 'animate-pulse' : ''}`} /> {liveBadge.label}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBgClass(vehicle.status)}`}>
                  {vehicle.status.replace('_', ' ')} {vehicle.status === 'MOVING' ? `· ${Math.round(tel.speedKmph)} km/h` : ''}
                </span>
                {vehicle.immobilized && (
                  <span className="rounded-full bg-red-600/15 px-2 py-0.5 text-[10px] font-bold text-red-600">
                    LOCKED
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-sm font-bold text-vt-ink">{vehicle.alias}</p>
              <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-[#1976d2] dark:text-blue-400">
                {tel.geofenceRelative || tel.address}
              </p>
              {tel.address && tel.address !== tel.geofenceRelative && (
                <p className="mt-0.5 text-[11px] text-vt-muted">{tel.address}</p>
              )}
              {hasValidCoords && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                  <span className="font-mono text-vt-muted">
                    {tel.lat.toFixed(5)}, {tel.lng.toFixed(5)}
                  </span>
                  <a
                    href={`https://www.google.com/maps?q=${tel.lat},${tel.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 font-bold text-vt-green hover:underline"
                  >
                    Google Maps <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <span className="inline-block rounded-lg bg-[#212121] px-2 py-1 font-display text-[11px] font-bold text-white">
                {formatAgo(vehicle.lastUpdate)}
              </span>
              <div className="mt-2 rounded-xl bg-white p-1 shadow-sm">
                <VehicleStateIcon vehicle={vehicle} size={88} />
              </div>
            </div>
          </div>

          {/* ODO & Today Chips */}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-vt-line pt-2.5">
            <span className="rounded-md bg-[#212121] px-2 py-0.5 font-display text-[10px] font-bold text-white">
              ODO {vehicle.odometerKm.toLocaleString('en-IN')} km
            </span>
            <span className="flex items-center gap-1 rounded-md bg-vt-greenSoft px-2 py-0.5 text-[11px] font-bold text-vt-green">
              <Calendar className="h-3 w-3" /> Today: {vehicle.todayKm.toFixed(1)} km
            </span>
            <span className="text-[11px] font-medium text-vt-muted">
              {vehicle.protocol} · {vehicle.simProvider}
            </span>
          </div>

          {/* 4 Millitrack-Style Quick Action Buttons */}
          <div className="mt-3 grid grid-cols-4 gap-2">
            <button
              onClick={() => onPlayback(vehicle)}
              className="flex flex-col items-center gap-1 rounded-xl bg-vt-greenSoft py-2 text-[10px] font-bold text-vt-green transition hover:opacity-90"
            >
              <Play className="h-4 w-4" />
              Playback
            </button>
            <button
              onClick={() => onShare(vehicle)}
              className="flex flex-col items-center gap-1 rounded-xl bg-blue-50 py-2 text-[10px] font-bold text-blue-700 transition hover:opacity-90 dark:bg-blue-950/40 dark:text-blue-300"
            >
              <Share2 className="h-4 w-4" />
              Share
            </button>
            <button
              onClick={() => onImmobilize(vehicle)}
              className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-bold transition hover:opacity-90 ${
                vehicle.immobilized
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
              }`}
            >
              {vehicle.immobilized ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {vehicle.immobilized ? 'Unlock' : 'Lock'}
            </button>
            <button
              onClick={() => onToggleSafeParking(vehicle)}
              className={`flex flex-col items-center gap-1 whitespace-nowrap rounded-xl py-2 text-[10px] font-bold transition hover:opacity-90 ${
                vehicle.safeParking.enabled
                  ? 'bg-vt-orange text-white'
                  : 'bg-vt-orangeSoft text-[#9a4600] dark:text-[#ffb066]'
              }`}
            >
              <ParkingSquare className="h-4 w-4" />
              {vehicle.safeParking.enabled ? 'Parked ON' : 'Parking'}
            </button>
          </div>
        </div>

        {/* Dynamic Rolling Date Pill Strip */}
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          {datePills.map((d) => (
            <button
              key={d.iso}
              onClick={() => {
                setActiveDate(d.iso);
                onSelectDate?.(d.iso);
              }}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition ${
                activeDate === d.iso
                  ? 'bg-vt-green text-white shadow-sm'
                  : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        {/* 23-Tile Floating White KPI Grid */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
          {tiles.map((tile) => {
            const Icon = tile.icon;
            const clickable = Boolean(tile.onClick);
            return (
              <button
                key={tile.label}
                type="button"
                onClick={tile.onClick}
                disabled={!clickable}
                className={`vt-kpi-tile flex flex-col items-center justify-center p-2.5 text-center transition ${
                  clickable ? 'cursor-pointer hover:border-vt-green hover:bg-vt-greenSoft/40' : 'cursor-default'
                }`}
              >
                <Icon className="mb-1 h-4 w-4 text-vt-muted" />
                <div className="font-display text-xs font-bold text-[#1976d2] dark:text-blue-400">
                  {tile.value}
                </div>
                <div className="mt-0.5 text-[10px] font-semibold text-vt-muted">{tile.label}</div>
              </button>
            );
          })}
        </div>

        {/* Scheduled Safe Parking Strip (Fleettrack signature!) */}
        <div className="vt-card flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
          <div>
            <p className="font-bold text-vt-ink">Scheduled Safe Parking</p>
            <p className="text-[11px] text-vt-muted">
              Auto-arms daily {vehicle.safeParking.start} – {vehicle.safeParking.end}
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
              vehicle.safeParking.scheduleEnabled ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-surface2 text-vt-muted'
            }`}
          >
            {vehicle.safeParking.scheduleEnabled ? 'SCHEDULED' : 'OFF'}
          </span>
        </div>
      </div>
    </div>
  );
}
