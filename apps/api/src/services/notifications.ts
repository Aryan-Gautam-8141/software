import { config } from '../config.js';

export type DispatchChannel = 'PUSH' | 'SOUND' | 'SMS' | 'WHATSAPP' | 'EMAIL' | 'TELEGRAM';

export interface ChannelDeliveryResult {
  channel: DispatchChannel;
  status: 'SENT' | 'DRY_RUN' | 'FAILED' | 'SKIPPED';
  detail: string;
}

/**
 * Multi-channel notification dispatcher for VandeTrack alerts.
 * Uses real external REST APIs when credentials are configured in `.env`;
 * otherwise honestly reports `DRY_RUN` without claiming delivery succeeded.
 */
export async function dispatchSmsMsg91(
  phone: string,
  message: string,
  dltTemplateId?: string
): Promise<ChannelDeliveryResult> {
  if (!config.msg91AuthKey) {
    return { channel: 'SMS', status: 'DRY_RUN', detail: 'MSG91_AUTH_KEY not configured' };
  }
  const cleanPhone = phone.replace(/[^\d]/g, '');
  if (!cleanPhone) {
    return { channel: 'SMS', status: 'SKIPPED', detail: 'Missing recipient phone' };
  }
  try {
    const res = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authkey: config.msg91AuthKey,
      },
      body: JSON.stringify({
        template_id: dltTemplateId || process.env.MSG91_DLT_TEMPLATE_ID || '',
        short_url: '0',
        recipients: [{ mobiles: cleanPhone, var1: message }],
      }),
    });
    return res.ok
      ? { channel: 'SMS', status: 'SENT', detail: `MSG91 HTTP ${res.status}` }
      : { channel: 'SMS', status: 'FAILED', detail: `MSG91 HTTP ${res.status}` };
  } catch (err) {
    return {
      channel: 'SMS',
      status: 'FAILED',
      detail: err instanceof Error ? err.message : 'MSG91 request error',
    };
  }
}

export async function dispatchWhatsAppCloud(
  phone: string,
  message: string
): Promise<ChannelDeliveryResult> {
  if (!config.whatsappApiToken || !config.whatsappPhoneNumberId) {
    return { channel: 'WHATSAPP', status: 'DRY_RUN', detail: 'WhatsApp Cloud credentials not configured' };
  }
  const cleanPhone = phone.replace(/[^\d]/g, '');
  if (!cleanPhone) {
    return { channel: 'WHATSAPP', status: 'SKIPPED', detail: 'Missing recipient phone' };
  }
  try {
    const res = await fetch(
      `https://graph.facebook.com/v20.0/${config.whatsappPhoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.whatsappApiToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'text',
          text: { body: message },
        }),
      }
    );
    return res.ok
      ? { channel: 'WHATSAPP', status: 'SENT', detail: `WhatsApp Cloud HTTP ${res.status}` }
      : { channel: 'WHATSAPP', status: 'FAILED', detail: `WhatsApp Cloud HTTP ${res.status}` };
  } catch (err) {
    return {
      channel: 'WHATSAPP',
      status: 'FAILED',
      detail: err instanceof Error ? err.message : 'WhatsApp request error',
    };
  }
}

export async function dispatchTelegramBot(
  chatId: string,
  message: string
): Promise<ChannelDeliveryResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token || !chatId) {
    return { channel: 'TELEGRAM', status: 'DRY_RUN', detail: 'TELEGRAM_BOT_TOKEN not configured' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
    });
    return res.ok
      ? { channel: 'TELEGRAM', status: 'SENT', detail: `Telegram HTTP ${res.status}` }
      : { channel: 'TELEGRAM', status: 'FAILED', detail: `Telegram HTTP ${res.status}` };
  } catch (err) {
    return {
      channel: 'TELEGRAM',
      status: 'FAILED',
      detail: err instanceof Error ? err.message : 'Telegram request error',
    };
  }
}

/**
 * Honest SMTP / Resend-style Email dispatcher for alerts & scheduled reports.
 * Uses RESEND_API_KEY (HTTPS REST, zero extra npm deps) when configured;
 * reports DRY_RUN honestly when unconfigured (SMTP_HOST requires nodemailer worker on VPS).
 */
export async function dispatchEmail(
  toEmail: string,
  subject: string,
  textBody: string,
  csvAttachment?: { filename: string; content: string }
): Promise<ChannelDeliveryResult> {
  const apiKey = process.env.RESEND_API_KEY || '';
  const fromEmail = process.env.EMAIL_FROM || 'alerts@vandetrack.com';
  if (!apiKey) {
    return {
      channel: 'EMAIL',
      status: 'DRY_RUN',
      detail: 'RESEND_API_KEY not configured (email delivery skipped honestly)',
    };
  }
  const recipients = toEmail
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s));
  if (recipients.length === 0) {
    return { channel: 'EMAIL', status: 'SKIPPED', detail: 'No valid email recipient' };
  }
  try {
    const payload: Record<string, unknown> = {
      from: fromEmail,
      to: recipients,
      subject,
      text: textBody,
    };
    if (csvAttachment) {
      payload.attachments = [
        {
          filename: csvAttachment.filename,
          content: Buffer.from(csvAttachment.content, 'utf8').toString('base64'),
        },
      ];
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
    return res.ok
      ? { channel: 'EMAIL', status: 'SENT', detail: `Email API HTTP ${res.status}` }
      : { channel: 'EMAIL', status: 'FAILED', detail: `Email API HTTP ${res.status}` };
  } catch (err) {
    return {
      channel: 'EMAIL',
      status: 'FAILED',
      detail: err instanceof Error ? err.message : 'Email request error',
    };
  }
}

/**
 * FCM HTTP v1 / Legacy Push Notification adapter for Android APK background/SOS alerts.
 * Reports DRY_RUN honestly until FCM_PROJECT_ID + FCM_ACCESS_TOKEN are configured.
 */
const registeredPushTokens = new Map<string, { token: string; tenantId: string; userId: string; platform: string; updatedAt: string }>();

export function registerPushToken(entry: {
  token: string;
  tenantId: string;
  userId: string;
  platform: string;
}) {
  registeredPushTokens.set(entry.token, { ...entry, updatedAt: new Date().toISOString() });
  return { count: registeredPushTokens.size };
}

export function listPushTokenCount(tenantId?: string): number {
  if (!tenantId) return registeredPushTokens.size;
  let count = 0;
  for (const item of registeredPushTokens.values()) {
    if (item.tenantId === tenantId) count += 1;
  }
  return count;
}

export async function dispatchFcmPush(
  tenantId: string,
  title: string,
  body: string,
  critical = false
): Promise<ChannelDeliveryResult> {
  const projectId = process.env.FCM_PROJECT_ID || '';
  const accessToken = process.env.FCM_ACCESS_TOKEN || '';
  if (!projectId || !accessToken) {
    return {
      channel: 'PUSH',
      status: 'DRY_RUN',
      detail: 'FCM_PROJECT_ID / FCM_ACCESS_TOKEN not configured (add google-services.json + FCM creds)',
    };
  }
  const tokens = Array.from(registeredPushTokens.values())
    .filter((t) => t.tenantId === tenantId)
    .map((t) => t.token);
  if (tokens.length === 0) {
    return { channel: 'PUSH', status: 'SKIPPED', detail: 'No registered mobile push tokens for tenant' };
  }
  let sent = 0;
  for (const tok of tokens) {
    try {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          message: {
            token: tok,
            notification: { title: `[VandeTrack] ${title}`, body },
            android: {
              priority: critical ? 'high' : 'normal',
              notification: {
                channel_id: critical ? 'vandetrack_critical_siren' : 'vandetrack_alerts',
                sound: critical ? 'alarm' : 'default',
              },
            },
          },
        }),
      });
      if (res.ok) sent += 1;
    } catch {
      // Continue notifying remaining devices
    }
  }
  return sent > 0
    ? { channel: 'PUSH', status: 'SENT', detail: `FCM delivered to ${sent}/${tokens.length} device(s)` }
    : { channel: 'PUSH', status: 'FAILED', detail: `FCM delivery failed for all ${tokens.length} device(s)` };
}

/** Fan out alert across configured external channels without blocking telemetry ingestion */
export async function dispatchAlertChannels(
  channels: string[],
  recipientPhone: string,
  title: string,
  body: string,
  opts?: { email?: string; tenantId?: string; critical?: boolean }
): Promise<ChannelDeliveryResult[]> {
  const text = `[VandeTrack] ${title}\n${body}`;
  const tasks: Promise<ChannelDeliveryResult>[] = [];
  if (channels.includes('SMS')) tasks.push(dispatchSmsMsg91(recipientPhone, text));
  if (channels.includes('WHATSAPP')) tasks.push(dispatchWhatsAppCloud(recipientPhone, text));
  if (channels.includes('TELEGRAM')) {
    tasks.push(dispatchTelegramBot(process.env.TELEGRAM_DEFAULT_CHAT_ID || '', text));
  }
  if (channels.includes('EMAIL') && opts?.email) {
    tasks.push(dispatchEmail(opts.email, `[VandeTrack] ${title}`, body));
  }
  if (channels.includes('PUSH') && opts?.tenantId) {
    tasks.push(dispatchFcmPush(opts.tenantId, title, body, opts.critical));
  }
  if (tasks.length === 0) return [];
  return Promise.all(tasks);
}
