'use client';

import { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  PlusCircle,
  Radio,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  UserCheck,
  Waypoints,
  XCircle,
} from 'lucide-react';
import type { TabKey, Tenant, UnregisteredDevice } from '@/lib/types';
import {
  apiFetch,
  DEFAULT_LAN_API_URL,
  getApiUrl,
  setApiUrl,
  setForceOffline,
  type AuthUser,
} from '@/lib/api';
import { isValidIndianReg, isValidSimNumber, sanitizeDigitsInput } from '@/lib/validation';

interface DiagResult {
  totalLatencyMs: number;
  checkedAt: string;
  checks: { key: string; label: string; ok: boolean; detail: string }[];
}

interface ListenerInfo {
  directTcpEnabled: boolean;
  traccarEnabled: boolean;
  lanAddresses: { interface: string; address: string; preferred?: boolean }[];
  apiPort: number;
  ports: {
    protocol: string;
    label: string;
    port: number;
    listening: boolean;
    error?: string;
    packetsReceived: number;
    activeConnections: number;
  }[];
  totalPackets: number;
  smsConfigExamples: { device: string; port: number; command: string }[];
  firewallCommandWinAdmin: string;
}

export interface RawPacket {
  id: string;
  protocol: string;
  port: number;
  remoteIp: string;
  byteLength: number;
  imei?: string;
  asciiPreview: string;
  parsed?: { lat?: number; lng?: number; speedKmph?: number; note?: string };
  receivedAt: string;
}

export default function AccountAndDiagView({
  authUser,
  tenant,
  simulatorEnabled = false,
  commandLogs,
  unregisteredDevices = [],
  livePackets = [],
  onJumpTab,
  isOfflineDemo,
  onReconnectServer,
  onLogout,
  onOnboardDevice,
}: {
  authUser?: AuthUser | null;
  tenant?: Tenant | null;
  simulatorEnabled?: boolean;
  commandLogs: { id: string; regNumber: string; command: string; status: string; detail: string; createdAt: string }[];
  unregisteredDevices?: UnregisteredDevice[];
  livePackets?: RawPacket[];
  onJumpTab: (tab: TabKey) => void;
  isOfflineDemo?: boolean;
  onReconnectServer?: () => void;
  onLogout?: () => void;
  onOnboardDevice?: (imei: string, regNumber: string, simNumber: string, protocol: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103') => Promise<void>;
}) {
  const [diag, setDiag] = useState<DiagResult | null>(null);
  const [running, setRunning] = useState(false);

  const [serverInput, setServerInput] = useState('');
  const [serverBusy, setServerBusy] = useState(false);
  const [serverStatus, setServerStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const [listenerInfo, setListenerInfo] = useState<ListenerInfo | null>(null);
  const [packets, setPackets] = useState<RawPacket[]>([]);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsMsg, setGpsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showAllPackets, setShowAllPackets] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Change Safety PIN state
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Change Password state
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Quick-onboard unregistered device
  const [onboardTarget, setOnboardTarget] = useState<UnregisteredDevice | null>(null);
  const [onboardReg, setOnboardReg] = useState('');
  const [onboardSim, setOnboardSim] = useState('');
  const [onboardBusy, setOnboardBusy] = useState(false);
  const [onboardErr, setOnboardErr] = useState('');

  const [showAllCmds, setShowAllCmds] = useState(false);
  const isRoot = (authUser?.authorities || []).includes('ALL_AUTHORITIES');

  const refreshGpsDiagnostics = () => {
    if (isOfflineDemo) return;
    setGpsBusy(true);
    setGpsMsg(null);
    const jobs: Promise<unknown>[] = [
      apiFetch<ListenerInfo>('/api/gps/listener-info').then(setListenerInfo),
    ];
    if (isRoot) {
      jobs.push(
        apiFetch<{ packets: RawPacket[] }>('/api/gps/raw-packets').then((r) => {
          const seen = new Set<string>();
          const unique = r.packets.filter((p) => {
            if (seen.has(p.id)) return false;
            seen.add(p.id);
            return true;
          });
          setPackets(unique);
        })
      );
    }
    Promise.allSettled(jobs).finally(() => setGpsBusy(false));
  };

  useEffect(() => {
    setServerInput(getApiUrl());
    refreshGpsDiagnostics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOfflineDemo, isRoot]);

  // Merge live WebSocket raw packets
  useEffect(() => {
    if (livePackets.length === 0) return;
    setPackets((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      const fresh = livePackets.filter((p) => !seen.has(p.id));
      return fresh.length > 0 ? [...fresh, ...prev].slice(0, 60) : prev;
    });
  }, [livePackets]);

  const copyText = async (val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedText(val);
      setTimeout(() => setCopiedText(null), 1600);
    } catch {
      setGpsMsg({ ok: false, text: 'Clipboard unavailable in this browser context.' });
    }
  };

  const handleSaveAndConnect = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setServerStatus({ ok: false, text: 'Server URL must start with http:// or https://.' });
        return;
      }
    } catch {
      setServerStatus({ ok: false, text: 'Enter a valid server URL (e.g. https://api.vandetrack.com).' });
      return;
    }

    setServerInput(trimmed);
    setApiUrl(trimmed);
    setForceOffline(false);
    setServerBusy(true);
    setServerStatus({ ok: true, text: 'Testing server connection...' });
    try {
      const res = await apiFetch<{ ok: boolean; vehiclesCount: number }>('/api/health', undefined, 4000);
      setServerStatus({ ok: true, text: `Connected! Live API active (${res.vehiclesCount} vehicles)` });
      onReconnectServer?.();
      refreshGpsDiagnostics();
    } catch {
      setServerStatus({
        ok: false,
        text: 'Could not reach server. Check Wi-Fi / IP / Firewall or continue in Offline Demo mode.',
      });
    } finally {
      setServerBusy(false);
    }
  };

  const handleTestPacket = async () => {
    setGpsMsg(null);
    setGpsBusy(true);
    try {
      const pkt = await apiFetch<RawPacket>('/api/gps/simulate-packet', {
        method: 'POST',
        body: JSON.stringify({
          protocol: 'AIS140',
          imei: '860000000001001',
          lat: 26.925,
          lng: 75.812,
          speedKmph: 58,
        }),
      });
      setPackets((prev) => {
        if (prev.some((p) => p.id === pkt.id)) return prev;
        return [pkt, ...prev].slice(0, 60);
      });
      setGpsMsg({ ok: true, text: `Injected dev test packet (${pkt.protocol} · ${pkt.imei}).` });
      apiFetch<ListenerInfo>('/api/gps/listener-info').then(setListenerInfo).catch(() => {});
    } catch (err) {
      setGpsMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Test packet failed (requires simulator/admin mode).',
      });
    } finally {
      setGpsBusy(false);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    if (curPin === newPin) {
      setPinMsg({ ok: false, text: 'New Safety PIN must be different from your current PIN.' });
      return;
    }
    setPinBusy(true);
    try {
      await apiFetch('/api/auth/change-pin', {
        method: 'POST',
        body: JSON.stringify({ currentPin: curPin, newPin }),
      });
      setPinMsg({ ok: true, text: 'Safety PIN updated successfully.' });
      setCurPin('');
      setNewPin('');
    } catch (err) {
      setPinMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed to update Safety PIN.' });
    } finally {
      setPinBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd.length < 8) {
      setPwdMsg({ ok: false, text: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdMsg({ ok: false, text: 'New password and confirmation do not match.' });
      return;
    }
    if (newPwd === curPwd) {
      setPwdMsg({ ok: false, text: 'New password must be different from your current password.' });
      return;
    }
    setPwdBusy(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: curPwd, newPassword: newPwd }),
      });
      setPwdMsg({ ok: true, text: 'Account password updated successfully.' });
      setCurPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } catch (err) {
      setPwdMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed to update password.' });
    } finally {
      setPwdBusy(false);
    }
  };

  const runSelfDiagnosis = async () => {
    setRunning(true);
    try {
      const res = await apiFetch<DiagResult>('/api/diagnostics/run', { method: 'POST' });
      setDiag(res);
    } catch {
      setDiag({
        totalLatencyMs: 0,
        checkedAt: new Date().toISOString(),
        checks: [
          {
            key: 'api',
            label: 'Backend Server Reachable',
            ok: false,
            detail: `Cannot reach ${getApiUrl()}. Running in Offline APK Demo mode.`,
          },
        ],
      });
    } finally {
      setRunning(false);
    }
  };

  const primaryLanIp =
    listenerInfo?.lanAddresses?.find((a) => a.preferred)?.address ||
    listenerInfo?.lanAddresses?.[0]?.address ||
    '';

  const supportPhone = tenant?.phone?.trim() || '';
  const supportPhoneDigits = supportPhone.replace(/[^\d]/g, '');
  const supportEmail = tenant?.email?.trim() || 'ops@vandetrack.com';
  const visiblePackets = showAllPackets ? packets : packets.slice(0, 12);
  const visibleCmds = showAllCmds ? commandLogs : commandLogs.slice(0, 8);

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-10">
      {/* Mobile Quick Shortcut Grid */}
      <div className="grid grid-cols-3 gap-2.5 md:hidden">
        <button type="button" onClick={() => onJumpTab('geofences')} className="vt-card flex flex-col items-center gap-1.5 p-3 text-xs font-bold text-vt-ink">
          <Waypoints className="h-5 w-5 text-vt-green" /> GeoFences
        </button>
        <button type="button" onClick={() => onJumpTab('drivers')} className="vt-card flex flex-col items-center gap-1.5 p-3 text-xs font-bold text-vt-ink">
          <UserCheck className="h-5 w-5 text-vt-orange" /> Drivers
        </button>
        <button type="button" onClick={() => onJumpTab('dealer')} className="vt-card flex flex-col items-center gap-1.5 p-3 text-xs font-bold text-vt-ink">
          <Building2 className="h-5 w-5 text-[#1976d2]" /> Dealer Hub
        </button>
      </div>

      {/* Profile Header */}
      <div className="vt-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-vt-line bg-white p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/vandetrack-logo.png" alt="VandeTrack" className="h-9 w-auto" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-vt-ink">
              {authUser?.name || tenant?.name || 'VandeTrack Account'}
            </h2>
            <p className="text-xs text-vt-muted">
              {authUser?.email ? `${authUser.email} · ` : ''}
              {tenant?.name ? `${tenant.name}` : isOfflineDemo ? 'Offline Preview' : 'Live Session'}
              {tenant?.city ? ` (${tenant.city})` : ''}
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-vt-muted">
              {isOfflineDemo ? 'Offline APK Preview Mode' : `API: ${getApiUrl()}`}
              {authUser?.roleId ? ` · Role: ${authUser.roleId}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${
              isOfflineDemo ? 'bg-vt-orangeSoft text-[#9a4600]' : 'bg-vt-greenSoft text-vt-green'
            }`}
          >
            <ShieldCheck className="h-4 w-4" /> {isOfflineDemo ? 'OFFLINE DEMO' : 'CONNECTED LIVE'}
          </span>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1 rounded-full border border-vt-line px-3 py-1 text-xs font-bold text-vt-muted hover:text-red-600"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          )}
        </div>
      </div>

      {/* Server Connection Card */}
      <div className="vt-card space-y-3 p-5">
        <div className="flex items-center gap-2">
          <Server className="h-5 w-5 text-vt-green" />
          <div>
            <h3 className="font-display text-base font-bold text-vt-ink">App Server Connection</h3>
            <p className="text-xs text-vt-muted">
              Connect the Android APK or web app to your Cloud VPS domain/IP or local LAN server:
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveAndConnect(serverInput);
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            id="vt-server-url"
            name="serverUrl"
            aria-label="Server API URL"
            value={serverInput}
            onChange={(e) => setServerInput(e.target.value)}
            placeholder="https://api.vandetrack.com or http://192.168.1.3:4000"
            className="vt-pill-input flex-1 px-4 py-2 font-mono text-xs text-vt-ink"
          />
          <button
            type="submit"
            disabled={serverBusy}
            className="rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-vt-green2 disabled:opacity-50"
          >
            {serverBusy ? 'Testing...' : 'Save & Connect'}
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={serverBusy}
            onClick={() => void handleSaveAndConnect(DEFAULT_LAN_API_URL)}
            className="rounded-full border border-vt-line bg-vt-surface2 px-3 py-1 text-[11px] font-bold text-vt-ink hover:border-vt-green"
          >
            LAN PC ({DEFAULT_LAN_API_URL})
          </button>
          <button
            type="button"
            disabled={serverBusy}
            onClick={() => void handleSaveAndConnect('http://localhost:4000')}
            className="rounded-full border border-vt-line bg-vt-surface2 px-3 py-1 text-[11px] font-bold text-vt-ink hover:border-vt-green"
          >
            Localhost (:4000)
          </button>
          <button
            type="button"
            onClick={() => {
              setForceOffline(true);
              setServerStatus({ ok: true, text: 'Switched to Offline Demo Mode (no backend needed).' });
              onReconnectServer?.();
            }}
            className="rounded-full border border-vt-orange/40 bg-vt-orangeSoft px-3 py-1 text-[11px] font-bold text-[#9a4600]"
          >
            Offline Demo Mode
          </button>
        </div>
        {serverStatus && (
          <p className={`text-xs font-semibold ${serverStatus.ok ? 'text-vt-green' : 'text-red-600 dark:text-red-400'}`}>
            {serverStatus.text}
          </p>
        )}
      </div>

      {/* Live GPS Device TCP Listener Ports (AIS-140 + GT06 ONLY) */}
      <div className="vt-card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-vt-orange" />
            <div>
              <h3 className="font-display text-base font-bold text-vt-ink">GPS Device TCP Ports &amp; Live Packets</h3>
              <p className="text-xs text-vt-muted">
                Host IP: <b>{primaryLanIp || 'Not detected'}</b> · Protocols: <b>AIS-140 / NavIC (:5170)</b> &amp;{' '}
                <b>GT06 / Concox (:5023)</b>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {!isOfflineDemo && (
              <button
                type="button"
                disabled={gpsBusy}
                onClick={refreshGpsDiagnostics}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-muted hover:text-vt-ink"
                title="Refresh listener status"
                aria-label="Refresh listener status"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${gpsBusy ? 'animate-spin' : ''}`} />
              </button>
            )}
            {simulatorEnabled && isRoot && !isOfflineDemo && (
              <button
                type="button"
                disabled={gpsBusy}
                onClick={() => void handleTestPacket()}
                className="inline-flex items-center gap-1 rounded-full bg-vt-orange px-3.5 py-2 text-xs font-bold text-white hover:bg-vt-orange2 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> Test AIS-140 Packet
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(listenerInfo?.ports || [
            {
              protocol: 'AIS140',
              label: 'AIS-140 / VandeTrack VT-140 / NavIC',
              port: 5170,
              listening: false,
              packetsReceived: 0,
              activeConnections: 0,
            },
            {
              protocol: 'GT06',
              label: 'Concox / GT06 / Wetrack',
              port: 5023,
              listening: false,
              packetsReceived: 0,
              activeConnections: 0,
            },
          ]).map((p) => (
            <button
              key={p.port}
              type="button"
              onClick={() => void copyText(`${primaryLanIp || '<PUBLIC_IP_OR_DOMAIN>'}:${p.port}`)}
              className="vt-kpi-tile p-3 text-left transition hover:border-vt-green"
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-xs font-extrabold text-vt-ink">{p.label}</span>
                <span className={`h-2 w-2 rounded-full ${p.listening ? 'bg-vt-green' : 'bg-red-500'}`} />
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-[#1976d2] dark:text-blue-400">TCP :{p.port}</div>
              <div className="text-[10px] text-vt-muted">
                {p.listening
                  ? `OPEN · ${p.packetsReceived} pkts · ${p.activeConnections} conn`
                  : p.error || 'Offline / Delegated to Traccar'}
              </div>
            </button>
          ))}
        </div>

        {copiedText && <p className="text-[11px] font-bold text-vt-green">Copied: {copiedText}</p>}
        {gpsMsg && (
          <p className={`text-xs font-semibold ${gpsMsg.ok ? 'text-vt-green' : 'text-red-600 dark:text-red-400'}`}>
            {gpsMsg.text}
          </p>
        )}

        {listenerInfo?.smsConfigExamples && (
          <div className="space-y-1.5 rounded-xl border border-vt-line bg-vt-surface2 p-3">
            <div className="text-[10px] font-extrabold uppercase text-vt-muted">
              GPS Tracker SMS Setup Commands (Tap to Copy)
            </div>
            {listenerInfo.smsConfigExamples.map((ex) => (
              <div key={ex.port} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-vt-ink">
                  {ex.device} (:{ex.port})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(ex.command.replace('<PUBLIC_IP_OR_DOMAIN>', primaryLanIp || '<PUBLIC_IP_OR_DOMAIN>'))
                  }
                  className="inline-flex items-center gap-1 rounded border border-vt-line bg-vt-card px-2 py-0.5 font-mono text-[10px] text-vt-green"
                >
                  {ex.command} <Copy className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Unregistered Hardware Onboarding Queue (Root Admin Only) */}
        {isRoot && unregisteredDevices.length > 0 && (
          <div className="space-y-2 rounded-xl border border-vt-orange/40 bg-vt-orangeSoft/40 p-3">
            <div className="text-[11px] font-extrabold uppercase text-[#9a4600] dark:text-[#ffb066]">
              Unregistered Live Hardware Detected ({unregisteredDevices.length})
            </div>
            {onboardErr && <p className="text-xs font-semibold text-red-600">{onboardErr}</p>}
            {unregisteredDevices.map((d) => (
              <div
                key={d.imei}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-vt-line bg-vt-card p-2 text-xs"
              >
                <div>
                  <span className="font-mono font-bold text-vt-ink">{d.imei}</span> · {d.protocol} · {d.packetCount} pkts
                  <div className="text-[10px] text-vt-muted">From {d.remoteIp}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardTarget(d);
                    setOnboardReg('');
                    setOnboardSim('');
                    setOnboardErr('');
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-vt-green px-3 py-1 text-[11px] font-bold text-white"
                >
                  <PlusCircle className="h-3 w-3" /> Assign Vehicle
                </button>
              </div>
            ))}
            {onboardTarget && onOnboardDevice && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setOnboardErr('');
                  if (!isValidIndianReg(onboardReg)) {
                    setOnboardErr('Enter a valid Indian vehicle registration number (e.g. RJ14 VT 5555).');
                    return;
                  }
                  if (!isValidSimNumber(onboardSim)) {
                    setOnboardErr('SIM number must be 10–22 digits only.');
                    return;
                  }
                  setOnboardBusy(true);
                  try {
                    await onOnboardDevice(
                      onboardTarget.imei,
                      onboardReg.trim().toUpperCase(),
                      onboardSim.trim(),
                      onboardTarget.protocol
                    );
                    setOnboardTarget(null);
                  } catch (err) {
                    setOnboardErr(err instanceof Error ? err.message : 'Failed to onboard device.');
                  } finally {
                    setOnboardBusy(false);
                  }
                }}
                className="flex flex-wrap gap-2 border-t border-vt-line pt-2"
              >
                <input
                  required
                  aria-label="Vehicle Registration Number"
                  placeholder="Reg # (e.g. RJ14 VT 5555)"
                  value={onboardReg}
                  onChange={(e) => setOnboardReg(e.target.value)}
                  className="vt-pill-input flex-1 px-3 py-1.5 text-xs uppercase"
                />
                <input
                  required
                  inputMode="numeric"
                  maxLength={22}
                  aria-label="SIM Number"
                  placeholder="SIM # (10–22 digits)"
                  value={onboardSim}
                  onChange={(e) => setOnboardSim(sanitizeDigitsInput(e.target.value, 22))}
                  className="vt-pill-input flex-1 px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={onboardBusy}
                  className="rounded-full bg-vt-green px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  {onboardBusy ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardTarget(null);
                    setOnboardErr('');
                  }}
                  className="rounded-full border border-vt-line px-3 py-1.5 text-xs font-bold"
                >
                  Cancel
                </button>
              </form>
            )}
          </div>
        )}

        {/* Recent Raw Packets (Root Admin Only) */}
        {isRoot && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-vt-muted">
                Recent Raw TCP Packets ({packets.length})
              </span>
              {packets.length > 12 && (
                <button
                  type="button"
                  onClick={() => setShowAllPackets((s) => !s)}
                  className="text-[11px] font-bold text-vt-green hover:underline"
                >
                  {showAllPackets ? 'Show Latest 12' : `Show All (${packets.length})`}
                </button>
              )}
            </div>
            {packets.length === 0 ? (
              <div className="rounded-xl border border-vt-line bg-vt-surface2 p-3 text-center text-xs text-vt-muted">
                No raw TCP packets received yet. Point an AIS-140 (:5170) or GT06 (:5023) tracker to this server.
              </div>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-vt-line p-2.5">
                {visiblePackets.map((pkt, idx) => (
                  <div key={`${pkt.id}-${idx}`} className="border-b border-vt-line pb-1.5 text-[11px] last:border-0">
                    <div className="flex items-center justify-between font-bold text-vt-ink">
                      <span>
                        {pkt.protocol} :{pkt.port} · IMEI {pkt.imei || '—'}
                      </span>
                      <span className="text-[10px] text-vt-muted">
                        {pkt.byteLength}B · {pkt.remoteIp}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-vt-muted">
                      {pkt.asciiPreview || pkt.parsed?.note}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Security Credentials: Safety PIN & Password */}
      {!isOfflineDemo && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <form onSubmit={handleChangePin} className="vt-card space-y-3 p-5">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-vt-green" />
              <div>
                <h3 className="font-display text-sm font-bold text-vt-ink">Change Immobilizer Safety PIN</h3>
                <p className="text-[11px] text-vt-muted">Required before any engine cut/restore command.</p>
              </div>
            </div>
            <input
              id="vt-cur-pin"
              name="currentPin"
              type="password"
              inputMode="numeric"
              aria-label="Current Safety PIN"
              required
              pattern="\d{4,6}"
              maxLength={6}
              value={curPin}
              onChange={(e) => setCurPin(e.target.value)}
              placeholder="Current PIN (4–6 digits)"
              className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
            />
            <input
              id="vt-new-pin"
              name="newPin"
              type="password"
              inputMode="numeric"
              aria-label="New Safety PIN"
              required
              pattern="\d{4,6}"
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="New PIN (4–6 digits)"
              className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
            />
            <button
              type="submit"
              disabled={pinBusy}
              className="w-full rounded-full bg-[#212121] px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {pinBusy ? 'Updating...' : 'Update Safety PIN'}
            </button>
            {pinMsg && (
              <p className={`text-xs font-semibold ${pinMsg.ok ? 'text-vt-green' : 'text-red-600 dark:text-red-400'}`}>
                {pinMsg.text}
              </p>
            )}
          </form>

          <form onSubmit={handleChangePassword} className="vt-card space-y-3 p-5">
            <div className="flex items-center gap-2">
              <Lock className="h-5 w-5 text-vt-orange" />
              <div>
                <h3 className="font-display text-sm font-bold text-vt-ink">Change Account Password</h3>
                <p className="text-[11px] text-vt-muted">Hashed with scrypt on server (min 8 chars).</p>
              </div>
            </div>
            <input
              id="vt-cur-pwd"
              type="password"
              aria-label="Current Password"
              required
              value={curPwd}
              onChange={(e) => setCurPwd(e.target.value)}
              placeholder="Current Password"
              className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
            />
            <input
              id="vt-new-pwd"
              type="password"
              aria-label="New Password"
              required
              minLength={8}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              placeholder="New Password (min 8 chars)"
              className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
            />
            <input
              id="vt-confirm-pwd"
              type="password"
              aria-label="Confirm New Password"
              required
              minLength={8}
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              placeholder="Confirm New Password"
              className="vt-pill-input w-full px-4 py-2 text-xs text-vt-ink"
            />
            <button
              type="submit"
              disabled={pwdBusy}
              className="w-full rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {pwdBusy ? 'Updating...' : 'Update Password'}
            </button>
            {pwdMsg && (
              <p className={`text-xs font-semibold ${pwdMsg.ok ? 'text-vt-green' : 'text-red-600 dark:text-red-400'}`}>
                {pwdMsg.text}
              </p>
            )}
          </form>
        </div>
      )}

      {/* Self-Diagnosis Health Check */}
      <div className="vt-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-vt-ink">
              <Activity className="h-5 w-5 text-vt-orange" /> Self-Diagnosis Health Check
            </h3>
            <p className="text-xs text-vt-muted">
              API, Database, GPS TCP Ports, Simulator State, Signal Freshness &amp; AIS-140 NavIC check.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runSelfDiagnosis()}
            disabled={running}
            className="rounded-full bg-[#212121] px-5 py-2.5 text-xs font-bold text-white shadow hover:opacity-90 disabled:opacity-60"
          >
            {running ? 'Running Check...' : 'Run Health Check'}
          </button>
        </div>

        {diag && (
          <div className="mt-4 space-y-2">
            <div className="rounded-xl bg-vt-greenSoft px-3 py-2 text-xs font-bold text-vt-green">
              Completed in {diag.totalLatencyMs} ms
            </div>
            {diag.checks.map((c) => (
              <div
                key={c.key}
                className="flex items-start gap-2.5 rounded-xl border border-vt-line bg-vt-surface2 p-3 text-xs"
              >
                {c.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-vt-green" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                )}
                <div>
                  <div className="font-bold text-vt-ink">{c.label}</div>
                  <div className="text-vt-muted">{c.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Customer Support */}
      <div className="vt-card divide-y divide-vt-line">
        {supportPhoneDigits && (
          <>
            <a
              href={`https://wa.me/${supportPhoneDigits}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 p-4 hover:bg-vt-surface2"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#25D366]/15 text-[#128C7E]">
                <MessageCircle className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-vt-ink">WhatsApp Support</div>
                <div className="text-xs text-vt-muted">{supportPhone}</div>
              </div>
            </a>
            <a href={`tel:${supportPhone.replace(/\s+/g, '')}`} className="flex items-center gap-3 p-4 hover:bg-vt-surface2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-vt-greenSoft text-vt-green">
                <Phone className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-vt-ink">Call Support Desk</div>
                <div className="text-xs text-vt-muted">{supportPhone}</div>
              </div>
            </a>
          </>
        )}
        <a href={`mailto:${supportEmail}`} className="flex items-center gap-3 p-4 hover:bg-vt-surface2">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-vt-orangeSoft text-vt-orange">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-vt-ink">Email Support</div>
            <div className="text-xs text-vt-muted">{supportEmail}</div>
          </div>
        </a>
      </div>

      {/* Recent Immobilizer / Device Commands */}
      <div className="vt-card space-y-2 p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-vt-ink">
            Recent Immobilizer / Device Commands ({commandLogs.length})
          </h3>
          {commandLogs.length > 8 && (
            <button
              type="button"
              onClick={() => setShowAllCmds((s) => !s)}
              className="text-[11px] font-bold text-vt-green hover:underline"
            >
              {showAllCmds ? 'Show Recent' : `Show All (${commandLogs.length})`}
            </button>
          )}
        </div>
        {commandLogs.length === 0 ? (
          <p className="py-3 text-center text-xs text-vt-muted">No device commands issued yet.</p>
        ) : (
          visibleCmds.map((l) => (
            <div key={l.id} className="flex items-center justify-between border-b border-vt-line pb-2 text-xs last:border-0">
              <div>
                <b>{l.regNumber}</b> · {l.command}
                <div className="text-[11px] text-vt-muted">{l.detail}</div>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  l.status === 'ACKED' || l.status === 'SENT'
                    ? 'bg-vt-greenSoft text-vt-green'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                {l.status}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
