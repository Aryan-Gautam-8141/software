import dotenv from 'dotenv';
import crypto from 'node:crypto';
import path from 'node:path';
dotenv.config();

const isProd = (process.env.NODE_ENV || 'development') === 'production';

// Generate ephemeral secret in dev if unset (never use hardcoded static production secret)
const fallbackDevSecret = crypto.createHash('sha256').update(`vt-dev-jwt-${process.cwd()}`).digest('hex');

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProd,
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  databaseUrl: process.env.DATABASE_URL || '',
  redisUrl: process.env.REDIS_URL || '',
  dataDir: process.env.DATA_DIR || path.resolve(process.cwd(), 'data'),

  // Auth & Security
  jwtSecret: process.env.JWT_SECRET || fallbackDevSecret,
  jwtExpiresInSec: Number(process.env.JWT_EXPIRES_IN_SEC || 60 * 60 * 24 * 7),
  adminEmail: process.env.ADMIN_EMAIL || 'admin@vandetrack.com',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  defaultSafetyPin: process.env.DEFAULT_SAFETY_PIN || '1234',

  // Clean production boot: when true, a fresh store contains only the root
  // VandeTrack HQ tenant, the configured Super Admin user, and the 6 system
  // RBAC roles — zero demo vehicles/alerts/invoices/coins (default false for dev)
  productionCleanBoot: process.env.PRODUCTION_CLEAN_BOOT === 'true',

  // Simulator: OFF by default so only real GPS devices move unless explicitly enabled
  simulatorEnabled: process.env.ENABLE_SIMULATOR === 'true',

  // Traccar Ingestion Engine (Option B)
  traccarEnabled: process.env.TRACCAR_ENABLED === 'true',
  traccarBaseUrl: (process.env.TRACCAR_BASE_URL || 'http://localhost:8082').replace(/\/+$/, ''),
  traccarApiToken: process.env.TRACCAR_API_TOKEN || '',
  traccarWebhookSecret: process.env.TRACCAR_WEBHOOK_SECRET || 'vt-local-webhook-secret-change-me',
  ais140GovtForwardUrl: process.env.AIS140_GOVT_FORWARD_URL || '',

  // Direct TCP Hardware Listeners (AIS-140 / VandeTrack VT-140 + Concox/GT06)
  directTcpEnabled: process.env.ENABLE_DIRECT_TCP_LISTENER !== 'false',
  ais140Port: Number(process.env.AIS140_PORT || 5170),
  gt06Port: Number(process.env.GT06_PORT || 5023),

  // Safety Interlock
  immobilizerOtpRequired: process.env.IMMOBILIZER_OTP_REQUIRED !== 'false',
  immobilizerMaxSpeedKmph: Number(process.env.IMMOBILIZER_MAX_SPEED_KMPH || 5),

  // Paid alert channel costs (INR)
  smsCostInr: Number(process.env.SMS_COST_INR || 0.25),
  whatsappCostInr: Number(process.env.WHATSAPP_COST_INR || 0.8),
  msg91AuthKey: process.env.MSG91_AUTH_KEY || '',
  whatsappApiToken: process.env.WHATSAPP_API_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  exotelSid: process.env.EXOTEL_SID || '',
  exotelApiKey: process.env.EXOTEL_API_KEY || '',
  exotelCallerId: process.env.EXOTEL_CALLER_ID || '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  vahanApiUrl: process.env.VAHAN_API_URL || '',
  vahanApiKey: process.env.VAHAN_API_KEY || '',
  sarathiApiUrl: process.env.SARATHI_API_URL || '',
  sarathiApiKey: process.env.SARATHI_API_KEY || '',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',

  // Routing & Geocoding (override with self-hosted OSRM/Nominatim in production!)
  osrmBaseUrl: (process.env.OSRM_BASE_URL || 'https://router.project-osrm.org').replace(/\/+$/, ''),
  nominatimBaseUrl: (process.env.NOMINATIM_BASE_URL || 'https://nominatim.openstreetmap.org').replace(/\/+$/, ''),
  geoUserAgent: process.env.GEO_USER_AGENT || 'VandeTrack-GPS/2.1 (ops@vandetrack.com)',
};

/** Placeholder values shipped in .env.example — copying one verbatim into production must still fail fast */
const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'change-this-to-a-64-char-random-secret-in-production',
  'change-this-admin-password',
  'replace-with-strong-webhook-secret',
  'vt-local-webhook-secret-change-me',
]);

/** Fail-fast check invoked in production startup so default secrets can never go live */
export function assertProductionConfig(): void {
  if (!config.isProd) return;
  const issues: string[] = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || KNOWN_PLACEHOLDER_SECRETS.has(config.jwtSecret)) {
    issues.push('JWT_SECRET must be set to a private random value of at least 32 characters in production.');
  }
  if (config.traccarWebhookSecret === 'vt-local-webhook-secret-change-me' || KNOWN_PLACEHOLDER_SECRETS.has(config.traccarWebhookSecret)) {
    issues.push('TRACCAR_WEBHOOK_SECRET must be changed from the dev default in production.');
  }
  if (config.adminPassword === 'admin123' || KNOWN_PLACEHOLDER_SECRETS.has(config.adminPassword)) {
    issues.push('ADMIN_PASSWORD must be changed from the dev default in production.');
  }
  if (config.defaultSafetyPin === '1234') {
    issues.push('DEFAULT_SAFETY_PIN must be changed from the dev default (1234) in production.');
  }
  if (config.corsOrigin === '*') {
    issues.push('CORS_ORIGIN must list explicit production origins (not "*").');
  }
  if (issues.length > 0) {
    throw new Error(`[VandeTrack Security] Refusing production startup:\n - ${issues.join('\n - ')}`);
  }
}
