import crypto from 'node:crypto';
import { config } from '../config.js';
import type { AppState } from '../store/db.js';
import type { OutboundWebhook } from '../types.js';

/** Sign an arbitrary JSON payload using HMAC-SHA256 for webhook integrity */
export function signWebhookPayload(secret: string, bodyJson: string): string {
  return crypto.createHmac('sha256', secret).update(bodyJson).digest('hex');
}

/** Constant-time verification of Razorpay payment checkout signature */
export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret = config.razorpayKeySecret
): boolean {
  if (!secret || !orderId || !paymentId || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Constant-time verification of Razorpay webhook raw body signature */
export function verifyRazorpayWebhookSignature(
  rawBody: string,
  headerSig: string | undefined,
  secret = config.razorpayWebhookSecret
): boolean {
  if (!secret || !headerSig) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(headerSig, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Create Razorpay order (live when RAZORPAY_KEY_ID/SECRET configured, honest DRY_RUN otherwise) */
export async function createRazorpayOrder(amountInr: number, receipt: string) {
  const amountPaise = Math.round(amountInr * 100);
  if (!config.razorpayKeyId || !config.razorpayKeySecret) {
    return {
      mode: 'DRY_RUN' as const,
      orderId: `order_dry_${crypto.randomUUID().slice(0, 12)}`,
      amountPaise,
      currency: 'INR',
      receipt,
      note: 'Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env to create live Razorpay orders.',
    };
  }
  const auth = Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt }),
  });
  if (!res.ok) {
    throw new Error(`Razorpay API failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { id: string; amount: number; currency: string; receipt: string };
  return {
    mode: 'LIVE' as const,
    orderId: json.id,
    amountPaise: json.amount,
    currency: json.currency,
    receipt: json.receipt,
    keyId: config.razorpayKeyId,
  };
}

/** Server-to-server payment lookup so credits NEVER trust client-supplied amountInr */
export async function fetchRazorpayPayment(paymentId: string): Promise<
  | { mode: 'DRY_RUN'; note: string }
  | { mode: 'LIVE'; ok: true; paymentId: string; orderId: string; status: string; amountInr: number; currency: string }
  | { mode: 'LIVE'; ok: false; error: string }
> {
  if (!config.razorpayKeyId || !config.razorpayKeySecret) {
    return {
      mode: 'DRY_RUN',
      note: 'Razorpay live keys are not configured; cannot verify captured amount server-to-server.',
    };
  }
  const auth = Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64');
  try {
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!res.ok) {
      return { mode: 'LIVE', ok: false, error: `Razorpay payment fetch failed (HTTP ${res.status})` };
    }
    const json = (await res.json()) as {
      id: string;
      order_id: string;
      status: string;
      amount: number;
      currency: string;
    };
    return {
      mode: 'LIVE',
      ok: true,
      paymentId: json.id,
      orderId: json.order_id,
      status: json.status,
      amountInr: Number((Number(json.amount || 0) / 100).toFixed(2)),
      currency: json.currency,
    };
  } catch (err) {
    return {
      mode: 'LIVE',
      ok: false,
      error: err instanceof Error ? err.message : 'Razorpay verification request failed',
    };
  }
}

/** Pluggable VAHAN RC lookup adapter */
export async function lookupVahanRc(regNumber: string) {
  const norm = regNumber.toUpperCase().replace(/\s+/g, '');
  if (!config.vahanApiUrl || !config.vahanApiKey) {
    return {
      mode: 'NOT_CONFIGURED' as const,
      regNumber: norm,
      note: 'Set VAHAN_API_URL and VAHAN_API_KEY in .env to enable live Parivahan RC verification.',
    };
  }
  const res = await fetch(`${config.vahanApiUrl}?reg=${encodeURIComponent(norm)}`, {
    headers: { Authorization: `Bearer ${config.vahanApiKey}` },
  });
  if (!res.ok) throw new Error(`VAHAN API error (HTTP ${res.status})`);
  return { mode: 'LIVE' as const, regNumber: norm, data: await res.json() };
}

/** Pluggable SARATHI / Parivahan Driving License lookup adapter */
export async function lookupSarathiDl(dlNumber: string, dob?: string) {
  const norm = dlNumber.toUpperCase().trim();
  if (!config.sarathiApiUrl || !config.sarathiApiKey) {
    return {
      mode: 'NOT_CONFIGURED' as const,
      dlNumber: norm,
      note: 'Set SARATHI_API_URL and SARATHI_API_KEY in .env to enable live Driving License verification.',
    };
  }
  const res = await fetch(`${config.sarathiApiUrl}?dl=${encodeURIComponent(norm)}${dob ? `&dob=${encodeURIComponent(dob)}` : ''}`, {
    headers: { Authorization: `Bearer ${config.sarathiApiKey}` },
  });
  if (!res.ok) throw new Error(`SARATHI API error (HTTP ${res.status})`);
  return { mode: 'LIVE' as const, dlNumber: norm, data: await res.json() };
}

/** Pluggable Exotel Click-to-Call bridge */
export async function initiateExotelCall(toPhone: string, fromPhone?: string) {
  if (!config.exotelSid || !config.exotelApiKey || !config.exotelCallerId) {
    return {
      mode: 'DRY_RUN' as const,
      sid: null,
      detail: 'Configure EXOTEL_SID, EXOTEL_API_KEY, and EXOTEL_CALLER_ID in .env for live SIP calling.',
    };
  }
  const url = `https://api.exotel.com/v1/Accounts/${encodeURIComponent(config.exotelSid)}/Calls/connect.json`;
  const auth = Buffer.from(`${config.exotelSid}:${config.exotelApiKey}`).toString('base64');
  const body = new URLSearchParams({
    From: fromPhone || config.exotelCallerId,
    To: toPhone,
    CallerId: config.exotelCallerId,
  });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return { mode: 'LIVE' as const, sid: null, detail: `Exotel HTTP ${res.status}` };
    const json = (await res.json()) as { Call?: { Sid?: string } };
    return { mode: 'LIVE' as const, sid: json.Call?.Sid || null, detail: 'Exotel bridge call initiated' };
  } catch (err) {
    return {
      mode: 'LIVE' as const,
      sid: null,
      detail: err instanceof Error ? err.message : 'Exotel request failed',
    };
  }
}

/** Validate outbound webhook target URL to block SSRF against localhost/private/metadata IPs */
export function validateSafeWebhookUrl(rawUrl: string): { safe: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: 'Invalid URL' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, reason: 'Only http:// or https:// webhook URLs are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Webhook URLs must not contain embedded credentials' };
  }
  if (config.isProd && parsed.protocol !== 'https:') {
    return { safe: false, reason: 'Production webhooks must use https://' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (
    unwrapped === 'localhost' ||
    unwrapped === '127.0.0.1' ||
    unwrapped === '0.0.0.0' ||
    unwrapped === '::1' ||
    unwrapped === '::' ||
    unwrapped === '169.254.169.254' ||
    unwrapped.endsWith('.internal') ||
    unwrapped.endsWith('.local') ||
    unwrapped.startsWith('::ffff:') ||
    unwrapped.startsWith('fc') ||
    unwrapped.startsWith('fd') ||
    unwrapped.startsWith('fe80:') ||
    /^\d+$/.test(unwrapped) ||
    /^0x[0-9a-f]+$/i.test(unwrapped) ||
    /^0[0-7]+\./.test(unwrapped) ||
    /^0\.\d+\.\d+\.\d+$/.test(unwrapped) ||
    /^127\.\d+\.\d+\.\d+$/.test(unwrapped) ||
    /^10\.\d+\.\d+\.\d+$/.test(unwrapped) ||
    /^192\.168\.\d+\.\d+$/.test(unwrapped) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(unwrapped) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(unwrapped) ||
    /^169\.254\.\d+\.\d+$/.test(unwrapped)
  ) {
    return { safe: false, reason: 'Private, loopback, IPv6-mapped, or metadata addresses are blocked' };
  }
  return { safe: true };
}

/** Deliver event payload to all matching outbound ERP webhooks with HMAC-SHA256 signature */
export async function fanOutOutboundWebhooks(
  hooks: OutboundWebhook[],
  event: 'position' | 'alert' | 'vehicle',
  payload: unknown
): Promise<void> {
  const targets = hooks.filter((h) => h.enabled && h.events.includes(event) && validateSafeWebhookUrl(h.url).safe);
  if (targets.length === 0) return;
  const bodyJson = JSON.stringify({ event, sentAt: new Date().toISOString(), data: payload });

  await Promise.allSettled(
    targets.map(async (hook) => {
      const sig = signWebhookPayload(hook.secret, bodyJson);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(hook.url, {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-VandeTrack-Event': event,
            'X-VandeTrack-Signature': sig,
          },
          body: bodyJson,
        });
        hook.lastStatus = res.status;
        hook.lastTriggeredAt = new Date().toISOString();
      } catch {
        hook.lastStatus = 0;
        hook.lastTriggeredAt = new Date().toISOString();
      } finally {
        clearTimeout(timer);
      }
    })
  );
}

/** Phase 3 EV/BMS, Cold-Chain, Fuel & Cost-per-km analytics summary (strictly pure math) */
export function buildPhase3Analytics(state: AppState) {
  const evVehicles = state.vehicles.filter((v) => v.category === 'EV' || typeof v.telemetry.socPct === 'number');
  const fuelVehicles = state.vehicles.filter((v) => v.category !== 'EV');
  const coldChainVehicles = state.vehicles.filter((v) => typeof v.telemetry.tempC === 'number' && v.category === 'TEMP_VAN');
  const totalTodayKm = state.vehicles.reduce((s, v) => s + v.todayKm, 0);
  const totalFuelConsumedL = fuelVehicles.reduce((s, v) => s + v.fuelConsumedL, 0);
  const totalFuelFillL = fuelVehicles.reduce((s, v) => s + v.fuelFillL, 0);
  const totalFuelTheftL = fuelVehicles.reduce((s, v) => s + v.fuelTheftL, 0);
  const totalExpensesInr = state.expenses.reduce((s, e) => s + e.amountInr, 0);
  const totalTollsInr = state.tolls.reduce((s, t) => s + t.amountInr, 0);
  const operatingCostInr = Number((totalExpensesInr + totalTollsInr).toFixed(2));

  return {
    ev: {
      count: evVehicles.length,
      avgSocPct: evVehicles.length
        ? Math.round(
            evVehicles.reduce((s, v) => s + (v.telemetry.socPct ?? v.telemetry.batteryPct), 0) / evVehicles.length
          )
        : 0,
      chargingCount: evVehicles.filter((v) => v.telemetry.charging).length,
      vehicles: evVehicles.map((v) => ({
        regNumber: v.regNumber,
        socPct: v.telemetry.socPct ?? v.telemetry.batteryPct,
        tempC: v.telemetry.tempC ?? null,
        voltage: v.telemetry.externalVoltage,
        charging: v.telemetry.charging,
      })),
    },
    coldChain: {
      count: coldChainVehicles.length,
      breachCount: coldChainVehicles.filter((v) => (v.telemetry.tempC ?? 0) > 8).length,
      vehicles: coldChainVehicles.map((v) => ({
        regNumber: v.regNumber,
        tempC: v.telemetry.tempC ?? null,
        humidityPct: v.telemetry.humidityPct ?? null,
        reeferOn: v.telemetry.acOn,
      })),
    },
    fuel: {
      consumedL: Number(totalFuelConsumedL.toFixed(1)),
      fillL: Number(totalFuelFillL.toFixed(1)),
      theftDropL: Number(totalFuelTheftL.toFixed(1)),
      avgMileageKmpl:
        totalFuelConsumedL >= 0.5
          ? Number((fuelVehicles.reduce((s, v) => s + v.todayKm, 0) / totalFuelConsumedL).toFixed(1))
          : 0,
    },
    cost: {
      totalExpensesInr: Number(totalExpensesInr.toFixed(2)),
      totalTollsInr: Number(totalTollsInr.toFixed(2)),
      operatingCostInr,
      totalTodayKm: Number(totalTodayKm.toFixed(1)),
      costPerKmInr: totalTodayKm > 0 ? Number((operatingCostInr / totalTodayKm).toFixed(2)) : 0,
    },
  };
}

/** Deliver a single HMAC-signed test ping to an outbound webhook and record its HTTP status */
export async function sendTestWebhookPing(
  hook: OutboundWebhook
): Promise<{ ok: boolean; status: number; detail: string; testedAt: string }> {
  const ssrf = validateSafeWebhookUrl(hook.url);
  if (!ssrf.safe) {
    return { ok: false, status: 0, detail: ssrf.reason || 'Webhook URL blocked', testedAt: new Date().toISOString() };
  }
  const testedAt = new Date().toISOString();
  const bodyJson = JSON.stringify({
    event: 'ping',
    sentAt: testedAt,
    data: { message: 'VandeTrack outbound webhook test ping', webhookId: hook.id, name: hook.name },
  });
  const sig = signWebhookPayload(hook.secret, bodyJson);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-VandeTrack-Event': 'ping',
        'X-VandeTrack-Signature': sig,
      },
      body: bodyJson,
    });
    hook.lastStatus = res.status;
    hook.lastTriggeredAt = testedAt;
    return {
      ok: res.ok,
      status: res.status,
      detail: res.ok ? `Delivered (HTTP ${res.status})` : `Target returned HTTP ${res.status}`,
      testedAt,
    };
  } catch (err) {
    hook.lastStatus = 0;
    hook.lastTriggeredAt = testedAt;
    return {
      ok: false,
      status: 0,
      detail: err instanceof Error ? err.message : 'Request failed or timed out',
      testedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Secret-safe deployment preflight checklist (never exposes secret values!) */
export function buildLaunchPreflight() {
  const isDefaultJwt = !process.env.JWT_SECRET;
  const isDefaultWebhook = config.traccarWebhookSecret === 'vt-local-webhook-secret-change-me';
  const items = [
    { key: 'database', label: 'PostgreSQL / TimescaleDB / PostGIS (DATABASE_URL)', envKey: 'DATABASE_URL', hint: 'Active automatically on Cloud VPS Docker stack', ready: Boolean(config.databaseUrl), required: true },
    { key: 'jwt', label: 'Custom JWT_SECRET set via env (min 32 chars)', envKey: 'JWT_SECRET', hint: 'Generate with: openssl rand -hex 32', ready: !isDefaultJwt && config.jwtSecret.length >= 32, required: true },
    { key: 'admin_password', label: 'Custom ADMIN_PASSWORD set via env', envKey: 'ADMIN_PASSWORD', hint: 'Replace default dev password before go-live', ready: config.adminPassword !== 'admin123', required: true },
    { key: 'cors_locked', label: 'Explicit CORS_ORIGIN locked (not "*")', envKey: 'CORS_ORIGIN', hint: 'Example: https://app.vandetrack.com', ready: config.corsOrigin !== '*', required: true },
    { key: 'traccar_secret', label: 'Custom TRACCAR_WEBHOOK_SECRET set via env', envKey: 'TRACCAR_WEBHOOK_SECRET', hint: 'Must match infra/traccar/traccar.xml forward.header', ready: !isDefaultWebhook, required: true },
    { key: 'traccar', label: 'Traccar v6 Gateway enabled (TRACCAR_ENABLED=true)', envKey: 'TRACCAR_ENABLED', hint: 'Set true on VPS with traccar container (:5170 / :5023)', ready: config.traccarEnabled, required: true },
    { key: 'simulator_off', label: 'Demo simulator disabled (ENABLE_SIMULATOR=false)', envKey: 'ENABLE_SIMULATOR', hint: 'Must be false in production (real hardware only)', ready: !config.simulatorEnabled, required: true },
    { key: 'osrm_self_hosted', label: 'Dedicated OSRM routing server (OSRM_BASE_URL)', envKey: 'OSRM_BASE_URL', hint: 'Currently using rate-limited public demo server', ready: !config.osrmBaseUrl.includes('router.project-osrm.org'), required: false },
    { key: 'nominatim_self_hosted', label: 'Dedicated geocoder (NOMINATIM_BASE_URL)', envKey: 'NOMINATIM_BASE_URL', hint: 'Currently using public Nominatim (1 req/s limit)', ready: !config.nominatimBaseUrl.includes('nominatim.openstreetmap.org'), required: false },
    { key: 'msg91', label: 'MSG91 DLT SMS credentials', envKey: 'MSG91_AUTH_KEY', hint: 'Required for live SMS alerts (DRY_RUN without key)', ready: Boolean(config.msg91AuthKey), required: false },
    { key: 'whatsapp', label: 'WhatsApp Cloud API credentials', envKey: 'WHATSAPP_API_TOKEN', hint: 'Set token + WHATSAPP_PHONE_NUMBER_ID for live WA alerts', ready: Boolean(config.whatsappApiToken && config.whatsappPhoneNumberId), required: false },
    { key: 'telegram', label: 'Telegram Bot token', envKey: 'TELEGRAM_BOT_TOKEN', hint: 'Optional free alert channel', ready: Boolean(config.telegramBotToken), required: false },
    { key: 'razorpay', label: 'Razorpay UPI / GST payment keys', envKey: 'RAZORPAY_KEY_ID', hint: 'Set key ID, secret & RAZORPAY_WEBHOOK_SECRET', ready: Boolean(config.razorpayKeyId && config.razorpayKeySecret), required: false },
    { key: 'exotel', label: 'Exotel Click-to-Call SIP credentials', envKey: 'EXOTEL_SID', hint: 'Set EXOTEL_SID, EXOTEL_API_KEY, EXOTEL_CALLER_ID', ready: Boolean(config.exotelSid && config.exotelApiKey && config.exotelCallerId), required: false },
    { key: 'vahan', label: 'VAHAN RC verification API', envKey: 'VAHAN_API_URL', hint: 'Set VAHAN_API_URL & VAHAN_API_KEY (Parivahan / authorized provider)', ready: Boolean(config.vahanApiUrl && config.vahanApiKey), required: false },
    { key: 'sarathi', label: 'SARATHI DL verification API', envKey: 'SARATHI_API_URL', hint: 'Set SARATHI_API_URL & SARATHI_API_KEY (Parivahan / authorized provider)', ready: Boolean(config.sarathiApiUrl && config.sarathiApiKey), required: false },
    { key: 'ais140_dual_ip', label: 'AIS-140 Dual-IP State RTO forward URL', envKey: 'AIS140_GOVT_FORWARD_URL', hint: 'Optional State NIC / RTO secondary forwarding endpoint', ready: Boolean(config.ais140GovtForwardUrl), required: false },
  ];
  const requiredReady = items.filter((i) => i.required && i.ready).length;
  const requiredTotal = items.filter((i) => i.required).length;
  return {
    env: config.env,
    productionReady: requiredReady === requiredTotal,
    requiredReady,
    requiredTotal,
    optionalReady: items.filter((i) => !i.required && i.ready).length,
    optionalTotal: items.filter((i) => !i.required).length,
    items,
  };
}
