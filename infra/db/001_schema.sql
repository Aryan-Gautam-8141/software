-- =====================================================================
-- VandeTrack Multi-Tenant GPS & Fleet Management Database Schema
-- Engine: PostgreSQL 16 + TimescaleDB + PostGIS
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE SCHEMA IF NOT EXISTS traccar;

-- 1. MULTI-TIER TENANT HIERARCHY (Admin -> Reseller -> Dealer -> Sub-Dealer -> Client)
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  parent_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  type VARCHAR(30) NOT NULL CHECK (type IN ('SUPER_ADMIN','MASTER_RESELLER','RESELLER','DEALER','SUB_DEALER','CLIENT','PERSONAL')),
  custom_domain VARCHAR(255) UNIQUE,
  gstin VARCHAR(32),
  phone VARCHAR(30),
  email VARCHAR(160),
  city VARCHAR(80),
  state VARCHAR(80),
  data_restriction_days INT DEFAULT 365,
  nearest_poi_radius_m INT DEFAULT 5000,
  min_address_distance_m INT DEFAULT 100,
  distance_variation_pct NUMERIC(5,2) DEFAULT 0,
  default_language VARCHAR(8) DEFAULT 'en',
  theme_tokens JSONB DEFAULT '{"primary":"#0e7a3d","accent":"#f2790d","logoUrl":"/images/vandetrack-logo.png"}'::jsonb,
  status VARCHAR(20) DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. RBAC ROLES & 150+ GRANULAR AUTHORITIES (TrackoBit-inspired)
CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  scope VARCHAR(40) NOT NULL CHECK (scope IN ('ADMIN','TRANSPORTER','USER','TECHNICIAN','SUPPORT')),
  is_system BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE role_authorities (
  role_id UUID REFERENCES roles(id) ON DELETE CASCADE,
  authority_code VARCHAR(80) NOT NULL,
  PRIMARY KEY (role_id, authority_code)
);

-- 3. USERS
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role_id UUID REFERENCES roles(id),
  name VARCHAR(140) NOT NULL,
  email VARCHAR(160) UNIQUE,
  phone VARCHAR(30),
  password_hash TEXT NOT NULL,
  safety_pin_hash TEXT,
  mode_preference VARCHAR(20) DEFAULT 'BUSINESS' CHECK (mode_preference IN ('BUSINESS','PERSONAL')),
  language VARCHAR(8) DEFAULT 'en',
  preferences JSONB DEFAULT '{"mapLayer":"street","speedUnit":"km/h","distanceUnit":"km","timezone":"Asia/Kolkata","format12h":true}'::jsonb,
  readonly BOOLEAN DEFAULT FALSE,
  limit_commands BOOLEAN DEFAULT FALSE,
  disabled BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. PREPAID COIN / CREDIT WALLET + ALERT WALLET
CREATE TABLE coin_wallets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID UNIQUE NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  coin_balance INT NOT NULL DEFAULT 0,
  alert_wallet_inr NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE coin_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wallet_id UUID NOT NULL REFERENCES coin_wallets(id) ON DELETE CASCADE,
  counterparty_tenant_id UUID REFERENCES tenants(id),
  tx_type VARCHAR(20) NOT NULL CHECK (tx_type IN ('CREDIT','DEBIT','TRANSFER_IN','TRANSFER_OUT','REFUND')),
  wallet_kind VARCHAR(12) NOT NULL DEFAULT 'COIN' CHECK (wallet_kind IN ('COIN','ALERT_INR')),
  amount NUMERIC(12,2) NOT NULL,
  reference_note TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. HARDWARE DEVICES & M2M SIM / eSIM INVENTORY
CREATE TABLE devices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  imei VARCHAR(24) UNIQUE NOT NULL,
  vts_number VARCHAR(40),
  model VARCHAR(80) NOT NULL,
  protocol VARCHAR(40) NOT NULL DEFAULT 'AIS140', -- AIS140, GT06, OBD, DASHCAM
  is_ais140 BOOLEAN DEFAULT FALSE,
  has_navic BOOLEAN DEFAULT FALSE,
  traccar_device_id INT,
  wiring_config JSONB DEFAULT '{"ignitionPositive":true,"acWire":false,"analogSensor":false,"relayImmobilizer":false,"sosButton":false}'::jsonb,
  status VARCHAR(24) DEFAULT 'STOCK' CHECK (status IN ('STOCK','ASSIGNED','INSTALLED','FAULTY','DECOMMISSIONED')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE sim_cards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  slot VARCHAR(12) DEFAULT 'PRIMARY' CHECK (slot IN ('PRIMARY','SECONDARY','ESIM')),
  iccid VARCHAR(32) UNIQUE,
  msisdn VARCHAR(24),
  provider VARCHAR(40), -- Airtel IoT, Jio, Vi, BSNL
  apn VARCHAR(80),
  plan_expiry DATE,
  status VARCHAR(20) DEFAULT 'ACTIVE'
);

-- 6. DRIVERS
CREATE TABLE drivers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(140) NOT NULL,
  phone VARCHAR(30),
  license_number VARCHAR(40),
  license_expiry DATE,
  rfid_tag VARCHAR(60),
  rag_score NUMERIC(5,2) DEFAULT 90.00,
  safety_grade CHAR(1) DEFAULT 'G' CHECK (safety_grade IN ('R','A','G')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. VEHICLES
CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id UUID UNIQUE REFERENCES devices(id) ON DELETE SET NULL,
  driver_id UUID REFERENCES drivers(id) ON DELETE SET NULL,
  reg_number VARCHAR(24) UNIQUE NOT NULL,
  alias VARCHAR(80),
  category VARCHAR(40) NOT NULL DEFAULT 'TRUCK', -- CAR, BIKE, TRUCK, BUS, SCHOOL_BUS, EV, CAB, JCB
  group_name VARCHAR(80),
  chassis_number VARCHAR(50),
  engine_number VARCHAR(50),
  fuel_tank_liters NUMERIC(8,2) DEFAULT 0,
  odometer_km NUMERIC(12,2) DEFAULT 0,
  safe_parking_enabled BOOLEAN DEFAULT FALSE,
  safe_parking_schedule JSONB DEFAULT '{"enabled":false,"start":"22:00","end":"06:00"}'::jsonb,
  immobilized BOOLEAN DEFAULT FALSE,
  plan_term VARCHAR(20) DEFAULT 'YEARLY',
  plan_start DATE,
  plan_expiry DATE,
  custom_fields JSONB DEFAULT '{}'::jsonb,
  status VARCHAR(24) DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRING','GRACE','SUSPENDED','DISABLED')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. DOCUMENT VAULT (RC, Insurance, PUC, Permit, Fitness, DL)
CREATE TABLE vehicle_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  doc_type VARCHAR(30) NOT NULL,
  doc_number VARCHAR(60),
  issue_date DATE,
  expiry_date DATE NOT NULL,
  file_url TEXT,
  reminder_days INT DEFAULT 15,
  status VARCHAR(20) DEFAULT 'VALID',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. TIMESCALEDB TELEMETRY HYPERTABLE (Millions of GPS rows)
CREATE TABLE positions (
  recorded_at TIMESTAMPTZ NOT NULL,
  server_at TIMESTAMPTZ DEFAULT NOW(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id),
  geom GEOGRAPHY(POINT, 4326) NOT NULL,
  speed_kmph NUMERIC(6,2) DEFAULT 0,
  heading NUMERIC(5,2) DEFAULT 0,
  altitude_m NUMERIC(7,2) DEFAULT 0,
  ignition BOOLEAN DEFAULT FALSE,
  ac_on BOOLEAN DEFAULT FALSE,
  door_open BOOLEAN DEFAULT FALSE,
  charging BOOLEAN DEFAULT FALSE,
  odometer_km NUMERIC(12,2) DEFAULT 0,
  external_voltage NUMERIC(5,2),
  battery_pct NUMERIC(5,2),
  satellites INT,
  fuel_liters NUMERIC(8,2),
  temp_c NUMERIC(5,2),
  humidity_pct NUMERIC(5,2),
  address_cache TEXT,
  sensors JSONB DEFAULT '{}'::jsonb,
  PRIMARY KEY (recorded_at, vehicle_id)
);

SELECT create_hypertable('positions', 'recorded_at', if_not_exists => TRUE);
CREATE INDEX idx_positions_vehicle_time ON positions (vehicle_id, recorded_at DESC);
CREATE INDEX idx_positions_geom ON positions USING GIST (geom);

-- 10. GEOFENCES (PostGIS — Polygon, Circle, Rectangle, Corridor/Road Fence + KML)
CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code VARCHAR(32),
  name VARCHAR(120) NOT NULL,
  group_name VARCHAR(80),
  category VARCHAR(24) NOT NULL CHECK (category IN ('AREA','STAY_IN','STAY_AWAY','RISKY','CORRIDOR')),
  shape_type VARCHAR(20) NOT NULL CHECK (shape_type IN ('CIRCLE','POLYGON','RECTANGLE','CORRIDOR')),
  geom GEOMETRY(GEOMETRY, 4326) NOT NULL,
  radius_m INT DEFAULT 0,
  tolerance_m INT DEFAULT 100,
  speed_limit_kmph INT,
  transit_time_days INT DEFAULT 1,
  color VARCHAR(12) DEFAULT '#0e7a3d',
  is_public BOOLEAN DEFAULT TRUE,
  assigned_vehicle_ids UUID[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_geofences_geom ON geofences USING GIST (geom);

-- 11. POINTS OF INTEREST (POI)
CREATE TABLE pois (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(40) NOT NULL,
  icon VARCHAR(40) DEFAULT 'warehouse',
  geom GEOGRAPHY(POINT, 4326) NOT NULL,
  tolerance_m INT DEFAULT 100,
  address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. ALERT RULES (27+ Types + 11 Template Tokens) & ALERTS LOG
CREATE TABLE alert_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  event_type VARCHAR(50) NOT NULL,
  condition_op VARCHAR(12), -- EQ, GT, LT, GTE, LTE, RANGE
  threshold_value NUMERIC(12,2),
  threshold_max NUMERIC(12,2),
  geofence_filter VARCHAR(20) DEFAULT 'ANY', -- ANY, INSIDE_ANY, OUTSIDE_ANY
  trip_filter VARCHAR(20) DEFAULT 'ANY',     -- ANY, ON_TRIP, OFF_TRIP
  channels JSONB DEFAULT '{"push":true,"sound":true,"whatsapp":false,"sms":false,"email":false,"telegram":false}'::jsonb,
  cooldown_seconds INT DEFAULT 180,
  message_template TEXT DEFAULT '{VehicleNumber} ({Status}): {Speed} km/h at {Address} ({Time})',
  enabled BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  rule_id UUID REFERENCES alert_rules(id) ON DELETE SET NULL,
  event_type VARCHAR(50) NOT NULL,
  category VARCHAR(16) DEFAULT 'STANDARD' CHECK (category IN ('STANDARD','AI')),
  severity VARCHAR(12) DEFAULT 'INFO' CHECK (severity IN ('INFO','WARN','CRITICAL')),
  title VARCHAR(160) NOT NULL,
  message TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  ack_status VARCHAR(16) DEFAULT 'NEW' CHECK (ack_status IN ('NEW','SEEN','RESOLVED')),
  delivery_status JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. TRIPS, BILLING/INVOICES, JOBSHEETS, AIS-140 CERTS, CRM & SUPPORT
CREATE TABLE trips (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  driver_id UUID REFERENCES drivers(id),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  distance_km NUMERIC(10,2) DEFAULT 0,
  avg_speed_kmph NUMERIC(6,2) DEFAULT 0,
  max_speed_kmph NUMERIC(6,2) DEFAULT 0,
  idle_minutes INT DEFAULT 0,
  stop_count INT DEFAULT 0,
  classification VARCHAR(20) DEFAULT 'BUSINESS'
);

CREATE TABLE invoices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_number VARCHAR(40) UNIQUE NOT NULL,
  target_type VARCHAR(16) CHECK (target_type IN ('VEHICLE','TRANSPORTER')),
  target_ref VARCHAR(80),
  subtotal_inr NUMERIC(12,2) NOT NULL,
  gst_pct NUMERIC(5,2) DEFAULT 18.00,
  gst_inr NUMERIC(12,2) NOT NULL,
  total_inr NUMERIC(12,2) NOT NULL,
  razorpay_order_id VARCHAR(80),
  razorpay_payment_id VARCHAR(80),
  payment_mode VARCHAR(30),
  status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','PARTIAL','CANCELLED')),
  due_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE job_sheets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  technician_id UUID REFERENCES users(id),
  job_type VARCHAR(30) NOT NULL CHECK (job_type IN ('NEW_INSTALLATION','SIM_CHANGE','DEVICE_CHANGE','WIRE','PAYMENT_COLLECTION','UPLOAD_DOCUMENTS','OTHER')),
  status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING','IN_PROGRESS','COMPLETED','CANCELLED')),
  notes TEXT,
  photos JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE fitment_certificates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id),
  certificate_no VARCHAR(48) UNIQUE NOT NULL,
  rto_code VARCHAR(20),
  sos_count INT DEFAULT 2,
  iccid VARCHAR(32),
  fitment_images JSONB DEFAULT '[]'::jsonb,
  vendor_logos JSONB DEFAULT '[]'::jsonb,
  valid_until DATE,
  issued_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE enquiries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  lead_name VARCHAR(120) NOT NULL,
  phone VARCHAR(30),
  city VARCHAR(80),
  vehicle_count INT DEFAULT 1,
  stage VARCHAR(24) DEFAULT 'NEW' CHECK (stage IN ('NEW','CONTACTED','DEMO','NEGOTIATION','WON','LOST')),
  notes TEXT,
  next_followup_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE support_tickets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  ticket_type VARCHAR(40) NOT NULL, -- VEHICLE_OFFLINE, ACCOUNT_RELATED, SOFTWARE_DEMO, VIDEO_DEMO, FEATURE_EXPLAIN, SOFTWARE_ERROR
  subject VARCHAR(180) NOT NULL,
  description TEXT,
  status VARCHAR(20) DEFAULT 'OPEN' CHECK (status IN ('OPEN','ASSIGNED','RESOLVED','CLOSED')),
  sla_due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE call_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id),
  contact_type VARCHAR(20), -- DRIVER, DEALER, ENQUIRY, CLIENT
  contact_phone VARCHAR(30),
  provider VARCHAR(24) DEFAULT 'EXOTEL',
  provider_call_sid VARCHAR(80),
  duration_sec INT DEFAULT 0,
  recording_url TEXT,
  outcome VARCHAR(40),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE announcements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  target_scope VARCHAR(30) DEFAULT 'ALL_TRANSPORTERS',
  message_type VARCHAR(12) DEFAULT 'TEXT' CHECK (message_type IN ('TEXT','IMAGE')),
  title VARCHAR(140) NOT NULL,
  body TEXT,
  image_url TEXT,
  valid_until TIMESTAMPTZ,
  require_profile_update BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE scheduled_reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  report_key VARCHAR(60) NOT NULL,
  frequency VARCHAR(20) NOT NULL CHECK (frequency IN ('DAILY','WEEKLY','MONTHLY')),
  send_time VARCHAR(8) DEFAULT '08:00',
  channels JSONB DEFAULT '{"email":true,"whatsapp":false}'::jsonb,
  format VARCHAR(10) DEFAULT 'PDF',
  recipients TEXT[],
  enabled BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 14. ALERT PREFERENCES & UNREGISTERED HARDWARE QUEUE
CREATE TABLE alert_preferences (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  push_enabled BOOLEAN DEFAULT TRUE,
  sound_enabled BOOLEAN DEFAULT TRUE,
  sound_volume_pct INT DEFAULT 80,
  whatsapp_enabled BOOLEAN DEFAULT TRUE,
  sms_enabled BOOLEAN DEFAULT FALSE,
  email_enabled BOOLEAN DEFAULT TRUE,
  quiet_hours_enabled BOOLEAN DEFAULT FALSE,
  quiet_start VARCHAR(8) DEFAULT '23:00',
  quiet_end VARCHAR(8) DEFAULT '06:00',
  default_cooldown_sec INT DEFAULT 180,
  digest_email VARCHAR(160),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE unregistered_devices (
  imei VARCHAR(24) PRIMARY KEY,
  protocol VARCHAR(20) NOT NULL CHECK (protocol IN ('AIS140','GT06')),
  remote_ip VARCHAR(64),
  packet_count INT DEFAULT 1,
  last_lat DOUBLE PRECISION,
  last_lng DOUBLE PRECISION,
  last_speed_kmph NUMERIC(6,2),
  first_seen_at TIMESTAMPTZ DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable PostgreSQL Row-Level Security on tenant-owned tables with recursive hierarchy policies
CREATE OR REPLACE FUNCTION is_tenant_accessible(target_tenant UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  WITH RECURSIVE tree AS (
    SELECT id FROM tenants WHERE id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID
    UNION ALL
    SELECT t.id FROM tenants t JOIN tree ON t.parent_id = tree.id
  )
  SELECT EXISTS (SELECT 1 FROM tree WHERE id = target_tenant);
$$;

ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE geofences ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vehicles_tenant_policy ON vehicles;
CREATE POLICY vehicles_tenant_policy ON vehicles
  USING (is_tenant_accessible(tenant_id))
  WITH CHECK (is_tenant_accessible(tenant_id));

DROP POLICY IF EXISTS geofences_tenant_policy ON geofences;
CREATE POLICY geofences_tenant_policy ON geofences
  USING (is_public = TRUE OR is_tenant_accessible(tenant_id))
  WITH CHECK (is_tenant_accessible(tenant_id));

DROP POLICY IF EXISTS alerts_tenant_policy ON alerts;
CREATE POLICY alerts_tenant_policy ON alerts
  USING (is_tenant_accessible(tenant_id))
  WITH CHECK (is_tenant_accessible(tenant_id));

DROP POLICY IF EXISTS invoices_tenant_policy ON invoices;
CREATE POLICY invoices_tenant_policy ON invoices
  USING (is_tenant_accessible(tenant_id))
  WITH CHECK (is_tenant_accessible(tenant_id));

-- Durable application CRUD snapshot table (guarantees zero state loss on VPS restarts)
CREATE TABLE IF NOT EXISTS vt_app_state (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
