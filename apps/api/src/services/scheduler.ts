import crypto from 'node:crypto';
import type { Server as SocketServer } from 'socket.io';
import { state } from '../store/db.js';
import { scheduleSaveState } from '../store/repository.js';
import type { AlertItem, VehicleDocument } from '../types.js';
import { dispatchAlertChannels, dispatchEmail } from './notifications.js';
import { generateReportData, toCsv } from './reports.js';
import { emitToTenant } from './socketRooms.js';

export const OFFLINE_THRESHOLD_MS = Number(process.env.OFFLINE_THRESHOLD_MIN || 30) * 60 * 1000;
const CHECK_INTERVAL_MS = 60_000;

let watchdogTimer: NodeJS.Timeout | null = null;
const offlineAlertedMap = new Map<string, number>();
const docAlertedMap = new Map<string, number>();
const subAlertedMap = new Map<string, number>();

/** Compute RC/Insurance/PUC/Permit/DL status automatically from expiryDate (IST end-of-day) */
export function computeDocumentStatus(expiryDate: string): VehicleDocument['status'] {
  const expMs = new Date(`${expiryDate}T23:59:59.999+05:30`).getTime();
  if (Number.isNaN(expMs)) return 'VALID';
  const daysLeft = (expMs - Date.now()) / 86400_000;
  if (daysLeft < 0) return 'EXPIRED';
  if (daysLeft <= 15) return 'EXPIRING_SOON';
  return 'VALID';
}

/** Determine whether a HH:MM clock string falls inside an overnight or daytime schedule (strict IST) */
export function isWithinScheduleWindow(start: string, end: string, now = new Date()): boolean {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  if (![sh, sm, eh, em].every(Number.isFinite)) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const curH = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const curM = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const curMin = curH * 60 + curM;
  const sMin = sh * 60 + sm;
  const eMin = eh * 60 + em;
  if (sMin > eMin) return curMin >= sMin || curMin < eMin;
  return curMin >= sMin && curMin < eMin;
}

/** Run one watchdog pass: offline vehicles, doc expiry reminders, safe parking schedules */
export function runWatchdogPass(io: SocketServer, nowMs = Date.now()): {
  markedOffline: number;
  docAlerts: number;
  safeParkingArmed: number;
  scheduledReportsTriggered: number;
} {
  let markedOffline = 0;
  let docAlerts = 0;
  let safeParkingArmed = 0;
  let scheduledReportsTriggered = 0;
  let expiredSubscriptions = 0;
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();

  // 1. Offline / Unreachable Vehicle Watchdog (only for hardware-streaming vehicles or active moving vehicles)
  for (const v of state.vehicles) {
    if (v.status === 'EXPIRED' || v.status === 'DISABLED' || v.status === 'NO_DATA') continue;
    const lastMs = new Date(v.lastUpdate).getTime();
    if (!Number.isFinite(lastMs)) continue;

    if (nowMs - lastMs > OFFLINE_THRESHOLD_MS) {
      const prevStatus = v.status;
      v.status = 'NO_DATA';
      v.statusSince = nowIso;
      markedOffline += 1;

      const lastAlert = offlineAlertedMap.get(v.id) || 0;
      if (nowMs - lastAlert > 6 * 3600_000) {
        offlineAlertedMap.set(v.id, nowMs);
        const alt: AlertItem = {
          id: `alt-off-${crypto.randomUUID().slice(0, 12)}`,
          tenantId: v.tenantId,
          vehicleId: v.id,
          regNumber: v.regNumber,
          type: 'Unreachable / Offline',
          category: 'STANDARD',
          severity: 'WARN',
          title: `Vehicle Offline: ${v.regNumber}`,
          subtitle: `No GPS update for ${Math.round((nowMs - lastMs) / 60000)} min (previous status: ${prevStatus})`,
          badge: 'OF',
          badgeColor: '#64748b',
          lat: v.telemetry.lat,
          lng: v.telemetry.lng,
          channels: ['PUSH'],
          ackStatus: 'NEW',
          createdAt: nowIso,
        };
        state.alerts.unshift(alt);
        if (state.alerts.length > 200) state.alerts.pop();
        emitToTenant(io, alt.tenantId, 'alert:new', alt);
      }

      emitToTenant(io, v.tenantId, 'vehicle:updated', v);
    }

    // 2. Scheduled Safe Parking Auto-Arm
    if (v.safeParking.scheduleEnabled) {
      const shouldArm = isWithinScheduleWindow(v.safeParking.start, v.safeParking.end, nowDate);
      if (shouldArm && !v.safeParking.enabled && v.telemetry.speedKmph <= 2) {
        v.safeParking.enabled = true;
        safeParkingArmed += 1;
        emitToTenant(io, v.tenantId, 'vehicle:updated', v);
      }
    }

    // 2b. Automated Subscription Expiry Lifecycle (IST end-of-day check)
    if (v.planExpiry) {
      const expMs = new Date(`${v.planExpiry}T23:59:59.999+05:30`).getTime();
      if (Number.isFinite(expMs) && nowMs > expMs) {
        const lastSubAlt = subAlertedMap.get(v.id) || 0;
        if (nowMs - lastSubAlt > 24 * 3600_000) {
          subAlertedMap.set(v.id, nowMs);
          v.status = 'EXPIRED';
          v.statusSince = nowIso;
          expiredSubscriptions += 1;
          const alt: AlertItem = {
            id: `alt-sub-${crypto.randomUUID().slice(0, 12)}`,
            tenantId: v.tenantId,
            vehicleId: v.id,
            regNumber: v.regNumber,
            type: 'Subscription Expired',
            category: 'STANDARD',
            severity: 'WARN',
            title: `Plan Expired: ${v.regNumber}`,
            subtitle: `Tracking subscription expired on ${v.planExpiry}. Renew to restore full live access.`,
            badge: 'EX',
            badgeColor: '#dc2626',
            lat: v.telemetry.lat,
            lng: v.telemetry.lng,
            channels: ['PUSH', 'EMAIL'],
            ackStatus: 'NEW',
            createdAt: nowIso,
          };
          state.alerts.unshift(alt);
          if (state.alerts.length > 200) state.alerts.pop();
          emitToTenant(io, alt.tenantId, 'alert:new', alt);
          emitToTenant(io, v.tenantId, 'vehicle:updated', v);
        }
      }
    }
  }

  // 3. Document Expiry & Renewal Reminders
  for (const doc of state.documents) {
    const nextStatus = computeDocumentStatus(doc.expiryDate);
    doc.status = nextStatus;
    if (nextStatus === 'EXPIRING_SOON' || nextStatus === 'EXPIRED') {
      const lastDocAlt = docAlertedMap.get(doc.id) || 0;
      if (nowMs - lastDocAlt > 24 * 3600_000) {
        docAlertedMap.set(doc.id, nowMs);
        const v = state.vehicles.find((item) => item.id === doc.vehicleId);
        const alt: AlertItem = {
          id: `alt-doc-${crypto.randomUUID().slice(0, 12)}`,
          tenantId: v?.tenantId || 't-root',
          vehicleId: doc.vehicleId,
          regNumber: doc.regNumber,
          type: 'Document Expiry',
          category: 'STANDARD',
          severity: nextStatus === 'EXPIRED' ? 'CRITICAL' : 'WARN',
          title: `${doc.docType} ${nextStatus === 'EXPIRED' ? 'Expired' : 'Expiring Soon'}: ${doc.regNumber}`,
          subtitle: `Document ${doc.docNumber} expiry date: ${doc.expiryDate}`,
          badge: 'DC',
          badgeColor: nextStatus === 'EXPIRED' ? '#dc2626' : '#f2790d',
          lat: v?.telemetry.lat ?? 26.9124,
          lng: v?.telemetry.lng ?? 75.7873,
          channels: ['PUSH', 'EMAIL'],
          ackStatus: 'NEW',
          createdAt: nowIso,
        };
        state.alerts.unshift(alt);
        if (state.alerts.length > 200) state.alerts.pop();
        emitToTenant(io, alt.tenantId, 'alert:new', alt);
        docAlerts += 1;
      }
    }
  }

  // 4. Scheduled Auto-Report Runner (IST clock match, once per period)
  const istParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(nowDate);
  const part = (type: string) => istParts.find((p) => p.type === type)?.value || '';
  const istDate = `${part('year')}-${part('month')}-${part('day')}`;
  const istTime = `${part('hour')}:${part('minute')}`;
  const istWeekday = part('weekday');

  for (const sr of state.scheduledReports) {
    if (!sr.enabled || sr.lastSentDate === istDate) continue;
    if (sr.sendTime !== istTime) continue;
    if (sr.frequency === 'WEEKLY' && istWeekday !== 'Mon') continue;
    if (sr.frequency === 'MONTHLY' && part('day') !== '01') continue;

    sr.lastSentDate = istDate;
    scheduledReportsTriggered += 1;
    const activeChannels: string[] = [];
    if (sr.channels?.whatsapp) activeChannels.push('WHATSAPP');
    if (sr.channels?.email) activeChannels.push('EMAIL');
    const summary = `Scheduled ${sr.frequency} report "${sr.title}" (${sr.reportKey}, ${sr.format}) triggered for ${sr.recipients}.`;
    if (sr.channels?.whatsapp && sr.recipients) {
      void dispatchAlertChannels(['WHATSAPP'], sr.recipients, sr.title, summary);
    }
    if (sr.channels?.email && sr.recipients) {
      try {
        const rep = generateReportData(state, sr.reportKey, 'ALL');
        const csvContent = toCsv(rep.columns, rep.rows);
        void dispatchEmail(sr.recipients, `[VandeTrack] ${sr.title} (${istDate})`, summary, {
          filename: `vandetrack-${sr.reportKey}-${istDate}.csv`,
          content: csvContent,
        });
      } catch {
        void dispatchEmail(sr.recipients, `[VandeTrack] ${sr.title} (${istDate})`, summary);
      }
    }
    const alt: AlertItem = {
      id: `alt-sr-${crypto.randomUUID().slice(0, 12)}`,
      tenantId: sr.tenantId || state.tenants[0]?.id || 't-root',
      vehicleId: state.vehicles[0]?.id || 'fleet',
      regNumber: 'FLEET DIGEST',
      type: 'Scheduled Report',
      category: 'STANDARD',
      severity: 'INFO',
      title: `Report Ready: ${sr.title}`,
      subtitle: summary,
      badge: 'RP',
      badgeColor: '#1976d2',
      lat: 26.9124,
      lng: 75.7873,
      channels: activeChannels.length > 0 ? activeChannels : ['PUSH'],
      ackStatus: 'NEW',
      createdAt: nowIso,
    };
    state.alerts.unshift(alt);
    if (state.alerts.length > 200) state.alerts.pop();
    emitToTenant(io, alt.tenantId, 'alert:new', alt);
  }

  // 5. Prune expired public share links to prevent unbounded memory/disk growth
  const beforeLinks = state.shareLinks.length;
  state.shareLinks = state.shareLinks.filter((l) => {
    const exp = new Date(l.expiresAt).getTime();
    return Number.isFinite(exp) && exp > nowMs;
  });
  const prunedLinks = beforeLinks - state.shareLinks.length;

  if (
    markedOffline > 0 ||
    docAlerts > 0 ||
    safeParkingArmed > 0 ||
    scheduledReportsTriggered > 0 ||
    expiredSubscriptions > 0 ||
    prunedLinks > 0
  ) {
    scheduleSaveState(state);
  }
  return { markedOffline, docAlerts, safeParkingArmed, scheduledReportsTriggered };
}

export function startWatchdogScheduler(io: SocketServer) {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    runWatchdogPass(io);
  }, CHECK_INTERVAL_MS);
}

export function stopWatchdogScheduler() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}
