'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  Download,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { AlertItem, AlertPreferences, AlertRule, LangKey } from '@/lib/types';
import { DICT } from '@/lib/i18n';
import { formatAgo, formatInr } from '@/lib/format';
import { exportTextFile } from '@/lib/nativeBridge';

interface AlertsViewProps {
  alerts: AlertItem[];
  rules: AlertRule[];
  alertPreferences?: AlertPreferences;
  eventTypes: string[];
  templateTokens: string[];
  alertWalletInr: number;
  lang: LangKey;
  onAck: (id: string, status: 'SEEN' | 'RESOLVED') => Promise<void>;
  onBulkAck?: (status: 'SEEN' | 'RESOLVED', category: 'STANDARD' | 'AI' | 'ALL') => Promise<void>;
  onRefresh?: () => Promise<void>;
  onCreateRule: (rule: Partial<AlertRule>) => Promise<void>;
  onUpdateRule?: (id: string, rule: Partial<AlertRule>) => Promise<void>;
  onToggleRule?: (id: string, enabled: boolean) => Promise<void>;
  onDeleteRule?: (id: string) => Promise<void>;
  onSavePreferences?: (prefs: Partial<AlertPreferences>) => Promise<void>;
  onRechargeWallet: (amount: number) => Promise<void>;
  onCallVehicleDriver: (regNumber: string) => void;
  onViewVehicle: (vehicleId: string) => void;
}

type AlertFilterKey = 'ALL' | 'NEW' | 'CRITICAL' | 'WARN' | 'RESOLVED';

const EMPTY_CHANNELS = { push: true, sound: true, whatsapp: true, sms: false, email: false, telegram: false };

export default function AlertsView({
  alerts,
  rules,
  alertPreferences,
  eventTypes,
  templateTokens,
  alertWalletInr,
  lang,
  onAck,
  onBulkAck,
  onRefresh,
  onCreateRule,
  onUpdateRule,
  onToggleRule,
  onDeleteRule,
  onSavePreferences,
  onRechargeWallet,
  onCallVehicleDriver,
  onViewVehicle,
}: AlertsViewProps) {
  const t = DICT[lang];
  const [subTab, setSubTab] = useState<'STANDARD' | 'AI' | 'RULES' | 'SETTINGS'>('STANDARD');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AlertFilterKey>('ALL');
  const [refreshing, setRefreshing] = useState(false);

  const [showRecharge, setShowRecharge] = useState(false);
  const [recharging, setRecharging] = useState(false);

  const [ruleError, setRuleError] = useState('');
  const [ruleSuccess, setRuleSuccess] = useState('');
  const [ruleSaving, setRuleSaving] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);

  const [savedNotice, setSavedNotice] = useState(false);
  const [prefsError, setPrefsError] = useState('');
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsDirty, setPrefsDirty] = useState(false);
  const [actionError, setActionError] = useState('');
  const prefsSaveSeqRef = useRef(0);
  const inFlightPrefsRef = useRef(0);

  const defaultCooldown = alertPreferences?.defaultCooldownSec ?? 180;
  const getThresholdMeta = (eventType: string): { unit: string; defaultVal: number; op: AlertRule['conditionOp'] } => {
    const t = eventType.toLowerCase();
    if (t.includes('overspeed') || t.includes('speed')) return { unit: 'km/h', defaultVal: 80, op: 'GT' };
    if (t.includes('temp')) return { unit: '°C', defaultVal: 8, op: 'GT' };
    if (t.includes('fuel')) return { unit: 'L', defaultVal: 5, op: 'GT' };
    if (t.includes('idle') || t.includes('stoppage') || t.includes('unreachable')) return { unit: 'min', defaultVal: 15, op: 'GT' };
    if (t.includes('battery') || t.includes('voltage') || t.includes('power')) return { unit: 'V', defaultVal: 9, op: 'LT' };
    if (t.includes('distance') || t.includes('drive')) return { unit: 'km', defaultVal: 300, op: 'GT' };
    return { unit: 'flag', defaultVal: 1, op: 'EQ' };
  };
  const blankRule = () => ({
    name: '',
    eventType: eventTypes[0] || 'Overspeed',
    conditionOp: 'GT' as AlertRule['conditionOp'],
    thresholdValue: 80,
    thresholdMax: 120,
    geofenceFilter: 'ANY' as AlertRule['geofenceFilter'],
    tripFilter: 'ANY' as AlertRule['tripFilter'],
    cooldownSeconds: defaultCooldown,
    messageTemplate: '{VehicleNumber} ({Status}): {Speed} km/h near {Address} at {Time}',
    channels: { ...EMPTY_CHANNELS },
  });
  const [newRule, setNewRule] = useState(blankRule);

  const [prefs, setPrefs] = useState<AlertPreferences>({
    pushEnabled: alertPreferences?.pushEnabled ?? true,
    soundEnabled: alertPreferences?.soundEnabled ?? true,
    soundVolumePct: alertPreferences?.soundVolumePct ?? 80,
    whatsappEnabled: alertPreferences?.whatsappEnabled ?? true,
    smsEnabled: alertPreferences?.smsEnabled ?? false,
    emailEnabled: alertPreferences?.emailEnabled ?? true,
    quietHoursEnabled: alertPreferences?.quietHoursEnabled ?? false,
    quietStart: alertPreferences?.quietStart ?? '23:00',
    quietEnd: alertPreferences?.quietEnd ?? '06:00',
    defaultCooldownSec: alertPreferences?.defaultCooldownSec ?? 180,
    digestEmail: alertPreferences?.digestEmail ?? 'ops@vandetrack.com',
  });

  // Sync from server ONLY when user is NOT mid-edit AND no save request is in flight!
  useEffect(() => {
    if (!alertPreferences || prefsDirty || inFlightPrefsRef.current > 0) return;
    setPrefs(alertPreferences);
  }, [alertPreferences, prefsDirty]);

  // Keep blank Rule Builder cooldown synced with saved defaultCooldownSec
  useEffect(() => {
    if (editingRuleId) return;
    setNewRule((prev) =>
      prev.name.trim() ? prev : { ...prev, cooldownSeconds: alertPreferences?.defaultCooldownSec ?? 180 }
    );
  }, [alertPreferences?.defaultCooldownSec, editingRuleId]);

  const standardAlerts = useMemo(() => alerts.filter((a) => a.category === 'STANDARD'), [alerts]);
  const aiAlerts = useMemo(() => alerts.filter((a) => a.category === 'AI'), [alerts]);
  const standardUnread = useMemo(() => standardAlerts.filter((a) => a.ackStatus === 'NEW').length, [standardAlerts]);
  const aiUnread = useMemo(() => aiAlerts.filter((a) => a.ackStatus === 'NEW').length, [aiAlerts]);

  const filteredAlerts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = subTab === 'AI' ? aiAlerts : standardAlerts;
    return base
      .filter((a) => {
        if (statusFilter === 'NEW') return a.ackStatus === 'NEW';
        if (statusFilter === 'RESOLVED') return a.ackStatus === 'RESOLVED';
        if (statusFilter === 'CRITICAL') return a.severity === 'CRITICAL';
        if (statusFilter === 'WARN') return a.severity === 'WARN';
        return true;
      })
      .filter(
        (a) =>
          !q ||
          a.title.toLowerCase().includes(q) ||
          a.regNumber.toLowerCase().includes(q) ||
          a.subtitle.toLowerCase().includes(q) ||
          a.type.toLowerCase().includes(q)
      );
  }, [aiAlerts, standardAlerts, subTab, statusFilter, query]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleError('');
    setRuleSuccess('');
    if (!newRule.name.trim()) {
      setRuleError('Rule name is required.');
      return;
    }
    if (newRule.conditionOp === 'RANGE' && newRule.thresholdMax < newRule.thresholdValue) {
      setRuleError('Max threshold must be greater than or equal to min threshold.');
      return;
    }
    setRuleSaving(true);
    try {
      const payload = {
        ...newRule,
        name: newRule.name.trim(),
        thresholdMax: newRule.conditionOp === 'RANGE' ? newRule.thresholdMax : undefined,
      };
      if (editingRuleId && onUpdateRule) {
        await onUpdateRule(editingRuleId, payload);
        setRuleSuccess(`Updated rule "${payload.name}" and saved permanently.`);
      } else {
        await onCreateRule(payload);
        setRuleSuccess(`Created rule "${payload.name}" and saved permanently.`);
      }
      setEditingRuleId(null);
      setNewRule(blankRule());
      setTimeout(() => setRuleSuccess(''), 3000);
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Failed to save alert rule.');
    } finally {
      setRuleSaving(false);
    }
  };

  const startEditRule = (r: AlertRule) => {
    setEditingRuleId(r.id);
    setRuleError('');
    setRuleSuccess('');
    setNewRule({
      name: r.name,
      eventType: r.eventType,
      conditionOp: r.conditionOp,
      thresholdValue: r.thresholdValue,
      thresholdMax: r.thresholdMax ?? r.thresholdValue + 20,
      geofenceFilter: r.geofenceFilter,
      tripFilter: r.tripFilter,
      cooldownSeconds: r.cooldownSeconds,
      messageTemplate: r.messageTemplate,
      channels: {
        push: Boolean(r.channels?.push),
        sound: Boolean(r.channels?.sound),
        whatsapp: Boolean(r.channels?.whatsapp),
        sms: Boolean(r.channels?.sms),
        email: Boolean(r.channels?.email),
        telegram: Boolean(r.channels?.telegram),
      },
    });
  };

  // Auto-save full preference snapshot safely (sequence-guarded so rapid toggles never revert each other!)
  const handleTogglePref = async (key: keyof AlertPreferences, value: boolean) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    setPrefsError('');
    setSavedNotice(false);
    if (!onSavePreferences) return;
    const seq = ++prefsSaveSeqRef.current;
    inFlightPrefsRef.current += 1;
    setPrefsSaving(true);
    try {
      await onSavePreferences(next);
      if (seq === prefsSaveSeqRef.current) {
        setPrefsDirty(false);
        setSavedNotice(true);
        setTimeout(() => setSavedNotice(false), 1800);
      }
    } catch (err) {
      if (seq === prefsSaveSeqRef.current) {
        setPrefsDirty(true);
        setPrefsError(err instanceof Error ? err.message : 'Failed to save preference.');
      }
    } finally {
      inFlightPrefsRef.current = Math.max(0, inFlightPrefsRef.current - 1);
      if (inFlightPrefsRef.current === 0) setPrefsSaving(false);
    }
  };

  const handleExportCsv = async () => {
    const sanitize = (raw: string | number) => {
      const s = String(raw ?? '');
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) return `'${s}`;
      return s;
    };
    const esc = (v: string | number) => `"${sanitize(v).replace(/"/g, '""')}"`;
    const cols = ['Vehicle', 'Type', 'Category', 'Severity', 'Title', 'Details', 'Channels', 'Status', 'Created At'];
    const rows = filteredAlerts.map((a) => [
      a.regNumber, a.type, a.category, a.severity, a.title, a.subtitle,
      a.channels.join('|'), a.ackStatus, a.createdAt,
    ]);
    const csv = [cols.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
    await exportTextFile(`vandetrack-alerts-${subTab.toLowerCase()}.csv`, csv);
  };

  const handleRefreshClick = async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    setActionError('');
    try {
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to refresh alerts.');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 pb-24 pt-4 sm:px-5 md:pb-12">
      {/* VandeTrack Alert Sub-Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-vt-green px-4 py-3 text-white shadow-md">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5" />
          <div>
            <h1 className="font-display text-base font-bold">Alerts &amp; AI Events</h1>
            <p className="text-[11px] opacity-85">
              {standardUnread + aiUnread} unread · {eventTypes.length} event types · {templateTokens.length} dynamic tokens
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefreshClick()}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              title="Refresh alerts from server"
              aria-label="Refresh alerts"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab(subTab === 'SETTINGS' ? 'STANDARD' : 'SETTINGS')}
            className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25"
          >
            <Settings2 className="h-3.5 w-3.5" /> Settings
          </button>
        </div>
      </div>

      {/* Inline SMS/WhatsApp Wallet Recharge Banner */}
      <div className="rounded-2xl border border-vt-orange/30 bg-vt-orangeSoft px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 shrink-0 text-vt-orange" />
            <div>
              <p className="text-xs font-bold text-[#9a4600] dark:text-[#ffb066]">{t.walletBanner}</p>
              <p className="text-[11px] text-vt-muted">SMS &amp; WhatsApp debit automatically when live keys are configured.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRecharge((s) => !s)}
            className="shrink-0 rounded-full bg-vt-orange px-3.5 py-1.5 font-display text-xs font-bold text-white hover:bg-vt-orange2"
          >
            {formatInr(alertWalletInr)} · Recharge
          </button>
        </div>
        {showRecharge && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-vt-orange/20 pt-2.5">
            <span className="text-[11px] font-semibold text-vt-muted">Select top-up (Admin / Razorpay):</span>
            {[500, 1000, 2500].map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={recharging}
                onClick={async () => {
                  setRecharging(true);
                  setActionError('');
                  try {
                    await onRechargeWallet(amt);
                    setShowRecharge(false);
                  } catch (err) {
                    setActionError(err instanceof Error ? err.message : 'Recharge failed.');
                  } finally {
                    setRecharging(false);
                  }
                }}
                className="rounded-full border border-vt-orange/40 bg-vt-card px-3 py-1 text-[11px] font-bold text-vt-ink hover:bg-vt-orange hover:text-white disabled:opacity-60"
              >
                + ₹{amt}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowRecharge(false)}
              className="ml-auto text-[11px] font-semibold text-vt-muted hover:text-vt-ink"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {actionError && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {actionError}
        </div>
      )}

      {/* Tabs */}
      <div className="no-scrollbar flex gap-2 overflow-x-auto border-b border-vt-line">
        {[
          { key: 'STANDARD', label: 'Alerts', count: standardUnread, total: standardAlerts.length },
          { key: 'AI', label: 'AI Alerts', count: aiUnread, total: aiAlerts.length, icon: Bot },
          { key: 'RULES', label: 'Rule Builder', count: rules.length },
          { key: 'SETTINGS', label: 'Alert Settings', dot: prefsDirty },
        ].map((tb) => {
          const active = subTab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => setSubTab(tb.key as typeof subTab)}
              className={`relative flex shrink-0 items-center gap-1.5 px-3 pb-2.5 pt-1 text-xs font-bold transition ${
                active ? 'text-vt-green' : 'text-vt-muted hover:text-vt-ink'
              }`}
            >
              {tb.icon && <tb.icon className="h-3.5 w-3.5" />}
              {tb.label}
              {tb.dot && <span className="h-2 w-2 rounded-full bg-vt-orange" title="Unsaved changes" />}
              {tb.count != null && (
                <span
                  title={tb.total != null ? `${tb.count} unread of ${tb.total}` : `${tb.count} rules`}
                  className={`rounded-full border px-1.5 py-0.5 text-[10px] ${
                    tb.total != null && tb.count > 0
                      ? 'border-red-300 bg-red-50 font-bold text-red-600 dark:bg-red-950/40 dark:text-red-300'
                      : 'border-vt-line bg-vt-surface2 text-vt-muted'
                  }`}
                >
                  {tb.count}
                </span>
              )}
              {active && <span className="absolute bottom-0 left-1 right-1 h-[3px] rounded-t-full bg-vt-green" />}
            </button>
          );
        })}
      </div>

      {/* ALERTS & AI ALERTS LIST */}
      {(subTab === 'STANDARD' || subTab === 'AI') && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="vt-pill-input flex flex-1 items-center gap-2 px-4 py-2">
              <Search className="h-4 w-4 text-vt-muted" />
              <input
                id="vt-alerts-search"
                aria-label="Search alerts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by alert title, type, or vehicle..."
                className="w-full bg-transparent text-xs text-vt-ink focus:outline-none"
              />
            </div>
            <div className="flex shrink-0 flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex items-center gap-1 rounded-full border border-vt-line bg-vt-card px-3 py-1.5 text-[11px] font-bold text-vt-ink hover:border-vt-green"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
              {onBulkAck && (subTab === 'AI' ? aiUnread : standardUnread) > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    setActionError('');
                    try {
                      await onBulkAck('RESOLVED', subTab);
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : 'Bulk resolve failed.');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[#212121] px-3 py-1.5 text-[11px] font-bold text-white hover:opacity-90"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Resolve All Unread
                </button>
              )}
            </div>
          </div>

          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {(['ALL', 'NEW', 'CRITICAL', 'WARN', 'RESOLVED'] as AlertFilterKey[]).map((fk) => (
              <button
                key={fk}
                type="button"
                onClick={() => setStatusFilter(fk)}
                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                  statusFilter === fk
                    ? 'bg-vt-green text-white'
                    : 'border border-vt-line bg-vt-card text-vt-muted hover:text-vt-ink'
                }`}
              >
                {fk === 'ALL' ? 'All' : fk === 'NEW' ? 'Unread' : fk === 'CRITICAL' ? 'Critical' : fk === 'WARN' ? 'Warning' : 'Resolved'}
              </button>
            ))}
            <span className="ml-auto self-center text-[11px] font-semibold text-vt-muted">
              {filteredAlerts.length} shown
            </span>
          </div>

          <div className="space-y-2.5">
            {filteredAlerts.length === 0 ? (
              <div className="vt-card p-8 text-center text-xs text-vt-muted">No alerts match the current filter.</div>
            ) : (
              filteredAlerts.map((alt) => (
                <div key={alt.id} className="vt-card flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-xs font-extrabold text-white shadow-sm"
                      style={{ backgroundColor: alt.badgeColor }}
                    >
                      {alt.badge}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-vt-ink">{alt.title}</span>
                        <span className="rounded-full border border-vt-line bg-vt-surface2 px-2 py-0.5 text-[10px] font-bold text-vt-muted">
                          {alt.regNumber}
                        </span>
                        {alt.ackStatus === 'NEW' && (
                          <span className="rounded-full bg-red-600/15 px-1.5 py-0.5 text-[9px] font-bold text-red-600">NEW</span>
                        )}
                        {alt.ackStatus === 'SEEN' && (
                          <span className="rounded-full bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-bold text-blue-600 dark:text-blue-300">SEEN</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-vt-muted">{alt.subtitle}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {alt.channels.map((c) => (
                          <span key={c} className="rounded bg-vt-greenSoft px-1.5 py-0.5 text-[9px] font-bold text-vt-green">
                            {c}
                          </span>
                        ))}
                        <span className="text-[11px] font-semibold text-[#1976d2] dark:text-blue-400">
                          · {formatAgo(alt.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-[52px] sm:pl-0">
                    <button
                      type="button"
                      onClick={() => onViewVehicle(alt.vehicleId)}
                      className="rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[11px] font-bold text-vt-ink hover:border-vt-green"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => onCallVehicleDriver(alt.regNumber)}
                      className="inline-flex items-center gap-1 rounded-full bg-vt-greenSoft px-2.5 py-1 text-[11px] font-bold text-vt-green hover:opacity-90"
                    >
                      <Phone className="h-3 w-3" /> Call
                    </button>
                    {alt.ackStatus === 'NEW' && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          void onAck(alt.id, 'SEEN').catch((e) => setActionError(e instanceof Error ? e.message : 'Update failed'));
                        }}
                        className="rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 text-[11px] font-bold text-vt-muted hover:text-vt-ink"
                      >
                        Seen
                      </button>
                    )}
                    {alt.ackStatus !== 'RESOLVED' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          void onAck(alt.id, 'RESOLVED').catch((e) => setActionError(e instanceof Error ? e.message : 'Update failed'));
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-[#212121] px-2.5 py-1 text-[11px] font-bold text-white"
                      >
                        <Check className="h-3 w-3" /> Resolve
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-vt-green">
                        <CheckCheck className="h-3.5 w-3.5" /> Done
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* RULE BUILDER */}
      {subTab === 'RULES' && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <form noValidate onSubmit={handleSaveRule} className="vt-card space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-vt-ink">
                {editingRuleId ? <Pencil className="h-4 w-4 text-vt-green" /> : <Plus className="h-4 w-4 text-vt-orange" />}
                {editingRuleId ? 'Edit Smart Alert Rule' : 'Create Smart Alert Rule'}
              </h3>
              {editingRuleId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingRuleId(null);
                    setNewRule(blankRule());
                    setRuleError('');
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-vt-line px-2.5 py-0.5 text-[10px] font-bold text-vt-muted hover:text-vt-ink"
                >
                  <X className="h-3 w-3" /> Cancel Edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="vt-rule-name" className="mb-1 block text-[11px] font-bold text-vt-muted">Rule Name *</label>
              <input
                id="vt-rule-name"
                required
                value={newRule.name}
                onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
                placeholder="e.g., Night Highway Overspeed"
                className="vt-pill-input w-full px-3.5 py-2 text-xs text-vt-ink"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="vt-rule-type" className="mb-1 block text-[11px] font-bold text-vt-muted">Event Type</label>
                <div className="relative">
                  <select
                    id="vt-rule-type"
                    value={newRule.eventType}
                    onChange={(e) => {
                      const ev = e.target.value;
                      const meta = getThresholdMeta(ev);
                      setNewRule({
                        ...newRule,
                        eventType: ev,
                        ...(editingRuleId ? {} : { conditionOp: meta.op, thresholdValue: meta.defaultVal }),
                      });
                    }}
                    className="vt-pill-input w-full cursor-pointer appearance-none py-2 pl-3 pr-8 text-xs text-vt-ink"
                  >
                    {eventTypes.map((ev) => (
                      <option key={ev} value={ev}>{ev}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>

              <div className={`grid gap-1.5 ${newRule.conditionOp === 'RANGE' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <div>
                  <label htmlFor="vt-rule-op" className="mb-1 block text-[11px] font-bold text-vt-muted">Condition</label>
                  <div className="relative">
                    <select
                      id="vt-rule-op"
                      value={newRule.conditionOp}
                      onChange={(e) => setNewRule({ ...newRule, conditionOp: e.target.value as AlertRule['conditionOp'] })}
                      className="vt-pill-input w-full cursor-pointer appearance-none py-2 pl-2.5 pr-6 text-xs text-vt-ink"
                    >
                      {['GT', 'LT', 'GTE', 'LTE', 'EQ', 'RANGE'].map((op) => (
                        <option key={op} value={op}>{op}</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                  </div>
                </div>
                <div>
                  <label htmlFor="vt-rule-threshold" className="mb-1 block text-[11px] font-bold text-vt-muted">
                    {newRule.conditionOp === 'RANGE' ? 'Min' : 'Threshold'} ({getThresholdMeta(newRule.eventType).unit})
                  </label>
                  <input
                    id="vt-rule-threshold"
                    type="number"
                    value={newRule.thresholdValue}
                    onChange={(e) => setNewRule({ ...newRule, thresholdValue: Number(e.target.value) })}
                    className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                  />
                </div>
                {newRule.conditionOp === 'RANGE' && (
                  <div>
                    <label htmlFor="vt-rule-max" className="mb-1 block text-[11px] font-bold text-vt-muted">Max</label>
                    <input
                      id="vt-rule-max"
                      type="number"
                      value={newRule.thresholdMax}
                      onChange={(e) => setNewRule({ ...newRule, thresholdMax: Number(e.target.value) })}
                      className="vt-pill-input w-full px-3 py-2 text-xs text-vt-ink"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="vt-rule-gf" className="mb-1 block text-[11px] font-bold text-vt-muted">Zone Filter</label>
                <div className="relative">
                  <select
                    id="vt-rule-gf"
                    value={newRule.geofenceFilter}
                    onChange={(e) => setNewRule({ ...newRule, geofenceFilter: e.target.value as AlertRule['geofenceFilter'] })}
                    className="vt-pill-input w-full cursor-pointer appearance-none py-1.5 pl-2.5 pr-6 text-[11px] text-vt-ink"
                  >
                    <option value="ANY">Any Zone</option>
                    <option value="INSIDE_ANY">Inside Fence</option>
                    <option value="OUTSIDE_ANY">Outside Fence</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>
              <div>
                <label htmlFor="vt-rule-trip" className="mb-1 block text-[11px] font-bold text-vt-muted">Trip Filter</label>
                <div className="relative">
                  <select
                    id="vt-rule-trip"
                    value={newRule.tripFilter}
                    onChange={(e) => setNewRule({ ...newRule, tripFilter: e.target.value as AlertRule['tripFilter'] })}
                    className="vt-pill-input w-full cursor-pointer appearance-none py-1.5 pl-2.5 pr-6 text-[11px] text-vt-ink"
                  >
                    <option value="ANY">Any Trip</option>
                    <option value="ON_TRIP">On Trip</option>
                    <option value="OFF_TRIP">Off Trip</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-vt-muted" />
                </div>
              </div>
              <div>
                <label htmlFor="vt-rule-cd" className="mb-1 block text-[11px] font-bold text-vt-muted">Cooldown (sec)</label>
                <input
                  id="vt-rule-cd"
                  type="number"
                  min={10}
                  max={86400}
                  value={newRule.cooldownSeconds}
                  onChange={(e) => setNewRule({ ...newRule, cooldownSeconds: Number(e.target.value) })}
                  className="vt-pill-input w-full px-2.5 py-1.5 text-[11px] text-vt-ink"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-bold uppercase text-vt-muted">Notification Channels</div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {(['push', 'sound', 'whatsapp', 'sms', 'email', 'telegram'] as const).map((ch) => (
                  <label key={ch} className="flex cursor-pointer items-center gap-1 rounded-full border border-vt-line bg-vt-surface2 px-2.5 py-1 font-bold uppercase text-vt-ink">
                    <input
                      type="checkbox"
                      checked={newRule.channels[ch]}
                      onChange={(e) => setNewRule({ ...newRule, channels: { ...newRule.channels, [ch]: e.target.checked } })}
                      className="accent-[#0e7a3d]"
                    />
                    {ch}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-bold uppercase text-vt-muted">Click token to insert ({templateTokens.length} dynamic tokens)</div>
              <div className="flex flex-wrap gap-1">
                {templateTokens.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => setNewRule({ ...newRule, messageTemplate: `${newRule.messageTemplate} ${tok}` })}
                    className="rounded bg-vt-greenSoft px-1.5 py-0.5 font-mono text-[10px] font-bold text-vt-green hover:opacity-80"
                  >
                    {tok}
                  </button>
                ))}
              </div>
              <textarea
                aria-label="Alert Message Template"
                rows={2}
                value={newRule.messageTemplate}
                onChange={(e) => setNewRule({ ...newRule, messageTemplate: e.target.value })}
                className="mt-2 w-full rounded-xl border border-vt-line bg-vt-surface2 p-2.5 text-xs text-vt-ink focus:border-vt-green focus:outline-none"
              />
            </div>

            {ruleError && <p role="alert" className="text-xs font-semibold text-red-600">{ruleError}</p>}
            {ruleSuccess && <p className="text-xs font-semibold text-vt-green">{ruleSuccess}</p>}

            <button
              type="submit"
              disabled={ruleSaving}
              className="w-full rounded-full bg-vt-green py-2.5 text-xs font-bold text-white shadow-sm hover:bg-vt-green2 disabled:opacity-60"
            >
              {ruleSaving ? 'Saving...' : editingRuleId ? 'Update Alert Rule' : 'Save Alert Rule'}
            </button>
          </form>

          <div className="space-y-2.5">
            {rules.length === 0 ? (
              <div className="vt-card p-8 text-center text-xs text-vt-muted">No alert rules configured yet.</div>
            ) : (
              rules.map((r) => (
                <div
                  key={r.id}
                  className={`vt-card p-3.5 transition ${r.enabled ? '' : 'opacity-65'} ${
                    editingRuleId === r.id ? 'border-vt-green ring-2 ring-vt-greenSoft' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-vt-ink">{r.name}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-vt-greenSoft px-2 py-0.5 text-[10px] font-bold text-vt-green">
                        {r.eventType} {r.conditionOp} {r.thresholdValue}
                        {r.conditionOp === 'RANGE' && r.thresholdMax != null ? `–${r.thresholdMax}` : ''}
                      </span>
                      {onToggleRule && (
                        <button
                          type="button"
                          onClick={() =>
                            void onToggleRule(r.id, !r.enabled).catch((e) =>
                              setRuleError(e instanceof Error ? e.message : 'Toggle failed')
                            )
                          }
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            r.enabled ? 'bg-vt-green text-white' : 'border border-vt-line bg-vt-surface2 text-vt-muted'
                          }`}
                        >
                          {r.enabled ? 'ON' : 'OFF'}
                        </button>
                      )}
                      {onUpdateRule && (
                        <button
                          type="button"
                          onClick={() => startEditRule(r)}
                          className="rounded-full p-1 text-vt-muted hover:bg-vt-surface2 hover:text-vt-ink"
                          title={`Edit rule ${r.name}`}
                          aria-label={`Edit rule ${r.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {onDeleteRule &&
                        (confirmDeleteRuleId === r.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                void onDeleteRule(r.id)
                                  .then(() => {
                                    setConfirmDeleteRuleId(null);
                                    if (editingRuleId === r.id) {
                                      setEditingRuleId(null);
                                      setNewRule(blankRule());
                                    }
                                  })
                                  .catch((e) => setRuleError(e instanceof Error ? e.message : 'Delete failed'))
                              }
                              className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRuleId(null)}
                              className="rounded-full border border-vt-line px-2 py-0.5 text-[10px] font-bold text-vt-muted"
                            >
                              No
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRuleId(r.id)}
                            className="rounded-full p-1 text-vt-muted hover:text-red-600"
                            title={`Delete rule ${r.name}`}
                            aria-label={`Delete rule ${r.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-vt-muted">{r.messageTemplate}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {Object.entries(r.channels)
                      .filter(([, v]) => v)
                      .map(([k]) => (
                        <span
                          key={k}
                          className="rounded bg-vt-orangeSoft px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#9a4600] dark:text-[#ffb066]"
                        >
                          {k}
                        </span>
                      ))}
                    {r.geofenceFilter !== 'ANY' && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                        {r.geofenceFilter}
                      </span>
                    )}
                    {r.tripFilter !== 'ANY' && (
                      <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[9px] font-bold text-purple-700 dark:bg-purple-950/40 dark:text-purple-300">
                        {r.tripFilter}
                      </span>
                    )}
                    <span className="ml-auto text-[10px] text-vt-muted">Cooldown: {r.cooldownSeconds}s</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ALERT SETTINGS (auto-saves toggles immediately + persists numeric/text edits cleanly!) */}
      {subTab === 'SETTINGS' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1 text-[11px]">
            <span className="text-vt-muted">Toggles save immediately to the server.</span>
            {prefsSaving && <span className="font-bold text-vt-orange">Saving...</span>}
            {!prefsSaving && savedNotice && <span className="font-bold text-vt-green">✓ Saved to server</span>}
            {!prefsSaving && prefsDirty && !savedNotice && (
              <span className="font-bold text-vt-orange">Unsaved changes — click Save below</span>
            )}
          </div>

          <div className="vt-card divide-y divide-vt-line">
            {[
              { key: 'pushEnabled', title: 'Push Notifications', sub: 'Real-time browser & Android APK alerts' },
              { key: 'soundEnabled', title: 'Alert Siren Sound', sub: 'Play chime/siren for new alerts (respects Quiet Hours)' },
              { key: 'whatsappEnabled', title: 'WhatsApp Alerts', sub: 'Deducts from alert wallet when live keys are set' },
              { key: 'smsEnabled', title: 'SMS Fallback Alerts', sub: 'Send DLT SMS when critical events trigger' },
              { key: 'emailEnabled', title: 'Email Daily Reports', sub: 'Automated morning distance & idle summary' },
              { key: 'quietHoursEnabled', title: 'Quiet Hours (Mute Siren)', sub: `Silence sounds from ${prefs.quietStart} to ${prefs.quietEnd}` },
            ].map((row) => (
              <label key={row.key} className="flex cursor-pointer items-center justify-between gap-3 p-4 hover:bg-vt-surface2">
                <div>
                  <div className="text-sm font-bold text-vt-ink">{row.title}</div>
                  <div className="text-xs text-vt-muted">{row.sub}</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(prefs[row.key as keyof AlertPreferences])}
                  onChange={(e) => void handleTogglePref(row.key as keyof AlertPreferences, e.target.checked)}
                  className="h-5 w-5 accent-[#0e7a3d]"
                />
              </label>
            ))}

            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
              <label className="text-xs font-bold text-vt-muted">
                Siren Volume ({prefs.soundVolumePct}%)
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={prefs.soundVolumePct}
                  onChange={(e) => {
                    setPrefs({ ...prefs, soundVolumePct: Number(e.target.value) });
                    setPrefsDirty(true);
                  }}
                  className="mt-1.5 w-full accent-[#0e7a3d]"
                />
              </label>
              <label className="text-xs font-bold text-vt-muted">
                Default Cooldown (seconds)
                <input
                  type="number"
                  min={10}
                  max={86400}
                  value={prefs.defaultCooldownSec}
                  onChange={(e) => {
                    setPrefs({ ...prefs, defaultCooldownSec: Number(e.target.value) });
                    setPrefsDirty(true);
                  }}
                  className="vt-pill-input mt-1 w-full px-3 py-1.5 text-xs text-vt-ink"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-bold text-vt-muted">
                  Quiet Start
                  <input
                    type="time"
                    value={prefs.quietStart}
                    onChange={(e) => {
                      setPrefs({ ...prefs, quietStart: e.target.value });
                      setPrefsDirty(true);
                    }}
                    className="vt-pill-input mt-1 w-full px-3 py-1.5 text-xs text-vt-ink"
                  />
                </label>
                <label className="text-xs font-bold text-vt-muted">
                  Quiet End
                  <input
                    type="time"
                    value={prefs.quietEnd}
                    onChange={(e) => {
                      setPrefs({ ...prefs, quietEnd: e.target.value });
                      setPrefsDirty(true);
                    }}
                    className="vt-pill-input mt-1 w-full px-3 py-1.5 text-xs text-vt-ink"
                  />
                </label>
              </div>
              <label className="text-xs font-bold text-vt-muted">
                Daily Digest Email
                <input
                  type="email"
                  value={prefs.digestEmail}
                  onChange={(e) => {
                    setPrefs({ ...prefs, digestEmail: e.target.value });
                    setPrefsDirty(true);
                  }}
                  className="vt-pill-input mt-1 w-full px-3 py-1.5 text-xs text-vt-ink"
                />
              </label>
            </div>
          </div>

          {prefsError && (
            <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">
              {prefsError}
            </div>
          )}

          <button
            type="button"
            disabled={prefsSaving}
            onClick={async () => {
              setPrefsError('');
              setSavedNotice(false);
              if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((prefs.digestEmail || '').trim())) {
                setPrefsError('Enter a valid Daily Digest Email address.');
                return;
              }
              if (prefs.defaultCooldownSec < 10 || prefs.defaultCooldownSec > 86400) {
                setPrefsError('Default cooldown must be between 10 and 86,400 seconds.');
                return;
              }
              const seq = ++prefsSaveSeqRef.current;
              inFlightPrefsRef.current += 1;
              setPrefsSaving(true);
              try {
                await onSavePreferences?.(prefs);
                if (seq === prefsSaveSeqRef.current) {
                  setPrefsDirty(false);
                  setSavedNotice(true);
                  setTimeout(() => setSavedNotice(false), 2500);
                }
              } catch (err) {
                if (seq === prefsSaveSeqRef.current) {
                  setPrefsError(err instanceof Error ? err.message : 'Failed to save alert settings.');
                }
              } finally {
                inFlightPrefsRef.current = Math.max(0, inFlightPrefsRef.current - 1);
                if (inFlightPrefsRef.current === 0) setPrefsSaving(false);
              }
            }}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-vt-green py-3 text-xs font-bold text-white shadow-md hover:bg-vt-green2 disabled:opacity-60"
          >
            {savedNotice ? <CheckCheck className="h-4 w-4" /> : <RefreshCw className={`h-4 w-4 ${prefsSaving ? 'animate-spin' : ''}`} />}
            {prefsSaving ? 'Saving...' : savedNotice ? 'Alert Settings Saved to Server!' : 'Save Alert Preferences'}
          </button>
        </div>
      )}
    </div>
  );
}
