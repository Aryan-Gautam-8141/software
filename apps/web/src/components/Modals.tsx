'use client';

import { useState } from 'react';
import {
  BellRing,
  Copy,
  Edit,
  Fuel,
  Lock,
  ParkingSquare,
  Play,
  Receipt,
  Share2,
  ShieldAlert,
  Unlock,
  Waypoints,
  X,
} from 'lucide-react';
import type { Announcement, Vehicle } from '@/lib/types';

/* 1. Fleettrack-Style 3×3 Centered Quick-Action Modal */
export function QuickActionSheetModal({
  vehicle,
  onClose,
  onAction,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onAction: (action: string) => void;
}) {
  const items = [
    { key: 'safe_parking', label: 'Safe Parking', icon: ParkingSquare, color: 'text-vt-orange bg-vt-orangeSoft' },
    { key: 'immobilize', label: vehicle.immobilized ? 'Unlock Engine' : 'Immobilizer', icon: vehicle.immobilized ? Unlock : Lock, color: 'text-red-600 bg-red-50 dark:bg-red-950/40' },
    { key: 'share', label: 'Live Share', icon: Share2, color: 'text-blue-600 bg-blue-50 dark:bg-blue-950/40' },
    { key: 'expenses', label: 'Expenses', icon: Receipt, color: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40' },
    { key: 'fuel', label: 'Fuel Report', icon: Fuel, color: 'text-amber-700 bg-amber-50 dark:bg-amber-950/40' },
    { key: 'reminder', label: 'Reminders', icon: BellRing, color: 'text-purple-700 bg-purple-50 dark:bg-purple-950/40' },
    { key: 'edit', label: 'Edit / Delete', icon: Edit, color: 'text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-200' },
    { key: 'playback', label: 'Playback', icon: Play, color: 'text-vt-green bg-vt-greenSoft' },
    { key: 'geofence', label: 'Create GeoFence', icon: Waypoints, color: 'text-teal-700 bg-teal-50 dark:bg-teal-950/40' },
  ];

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="vt-card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 text-center">
          <div className="font-display text-base font-bold text-vt-ink">{vehicle.regNumber}</div>
          <div className="text-xs text-vt-muted">{vehicle.alias}</div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <button
                key={it.key}
                onClick={() => onAction(it.key)}
                className="flex flex-col items-center gap-1.5 rounded-2xl p-2.5 text-center transition hover:scale-[1.03] hover:bg-vt-surface2"
              >
                <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${it.color}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <span className="text-[11px] font-bold text-vt-ink">{it.label}</span>
              </button>
            );
          })}
        </div>
        <button
          onClick={onClose}
          className="mt-4 w-full rounded-full bg-red-600/10 py-2.5 text-xs font-bold text-red-600 hover:bg-red-600/20"
        >
          Close
        </button>
      </div>
    </div>
  );
}

/* 2. Safe Immobilizer Modal (Speed < 5 km/h Guard + OTP!) */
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
  const speedBlocked = locking && vehicle.telemetry.speedKmph >= 5;

  const submit = async () => {
    setError('');
    setLoading(true);
    try {
      await onConfirm(locking ? 'LOCK' : 'UNLOCK', otp);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Command failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="vt-card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-display text-base font-bold text-vt-ink">
            <ShieldAlert className="h-5 w-5 text-red-600" />
            Safe Engine {locking ? 'Immobilizer (CUT)' : 'Restore (ON)'}
          </div>
          <button onClick={onClose}><X className="h-5 w-5 text-vt-muted" /></button>
        </div>

        <p className="mt-2 text-xs text-vt-muted">
          Vehicle <b>{vehicle.regNumber}</b> · Current Speed:{' '}
          <b className={speedBlocked ? 'text-red-600' : 'text-vt-green'}>
            {Math.round(vehicle.telemetry.speedKmph)} km/h
          </b>
        </p>

        {speedBlocked && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            Safety Interlock Active: Engine cut is only allowed when vehicle speed is <b>&lt; 5 km/h</b>. Accident prevention enabled.
          </div>
        )}

        <label htmlFor="vt-immob-pin" className="mt-4 block text-xs font-bold text-vt-ink">
          Enter 4–6 Digit Safety PIN
        </label>
        <input
          id="vt-immob-pin"
          name="safetyPin"
          type="password"
          value={otp}
          onChange={(e) => setOtp(e.target.value)}
          maxLength={6}
          placeholder="Enter Safety PIN"
          className="vt-pill-input mt-1.5 w-full px-4 py-2.5 font-display text-sm tracking-widest text-vt-ink"
        />

        {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}

        <div className="mt-4 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-full border border-vt-line py-2.5 text-xs font-bold text-vt-ink">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={loading}
            className={`flex-1 rounded-full py-2.5 text-xs font-bold text-white ${
              locking ? 'bg-red-600 hover:bg-red-700' : 'bg-vt-green hover:bg-vt-green2'
            } disabled:opacity-60`}
          >
            {loading ? 'Sending...' : locking ? 'Send Engine Cut' : 'Restore Engine'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* 3. Share Live Link Modal */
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
  const [copied, setCopied] = useState(false);

  const generate = async () => {
    const res = await onCreate(hours);
    setLink(res);
  };

  const copyUrl = () => {
    if (!link) return;
    navigator.clipboard?.writeText(link.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="vt-card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-vt-ink">Share Live Link · {vehicle.regNumber}</h3>
          <button onClick={onClose}><X className="h-5 w-5 text-vt-muted" /></button>
        </div>
        <p className="mt-1 text-xs text-vt-muted">Temporary view-only link for WhatsApp / customers / school parents.</p>
        <div className="mt-4 flex gap-2">
          {[2, 6, 24, 48].map((h) => (
            <button
              key={h}
              onClick={() => setHours(h)}
              className={`flex-1 rounded-full py-2 text-xs font-bold ${
                hours === h ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-surface2 text-vt-muted'
              }`}
            >
              {h}h
            </button>
          ))}
        </div>
        {!link ? (
          <button onClick={generate} className="mt-4 w-full rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white hover:bg-vt-orange2">
            Generate Tracking Link
          </button>
        ) : (
          <div className="mt-4 space-y-2 rounded-xl border border-vt-line bg-vt-surface2 p-3">
            <p className="break-all font-mono text-xs text-vt-green">{link.url}</p>
            <div className="flex gap-2">
              <button onClick={copyUrl} className="flex flex-1 items-center justify-center gap-1 rounded-full bg-vt-green py-2 text-xs font-bold text-white">
                <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied!' : 'Copy Link'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Track ${vehicle.regNumber} live on VandeTrack: ${link.url}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex flex-1 items-center justify-center rounded-full bg-[#25D366] py-2 text-xs font-bold text-white"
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

/* 4. Add Vehicle & GPS Device Modal (Millitrack 12-field form + AIS-140 / NavIC!) */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function AddVehicleModal({
  onClose,
  onSubmit,
  onBulkImport,
}: {
  onClose: () => void;
  onSubmit: (payload: Record<string, unknown>) => Promise<void>;
  onBulkImport?: (
    rows: Record<string, unknown>[]
  ) => Promise<{ importedCount: number; errorCount: number; errors?: { row: number; imei?: string; regNumber?: string; error: string }[] }>;
}) {
  const [mode, setMode] = useState<'SINGLE' | 'BULK'>('SINGLE');
  const [csvText, setCsvText] = useState('regNumber,imei,simNumber,protocol,category,alias\nRJ14 VT 7701,860000000007701,899100007701,AIS140,TRUCK,Jaipur Truck 77');
  const [bulkResult, setBulkResult] = useState('');
  const [bulkErrors, setBulkErrors] = useState<{ row: number; imei?: string; regNumber?: string; error: string }[]>([]);
  const [form, setForm] = useState({
    regNumber: '',
    alias: '',
    imei: '',
    simNumber: '',
    category: 'TRUCK',
    groupName: 'North Highway',
    protocol: 'AIS140',
    simProvider: 'Airtel IoT',
    simApn: 'airteliot.com',
    driverName: '',
    driverPhone: '',
    isAis140: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSubmit(form);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save vehicle');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkSave = async () => {
    if (!onBulkImport) return;
    setSaving(true);
    setError('');
    setBulkResult('');
    setBulkErrors([]);
    try {
      const lines = csvText.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) throw new Error('Include a header row and at least 1 vehicle row.');
      const headers = parseCsvLine(lines[0]);
      const rows = lines.slice(1).map((line) => {
        const cols = parseCsvLine(line);
        const obj: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          if (cols[i] !== undefined && cols[i] !== '') obj[h] = cols[i];
        });
        obj.isAis140 = obj.protocol === 'AIS140';
        return obj;
      });
      const badImeiIdx = rows.findIndex((r) => !/^\d{15}$/.test(String(r.imei || '')));
      if (badImeiIdx !== -1) {
        throw new Error(`Row ${badImeiIdx + 1}: IMEI must be exactly 15 numeric digits.`);
      }
      const res = await onBulkImport(rows);
      setBulkResult(`Imported ${res.importedCount} vehicles (${res.errorCount} skipped/errors).`);
      if (res.errors && res.errors.length > 0) setBulkErrors(res.errors);
      if (res.importedCount > 0 && res.errorCount === 0) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={handleSave} className="vt-card max-h-[90vh] w-full max-w-lg overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-vt-line pb-3">
          <h3 className="font-display text-base font-bold text-vt-ink">Register Vehicle &amp; GPS Device</h3>
          <button type="button" onClick={onClose}><X className="h-5 w-5 text-vt-muted" /></button>
        </div>

        {onBulkImport && (
          <div className="mt-3 flex rounded-full border border-vt-line bg-vt-surface2 p-0.5 text-xs font-bold">
            <button type="button" onClick={() => setMode('SINGLE')} className={`flex-1 rounded-full py-1.5 ${mode === 'SINGLE' ? 'bg-vt-green text-white' : 'text-vt-muted'}`}>
              Single Vehicle
            </button>
            <button type="button" onClick={() => setMode('BULK')} className={`flex-1 rounded-full py-1.5 ${mode === 'BULK' ? 'bg-vt-orange text-white' : 'text-vt-muted'}`}>
              Bulk CSV Import
            </button>
          </div>
        )}

        {mode === 'BULK' ? (
          <div className="mt-4 space-y-3">
            <p className="text-[11px] text-vt-muted">Paste CSV lines with header: <code>regNumber,imei,simNumber,protocol,category,alias</code></p>
            <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full rounded-xl border border-vt-line bg-vt-surface2 p-3 font-mono text-[11px] text-vt-ink" />
            {bulkResult && <p className="text-xs font-bold text-vt-green">{bulkResult}</p>}
            {bulkErrors.length > 0 && (
              <div className="max-h-28 space-y-1 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                {bulkErrors.map((er, i) => (
                  <div key={i}>Row {er.row} ({er.regNumber || er.imei || 'unknown'}): <b>{er.error}</b></div>
                ))}
              </div>
            )}
            {error && <p className="text-xs font-bold text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="flex-1 rounded-full border border-vt-line py-2.5 text-xs font-bold text-vt-ink">Cancel</button>
              <button type="button" disabled={saving} onClick={() => void handleBulkSave()} className="flex-1 rounded-full bg-vt-orange py-2.5 text-xs font-bold text-white">
                {saving ? 'Importing...' : 'Import Vehicles'}
              </button>
            </div>
          </div>
        ) : (
        <>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="vt-veh-reg" className="text-[11px] font-bold text-vt-muted">Vehicle Number *</label>
            <input id="vt-veh-reg" name="regNumber" required value={form.regNumber} onChange={(e) => setForm({ ...form, regNumber: e.target.value })} placeholder="RJ14 VT 9999" className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-alias" className="text-[11px] font-bold text-vt-muted">Alias / Nickname</label>
            <input id="vt-veh-alias" name="alias" value={form.alias} onChange={(e) => setForm({ ...form, alias: e.target.value })} placeholder="Delivery Van 02" className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-imei" className="text-[11px] font-bold text-vt-muted">IMEI Number (15 digits) *</label>
            <input id="vt-veh-imei" name="imei" required pattern="\d{15}" title="15-digit numeric IMEI" value={form.imei} onChange={(e) => setForm({ ...form, imei: e.target.value })} placeholder="860000000009999" className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-sim" className="text-[11px] font-bold text-vt-muted">M2M SIM Number *</label>
            <input id="vt-veh-sim" name="simNumber" required minLength={10} value={form.simNumber} onChange={(e) => setForm({ ...form, simNumber: e.target.value })} placeholder="899100000999" className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-cat" className="text-[11px] font-bold text-vt-muted">Category</label>
            <select id="vt-veh-cat" name="category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink">
              {['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="vt-veh-proto" className="text-[11px] font-bold text-vt-muted">Protocol (TCP / Traccar Port)</label>
            <select id="vt-veh-proto" name="protocol" value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value, isAis140: e.target.value === 'AIS140' })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink">
              <option value="AIS140">AIS-140 / VandeTrack VT-140 (:5170)</option>
              <option value="GT06">Concox / GT06 / Wetrack (:5023)</option>
              <option value="OBD">OBD 4G Plug</option>
              <option value="DASHCAM">4G AI Dashcam</option>
            </select>
          </div>
          <div>
            <label htmlFor="vt-veh-sim-prov" className="text-[11px] font-bold text-vt-muted">SIM Provider</label>
            <select id="vt-veh-sim-prov" name="simProvider" value={form.simProvider} onChange={(e) => setForm({ ...form, simProvider: e.target.value })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink">
              {['Airtel IoT', 'Jio', 'Vi', 'BSNL'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="vt-veh-sim-apn" className="text-[11px] font-bold text-vt-muted">SIM APN</label>
            <input id="vt-veh-sim-apn" name="simApn" value={form.simApn} onChange={(e) => setForm({ ...form, simApn: e.target.value })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-drv-name" className="text-[11px] font-bold text-vt-muted">Driver Name</label>
            <input id="vt-veh-drv-name" name="driverName" value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-veh-drv-phone" className="text-[11px] font-bold text-vt-muted">Driver Phone</label>
            <input id="vt-veh-drv-phone" name="driverPhone" value={form.driverPhone} onChange={(e) => setForm({ ...form, driverPhone: e.target.value })} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-sm text-vt-ink" />
          </div>
        </div>

        <label className="mt-3 flex items-center gap-2 rounded-xl bg-vt-orangeSoft px-3 py-2 text-xs font-bold text-[#9a4600] dark:text-[#ffb066]">
          <input type="checkbox" checked={form.isAis140} onChange={(e) => setForm({ ...form, isAis140: e.target.checked })} className="accent-[#f2790d]" />
          Enable AIS-140 / NavIC Dual-IP Government Stream + Fitment Certificate
        </label>

        {error && <p className="mt-2 text-xs font-bold text-red-600">{error}</p>}

        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-full border border-vt-line py-2.5 text-xs font-bold text-vt-ink">Cancel</button>
          <button type="submit" disabled={saving} className="flex-1 rounded-full bg-vt-green py-2.5 text-xs font-bold text-white hover:bg-vt-green2">
            {saving ? 'Registering...' : 'Register Vehicle'}
          </button>
        </div>
        </>
        )}
      </form>
    </div>
  );
}

/* 6. Edit / Delete Vehicle Modal (with 2-step delete confirmation!) */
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
  const [alias, setAlias] = useState(vehicle.alias);
  const [groupName, setGroupName] = useState(vehicle.groupName);
  const [driverName, setDriverName] = useState(vehicle.driverName || '');
  const [driverPhone, setDriverPhone] = useState(vehicle.driverPhone || '');
  const [simNumber, setSimNumber] = useState(vehicle.simNumber || '');
  const [simProvider, setSimProvider] = useState(vehicle.simProvider || 'Airtel IoT');
  const [planTerm, setPlanTerm] = useState(vehicle.planTerm || 'YEARLY');
  const [status, setStatus] = useState(vehicle.status);
  const [isAis140, setIsAis140] = useState(vehicle.isAis140);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave(vehicle.id, {
        alias,
        groupName,
        driverName,
        driverPhone,
        simNumber,
        simProvider,
        planTerm,
        status,
        isAis140,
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
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={handleSave} className="vt-card max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-vt-line pb-2">
          <h3 className="font-display text-base font-bold text-vt-ink">Edit {vehicle.regNumber}</h3>
          <button type="button" onClick={onClose} aria-label="Close"><X className="h-5 w-5 text-vt-muted" /></button>
        </div>
        <div>
          <label htmlFor="vt-edit-alias" className="text-[11px] font-bold text-vt-muted">Alias / Name</label>
          <input id="vt-edit-alias" required value={alias} onChange={(e) => setAlias(e.target.value)} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="vt-edit-group" className="text-[11px] font-bold text-vt-muted">Group</label>
            <input id="vt-edit-group" value={groupName} onChange={(e) => setGroupName(e.target.value)} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-edit-status" className="text-[11px] font-bold text-vt-muted">Status</label>
            <select id="vt-edit-status" value={status} onChange={(e) => setStatus(e.target.value as Vehicle['status'])} className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink">
              {(['MOVING', 'IDLE', 'PARKED', 'NO_DATA', 'EXPIRED', 'DISABLED'] as const).map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="vt-edit-drv" className="text-[11px] font-bold text-vt-muted">Driver Name</label>
            <input id="vt-edit-drv" value={driverName} onChange={(e) => setDriverName(e.target.value)} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-edit-drv-ph" className="text-[11px] font-bold text-vt-muted">Driver Phone</label>
            <input id="vt-edit-drv-ph" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="vt-edit-sim" className="text-[11px] font-bold text-vt-muted">SIM Number</label>
            <input id="vt-edit-sim" minLength={10} value={simNumber} onChange={(e) => setSimNumber(e.target.value)} className="vt-pill-input mt-1 w-full px-3.5 py-2 text-xs text-vt-ink" />
          </div>
          <div>
            <label htmlFor="vt-edit-sim-prov" className="text-[11px] font-bold text-vt-muted">SIM Provider</label>
            <select id="vt-edit-sim-prov" value={simProvider} onChange={(e) => setSimProvider(e.target.value as Vehicle['simProvider'])} className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink">
              {(['Airtel IoT', 'Jio', 'Vi', 'BSNL'] as const).map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1">
            <label htmlFor="vt-edit-plan" className="text-[11px] font-bold text-vt-muted">Plan Term</label>
            <select id="vt-edit-plan" value={planTerm} onChange={(e) => setPlanTerm(e.target.value as Vehicle['planTerm'])} className="vt-pill-input mt-1 w-full px-3 py-2 text-xs text-vt-ink">
              {(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const).map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-vt-orangeSoft px-3 py-2 text-[11px] font-bold text-[#9a4600] dark:text-[#ffb066]">
            <input type="checkbox" checked={isAis140} onChange={(e) => setIsAis140(e.target.checked)} className="accent-[#f2790d]" />
            AIS-140
          </label>
        </div>
        {error && <p className="text-xs font-bold text-red-600">{error}</p>}
        {confirmDelete ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 p-2.5 text-xs dark:border-red-900 dark:bg-red-950/30">
            <span className="font-bold text-red-700 dark:text-red-300">Permanently delete {vehicle.regNumber}?</span>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-full border border-vt-line bg-vt-card px-3 py-1 font-bold text-vt-ink">
                No
              </button>
              <button type="button" disabled={saving} onClick={() => void handleDelete()} className="rounded-full bg-red-600 px-3 py-1 font-bold text-white disabled:opacity-60">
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
            <button type="button" onClick={onClose} className="flex-1 rounded-full border border-vt-line py-2 text-xs font-bold text-vt-ink">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="flex-1 rounded-full bg-vt-green py-2 text-xs font-bold text-white disabled:opacity-60">
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

/* 5. TrackoBit-Style Broadcast Announcement Pop-up */
export function AnnouncementModal({ ann, onClose }: { ann: Announcement; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="vt-card w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-vt-green to-vt-orange p-4 text-white">
          <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-90">VandeTrack Broadcast</div>
          <h3 className="mt-1 font-display text-lg font-bold">{ann.title}</h3>
        </div>
        <div className="p-5">
          <p className="text-sm text-vt-ink">{ann.body}</p>
          <p className="mt-2 text-[11px] text-vt-muted">
            Scope: {ann.targetScope} · Valid {ann.validCount} {ann.validUnit}
          </p>
          <button onClick={onClose} className="mt-4 w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white">
            Got it (Don&apos;t show again)
          </button>
        </div>
      </div>
    </div>
  );
}
