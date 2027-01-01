'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ShieldAlert, WifiOff } from 'lucide-react';
import type {
  AlertPreferences,
  Announcement,
  BootstrapPayload,
  LangKey,
  TabKey,
  TelemetryPoint,
  Tenant,
  UserMode,
  Vehicle,
} from '@/lib/types';
import {
  apiFetch,
  connectSocket,
  getApiUrl,
  getAuthToken,
  getIsOfflineDemo,
  getStoredUser,
  setAuthSession,
  setForceOffline,
  type AuthUser,
} from '@/lib/api';
import { createOfflineBootstrap } from '@/lib/offlineFallback';
import { playAlertBeep } from '@/lib/format';
import { registerAndroidBackButton } from '@/lib/nativeBridge';
import { applyBrandThemeVars, DEFAULT_BRAND_ACCENT, DEFAULT_BRAND_PRIMARY } from '@/lib/theme';
import TopNav from './TopNav';
import LoginView from './LoginView';
import VehiclesView from './VehiclesView';
import LiveDrawer, { type PeriodStats } from './LiveDrawer';
import AlertsView from './AlertsView';
import GeofencesView, { type GeofencePrefill } from './GeofencesView';
import type { SavedMapView } from './LiveMap';
import ReportsView from './ReportsView';
import DriversAndDocsView from './DriversAndDocsView';
import DealerHubView from './DealerHubView';
import AccountAndDiagView, { type RawPacket } from './AccountAndDiagView';
import CommandPalette from './CommandPalette';
import {
  AddVehicleModal,
  AnnouncementModal,
  EditVehicleModal,
  ImmobilizerModal,
  QuickActionSheetModal,
  SafeParkingModal,
  ShareLinkModal,
} from './Modals';

const LiveMap = dynamic(() => import('./LiveMap'), { ssr: false });

function recomputeTenantVehicleCounts(tenants: Tenant[], vehicles: Vehicle[]): Tenant[] {
  const directMap = new Map<string, number>();
  for (const v of vehicles) {
    directMap.set(v.tenantId, (directMap.get(v.tenantId) || 0) + 1);
  }
  const childrenMap = new Map<string, string[]>();
  for (const t of tenants) {
    if (t.parentId) {
      const list = childrenMap.get(t.parentId) || [];
      list.push(t.id);
      childrenMap.set(t.parentId, list);
    }
  }
  const sumTree = (rootId: string): number => {
    let total = 0;
    const seen = new Set<string>([rootId]);
    const stack = [rootId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      total += directMap.get(cur) || 0;
      for (const childId of childrenMap.get(cur) || []) {
        if (!seen.has(childId)) {
          seen.add(childId);
          stack.push(childId);
        }
      }
    }
    return total;
  };
  return tenants.map((t) => ({
    ...t,
    vehicleCount: directMap.get(t.id) || 0,
    totalHierarchyVehicles: sumTree(t.id),
  }));
}

export default function VandeTrackApp() {
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [sharedData, setSharedData] = useState<{
    regNumber: string;
    alias?: string;
    status: string;
    expiresAt: string;
    telemetry: TelemetryPoint;
  } | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [isOfflineDemo, setIsOfflineDemo] = useState(false);
  const [apiUrlVersion, setApiUrlVersion] = useState(0);
  const [livePackets, setLivePackets] = useState<RawPacket[]>([]);
  const [, setClockTick] = useState(0);

  const [activeTab, setActiveTab] = useState<TabKey>('vehicles');
  const [lang, setLang] = useState<LangKey>('en');
  const [mode, setMode] = useState<UserMode>('BUSINESS');
  const [dark, setDark] = useState(false);
  const [brandName, setBrandName] = useState('VandeTrack');
  const [brandColors, setBrandColors] = useState({
    primary: DEFAULT_BRAND_PRIMARY,
    accent: DEFAULT_BRAND_ACCENT,
  });

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [drawerPeek, setDrawerPeek] = useState(false);
  const [selectedPeriodStats, setSelectedPeriodStats] = useState<PeriodStats | null>(null);
  const [pendingReportKey, setPendingReportKey] = useState<string | null>(null);
  const [pendingReportVehicleId, setPendingReportVehicleId] = useState<string | null>(null);
  const [pendingDriversSubTab, setPendingDriversSubTab] = useState<'DRIVERS' | 'DOCS' | 'TOLLS' | 'EXPENSES' | null>(null);
  const [pendingDriversVehicleId, setPendingDriversVehicleId] = useState<string | null>(null);
  const [playbackVehicle, setPlaybackVehicle] = useState<Vehicle | null>(null);
  const [geofencePickerMode, setGeofencePickerMode] = useState(false);
  const [geofencePrefill, setGeofencePrefill] = useState<GeofencePrefill | null>(null);
  const [returnMapView, setReturnMapView] = useState<SavedMapView | null>(null);
  const [restoreMapView, setRestoreMapView] = useState<SavedMapView | null>(null);
  const [locateTick, setLocateTick] = useState(0);
  const [quickSheetVehicle, setQuickSheetVehicle] = useState<Vehicle | null>(null);
  const [safeParkingVehicle, setSafeParkingVehicle] = useState<Vehicle | null>(null);
  const [editVehicle, setEditVehicle] = useState<Vehicle | null>(null);
  const [immobilizeVehicle, setImmobilizeVehicle] = useState<Vehicle | null>(null);
  const [shareVehicle, setShareVehicle] = useState<Vehicle | null>(null);
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [activeAnnouncement, setActiveAnnouncement] = useState<Announcement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const alertPrefsRef = useRef<AlertPreferences | undefined>(undefined);

  useEffect(() => {
    alertPrefsRef.current = data?.alertPreferences;
  }, [data?.alertPreferences]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Detect public ?share=<token> view on static export (works in browser & Capacitor!)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('share');
    if (token) {
      setShareToken(token);
      fetch(`${getApiUrl()}/api/public/share/${encodeURIComponent(token)}?format=json`)
        .then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || 'Share link invalid or expired');
          }
          return res.json();
        })
        .then((payload) => setSharedData(payload))
        .catch((err) => setShareError(err instanceof Error ? err.message : 'Unable to load shared vehicle'));
      return;
    }

    const stored = getStoredUser();
    const jwt = getAuthToken();
    if (stored && jwt) {
      setAuthUser(stored);
      // Verify stored JWT with server (expired/revoked tokens log out cleanly)
      apiFetch<{ user: AuthUser }>('/api/auth/me', undefined, 4000)
        .then((res) => setAuthUser(res.user))
        .catch((err: Error & { status?: number }) => {
          if (err?.status === 401) {
            setAuthSession(null, null);
            setAuthUser(null);
            setData(null);
          }
        })
        .finally(() => setAuthChecked(true));
      return;
    }
    setAuthChecked(true);
  }, []);

  // Live 10-second polling when viewing a public ?share=<token> link
  useEffect(() => {
    if (!shareToken || shareError) return;
    const poll = setInterval(() => {
      fetch(`${getApiUrl()}/api/public/share/${encodeURIComponent(shareToken)}?format=json`)
        .then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || 'Share link expired');
          }
          return res.json();
        })
        .then((payload) => setSharedData(payload))
        .catch((err) => setShareError(err instanceof Error ? err.message : 'Share link expired'));
    }, 10_000);
    return () => clearInterval(poll);
  }, [shareToken, shareError]);

  // 15s clock tick so "5s ago" / "2m ago" freshness pills stay accurate
  useEffect(() => {
    const timer = setInterval(() => setClockTick((n) => n + 1), 15_000);
    return () => clearInterval(timer);
  }, []);

  const loadBootstrap = useCallback(async () => {
    if (shareToken) return;
    if (getIsOfflineDemo()) {
      setData(createOfflineBootstrap());
      setIsOfflineDemo(true);
      setWsConnected(false);
      setLoading(false);
      return;
    }
    try {
      const res = await apiFetch<BootstrapPayload>('/api/bootstrap', undefined, 5000);
      setData(res);
      setIsOfflineDemo(false);
      const rootTheme = res.tenants?.[0]?.theme;
      if (rootTheme?.brandName) setBrandName(rootTheme.brandName);
      setBrandColors({
        primary: rootTheme?.primary || DEFAULT_BRAND_PRIMARY,
        accent: rootTheme?.accent || DEFAULT_BRAND_ACCENT,
      });
    } catch {
      setData(createOfflineBootstrap());
      setIsOfflineDemo(true);
      showToast('Server unreachable — Offline Demo Mode active');
    } finally {
      setLoading(false);
    }
  }, [shareToken, showToast]);

  useEffect(() => {
    if (authChecked && (authUser || getIsOfflineDemo())) {
      void loadBootstrap();
    } else if (authChecked && !authUser) {
      setLoading(false);
    }
  }, [authChecked, authUser, loadBootstrap]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    applyBrandThemeVars(brandColors.primary, brandColors.accent, dark);
  }, [dark, brandColors]);

  // Keyboard Ctrl+K / Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearch((s) => !s);
      } else if (e.key === 'Escape') {
        setShowSearch(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Android hardware Back-button modal/tab navigation stack
  useEffect(() => {
    let cleanup: () => void = () => {};
    void registerAndroidBackButton(() => {
      if (showSearch) { setShowSearch(false); return true; }
      if (showAddVehicle) { setShowAddVehicle(false); return true; }
      if (safeParkingVehicle) { setSafeParkingVehicle(null); return true; }
      if (shareVehicle) { setShareVehicle(null); return true; }
      if (editVehicle) { setEditVehicle(null); return true; }
      if (immobilizeVehicle) { setImmobilizeVehicle(null); return true; }
      if (quickSheetVehicle) { setQuickSheetVehicle(null); return true; }
      if (activeAnnouncement) { setActiveAnnouncement(null); return true; }
      if (geofencePickerMode) { setGeofencePickerMode(false); setActiveTab('geofences'); return true; }
      if (playbackVehicle) { setPlaybackVehicle(null); return true; }
      if (selectedVehicleId) { setSelectedVehicleId(null); return true; }
      if (activeTab !== 'vehicles') { setActiveTab('vehicles'); return true; }
      return false;
    }).then((fn) => { cleanup = fn; });
    return () => cleanup();
  }, [showSearch, showAddVehicle, safeParkingVehicle, shareVehicle, editVehicle, immobilizeVehicle, quickSheetVehicle, activeAnnouncement, geofencePickerMode, playbackVehicle, selectedVehicleId, activeTab]);

  // Real-time Socket.IO subscription (reconnects automatically when apiUrlVersion increments!)
  useEffect(() => {
    if (shareToken || isOfflineDemo || !authUser) return;
    const socket = connectSocket();
    let hasConnectedOnce = false;
    socket.on('connect', () => {
      setWsConnected(true);
      // After any reconnect, resync live vehicle positions so zero GPS packets are missed
      if (hasConnectedOnce) {
        apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles')
          .then((res) => {
            setData((prev) => (prev ? { ...prev, vehicles: res.vehicles } : prev));
          })
          .catch(() => {});
      }
      hasConnectedOnce = true;
    });
    socket.on('disconnect', () => setWsConnected(false));
    socket.on('connect_error', () => setWsConnected(false));

    socket.on(
      'positions:batch',
      (
        updates: {
          id: string;
          status: Vehicle['status'];
          lastUpdate: string;
          odometerKm: number;
          todayKm: number;
          todayMovingMin?: number;
          todayIdleMin?: number;
          todayParkedMin?: number;
          avgSpeedKmph?: number;
          maxSpeedKmph: number;
          overspeedKm?: number;
          stopsCount?: number;
          fuelConsumedL?: number;
          fuelFillL?: number;
          fuelTheftL?: number;
          mileageKmpl?: number;
          hasRealHardwareStream?: boolean;
          telemetry: TelemetryPoint;
        }[]
      ) => {
        setData((prev) => {
          if (!prev) return prev;
          const map = new Map(updates.map((u) => [u.id, u]));
          return {
            ...prev,
            vehicles: prev.vehicles.map((v) => {
              const u = map.get(v.id);
              return u ? { ...v, ...u } : v;
            }),
          };
        });
      }
    );

    socket.on('alert:new', (alert) => {
      setData((prev) => {
        if (!prev || prev.alerts.some((a) => a.id === alert.id)) return prev;
        return { ...prev, alerts: [alert, ...prev.alerts].slice(0, 200) };
      });
      const prefs = alertPrefsRef.current;
      const istParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(new Date());
      const curH = Number(istParts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
      const curM = Number(istParts.find((p) => p.type === 'minute')?.value ?? '0');
      const curMin = curH * 60 + curM;
      const inQuiet = (() => {
        if (!prefs?.quietHoursEnabled) return false;
        const [sh, sm] = (prefs.quietStart || '23:00').split(':').map(Number);
        const [eh, em] = (prefs.quietEnd || '06:00').split(':').map(Number);
        const sMin = sh * 60 + sm;
        const eMin = eh * 60 + em;
        return sMin > eMin ? curMin >= sMin || curMin < eMin : curMin >= sMin && curMin < eMin;
      })();
      if ((prefs?.soundEnabled ?? true) && !inQuiet) {
        playAlertBeep(alert.severity === 'CRITICAL', prefs?.soundVolumePct ?? 80);
      }
      showToast(`Alert: ${alert.title}`);
    });

    socket.on('gps:raw_packet', (pkt: RawPacket) => {
      setLivePackets((prev) => {
        if (prev.some((p) => p.id === pkt.id)) return prev;
        return [pkt, ...prev].slice(0, 40);
      });
    });

    socket.on('announcement:new', (ann: Announcement) => {
      setData((prev) => {
        if (!prev || prev.announcements.some((a) => a.id === ann.id)) return prev;
        return { ...prev, announcements: [ann, ...prev.announcements] };
      });
      setActiveAnnouncement(ann);
    });

    socket.on('vehicle:created', (veh: Vehicle) => {
      setData((prev) => {
        if (!prev || prev.vehicles.some((v) => v.id === veh.id)) return prev;
        const nextVehicles = [veh, ...prev.vehicles];
        return {
          ...prev,
          vehicles: nextVehicles,
          tenants: recomputeTenantVehicleCounts(prev.tenants, nextVehicles),
        };
      });
    });

    socket.on('vehicle:updated', (veh: Vehicle) => {
      setData((prev) =>
        prev ? { ...prev, vehicles: prev.vehicles.map((v) => (v.id === veh.id ? veh : v)) } : prev
      );
    });

    socket.on('alert:updated', (alert: BootstrapPayload['alerts'][0]) => {
      setData((prev) =>
        prev ? { ...prev, alerts: prev.alerts.map((a) => (a.id === alert.id ? alert : a)) } : prev
      );
    });

    socket.on(
      'alerts:bulk_ack',
      ({ status, category, ids }: { status: 'SEEN' | 'RESOLVED'; category: 'STANDARD' | 'AI' | 'ALL'; ids: string[] | null }) => {
        const idSet = ids ? new Set(ids) : null;
        setData((prev) =>
          prev
            ? {
                ...prev,
                alerts: prev.alerts.map((a) => {
                  if (category !== 'ALL' && a.category !== category) return a;
                  if (idSet && !idSet.has(a.id)) return a;
                  return { ...a, ackStatus: status };
                }),
              }
            : prev
        );
      }
    );

    socket.on('alert_rule:saved', (rule: BootstrapPayload['alertRules'][0]) => {
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.alertRules.some((r) => r.id === rule.id);
        return {
          ...prev,
          alertRules: exists
            ? prev.alertRules.map((r) => (r.id === rule.id ? rule : r))
            : [rule, ...prev.alertRules],
        };
      });
    });

    socket.on('alert_rule:deleted', ({ id }: { id: string }) => {
      setData((prev) =>
        prev ? { ...prev, alertRules: prev.alertRules.filter((r) => r.id !== id) } : prev
      );
    });

    socket.on('alert_preferences:updated', (prefs: AlertPreferences) => {
      setData((prev) => (prev ? { ...prev, alertPreferences: prefs } : prev));
    });

    socket.on('poi:updated', (poi: BootstrapPayload['pois'][0]) => {
      setData((prev) =>
        prev ? { ...prev, pois: prev.pois.map((p) => (p.id === poi.id ? poi : p)) } : prev
      );
    });

    socket.on('driver:updated', (drv: BootstrapPayload['drivers'][0]) => {
      setData((prev) =>
        prev ? { ...prev, drivers: prev.drivers.map((d) => (d.id === drv.id ? drv : d)) } : prev
      );
    });

    socket.on('vehicle:deleted', ({ id }: { id: string }) => {
      setData((prev) => {
        if (!prev) return prev;
        const nextVehicles = prev.vehicles.filter((v) => v.id !== id);
        return {
          ...prev,
          vehicles: nextVehicles,
          tenants: recomputeTenantVehicleCounts(prev.tenants, nextVehicles),
        };
      });
      setSelectedVehicleId((cur) => (cur === id ? null : cur));
      setPlaybackVehicle((cur) => (cur?.id === id ? null : cur));
      setEditVehicle((cur) => (cur?.id === id ? null : cur));
      setQuickSheetVehicle((cur) => (cur?.id === id ? null : cur));
    });

    return () => {
      socket.disconnect();
    };
  }, [shareToken, isOfflineDemo, authUser, apiUrlVersion, showToast]);

  // Automatic HTTP polling safety-net whenever WebSocket is disconnected (corporate Wi-Fi / mobile NAT / proxy drops)
  useEffect(() => {
    if (shareToken || isOfflineDemo || !authUser || wsConnected) return;
    let cancelled = false;
    const poll = () => {
      apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles')
        .then((res) => {
          if (cancelled) return;
          setData((prev) => (prev ? { ...prev, vehicles: res.vehicles } : prev));
        })
        .catch(() => {});
    };
    const id = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [shareToken, isOfflineDemo, authUser, wsConnected, apiUrlVersion]);

  const guardOffline = useCallback(() => {
    if (isOfflineDemo) {
      showToast('Read-only in Offline Demo Mode — sign in to a live server to save changes.');
      return true;
    }
    return false;
  }, [isOfflineDemo, showToast]);

  const handleReconnect = useCallback(() => {
    setApiUrlVersion((v) => v + 1);
    void loadBootstrap();
  }, [loadBootstrap]);

  const handleLogout = () => {
    setAuthSession(null, null);
    setForceOffline(false);
    setAuthUser(null);
    setData(null);
    setWsConnected(false);
  };

  // Public share view (?share=<token>)
  if (shareToken) {
    return (
      <div className="min-h-screen bg-vt-bg text-vt-ink flex flex-col">
        <header className="bg-[#0e7a3d] text-white px-4 py-3 flex items-center justify-between">
          <div>
            <h1 className="font-display font-bold text-base">VandeTrack Live Share</h1>
            <p className="text-[11px] opacity-85">{sharedData ? `${sharedData.regNumber} · ${sharedData.status}` : 'Loading...'}</p>
          </div>
          {sharedData && (
            <span className="rounded-full bg-[#f2790d] px-3 py-1 text-xs font-bold">
              {Math.round(sharedData.telemetry.speedKmph)} km/h
            </span>
          )}
        </header>
        {shareError ? (
          <div className="m-auto max-w-md text-center p-6">
            <ShieldAlert className="h-10 w-10 text-red-600 mx-auto mb-2" />
            <h2 className="font-bold text-base">{shareError}</h2>
          </div>
        ) : sharedData ? (
          <div className="flex-1 p-3 space-y-2">
            <LiveMap
              vehicles={[
                {
                  id: 'shared',
                  tenantId: '',
                  regNumber: sharedData.regNumber,
                  alias: sharedData.alias || sharedData.regNumber,
                  category: 'TRUCK',
                  groupName: '',
                  imei: '',
                  protocol: 'AIS140',
                  deviceModel: '',
                  isAis140: true,
                  hasNavic: true,
                  simNumber: '',
                  simProvider: '',
                  simApn: '',
                  status: sharedData.status as Vehicle['status'],
                  statusSince: sharedData.telemetry.recordedAt,
                  lastUpdate: sharedData.telemetry.recordedAt,
                  odometerKm: 0,
                  todayKm: 0,
                  todayMovingMin: 0,
                  todayIdleMin: 0,
                  todayParkedMin: 0,
                  avgSpeedKmph: 0,
                  maxSpeedKmph: 0,
                  overspeedKm: 0,
                  stopsCount: 0,
                  fuelConsumedL: 0,
                  fuelFillL: 0,
                  fuelTheftL: 0,
                  mileageKmpl: 0,
                  secondaryEngineOn: false,
                  safeParking: { enabled: false, scheduleEnabled: false, start: '22:00', end: '06:00' },
                  immobilized: false,
                  planTerm: 'YEARLY',
                  planExpiry: '',
                  telemetry: sharedData.telemetry,
                  playbackHistory: [],
                },
              ]}
              geofences={[]}
              pois={[]}
              selectedId="shared"
              dark={false}
              heightClass="h-[calc(100vh-120px)]"
            />
            <p className="text-center text-xs text-vt-muted">
              {sharedData.telemetry.geofenceRelative || sharedData.telemetry.address} · Expires {new Date(sharedData.expiresAt).toLocaleString('en-IN')}
            </p>
          </div>
        ) : (
          <div className="m-auto text-sm text-vt-muted">Loading shared vehicle location...</div>
        )}
      </div>
    );
  }

  // Auth gate when online and not signed in
  if (authChecked && !authUser && !getIsOfflineDemo()) {
    return (
      <LoginView
        onSuccess={(user) => {
          setForceOffline(false);
          setAuthUser(user);
          setLoading(true);
          setApiUrlVersion((v) => v + 1);
        }}
        onOfflineDemo={() => {
          setForceOffline(true);
          setData(createOfflineBootstrap());
          setIsOfflineDemo(true);
          setLoading(false);
        }}
      />
    );
  }

  if (loading || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-vt-bg p-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/vandetrack-logo.png" alt="VandeTrack" className="h-14 w-auto" />
        <div className="h-1.5 w-48 overflow-hidden rounded-full bg-vt-line">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-vt-green to-vt-orange" />
        </div>
        <p className="text-xs font-semibold text-vt-muted">Connecting VandeTrack Live Telemetry...</p>
      </div>
    );
  }

  const selectedVehicle = data.vehicles.find((v) => v.id === selectedVehicleId) || null;
  const unreadAlerts = data.alerts.filter((a) => a.ackStatus === 'NEW').length || 0;

  const handleOpenVehicleLive = (v: Vehicle) => {
    setSelectedVehicleId(v.id);
    setSelectedPeriodStats(null);
    setPlaybackVehicle(null);
    setActiveTab('map');
  };

  const handleOpenPlayback = async (v: Vehicle) => {
    const validLocal = (v.playbackHistory || []).filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001)
    );
    let points = validLocal;
    if (!isOfflineDemo) {
      try {
        const res = await apiFetch<{ points: TelemetryPoint[] }>(`/api/vehicles/${v.id}/playback`);
        const validRemote = (res.points || []).filter(
          (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001)
        );
        if (validRemote.length > 0) points = validRemote;
      } catch {
        // Fall back to local playbackHistory
      }
    }
    const hasFix =
      Number.isFinite(v.telemetry?.lat) &&
      Number.isFinite(v.telemetry?.lng) &&
      !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001);
    if (points.length === 0 && !hasFix) {
      showToast(`No GPS route recorded yet for ${v.regNumber} — playback unlocks once the tracker sends location fixes.`);
      return;
    }
    setSelectedVehicleId(v.id);
    setSelectedPeriodStats(null);
    setPlaybackVehicle({ ...v, playbackHistory: points });
    setActiveTab('map');
    if (points.length < 2) {
      showToast(`Only 1 GPS point recorded so far for ${v.regNumber} — full animated route builds as it moves.`);
    }
  };

  const handleQuickAction = async (action: string) => {
    const v = quickSheetVehicle;
    setQuickSheetVehicle(null);
    if (!v) return;
    const hasFix =
      Number.isFinite(v.telemetry?.lat) &&
      Number.isFinite(v.telemetry?.lng) &&
      !(Math.abs(v.telemetry.lat) < 0.0001 && Math.abs(v.telemetry.lng) < 0.0001);
    switch (action) {
      case 'safe_parking':
        if (guardOffline()) return;
        setSafeParkingVehicle(v);
        break;
      case 'immobilize':
        if (guardOffline()) return;
        setImmobilizeVehicle(v);
        break;
      case 'share':
        if (guardOffline()) return;
        setShareVehicle(v);
        break;
      case 'playback':
        void handleOpenPlayback(v);
        break;
      case 'edit':
        if (guardOffline()) return;
        setEditVehicle(v);
        break;
      case 'fuel':
        setPendingReportKey(v.category === 'EV' ? 'ev_bms' : 'fuel_fill_drain');
        setPendingReportVehicleId(v.id);
        setActiveTab('reports');
        break;
      case 'expenses':
        setPendingDriversSubTab('EXPENSES');
        setPendingDriversVehicleId(v.id);
        setActiveTab('drivers');
        break;
      case 'reminder':
        setPendingDriversSubTab('DOCS');
        setPendingDriversVehicleId(v.id);
        setActiveTab('drivers');
        break;
      case 'geofence':
        if (hasFix) {
          setGeofencePrefill({
            lat: Number(v.telemetry.lat.toFixed(6)),
            lng: Number(v.telemetry.lng.toFixed(6)),
            address: v.telemetry.geofenceRelative || v.telemetry.address || `${v.regNumber} current location`,
            suggestedName: `${v.regNumber} Zone`,
          });
        } else {
          setGeofencePrefill({
            lat: 26.9124,
            lng: 75.7873,
            address: '',
            suggestedName: `${v.regNumber} Zone`,
          });
          showToast(`${v.regNumber} awaits its first GPS fix — search an address or click the map to place its GeoFence.`);
        }
        setActiveTab('geofences');
        break;
    }
  };

  const handlePing = async (vehicleId?: string) => {
    if (guardOffline()) return;
    // When no specific vehicle is selected (Map toolbar Refresh), sync ALL live fleet positions!
    if (!vehicleId) {
      try {
        const res = await apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles');
        setData((prev) => (prev ? { ...prev, vehicles: res.vehicles } : prev));
        const moving = res.vehicles.filter((v) => v.status === 'MOVING').length;
        showToast(`Synced ${res.vehicles.length} live vehicles (${moving} moving)`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Fleet sync failed');
      }
      return;
    }
    try {
      const res = await apiFetch<{ status: string; fixAgeSec: number; socketConnected: boolean; vehicle?: Vehicle }>(
        `/api/vehicles/${vehicleId}/ping`,
        { method: 'POST' }
      );
      if (res.vehicle) {
        const updatedVeh = res.vehicle;
        setData((prev) =>
          prev ? { ...prev, vehicles: prev.vehicles.map((v) => (v.id === updatedVeh.id ? updatedVeh : v)) } : prev
        );
      }
      showToast(
        res.socketConnected
          ? `Live TCP socket connected (last fix ${res.fixAgeSec}s ago)`
          : `No live socket (${res.status}, last fix ${res.fixAgeSec}s ago)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ping failed');
    }
  };

  const handleCall = async (name: string, type: string, phone: string) => {
    if (guardOffline()) return;
    try {
      const log = await apiFetch<BootstrapPayload['callLogs'][0]>('/api/calls/initiate', {
        method: 'POST',
        body: JSON.stringify({ contactName: name, contactType: type, phone }),
      });
      setData((prev) => (prev ? { ...prev, callLogs: [log, ...prev.callLogs] } : prev));
      showToast(`Calling ${name} (${phone})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Call bridge failed');
    }
  };

  return (
    <div className="min-h-screen bg-vt-bg text-vt-ink">
      <TopNav
        activeTab={activeTab}
        onTab={(tab) => {
          setActiveTab(tab);
          if (tab !== 'map') setSelectedVehicleId(null);
        }}
        lang={lang}
        onLang={setLang}
        mode={mode}
        onMode={setMode}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        unreadAlerts={unreadAlerts}
        onOpenSearch={() => setShowSearch(true)}
        onOpenAddVehicle={() => {
          if (!guardOffline()) setShowAddVehicle(true);
        }}
        brandName={brandName}
        primaryColor="#0e7a3d"
        wsConnected={wsConnected}
      />

      {isOfflineDemo && (
        <div className="bg-vt-orangeSoft border-b border-vt-orange/30 px-4 py-1.5 text-center text-[11px] font-bold text-[#9a4600] dark:text-[#ffb066] flex items-center justify-center gap-2">
          <WifiOff className="h-3.5 w-3.5" /> Offline Demo Preview Mode (read-only) — connect to live server under More → App Server Connection.
        </div>
      )}

      <main>
        {activeTab === 'vehicles' && (
          <VehiclesView
            vehicles={data.vehicles}
            lang={lang}
            mode={mode}
            onSelectVehicle={handleOpenVehicleLive}
            onOpenQuickSheet={setQuickSheetVehicle}
            onOpenAddVehicle={() => {
              if (!guardOffline()) setShowAddVehicle(true);
            }}
          />
        )}

        {activeTab === 'map' && (
          <div className="mx-auto max-w-[1600px] pb-16 md:p-3 md:pb-3">
            <div className={`grid grid-cols-1 gap-3 ${selectedVehicle ? 'lg:grid-cols-[470px_1fr]' : ''}`}>
              {selectedVehicle && (
                <div className={`order-2 lg:order-1 ${drawerPeek ? 'h-auto' : 'h-[65vh]'} lg:h-[calc(100vh-84px)]`}>
                  <LiveDrawer
                    vehicle={selectedVehicle}
                    onPeekChange={setDrawerPeek}
                    periodStats={selectedPeriodStats}
                    onClose={() => {
                      setSelectedVehicleId(null);
                      setSelectedPeriodStats(null);
                      setPlaybackVehicle(null);
                      setDrawerPeek(false);
                    }}
                    onPlayback={(v) => void handleOpenPlayback(v)}
                    onImmobilize={(v) => {
                      if (!guardOffline()) setImmobilizeVehicle(v);
                    }}
                    onShare={(v) => {
                      if (!guardOffline()) setShareVehicle(v);
                    }}
                    onCallDriver={(v) => {
                      if (!v.driverPhone) {
                        showToast(`No driver phone assigned to ${v.regNumber} — assign a driver under Drivers.`);
                        return;
                      }
                      void handleCall(v.driverName || v.regNumber, 'DRIVER', v.driverPhone);
                    }}
                    onPing={handlePing}
                    onToggleSafeParking={async (v) => {
                      if (guardOffline()) return;
                      try {
                        const spRes = await apiFetch<{ vehicle: Vehicle }>(`/api/vehicles/${v.id}/safe-parking`, {
                          method: 'POST',
                          body: JSON.stringify({ enabled: !v.safeParking.enabled }),
                        });
                        setData((prev) =>
                          prev ? { ...prev, vehicles: prev.vehicles.map((x) => (x.id === v.id ? spRes.vehicle : x)) } : prev
                        );
                        showToast(`Safe Parking ${spRes.vehicle.safeParking.enabled ? 'ON' : 'OFF'}`);
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Failed to toggle Safe Parking');
                      }
                    }}
                    onOpenGeofences={() => setActiveTab('geofences')}
                    onLocateVehicle={(v) => {
                      setSelectedVehicleId(v.id);
                      setLocateTick((n) => n + 1);
                      showToast(`Centered on ${v.regNumber} (${v.telemetry.lat.toFixed(4)}, ${v.telemetry.lng.toFixed(4)})`);
                    }}
                    onSelectDate={async (isoDate) => {
                      if (isOfflineDemo) return;
                      const todayIst = new Intl.DateTimeFormat('en-CA', {
                        timeZone: 'Asia/Kolkata',
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                      }).format(new Date());
                      if (isoDate === todayIst) {
                        setSelectedPeriodStats(null);
                        setPlaybackVehicle(null);
                        return;
                      }
                      try {
                        const [pbRes, statsRes] = await Promise.all([
                          apiFetch<{ points: TelemetryPoint[]; matchCount?: number }>(
                            `/api/vehicles/${selectedVehicle.id}/playback?date=${encodeURIComponent(isoDate)}`
                          ),
                          apiFetch<PeriodStats>(
                            `/api/vehicles/${selectedVehicle.id}/stats?date=${encodeURIComponent(isoDate)}`
                          ),
                        ]);
                        setSelectedPeriodStats({ ...statsRes, vehicleId: selectedVehicle.id });
                        if (pbRes.points.length === 0) {
                          showToast(`No recorded GPS points for ${isoDate}`);
                          setPlaybackVehicle(null);
                        } else {
                          setPlaybackVehicle({ ...selectedVehicle, playbackHistory: pbRes.points });
                        }
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Unable to load stats for selected date');
                      }
                    }}
                  />
                </div>
              )}

              <div className="order-1 lg:order-2">
                <LiveMap
                  vehicles={data.vehicles}
                  geofences={data.geofences}
                  pois={data.pois}
                  selectedId={selectedVehicleId}
                  onSelectVehicle={(v) => {
                    if (v.id !== selectedVehicleId) {
                      setSelectedPeriodStats(null);
                      setPlaybackVehicle(null);
                    }
                    setSelectedVehicleId(v.id);
                  }}
                  playbackVehicle={playbackVehicle}
                  onClosePlayback={() => setPlaybackVehicle(null)}
                  onRefreshPing={handlePing}
                  geofencePickerMode={geofencePickerMode}
                  onCancelGeofencePicker={() => {
                    setGeofencePickerMode(false);
                    setActiveTab('geofences');
                  }}
                  onPickGeofenceLocation={(loc, mapView) => {
                    setGeofencePickerMode(false);
                    setReturnMapView(mapView);
                    setGeofencePrefill(loc);
                    setActiveTab('geofences');
                    showToast(`Picked ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)} — fill name & save to return`);
                  }}
                  restoreView={restoreMapView}
                  onRestoredView={() => setRestoreMapView(null)}
                  locateTrigger={locateTick}
                  dark={dark}
                  heightClass={selectedVehicle ? 'h-[45vh] lg:h-[calc(100vh-84px)]' : 'h-[calc(100vh-120px)] md:h-[calc(100vh-84px)]'}
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'reports' && (
          <ReportsView
            reportCatalog={data.reportCatalog}
            vehicles={data.vehicles}
            expenses={data.expenses}
            tolls={data.tolls}
            scheduledReports={data.scheduledReports}
            initialReportKey={pendingReportKey}
            initialVehicleId={pendingReportVehicleId}
            onConsumeInitialReport={() => {
              setPendingReportKey(null);
              setPendingReportVehicleId(null);
            }}
            onCreateSchedule={async (payload) => {
              if (guardOffline()) return;
              const item = await apiFetch<BootstrapPayload['scheduledReports'][0]>('/api/scheduled-reports', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, scheduledReports: [item, ...prev.scheduledReports] } : prev));
              showToast('Auto-report schedule saved!');
            }}
            onToggleSchedule={async (id, enabled) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['scheduledReports'][0]>(`/api/scheduled-reports/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled }),
              });
              setData((prev) =>
                prev ? { ...prev, scheduledReports: prev.scheduledReports.map((s) => (s.id === id ? updated : s)) } : prev
              );
              showToast(`Schedule ${enabled ? 'enabled' : 'paused'}`);
            }}
            onDeleteSchedule={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/scheduled-reports/${id}`, { method: 'DELETE' });
              setData((prev) =>
                prev ? { ...prev, scheduledReports: prev.scheduledReports.filter((s) => s.id !== id) } : prev
              );
              showToast('Schedule deleted');
            }}
          />
        )}

        {activeTab === 'alerts' && (
          <AlertsView
            alerts={data.alerts}
            rules={data.alertRules}
            alertPreferences={data.alertPreferences}
            eventTypes={data.alertMeta.eventTypes}
            templateTokens={data.alertMeta.templateTokens}
            alertWalletInr={data.tenants[0]?.alertWalletInr || 0}
            lang={lang}
            onAck={async (id, status) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['alerts'][0]>(`/api/alerts/${id}/ack`, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              setData((prev) =>
                prev ? { ...prev, alerts: prev.alerts.map((a) => (a.id === id ? updated : a)) } : prev
              );
              showToast(`Alert marked ${status}`);
            }}
            onBulkAck={async (status, category) => {
              if (guardOffline()) return;
              const res = await apiFetch<{ updatedCount: number }>('/api/alerts/bulk-ack', {
                method: 'POST',
                body: JSON.stringify({ status, category }),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      alerts: prev.alerts.map((a) =>
                        category === 'ALL' || a.category === category ? { ...a, ackStatus: status } : a
                      ),
                    }
                  : prev
              );
              showToast(`Marked ${res.updatedCount} alerts ${status}`);
            }}
            onRefresh={async () => {
              if (guardOffline()) return;
              const res = await apiFetch<{ alerts: BootstrapPayload['alerts'] }>('/api/alerts');
              setData((prev) => (prev ? { ...prev, alerts: res.alerts } : prev));
              showToast(`Refreshed ${res.alerts.length} alerts`);
            }}
            onCreateRule={async (rule) => {
              if (guardOffline()) return;
              const created = await apiFetch<BootstrapPayload['alertRules'][0]>('/api/alert-rules', {
                method: 'POST',
                body: JSON.stringify(rule),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      alertRules: prev.alertRules.some((r) => r.id === created.id)
                        ? prev.alertRules.map((r) => (r.id === created.id ? created : r))
                        : [created, ...prev.alertRules],
                    }
                  : prev
              );
              showToast(`Alert rule "${created.name}" created!`);
            }}
            onUpdateRule={async (id, patch) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['alertRules'][0]>(`/api/alert-rules/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(patch),
              });
              setData((prev) =>
                prev ? { ...prev, alertRules: prev.alertRules.map((r) => (r.id === id ? updated : r)) } : prev
              );
              showToast(`Rule "${updated.name}" updated & saved!`);
            }}
            onToggleRule={async (id, enabled) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['alertRules'][0]>(`/api/alert-rules/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled }),
              });
              setData((prev) =>
                prev ? { ...prev, alertRules: prev.alertRules.map((r) => (r.id === id ? updated : r)) } : prev
              );
              showToast(`Rule ${enabled ? 'enabled' : 'disabled'}`);
            }}
            onDeleteRule={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/alert-rules/${id}`, { method: 'DELETE' });
              setData((prev) =>
                prev ? { ...prev, alertRules: prev.alertRules.filter((r) => r.id !== id) } : prev
              );
              showToast('Alert rule deleted');
            }}
            onSavePreferences={async (prefs: Partial<AlertPreferences>) => {
              if (guardOffline()) return;
              const updated = await apiFetch<AlertPreferences>('/api/alert-preferences', {
                method: 'PUT',
                body: JSON.stringify(prefs),
              });
              setData((prev) => (prev ? { ...prev, alertPreferences: updated } : prev));
              showToast('Alert preferences saved!');
            }}
            onRechargeWallet={async (amountInr) => {
              if (guardOffline()) return;
              const res = await apiFetch<{ alertWalletInr: number; tx: BootstrapPayload['coinTransactions'][0] }>('/api/wallet/recharge', {
                method: 'POST',
                body: JSON.stringify({ amountInr }),
              });
              setData((prev) => {
                if (!prev) return prev;
                const tenants = prev.tenants.map((t, idx) =>
                  idx === 0 ? { ...t, alertWalletInr: res.alertWalletInr } : t
                );
                return { ...prev, tenants, coinTransactions: [res.tx, ...prev.coinTransactions] };
              });
              showToast(`Added ₹${amountInr} to Alert Wallet!`);
            }}
            onCallVehicleDriver={(reg) => {
              const v = data.vehicles.find((item) => item.regNumber === reg);
              void handleCall(v?.driverName || reg, 'DRIVER', v?.driverPhone || '+91-98000-00000');
            }}
            onViewVehicle={(vehicleId) => {
              setSelectedVehicleId(vehicleId);
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'drivers' && (
          <DriversAndDocsView
            drivers={data.drivers}
            documents={data.documents}
            tolls={data.tolls}
            expenses={data.expenses || []}
            vehicles={data.vehicles}
            initialSubTab={pendingDriversSubTab}
            initialVehicleId={pendingDriversVehicleId}
            onConsumeInitialContext={() => {
              setPendingDriversSubTab(null);
              setPendingDriversVehicleId(null);
            }}
            onCall={(name, phone) => void handleCall(name, 'DRIVER', phone)}
            onAddDriver={async (payload) => {
              if (guardOffline()) return;
              const drv = await apiFetch<BootstrapPayload['drivers'][0]>('/api/drivers', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => {
                if (!prev) return prev;
                const drivers = [
                  drv,
                  ...prev.drivers.map((d) =>
                    drv.assignedVehicleId && d.assignedVehicleId === drv.assignedVehicleId
                      ? { ...d, assignedVehicleId: undefined }
                      : d
                  ),
                ];
                return { ...prev, drivers };
              });
              showToast(`Added driver ${drv.name}`);
            }}
            onUpdateDriver={async (id, payload) => {
              if (guardOffline()) return;
              const drv = await apiFetch<BootstrapPayload['drivers'][0]>(`/api/drivers/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) => {
                if (!prev) return prev;
                const drivers = prev.drivers.map((d) => {
                  if (d.id === id) return drv;
                  if (drv.assignedVehicleId && d.assignedVehicleId === drv.assignedVehicleId) {
                    return { ...d, assignedVehicleId: undefined };
                  }
                  return d;
                });
                return { ...prev, drivers };
              });
              showToast(`Updated driver ${drv.name}`);
            }}
            onDeleteDriver={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/drivers/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, drivers: prev.drivers.filter((d) => d.id !== id) } : prev));
              showToast('Driver removed');
            }}
            onAddDocument={async (payload) => {
              if (guardOffline()) return;
              const doc = await apiFetch<BootstrapPayload['documents'][0]>('/api/documents', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, documents: [doc, ...prev.documents] } : prev));
              showToast(`Document ${doc.docType} saved (${doc.status})`);
            }}
            onUpdateDocument={async (id, payload) => {
              if (guardOffline()) return;
              const doc = await apiFetch<BootstrapPayload['documents'][0]>(`/api/documents/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev ? { ...prev, documents: prev.documents.map((d) => (d.id === id ? doc : d)) } : prev
              );
              showToast(`Document ${doc.docType} updated (${doc.status})`);
            }}
            onDeleteDocument={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/documents/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, documents: prev.documents.filter((d) => d.id !== id) } : prev));
              showToast('Document removed');
            }}
            onAddToll={async (payload) => {
              if (guardOffline()) return;
              const toll = await apiFetch<BootstrapPayload['tolls'][0]>('/api/tolls', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, tolls: [toll, ...prev.tolls] } : prev));
              showToast(`Toll entry added for ${toll.vehicleReg}`);
            }}
            onUpdateToll={async (id, payload) => {
              if (guardOffline()) return;
              const toll = await apiFetch<BootstrapPayload['tolls'][0]>(`/api/tolls/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, tolls: prev.tolls.map((t) => (t.id === id ? toll : t)) } : prev));
              showToast(`Toll entry updated`);
            }}
            onDeleteToll={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/tolls/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, tolls: prev.tolls.filter((t) => t.id !== id) } : prev));
              showToast('Toll entry removed');
            }}
            onAddExpense={async (payload) => {
              if (guardOffline()) return;
              const exp = await apiFetch<NonNullable<BootstrapPayload['expenses']>[0]>('/api/expenses', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, expenses: [exp, ...(prev.expenses || [])] } : prev));
              showToast(`Logged ₹${exp.amountInr} ${exp.category} expense`);
            }}
            onUpdateExpense={async (id, payload) => {
              if (guardOffline()) return;
              const exp = await apiFetch<NonNullable<BootstrapPayload['expenses']>[0]>(`/api/expenses/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev ? { ...prev, expenses: (prev.expenses || []).map((e) => (e.id === id ? exp : e)) } : prev
              );
              showToast(`Updated ${exp.category} expense`);
            }}
            onDeleteExpense={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/expenses/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, expenses: (prev.expenses || []).filter((e) => e.id !== id) } : prev));
              showToast('Expense removed');
            }}
          />
        )}

        {activeTab === 'geofences' && (
          <GeofencesView
            geofences={data.geofences}
            pois={data.pois}
            vehicles={data.vehicles}
            prefill={geofencePrefill}
            onClearPrefill={() => setGeofencePrefill(null)}
            onOpenMapPicker={() => {
              setSelectedVehicleId(null);
              setPlaybackVehicle(null);
              setGeofencePickerMode(true);
              setActiveTab('map');
            }}
            onFocusOnMap={(lat, lng, zoom = 14) => {
              setSelectedVehicleId(null);
              setPlaybackVehicle(null);
              setRestoreMapView({ lat, lng, zoom });
              setActiveTab('map');
            }}
            onCancelCreate={() => {
              setReturnMapView(null);
            }}
            onCreateGeofence={async (payload) => {
              if (guardOffline()) return;
              const gf = await apiFetch<BootstrapPayload['geofences'][0]>('/api/geofences', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, geofences: [gf, ...prev.geofences] } : prev));
              if (returnMapView) {
                setRestoreMapView(returnMapView);
                setReturnMapView(null);
                setActiveTab('map');
                showToast(`GeoFence "${gf.name}" created — returned to previous map view!`);
              } else {
                showToast(`GeoFence "${gf.name}" created!`);
              }
            }}
            onUpdateGeofence={async (id, payload) => {
              if (guardOffline()) return;
              const gf = await apiFetch<BootstrapPayload['geofences'][0]>(`/api/geofences/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev ? { ...prev, geofences: prev.geofences.map((g) => (g.id === id ? gf : g)) } : prev
              );
              showToast(`GeoFence "${gf.name}" updated!`);
            }}
            onDeleteGeofence={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/geofences/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, geofences: prev.geofences.filter((g) => g.id !== id) } : prev));
              showToast('GeoFence removed');
            }}
            onImportKml={async (name, kmlText, category) => {
              if (guardOffline()) return;
              const gf = await apiFetch<BootstrapPayload['geofences'][0]>('/api/geofences/import-kml', {
                method: 'POST',
                body: JSON.stringify({ name, kmlText, category }),
              });
              setData((prev) => (prev ? { ...prev, geofences: [gf, ...prev.geofences] } : prev));
              showToast(`Imported KML zone "${gf.name}"!`);
            }}
            onCreatePoi={async (payload) => {
              if (guardOffline()) return;
              const poi = await apiFetch<BootstrapPayload['pois'][0]>('/api/pois', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, pois: [poi, ...prev.pois] } : prev));
              showToast(`POI "${poi.name}" saved!`);
            }}
            onUpdatePoi={async (id, payload) => {
              if (guardOffline()) return;
              const poi = await apiFetch<BootstrapPayload['pois'][0]>(`/api/pois/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev ? { ...prev, pois: prev.pois.map((p) => (p.id === id ? poi : p)) } : prev
              );
              showToast(`POI "${poi.name}" updated!`);
            }}
            onDeletePoi={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/pois/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, pois: prev.pois.filter((p) => p.id !== id) } : prev));
              showToast('POI removed');
            }}
          />
        )}

        {activeTab === 'dealer' && (
          <DealerHubView
            tenants={data.tenants}
            vehicles={data.vehicles}
            coinTransactions={data.coinTransactions}
            invoices={data.invoices}
            jobSheets={data.jobSheets}
            fitmentCertificates={data.fitmentCertificates}
            enquiries={data.enquiries}
            tickets={data.tickets}
            callLogs={data.callLogs}
            announcements={data.announcements}
            roles={data.roles}
            users={data.users || []}
            authorityCatalog={data.authorityCatalog || []}
            currentUserId={authUser?.id}
            canManageRoles={Boolean(authUser?.authorities?.includes('ALL_AUTHORITIES'))}
            canManageTenants={Boolean(
              authUser?.authorities?.some((a) =>
                a === 'ALL_AUTHORITIES' || a === 'COIN_BANKING_AUTHORITY' || a === 'SUPPORT_BILLING_AUTHORITY'
              )
            )}
            onCreateTenant={async (payload) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                tenant: BootstrapPayload['tenants'][0];
                user: NonNullable<BootstrapPayload['users']>[0];
                roles?: BootstrapPayload['roles'];
              }>('/api/tenants', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tenants: [...prev.tenants, res.tenant],
                      users: [...(prev.users || []), res.user],
                      roles: res.roles || prev.roles,
                    }
                  : prev
              );
              showToast(`Organization "${res.tenant.name}" created (login: ${res.user.email})`);
            }}
            onUpdateTenant={async (id, payload) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                tenant: BootstrapPayload['tenants'][0];
                tenants: BootstrapPayload['tenants'];
              }>(`/api/tenants/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, tenants: res.tenants } : prev));
              showToast(`Organization "${res.tenant.name}" updated`);
            }}
            onDeleteTenant={async (id) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                ok: boolean;
                tenants: BootstrapPayload['tenants'];
                roles?: BootstrapPayload['roles'];
              }>(`/api/tenants/${id}`, { method: 'DELETE' });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tenants: res.tenants,
                      users: (prev.users || []).filter((u) => u.tenantId !== id),
                      roles: res.roles || prev.roles,
                    }
                  : prev
              );
              showToast('Organization deleted');
            }}
            onCreateRole={async (payload) => {
              if (guardOffline()) return;
              const role = await apiFetch<BootstrapPayload['roles'][0]>('/api/roles', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, roles: [...prev.roles, role] } : prev));
              showToast(`Role "${role.name}" created`);
            }}
            onUpdateRole={async (id, payload) => {
              if (guardOffline()) return;
              const res = await apiFetch<{ role: BootstrapPayload['roles'][0]; syncedUsers: number }>(`/api/roles/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      roles: prev.roles.map((r) => (r.id === id ? res.role : r)),
                      users: (prev.users || []).map((u) =>
                        u.roleId === id ? { ...u, authorities: [...res.role.authorities] } : u
                      ),
                    }
                  : prev
              );
              showToast(
                res.syncedUsers > 0
                  ? `Role "${res.role.name}" saved & synced to ${res.syncedUsers} user(s)`
                  : `Role "${res.role.name}" saved`
              );
            }}
            onDeleteRole={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/roles/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, roles: prev.roles.filter((r) => r.id !== id) } : prev));
              showToast('Custom role deleted');
            }}
            onAssignUserRole={async (userId, roleId) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                user: NonNullable<BootstrapPayload['users']>[0];
                roles: BootstrapPayload['roles'];
              }>(`/api/users/${userId}/role`, {
                method: 'PATCH',
                body: JSON.stringify({ roleId }),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      roles: res.roles,
                      users: (prev.users || []).map((u) => (u.id === userId ? res.user : u)),
                    }
                  : prev
              );
              showToast(`Updated role for ${res.user.name}`);
            }}
            onTransferCoins={async (toTenantId, amount, note) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                from: BootstrapPayload['tenants'][0];
                to: BootstrapPayload['tenants'][0];
                tx: BootstrapPayload['coinTransactions'][0];
                txIn?: BootstrapPayload['coinTransactions'][0];
              }>('/api/coins/transfer', {
                method: 'POST',
                body: JSON.stringify({ toTenantId, amount, note }),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tenants: prev.tenants.map((t) =>
                        t.id === res.from.id ? res.from : t.id === res.to.id ? res.to : t
                      ),
                      coinTransactions: [
                        ...(res.txIn ? [res.txIn] : []),
                        res.tx,
                        ...prev.coinTransactions,
                      ],
                    }
                  : prev
              );
              showToast(`Transferred ${amount} coins to ${res.to.name}`);
            }}
            onRechargeWallet={async (amountInr) => {
              if (guardOffline()) return;
              const res = await apiFetch<{
                ok: boolean;
                alertWalletInr: number;
                tx: BootstrapPayload['coinTransactions'][0];
              }>('/api/wallet/recharge', {
                method: 'POST',
                body: JSON.stringify({ amountInr }),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tenants: prev.tenants.map((t, idx) =>
                        idx === 0 || t.id === authUser?.tenantId ? { ...t, alertWalletInr: res.alertWalletInr } : t
                      ),
                      coinTransactions: [res.tx, ...prev.coinTransactions],
                    }
                  : prev
              );
              showToast(`Alert wallet credited with ₹${amountInr.toLocaleString('en-IN')}`);
            }}
            onCreateInvoice={async (payload) => {
              if (guardOffline()) return;
              const inv = await apiFetch<BootstrapPayload['invoices'][0]>('/api/invoices', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, invoices: [inv, ...prev.invoices] } : prev));
              showToast(`GST Invoice ${inv.invoiceNumber} created!`);
            }}
            onUpdateInvoice={async (id, status, paymentMode) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['invoices'][0]>(`/api/invoices/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status, ...(paymentMode ? { paymentMode } : {}) }),
              });
              setData((prev) =>
                prev ? { ...prev, invoices: prev.invoices.map((i) => (i.id === id ? updated : i)) } : prev
              );
              showToast(`Invoice ${updated.invoiceNumber} marked ${updated.status}`);
            }}
            onDeleteInvoice={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/invoices/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, invoices: prev.invoices.filter((i) => i.id !== id) } : prev));
              showToast('Draft invoice deleted');
            }}
            onCreateJobSheet={async (payload) => {
              if (guardOffline()) return;
              const job = await apiFetch<BootstrapPayload['jobSheets'][0]>('/api/jobsheets', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, jobSheets: [job, ...prev.jobSheets] } : prev));
              showToast(`JobSheet assigned for ${job.vehicleReg}`);
            }}
            onUpdateJobStatus={async (id, status) => {
              if (guardOffline()) return;
              const job = await apiFetch<BootstrapPayload['jobSheets'][0]>(`/api/jobsheets/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              setData((prev) =>
                prev ? { ...prev, jobSheets: prev.jobSheets.map((j) => (j.id === id ? job : j)) } : prev
              );
              showToast(`JobSheet status updated to ${status.replace(/_/g, ' ')}`);
            }}
            onCompleteJob={async (id) => {
              if (guardOffline()) return;
              const job = await apiFetch<BootstrapPayload['jobSheets'][0]>(`/api/jobsheets/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: 'COMPLETED' }),
              });
              setData((prev) =>
                prev ? { ...prev, jobSheets: prev.jobSheets.map((j) => (j.id === id ? job : j)) } : prev
              );
              showToast(`JobSheet marked completed!`);
            }}
            onDeleteJobSheet={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/jobsheets/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, jobSheets: prev.jobSheets.filter((j) => j.id !== id) } : prev));
              showToast('JobSheet deleted');
            }}
            onCreateCert={async (payload) => {
              if (guardOffline()) return;
              const cert = await apiFetch<BootstrapPayload['fitmentCertificates'][0]>('/api/fitment-certs', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, fitmentCertificates: [cert, ...prev.fitmentCertificates] } : prev));
              showToast(`Issued ${cert.certificateNo}!`);
              return cert;
            }}
            onDeleteCert={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/fitment-certs/${id}`, { method: 'DELETE' });
              setData((prev) =>
                prev ? { ...prev, fitmentCertificates: prev.fitmentCertificates.filter((c) => c.id !== id) } : prev
              );
              showToast('Fitment certificate removed');
            }}
            onInitiateCall={(name, type, phone) => handleCall(name, type, phone)}
            onCreateTicket={async (subject, ticketType, vehicleReg) => {
              if (guardOffline()) return;
              const tk = await apiFetch<BootstrapPayload['tickets'][0]>('/api/tickets', {
                method: 'POST',
                body: JSON.stringify({ subject, ticketType, vehicleReg }),
              });
              setData((prev) => (prev ? { ...prev, tickets: [tk, ...prev.tickets] } : prev));
              showToast(`Ticket ${tk.ticketNo} raised!`);
            }}
            onUpdateTicketStatus={async (id, status) => {
              if (guardOffline()) return;
              const tk = await apiFetch<BootstrapPayload['tickets'][0]>(`/api/tickets/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              setData((prev) => (prev ? { ...prev, tickets: prev.tickets.map((t) => (t.id === id ? tk : t)) } : prev));
              showToast(`Ticket ${tk.ticketNo} set to ${status}`);
            }}
            onResolveTicket={async (id) => {
              if (guardOffline()) return;
              const tk = await apiFetch<BootstrapPayload['tickets'][0]>(`/api/tickets/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: 'RESOLVED' }),
              });
              setData((prev) => (prev ? { ...prev, tickets: prev.tickets.map((t) => (t.id === id ? tk : t)) } : prev));
              showToast(`Ticket ${tk.ticketNo} resolved!`);
            }}
            onDeleteTicket={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/tickets/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, tickets: prev.tickets.filter((t) => t.id !== id) } : prev));
              showToast('Ticket deleted');
            }}
            onCreateEnquiry={async (payload) => {
              if (guardOffline()) return;
              const enq = await apiFetch<BootstrapPayload['enquiries'][0]>('/api/enquiries', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              setData((prev) => (prev ? { ...prev, enquiries: [enq, ...prev.enquiries] } : prev));
              showToast(`Lead "${enq.leadName}" added!`);
            }}
            onUpdateEnquiryStage={async (id, stage) => {
              if (guardOffline()) return;
              const updated = await apiFetch<BootstrapPayload['enquiries'][0]>(`/api/enquiries/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ stage }),
              });
              setData((prev) =>
                prev ? { ...prev, enquiries: prev.enquiries.map((e) => (e.id === id ? updated : e)) } : prev
              );
              showToast(`Lead stage updated to ${stage}`);
            }}
            onDeleteEnquiry={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/enquiries/${id}`, { method: 'DELETE' });
              setData((prev) => (prev ? { ...prev, enquiries: prev.enquiries.filter((e) => e.id !== id) } : prev));
              showToast('Lead removed');
            }}
            onCreateAnnouncement={async (title, body, targetScope) => {
              if (guardOffline()) return;
              const ann = await apiFetch<BootstrapPayload['announcements'][0]>('/api/announcements', {
                method: 'POST',
                body: JSON.stringify({ title, body, targetScope }),
              });
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      announcements: prev.announcements.some((a) => a.id === ann.id)
                        ? prev.announcements
                        : [ann, ...prev.announcements],
                    }
                  : prev
              );
              showToast(`Announcement "${ann.title}" broadcasted`);
            }}
            onDeleteAnnouncement={async (id) => {
              if (guardOffline()) return;
              await apiFetch(`/api/announcements/${id}`, { method: 'DELETE' });
              setData((prev) =>
                prev ? { ...prev, announcements: prev.announcements.filter((a) => a.id !== id) } : prev
              );
              showToast('Announcement deleted');
            }}
            onApplyBrandPreview={async (name, primary, accent, customDomain) => {
              if (isOfflineDemo || !data.tenants[0]) {
                setBrandName(name);
                setBrandColors({ primary, accent });
                showToast(`White-label theme preview: ${name}`);
                return;
              }
              const updated = await apiFetch<BootstrapPayload['tenants'][0]>(`/api/tenants/${data.tenants[0].id}/theme`, {
                method: 'PATCH',
                body: JSON.stringify({
                  customDomain: customDomain !== undefined ? customDomain : undefined,
                  theme: { brandName: name, primary, accent },
                }),
              });
              setBrandName(name);
              setBrandColors({ primary, accent });
              setData((prev) =>
                prev ? { ...prev, tenants: prev.tenants.map((t) => (t.id === updated.id ? updated : t)) } : prev
              );
              showToast(`White-label theme saved: ${name}`);
            }}
          />
        )}

        {activeTab === 'account' && (
          <AccountAndDiagView
            authUser={authUser}
            tenant={data.tenants[0] || null}
            simulatorEnabled={Boolean(data.simulatorEnabled)}
            commandLogs={data.commandLogs}
            unregisteredDevices={data.unregisteredDevices || []}
            livePackets={livePackets}
            onJumpTab={setActiveTab}
            isOfflineDemo={isOfflineDemo}
            onReconnectServer={handleReconnect}
            onLogout={authUser ? handleLogout : undefined}
            onOnboardDevice={async (imei, regNumber, simNumber, protocol) => {
              if (guardOffline()) return;
              const v = await apiFetch<Vehicle>(`/api/gps/onboard/${encodeURIComponent(imei)}`, {
                method: 'POST',
                body: JSON.stringify({ regNumber, simNumber, isAis140: protocol === 'AIS140' }),
              });
              setData((prev) => {
                if (!prev) return prev;
                const nextVehicles = prev.vehicles.some((x) => x.id === v.id)
                  ? prev.vehicles
                  : [v, ...prev.vehicles];
                return {
                  ...prev,
                  vehicles: nextVehicles,
                  tenants: recomputeTenantVehicleCounts(prev.tenants, nextVehicles),
                  unregisteredDevices: (prev.unregisteredDevices || []).filter((d) => d.imei !== imei),
                };
              });
              showToast(`Onboarded ${v.regNumber} (${v.imei})`);
            }}
          />
        )}
      </main>

      {quickSheetVehicle && (
        <QuickActionSheetModal
          vehicle={quickSheetVehicle}
          onClose={() => setQuickSheetVehicle(null)}
          onAction={handleQuickAction}
        />
      )}

      {safeParkingVehicle && (
        <SafeParkingModal
          vehicle={safeParkingVehicle}
          onClose={() => setSafeParkingVehicle(null)}
          onSave={async (payload) => {
            const spRes = await apiFetch<{ vehicle: Vehicle }>(`/api/vehicles/${safeParkingVehicle.id}/safe-parking`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            setData((prev) =>
              prev ? { ...prev, vehicles: prev.vehicles.map((x) => (x.id === spRes.vehicle.id ? spRes.vehicle : x)) } : prev
            );
            showToast(
              `Safe Parking ${spRes.vehicle.safeParking.enabled ? 'ARMED ON' : 'OFF'}${
                spRes.vehicle.safeParking.scheduleEnabled
                  ? ` (Schedule ${spRes.vehicle.safeParking.start}–${spRes.vehicle.safeParking.end} IST)`
                  : ''
              } for ${spRes.vehicle.regNumber}`
            );
          }}
        />
      )}

      {editVehicle && (
        <EditVehicleModal
          vehicle={editVehicle}
          onClose={() => setEditVehicle(null)}
          onSave={async (id, patch) => {
            const updated = await apiFetch<Vehicle>(`/api/vehicles/${id}`, {
              method: 'PATCH',
              body: JSON.stringify(patch),
            });
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    vehicles: prev.vehicles.map((v) => (v.id === id ? updated : v)),
                    documents: prev.documents.map((d) => (d.vehicleId === id ? { ...d, regNumber: updated.regNumber } : d)),
                    expenses: (prev.expenses || []).map((e) => (e.vehicleId === id ? { ...e, regNumber: updated.regNumber } : e)),
                  }
                : prev
            );
            showToast(`Updated ${updated.regNumber}`);
          }}
          onDelete={async (id) => {
            await apiFetch(`/api/vehicles/${id}`, { method: 'DELETE' });
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    vehicles: prev.vehicles.filter((v) => v.id !== id),
                    documents: prev.documents.filter((d) => d.vehicleId !== id),
                    drivers: prev.drivers.map((d) => (d.assignedVehicleId === id ? { ...d, assignedVehicleId: undefined } : d)),
                  }
                : prev
            );
            setSelectedVehicleId((cur) => (cur === id ? null : cur));
            setPlaybackVehicle((cur) => (cur?.id === id ? null : cur));
            showToast('Vehicle deleted');
          }}
        />
      )}

      {immobilizeVehicle && (
        <ImmobilizerModal
          vehicle={immobilizeVehicle}
          onClose={() => setImmobilizeVehicle(null)}
          onConfirm={async (action, otp) => {
            const res = await apiFetch<{ vehicle: Vehicle; log: BootstrapPayload['commandLogs'][0] }>(
              `/api/vehicles/${immobilizeVehicle.id}/immobilize`,
              { method: 'POST', body: JSON.stringify({ action, otp }) }
            );
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    vehicles: prev.vehicles.map((v) => (v.id === res.vehicle.id ? res.vehicle : v)),
                    commandLogs: [res.log, ...prev.commandLogs],
                  }
                : prev
            );
            showToast(res.log.detail);
          }}
        />
      )}

      {shareVehicle && (
        <ShareLinkModal
          vehicle={shareVehicle}
          onClose={() => setShareVehicle(null)}
          onCreate={(hours) =>
            apiFetch<{ url: string; expiresAt: string }>(`/api/vehicles/${shareVehicle.id}/share-link`, {
              method: 'POST',
              body: JSON.stringify({ hours }),
            })
          }
        />
      )}

      {showAddVehicle && (
        <AddVehicleModal
          tenants={data.tenants}
          unregisteredDevices={data.unregisteredDevices || []}
          canCreateTenant={Boolean(
            authUser?.authorities?.some((a) =>
              a === 'ALL_AUTHORITIES' || a === 'COIN_BANKING_AUTHORITY' || a === 'SUPPORT_BILLING_AUTHORITY'
            )
          )}
          onClose={() => setShowAddVehicle(false)}
          showToast={showToast}
          onDeviceRegistered={(imei) => {
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    unregisteredDevices: (prev.unregisteredDevices || []).filter((d) => d.imei !== imei),
                  }
                : prev
            );
          }}
          onVehicleCreated={(v) => {
            setData((prev) => {
              if (!prev || prev.vehicles.some((x) => x.id === v.id)) return prev;
              const nextVehicles = [v, ...prev.vehicles];
              return {
                ...prev,
                vehicles: nextVehicles,
                tenants: recomputeTenantVehicleCounts(prev.tenants, nextVehicles),
                unregisteredDevices: (prev.unregisteredDevices || []).filter((d) => d.imei !== v.imei),
              };
            });
          }}
          onTenantCreated={({ tenant: t, user: u, roles: nextRoles }) => {
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    tenants: prev.tenants.some((x) => x.id === t.id) ? prev.tenants : [...prev.tenants, t],
                    users:
                      u && !(prev.users || []).some((x) => x.id === u.id)
                        ? [...(prev.users || []), u]
                        : prev.users,
                    roles: nextRoles || prev.roles,
                  }
                : prev
            );
          }}
        />
      )}

      {showSearch && (
        <CommandPalette
          vehicles={data.vehicles}
          geofences={data.geofences}
          reportCatalog={data.reportCatalog}
          onClose={() => setShowSearch(false)}
          onJumpVehicle={handleOpenVehicleLive}
          onJumpTab={setActiveTab}
          onJumpReport={(key) => {
            setPendingReportKey(key);
            setActiveTab('reports');
          }}
        />
      )}

      {activeAnnouncement && (
        <AnnouncementModal ann={activeAnnouncement} onClose={() => setActiveAnnouncement(null)} />
      )}

      {toast && (
        <div className="no-print fixed bottom-20 left-1/2 z-[1200] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#212121] px-4 py-2.5 text-xs font-bold text-white shadow-2xl md:bottom-5">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
