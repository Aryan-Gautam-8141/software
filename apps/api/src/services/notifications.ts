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

/** Fan out alert across configured external channels without blocking telemetry ingestion */
export async function dispatchAlertChannels(
  channels: string[],
  recipientPhone: string,
  title: string,
  body: string
): Promise<ChannelDeliveryResult[]> {
  const text = `[VandeTrack] ${title}\n${body}`;
  const tasks: Promise<ChannelDeliveryResult>[] = [];
  if (channels.includes('SMS')) tasks.push(dispatchSmsMsg91(recipientPhone, text));
  if (channels.includes('WHATSAPP')) tasks.push(dispatchWhatsAppCloud(recipientPhone, text));
  if (channels.includes('TELEGRAM')) {
    tasks.push(dispatchTelegramBot(process.env.TELEGRAM_DEFAULT_CHAT_ID || '', text));
  }
  if (tasks.length === 0) return [];
  return Promise.all(tasks);
}
