'use client';

import { useEffect, useState } from 'react';
import {
  BatteryCharging,
  BellRing,
  ChevronDown,
  Clock,
  Copy,
  Edit,
  ExternalLink,
  Fuel,
  Lock,
  ParkingSquare,
  Play,
  Receipt,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Waypoints,
  X,
} from 'lucide-react';
import type { Announcement, RoleDefinition, SafeUserRecord, Tenant, UnregisteredDevice, Vehicle } from '@/lib/types';
import VehicleAddWizard from './VehicleAddWizard';
import { statusBgClass } from '@/lib/format';
import {
  extractPhoneDigits10,
  isValidIndianPhone,
  isValidIndianReg,
  isValidSimNumber,
  sanitizeDigitsInput,
  sanitizePhoneInput,
} from '@/lib/validation';

function hasValidGpsFix(v: Vehicle): boolean {
  const lat = v.telemetry?.lat;
  const lng = v.telemetry?.lng;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  );
}

function getFixAgeSeconds(v: Vehicle): number {
  const iso = v.lastFixAt || v.telemetry?.recordedAt || v.lastUpdate;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return Infinity;
  return Math.max(0, Math.round((Date.now() - ms) / 1000));
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy (needed on HTTP LAN IPs!)
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function ModalSelect({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...props}
        className={`vt-pill-input w-full appearance-none bg-vt-card py-2 pl-3 pr-8 text-xs font-medium text-vt-ink ${className}`}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
    </div>
  );
}

/* 1. Fleettrack-Style 3×3 Centered Quick-Action Modal (Live Status Badges!) */
export function QuickActionSheetModal({
  vehicle,
  onClose,
  onAction,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onAction: (action: string) => void;
}) {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const hasFix = hasValidGpsFix(vehicle);
  const validHistoryPts = (vehicle.playbackHistory || []).filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001)
  ).length;
  const isEv = vehicle.category === 'EV';

  const items = [
    {
      key: 'safe_parking',
      label: 'Safe Parking',
      badge: vehicle.safeParking.enabled ? 'ON' : vehicle.safeParking.scheduleEnabled ? 'SCHED' : undefined,
      badgeCls: vehicle.safeParking.enabled ? 'bg-vt-green text-white' : 'bg-vt-orange text-white',
      icon: ParkingSquare,
      color: 'text-vt-orange bg-vt-orangeSoft',
    },
    {
      key: 'immobilize',
      label: vehicle.immobilized ? 'Unlock Engine' : 'Immobilizer',
      badge: vehicle.immobilized ? 'LOCKED' : undefined,
      badgeCls: 'bg-red-600 text-white',
      icon: vehicle.immobilized ? Unlock : Lock,
      color: vehicle.immobilized
        ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300'
        : 'text-red-600 bg-red-50 dark:bg-red-950/40',
    },
    {
      key: 'share',
      label: 'Live Share',
      badge: hasFix ? undefined : 'WAIT GPS',
      badgeCls: 'bg-slate-600 text-white',
      icon: Share2,
      color: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40',
    },
    {
      key: 'expenses',
      label: 'Expenses',
      icon: Receipt,
      color: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40',
    },
    {
      key: 'fuel',
      label: isEv ? 'EV Battery' : 'Fuel Report',
      icon: isEv ? BatteryCharging : Fuel,
      color: isEv
        ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40'
        : 'text-amber-700 bg-amber-50 dark:bg-amber-950/40',
    },
    {
      key: 'reminder',
      label: 'Reminders',
      icon: BellRing,
      color: 'text-purple-700 bg-purple-50 dark:bg-purple-950/40',
    },
    {
      key: 'edit',
      label: 'Edit / Delete',
      icon: Edit,
      color: 'text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-200',
    },
    {
      key: 'playback',
      label: 'Playback',
      badge: validHistoryPts > 0 ? `${validHistoryPts} pts` : 'No trail',
      badgeCls: validHistoryPts > 0 ? 'bg-vt-green text-white' : 'bg-vt-surface2 text-vt-muted border border-vt-line',
      icon: Play,
      color: 'text-vt-green bg-vt-greenSoft',
    },
    {
      key: 'geofence',
      label: 'Create GeoFence',
      icon: Waypoints,
      color: 'text-teal-700 bg-teal-50 dark:bg-teal-950/40',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div className="vt-card pb-safe max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-b-none rounded-t-3xl p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 text-center">
          <div className="font-display text-base font-extrabold text-vt-ink">{vehicle.regNumber}</div>
          <div className="text-xs text-vt-muted">{vehicle.alias}</div>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBgClass(vehicle.status)}`}>
              {vehicle.status.replace('_', ' ')}
              {vehicle.status === 'MOVING' ? ` · ${Math.round(vehicle.telemetry.speedKmph)} km/h` : ''}
            </span>
            <span className="rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 font-mono text-[10px] font-semibold text-vt-muted">
              {vehicle.protocol}
            </span>
            {!hasFix && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                Awaiting GPS Fix
              </span>
            )}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <button
                key={it.key}
                type="button"
                onClick={() => onAction(it.key)}
                className="relative flex flex-col items-center gap-1.5 rounded-2xl p-2.5 text-center transition hover:scale-[1.03] hover:bg-vt-surface2"
              >
                {it.badge && (
                  <span
                    className={`absolute right-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[8px] font-extrabold leading-none ${it.badgeCls}`}
                  >
                    {it.badge}
                  </span>
                )}
                <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${it.color}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <span className="text-[11px] font-bold leading-tight text-vt-ink">{it.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-full bg-red-600/10 py-2.5 text-xs font-bold text-red-600 transition hover:bg-red-600/20"
        >
          Close
        </button>
      </div>
    </div>
  );
}

/* 1b. Safe Parking & Nightly Schedule Modal */
export function SafeParkingModal({
  vehicle,
  onClose,
  onSave,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onSave: (payload: { enabled: boolean; scheduleEnabled: boolean; start: string; end: string }) => Promise<void>;
}) {
  const [enabled, setEnabled] = useState(vehicle.safeParking.enabled);
  const [scheduleEnabled, setScheduleEnabled] = useState(vehicle.safeParking.scheduleEnabled);
  const [start, setStart] = useState(vehicle.safeParking.start || '22:00');
  const [end, setEnd] = useState(vehicle.safeParking.end || '06:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hasFix = hasValidGpsFix(vehicle);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (scheduleEnabled && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end))) {
      setError('Enter valid 24-hour HH:MM schedule times.');
      return;
    }
    setSaving(true);
    try {
      await onSave({ enabled, scheduleEnabled, start, end });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Safe Parking');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form onSubmit={handleSubmit} className="vt-card pb-safe max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-b-none rounded-t-3xl p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-vt-line pb-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-vt-orangeSoft text-vt-orange">
              <ParkingSquare className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-display text-base font-bold text-vt-ink">Safe Parking Shield</h3>
              <p className="text-[11px] text-vt-muted">
                {vehicle.regNumber} · {vehicle.alias}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close Safe Parking modal">
            <X className="h-5 w-5 text-vt-muted" />
          </button>
        </div>

        {!hasFix && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            This vehicle is currently awaiting its first GPS fix. Safe Parking will guard it automatically as soon as coordinates arrive.
          </div>
        )}

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-vt-line bg-vt-surface2 p-3.5">
          <div>
            <p className="text-xs font-extrabold text-vt-ink">Instant Safe Parking Guard</p>
            <p className="mt-0.5 text-[11px] text-vt-muted">
              Triggers immediate CRITICAL theft/tow alert if vehicle moves &gt; 50m or &gt; 3 km/h.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEnabled((v) => !v)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition ${
              enabled ? 'bg-vt-green text-white shadow-sm' : 'border border-vt-line bg-vt-card text-vt-muted'
            }`}
          >
            {enabled ? 'ARMED ON' : 'OFF'}
          </button>
        </div>

        <div className="space-y-3 rounded-2xl border border-vt-line bg-vt-surface2 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-vt-green" />
              <div>
                <p className="text-xs font-extrabold text-vt-ink">Daily Auto-Schedule (IST)</p>
                <p className="text-[11px] text-vt-muted">Automatically arm overnight (Asia/Kolkata time)</p>
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Enable daily Safe Parking schedule"
              checked={scheduleEnabled}
              onChange={(e) => setScheduleEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#0e7a3d]"
            />
          </div>

          {scheduleEnabled && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Arm At (IST)
                </label>
                <input
                  type="time"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  className="vt-pill-input w-full px-3 py-1.5 text-xs font-bold text-vt-ink"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                  Disarm At (IST)
                </label>
                <input
                  type="time"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                  className="vt-pill-input w-full px-3 py-1.5 text-xs font-bold text-vt-ink"
                />
              </div>
            </div>
          )}
        </div>

        {error && <p className="text-xs font-bold text-red-600">{error}</p>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-full border border-vt-line py-2.5 text-xs font-bold text-vt-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow transition hover:bg-vt-green2 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Safe Parking'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* 2. Safe Immobilizer Modal (Speed < 5 km/h + Fresh GPS Lock Interlock + Safety PIN!) */
export function ImmobilizerModal({
  vehicle,
  onClose,
  onConfirm,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onConfirm: (action: 'LOCK' | 'UNLOCK', otp: string) => Promise<void>;
}) {
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const locking = !vehicle.immobilized;
  const hasFix = hasValidGpsFix(vehicle);
  const fixAgeSec = getFixAgeSeconds(vehicle);
  const speedBlocked = locking && vehicle.telemetry.speedKmph >= 5;
  const noFixBlocked = locking && !hasFix;
  const staleFixBlocked = locking && hasFix && fixAgeSec > 120;
  const safetyBlocked = speedBlocked || noFixBlocked || staleFixBlocked;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (safetyBlocked) return;
    if (otp.trim().length < 4) {
      setError('Enter your 4–6 digit Safety PIN.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      await onConfirm(locking ? 'LOCK' : 'UNLOCK', otp.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Command failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form onSubmit={submit} className="vt-card pb-safe max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-b-none rounded-t-3xl p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-display text-base font-bold text-vt-ink">
            {locking ? (
              <ShieldAlert className="h-5 w-5 text-red-600" />
            ) : (
              <ShieldCheck className="h-5 w-5 text-vt-green" />
            )}
            Safe Engine {locking ? 'Immobilizer (CUT)' : 'Restore (ON)'}
          </div>
          <button type="button" onClick={onClose} aria-label="Close Immobilizer modal">
            <X className="h-5 w-5 text-vt-muted" />
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-vt-muted">
          <span>
            Vehicle <b className="text-vt-ink">{vehicle.regNumber}</b>
          </span>
          <span>·</span>
          <span>
            Speed:{' '}
            <b className={speedBlocked ? 'text-red-600' : 'text-vt-green'}>
              {hasFix ? `${Math.round(vehicle.telemetry.speedKmph)} km/h` : 'Unknown'}
            </b>
          </span>
          <span>·</span>
          <span>
            GPS:{' '}
            <b className={!hasFix || staleFixBlocked ? 'text-red-600' : 'text-vt-green'}>
              {!hasFix ? 'No Fix' : fixAgeSec <= 120 ? `Fresh (${fixAgeSec}s ago)` : `Stale (${fixAgeSec}s ago)`}
            </b>
          </span>
        </div>

        {speedBlocked && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            Safety Interlock Active: Engine cut is only permitted when speed is <b>&lt; 5 km/h</b>.
          </div>
        )}
        {noFixBlocked && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            Safety Interlock Active: Vehicle has no GPS lock yet (<code>Awaiting first GPS fix</code>). Cannot verify vehicle is safely stationary before cutting engine.
          </div>
        )}
        {staleFixBlocked && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            Safety Interlock Active: Last GPS packet is <b>{fixAgeSec}s old (&gt; 120s)</b>. Wait for a fresh stationary fix before sending an engine cut command.
          </div>
        )}

        <label htmlFor="vt-immob-pin" className="mt-4 block text-xs font-bold text-vt-ink">
          Enter 4–6 Digit Safety PIN
        </label>
        <input
          id="vt-immob-pin"
          name="safetyPin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={otp}
          onChange={(e) => setOtp(sanitizeDigitsInput(e.target.value, 6))}
          maxLength={6}
          placeholder="Enter Safety PIN"
          className="vt-pill-input mt-1.5 w-full px-4 py-2.5 font-display text-sm tracking-widest text-vt-ink"
        />

        {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-full border border-vt-line py-2.5 text-xs font-bold text-vt-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || safetyBlocked || otp.trim().length < 4}
            className={`flex-1 rounded-full py-2.5 text-xs font-bold text-white ${
              locking ? 'bg-red-600 hover:bg-red-700' : 'bg-vt-green hover:bg-vt-green2'
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {loading ? 'Sending...' : locking ? 'Send Engine Cut' : 'Restore Engine'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* 3. Share Live Link Modal (Error Handling, Regenerate on Duration Change, LAN-Safe Copy & Preview) */
export function ShareLinkModal({
  vehicle,
  onClose,
  onCreate,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onCreate: (hours: number) => Promise<{ url: string; expiresAt: string }>;
}) {
  const [hours, setHours] = useState(2);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const hasFix = hasValidGpsFix(vehicle);

  const generate = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await onCreate(hours);
      setLink(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate live tracking link');
    } finally {
      setLoading(false);
    }
  };

  const copyUrl = async () => {
    if (!link) return;
    const ok = await copyTextSafe(link.url);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setError('Clipboard unavailable — please select and copy the link manually.');
    }
  };

  const expiryLabel = link
    ? new Date(link.expiresAt).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' IST'
    : '';

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div className="vt-card pb-safe max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-b-none rounded-t-3xl p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-vt-ink">Share Live Link · {vehicle.regNumber}</h3>
          <button type="button" onClick={onClose} aria-label="Close Live Share modal">
            <X className="h-5 w-5 text-vt-muted" />
          </button>
        </div>
        <p className="mt-1 text-xs text-vt-muted">
          Auto-refreshing temporary view-only live tracking link for WhatsApp, customers, or school parents.
        </p>

        {!hasFix && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Vehicle is awaiting its first GPS fix — the link will automatically show live coordinates every 10s as soon as the tracker locks.
          </div>
        )}

        <div className="mt-4">
          <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">Link Validity</p>
          <div className="flex gap-2">
            {[2, 6, 24, 48].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setHours(h);
                  setLink(null);
                  setError('');
                }}
                className={`flex-1 rounded-full py-2 text-xs font-bold transition ${
                  hours === h ? 'bg-vt-green text-white shadow-sm' : 'border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink'
                }`}
              >
                {h}h
              </button>
            ))}
          </div>
        </div>

        {error && <p className="mt-3 text-xs font-bold text-red-600">{error}</p>}

        {!link ? (
          <button
            type="button"
            disabled={loading}
            onClick={() => void generate()}
            className="mt-4 w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white shadow transition hover:bg-vt-orange2 disabled:opacity-60"
          >
            {loading ? 'Generating...' : `Generate ${hours}h Live Tracking Link`}
          </button>
        ) : (
          <div className="mt-4 space-y-2.5 rounded-xl border border-vt-line bg-vt-surface2 p-3">
            <div className="flex items-center justify-between text-[10px] font-bold text-vt-muted">
              <span>LIVE AUTO-REFRESH LINK</span>
              <span className="text-vt-green">Expires {expiryLabel}</span>
            </div>
            <p className="select-all break-all rounded-lg border border-vt-line bg-vt-card p-2 font-mono text-[11px] text-vt-green">
              {link.url}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void copyUrl()}
                className="flex items-center justify-center gap-1 rounded-full bg-vt-green py-2 text-xs font-bold text-white hover:bg-vt-green2"
              >
                <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied!' : 'Copy'}
              </button>
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1 rounded-full border border-vt-line bg-vt-card py-2 text-xs font-bold text-vt-ink hover:border-vt-green"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Open
              </a>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Track ${vehicle.regNumber} live on VandeTrack: ${link.url}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center rounded-full bg-[#25D366] py-2 text-xs font-bold text-white hover:opacity-95"
              >
                WhatsApp
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* 4. Add Vehicle & GPS Device Modal (Fixed-Size 3-Step Independent Onboarding: Transporter -> Device -> Vehicle) */
export function AddVehicleModal({
  onClose,
  tenants = [],
  unregisteredDevices = [],
  canCreateTenant = true,
  onVehicleCreated,
  onTenantCreated,
  onDeviceRegistered,
  showToast,
}: {
  onClose: () => void;
  tenants?: Tenant[];
  unregisteredDevices?: UnregisteredDevice[];
  canCreateTenant?: boolean;
  onVehicleCreated: (v: Vehicle) => void;
  onTenantCreated?: (created: { tenant: Tenant; user?: SafeUserRecord; roles?: RoleDefinition[] }) => void;
  onDeviceRegistered?: (imei: string) => void;
  showToast?: (msg: string) => void;
}) {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-3"
      onClick={onClose}
    >
      <div
        className="vt-card pb-safe flex h-[92dvh] max-h-[820px] w-full max-w-5xl flex-col overflow-hidden rounded-b-none rounded-t-3xl p-3.5 sm:h-[88dvh] sm:max-h-[780px] sm:rounded-2xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-vt-line pb-3">
          <div>
            <h3 className="font-display text-base font-bold text-vt-ink">Vehicle Add</h3>
            <p className="text-[11px] text-vt-muted">
              Onboard transporter, GPS device (AIS-140 / GT06), and vehicle details — each tab works independently or in sequence
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close Vehicle Add modal">
            <X className="h-5 w-5 text-vt-muted" />
          </button>
        </div>

        <div className="mt-2 flex min-h-0 flex-1 flex-col">
          <VehicleAddWizard
            tenants={tenants}
            unregisteredDevices={unregisteredDevices}
            canCreateTenant={canCreateTenant}
            onVehicleCreated={onVehicleCreated}
            onTenantCreated={onTenantCreated}
            onDeviceRegistered={onDeviceRegistered}
            onClose={onClose}
            showToast={showToast}
          />
        </div>
      </div>
    </div>
  );
}

/* 5. Full-Field Edit / Delete Vehicle Modal (with 2-step delete confirmation!) */
export function EditVehicleModal({
  vehicle,
  onClose,
  onSave,
  onDelete,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onSave: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [regNumber, setRegNumber] = useState(vehicle.regNumber);
  const [alias, setAlias] = useState(vehicle.alias);
  const [category, setCategory] = useState<Vehicle['category']>(vehicle.category);
  const [groupName, setGroupName] = useState(vehicle.groupName);
  const [protocol, setProtocol] = useState<Vehicle['protocol']>(vehicle.protocol);
  const [driverName, setDriverName] = useState(vehicle.driverName || '');
  const [driverPhone, setDriverPhone] = useState(sanitizePhoneInput(vehicle.driverPhone || ''));
  const [simNumber, setSimNumber] = useState(vehicle.simNumber || '');
  const [simProvider, setSimProvider] = useState(vehicle.simProvider || 'Airtel IoT');
  const [secondarySimNumber, setSecondarySimNumber] = useState(vehicle.secondarySimNumber || '');
  const [secondarySimProvider, setSecondarySimProvider] = useState(
    vehicle.secondarySimProvider || (vehicle.simProvider === 'Jio' ? 'Airtel IoT' : 'Jio')
  );
  const [odometerKm, setOdometerKm] = useState(String(vehicle.odometerKm ?? 0));
  const [fuelCapacity, setFuelCapacity] = useState(String(vehicle.telemetry?.fuelCapacity ?? 0));
  const [planTerm, setPlanTerm] = useState(vehicle.planTerm || 'YEARLY');
  const [planExpiry, setPlanExpiry] = useState(vehicle.planExpiry || '');
  const [status, setStatus] = useState(vehicle.status);
  const [isAis140, setIsAis140] = useState(vehicle.isAis140);
  const [hasNavic, setHasNavic] = useState(vehicle.hasNavic);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidIndianReg(regNumber)) {
      setError('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 7701).');
      return;
    }
    if (!alias.trim()) {
      setError('Vehicle alias/name is required.');
      return;
    }
    if (driverPhone.trim() && !isValidIndianPhone(driverPhone)) {
      setError('Driver phone must be a valid 10-digit Indian mobile number (starting with 6–9).');
      return;
    }
    if (!isValidSimNumber(simNumber)) {
      setError('SIM number must be 10–22 digits only.');
      return;
    }
    const cleanSecSim = secondarySimNumber.trim();
    if (cleanSecSim) {
      if (!isValidSimNumber(cleanSecSim)) {
        setError('Secondary SIM number must be 10–22 digits only.');
        return;
      }
      if (cleanSecSim.replace(/\D/g, '') === simNumber.trim().replace(/\D/g, '')) {
        setError('Secondary SIM number must be different from Primary SIM number.');
        return;
      }
    }
    const odoVal = Number(odometerKm);
    if (!Number.isFinite(odoVal) || odoVal < 0 || odoVal > 2_000_000) {
      setError('Odometer must be between 0 and 2,000,000 km.');
      return;
    }
    const fuelVal = Number(fuelCapacity);
    if (category !== 'EV' && (!Number.isFinite(fuelVal) || fuelVal < 0 || fuelVal > 5000)) {
      setError('Fuel tank capacity must be between 0 and 5,000 L.');
      return;
    }
    if (planExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(planExpiry)) {
      setError('Plan expiry must be in YYYY-MM-DD format.');
      return;
    }
    setSaving(true);
    try {
      await onSave(vehicle.id, {
        regNumber: regNumber.trim().toUpperCase(),
        alias: alias.trim(),
        category,
        groupName: groupName.trim() || 'Default Fleet',
        protocol,
        driverName: driverName.trim() || 'Unassigned',
        driverPhone: driverPhone.trim() ? extractPhoneDigits10(driverPhone) : '',
        simNumber: simNumber.trim(),
        simProvider,
        secondarySimNumber: cleanSecSim,
        ...(cleanSecSim ? { secondarySimProvider } : {}),
        odometerKm: odoVal,
        fuelCapacity: category === 'EV' ? 0 : fuelVal,
        planTerm,
        ...(planExpiry ? { planExpiry } : {}),
        status,
        isAis140,
        hasNavic,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    setError('');
    try {
      await onDelete(vehicle.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSave}
        className="vt-card pb-safe max-h-[92dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-b-none rounded-t-3xl p-4 sm:rounded-2xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-vt-line pb-2.5">
          <div>
            <h3 className="font-display text-base font-bold text-vt-ink">Edit Vehicle · {vehicle.regNumber}</h3>
            <p className="font-mono text-[10px] text-vt-muted">IMEI: {vehicle.imei}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-vt-muted" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="vt-edit-reg" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Registration # *
            </label>
            <input
              id="vt-edit-reg"
              required
              value={regNumber}
              onChange={(e) => setRegNumber(e.target.value.toUpperCase())}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs font-bold text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-alias" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Alias / Name *
            </label>
            <input
              id="vt-edit-alias"
              required
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-cat" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Category
            </label>
            <ModalSelect
              id="vt-edit-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as Vehicle['category'])}
              className="mt-1"
            >
              {(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN'] as const).map((c) => (
                <option key={c} value={c}>
                  {c.replace('_', ' ')}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-group" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Fleet Group
            </label>
            <input
              id="vt-edit-group"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-proto" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              GPS Protocol
            </label>
            <ModalSelect
              id="vt-edit-proto"
              value={protocol}
              onChange={(e) => {
                const next = e.target.value as Vehicle['protocol'];
                setProtocol(next);
                if (next === 'AIS140') setIsAis140(true);
              }}
              className="mt-1"
            >
              {(['AIS140', 'GT06', 'OBD', 'DASHCAM'] as const).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-status" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Status
            </label>
            <ModalSelect
              id="vt-edit-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as Vehicle['status'])}
              className="mt-1"
            >
              {(['MOVING', 'IDLE', 'PARKED', 'NO_DATA', 'EXPIRED', 'DISABLED'] as const).map((st) => (
                <option key={st} value={st}>
                  {st.replace('_', ' ')}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-drv" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Driver Name
            </label>
            <input
              id="vt-edit-drv"
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-drv-ph" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Driver Phone (10 digits)
            </label>
            <input
              id="vt-edit-drv-ph"
              type="tel"
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit mobile"
              value={driverPhone}
              onChange={(e) => setDriverPhone(sanitizePhoneInput(e.target.value))}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-sim" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              SIM Number (10–22 digits) *
            </label>
            <input
              id="vt-edit-sim"
              inputMode="numeric"
              minLength={10}
              maxLength={22}
              value={simNumber}
              onChange={(e) => setSimNumber(sanitizeDigitsInput(e.target.value, 22))}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-sim-prov" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Primary SIM Provider
            </label>
            <ModalSelect
              id="vt-edit-sim-prov"
              value={simProvider}
              onChange={(e) => setSimProvider(e.target.value as Vehicle['simProvider'])}
              className="mt-1"
            >
              {(['Airtel IoT', 'Jio', 'Vi', 'BSNL'] as const).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-sim2" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Secondary SIM (Optional)
            </label>
            <input
              id="vt-edit-sim2"
              inputMode="numeric"
              maxLength={22}
              placeholder="Fallback 10–22 digits"
              value={secondarySimNumber}
              onChange={(e) => setSecondarySimNumber(sanitizeDigitsInput(e.target.value, 22))}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          <div>
            <label htmlFor="vt-edit-sim2-prov" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Secondary SIM Provider
            </label>
            <ModalSelect
              id="vt-edit-sim2-prov"
              value={secondarySimProvider}
              onChange={(e) => setSecondarySimProvider(e.target.value)}
              className="mt-1"
            >
              {(['Airtel IoT', 'Jio', 'Vi', 'BSNL'] as const).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-odo" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Odometer (km)
            </label>
            <input
              id="vt-edit-odo"
              type="number"
              step="0.1"
              min={0}
              max={2000000}
              value={odometerKm}
              onChange={(e) => setOdometerKm(e.target.value)}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
          {category !== 'EV' && (
            <div>
              <label htmlFor="vt-edit-fuel" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
                Fuel Tank Capacity (L)
              </label>
              <input
                id="vt-edit-fuel"
                type="number"
                min={0}
                max={5000}
                value={fuelCapacity}
                onChange={(e) => setFuelCapacity(e.target.value)}
                className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
              />
            </div>
          )}
          <div>
            <label htmlFor="vt-edit-plan" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Plan Term
            </label>
            <ModalSelect
              id="vt-edit-plan"
              value={planTerm}
              onChange={(e) => setPlanTerm(e.target.value as Vehicle['planTerm'])}
              className="mt-1"
            >
              {(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const).map((p) => (
                <option key={p} value={p}>
                  {p.replace('_', ' ')}
                </option>
              ))}
            </ModalSelect>
          </div>
          <div>
            <label htmlFor="vt-edit-expiry" className="text-[10px] font-extrabold uppercase tracking-wider text-vt-muted">
              Plan Expiry
            </label>
            <input
              id="vt-edit-expiry"
              type="date"
              value={planExpiry}
              onChange={(e) => setPlanExpiry(e.target.value)}
              className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-vt-orangeSoft px-3 py-1.5 text-[11px] font-bold text-[#9a4600] dark:text-[#ffb066]">
            <input type="checkbox" checked={isAis140} onChange={(e) => setIsAis140(e.target.checked)} className="accent-[#f2790d]" />
            AIS-140 Certified
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-vt-greenSoft px-3 py-1.5 text-[11px] font-bold text-vt-green">
            <input type="checkbox" checked={hasNavic} onChange={(e) => setHasNavic(e.target.checked)} className="accent-[#0e7a3d]" />
            NavIC / IRNSS
          </label>
        </div>

        {error && <p className="text-xs font-bold text-red-600">{error}</p>}
        {confirmDelete ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 p-2.5 text-xs dark:border-red-900 dark:bg-red-950/30">
            <span className="font-bold text-red-700 dark:text-red-300">Permanently delete {vehicle.regNumber}?</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full border border-vt-line bg-vt-card px-3 py-1 font-bold text-vt-ink"
              >
                No
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDelete()}
                className="rounded-full bg-red-600 px-3 py-1 font-bold text-white disabled:opacity-60"
              >
                {saving ? 'Deleting...' : 'Confirm'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-full bg-red-600/10 px-4 py-2 text-xs font-bold text-red-600 hover:bg-red-600/20"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-full border border-vt-line py-2 text-xs font-bold text-vt-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-full bg-vt-green py-2 text-xs font-bold text-white shadow transition hover:bg-vt-green2 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

/* 6. TrackoBit-Style Broadcast Announcement Pop-up */
export function AnnouncementModal({ ann, onClose }: { ann: Announcement; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="vt-card pb-safe max-h-[90dvh] w-full max-w-md overflow-hidden rounded-b-none rounded-t-3xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-vt-green to-vt-orange p-4 text-white">
          <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-90">VandeTrack Broadcast</div>
          <h3 className="mt-1 font-display text-lg font-bold">{ann.title}</h3>
        </div>
        <div className="p-5">
          <p className="text-sm text-vt-ink">{ann.body}</p>
          <p className="mt-2 text-[11px] text-vt-muted">
            Scope: {ann.targetScope} · Valid {ann.validCount} {ann.validUnit}
          </p>
          <button type="button" onClick={onClose} className="mt-4 w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white">
            Got it (Don&apos;t show again)
          </button>
        </div>
      </div>
    </div>
  );
}
