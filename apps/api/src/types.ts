export type TenantType =
  | 'SUPER_ADMIN'
  | 'MASTER_RESELLER'
  | 'RESELLER'
  | 'DEALER'
  | 'SUB_DEALER'
  | 'CLIENT'
  | 'PERSONAL';

export type VehicleCategory =
  | 'CAR'
  | 'BIKE'
  | 'TRUCK'
  | 'BUS'
  | 'SCHOOL_BUS'
  | 'EV'
  | 'CAB'
  | 'TEMP_VAN';

export type VehicleLiveStatus =
  | 'MOVING'
  | 'IDLE'
  | 'PARKED'
  | 'NO_DATA'
  | 'EXPIRED'
  | 'DISABLED';

export type GeofenceCategory = 'AREA' | 'STAY_IN' | 'STAY_AWAY' | 'RISKY' | 'CORRIDOR';
export type GeofenceShape = 'CIRCLE' | 'POLYGON' | 'RECTANGLE' | 'CORRIDOR';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Tenant {
  id: string;
  parentId: string | null;
  name: string;
  type: TenantType;
  customDomain: string;
  gstin?: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  coinBalance: number;
  alertWalletInr: number;
  dataRestrictionDays: number;
  nearestPoiRadiusM: number;
  minAddressDistanceM: number;
  defaultLanguage: 'en' | 'hi' | 'ta';
  theme: {
    primary: string;
    accent: string;
    brandName: string;
    logoUrl: string;
  };
  vehicleCount: number;
  totalHierarchyVehicles?: number;
  subTenantCount?: number;
  status: 'ACTIVE' | 'SUSPENDED';
  username?: string;
  timezone?: string;
  inactiveTimeHours?: number;
  address?: string;
  subscriptionStartDate?: string;
  subscriptionDueDate?: string;
  subscriptionExtendDate?: string;
  subscriptionExpiryCount?: number;
  overwriteSubscriptionForAll?: boolean;
  inactiveAfterExpiry?: boolean;
  createdAt: string;
}

export interface Driver {
  id: string;
  tenantId: string;
  name: string;
  phone: string;
  licenseNumber: string;
  licenseExpiry: string;
  rfidTag: string;
  ragScore: number;
  safetyGrade: 'R' | 'A' | 'G';
  harshBraking: number;
  rapidAccel: number;
  overspeedCount: number;
  assignedVehicleId?: string;
}

export interface TelemetryPoint {
  lat: number;
  lng: number;
  speedKmph: number;
  heading: number;
  ignition: boolean;
  acOn: boolean;
  doorOpen: boolean;
  charging: boolean;
  externalVoltage: number;
  batteryPct: number;
  satellites: number;
  fuelLiters: number;
  fuelCapacity: number;
  tempC?: number;
  humidityPct?: number;
  socPct?: number;
  recordedAt: string;
  address: string;
  geofenceRelative?: string;
}

export interface Vehicle {
  id: string;
  tenantId: string;
  regNumber: string;
  alias: string;
  category: VehicleCategory;
  groupName: string;
  imei: string;
  vtsNumber?: string;
  protocol: 'GT06' | 'AIS140' | 'OBD' | 'DASHCAM' | 'TELTONIKA' | 'TK103';
  deviceModel: string;
  isAis140: boolean;
  hasNavic: boolean;
  hasRealHardwareStream?: boolean;
  traccarDeviceId?: number;
  lastFixAt?: string;
  simNumber: string;
  simProvider: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  simApn: string;
  secondarySimNumber?: string;
  secondarySimProvider?: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  secondarySimApn?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  status: VehicleLiveStatus;
  statusSince: string;
  lastUpdate: string;
  odometerKm: number;
  todayKm: number;
  todayMovingMin: number;
  todayIdleMin: number;
  todayParkedMin: number;
  avgSpeedKmph: number;
  maxSpeedKmph: number;
  overspeedKm: number;
  stopsCount: number;
  statsDateIst?: string;
  fuelConsumedL: number;
  fuelFillL: number;
  fuelTheftL: number;
  mileageKmpl: number;
  secondaryEngineOn: boolean;
  safeParking: {
    enabled: boolean;
    scheduleEnabled: boolean;
    start: string;
    end: string;
  };
  immobilized: boolean;
  planTerm: 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
  planExpiry: string;
  telemetry: TelemetryPoint;
  routeIndex?: number;
  routeKey?: string;
  playbackHistory: TelemetryPoint[];
  attributes?: Record<string, string>;
}

export interface Geofence {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  groupName: string;
  category: GeofenceCategory;
  shape: GeofenceShape;
  center: LatLng;
  radiusM: number;
  points: LatLng[];
  toleranceM: number;
  speedLimitKmph?: number;
  transitTimeDays: number;
  isPublic: boolean;
  color: string;
  badge: string;
  address: string;
  assignedVehicleCount: number;
  insideVehicleCount?: number;
  insideVehicleRegs?: string[];
}

export interface Poi {
  id: string;
  tenantId: string;
  name: string;
  category: 'DEPOT' | 'CLIENT' | 'FUEL' | 'WORKSHOP' | 'SCHOOL' | 'TOLL' | 'WAREHOUSE';
  lat: number;
  lng: number;
  toleranceM: number;
  address: string;
  visitsToday: number;
}

export interface AlertItem {
  id: string;
  tenantId: string;
  vehicleId: string;
  regNumber: string;
  type: string;
  category: 'STANDARD' | 'AI';
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  title: string;
  subtitle: string;
  badge: string;
  badgeColor: string;
  lat: number;
  lng: number;
  geofenceName?: string;
  channels: string[];
  ackStatus: 'NEW' | 'SEEN' | 'RESOLVED';
  createdAt: string;
}

export interface AlertRule {
  id: string;
  tenantId: string;
  name: string;
  eventType: string;
  conditionOp: 'EQ' | 'GT' | 'LT' | 'GTE' | 'LTE' | 'RANGE';
  thresholdValue: number;
  thresholdMax?: number;
  geofenceFilter: 'ANY' | 'INSIDE_ANY' | 'OUTSIDE_ANY';
  tripFilter: 'ANY' | 'ON_TRIP' | 'OFF_TRIP';
  channels: {
    push: boolean;
    sound: boolean;
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
    telegram: boolean;
  };
  cooldownSeconds: number;
  messageTemplate: string;
  enabled: boolean;
}

export interface CoinTransaction {
  id: string;
  tenantId: string;
  counterpartyName: string;
  walletKind: 'COIN' | 'ALERT_INR';
  txType: 'CREDIT' | 'DEBIT' | 'TRANSFER_IN' | 'TRANSFER_OUT';
  amount: number;
  note: string;
  createdAt: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  tenantId: string;
  tenantName: string;
  targetType: 'VEHICLE' | 'TRANSPORTER';
  targetRef: string;
  subtotalInr: number;
  gstPct: number;
  gstInr: number;
  totalInr: number;
  gstMode?: 'CGST_SGST' | 'IGST';
  buyerGstin?: string;
  paymentMode: 'RAZORPAY_UPI' | 'CARD' | 'NEFT' | 'CASH_TECH' | 'PENDING';
  status: 'PAID' | 'PENDING' | 'PARTIAL';
  dueDate: string;
  createdAt: string;
}

export interface JobSheet {
  id: string;
  tenantId: string;
  vehicleReg: string;
  technicianName: string;
  technicianPhone: string;
  jobType:
    | 'NEW_INSTALLATION'
    | 'SIM_CHANGE'
    | 'DEVICE_CHANGE'
    | 'WIRE'
    | 'PAYMENT_COLLECTION'
    | 'UPLOAD_DOCUMENTS'
    | 'OTHER';
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  notes: string;
  city: string;
  scheduledAt: string;
}

export interface FitmentCertificate {
  id: string;
  tenantId?: string;
  certificateNo: string;
  vehicleReg: string;
  vehicleCategory: string;
  chassisNumber: string;
  engineNumber: string;
  rtoCode: string;
  imei: string;
  iccid: string;
  deviceModel: string;
  sosCount: number;
  hasNavic: boolean;
  vendorName: string;
  dealerName: string;
  issuedAt: string;
  validUntil: string;
  copies: ['DEALER', 'CUSTOMER', 'DEPARTMENT'];
  panNumber?: string;
  aadhaarLast4?: string;
  fitmentImages?: string[];
}

export interface VehicleDocument {
  id: string;
  vehicleId: string;
  regNumber: string;
  docType: 'RC' | 'INSURANCE' | 'PUC' | 'PERMIT' | 'FITNESS' | 'AIS140_CERT' | 'DL';
  docNumber: string;
  issueDate: string;
  expiryDate: string;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
}

export interface SupportTicket {
  id: string;
  tenantId?: string;
  ticketNo: string;
  tenantName: string;
  vehicleReg?: string;
  ticketType:
    | 'VEHICLE_OFFLINE'
    | 'ACCOUNT_RELATED'
    | 'SOFTWARE_DEMO'
    | 'VIDEO_DEMO'
    | 'FEATURE_EXPLAIN'
    | 'SOFTWARE_ERROR';
  subject: string;
  status: 'OPEN' | 'ASSIGNED' | 'RESOLVED';
  slaDueAt: string;
  createdAt: string;
}

export interface EnquiryLead {
  id: string;
  tenantId?: string;
  leadName: string;
  company: string;
  phone: string;
  city: string;
  vehicleCount: number;
  stage: 'NEW' | 'CONTACTED' | 'DEMO' | 'NEGOTIATION' | 'WON';
  nextFollowup: string;
  notes: string;
}

export interface CallLog {
  id: string;
  tenantId?: string;
  contactName: string;
  contactType: 'DRIVER' | 'DEALER' | 'ENQUIRY' | 'CLIENT';
  phone: string;
  durationSec: number;
  provider: 'EXOTEL' | 'KNOWLARITY';
  outcome: string;
  createdAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  targetScope: 'ALL_TRANSPORTERS' | 'DEALERS' | 'CLIENTS';
  messageType: 'TEXT' | 'IMAGE';
  validUnit: 'HOURS' | 'DAYS';
  validCount: number;
  requireProfileUpdate: boolean;
  createdAt: string;
}

export interface TollRecord {
  id: string;
  tenantId?: string;
  vehicleReg: string;
  tollPlaza: string;
  highway: string;
  amountInr: number;
  passedAt: string;
  fastagRef: string;
}

export interface RoleDefinition {
  id: string;
  name: string;
  scope: 'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT';
  description?: string;
  isSystem?: boolean;
  userCount: number;
  authorities: string[];
}

export interface ShareLinkRecord {
  token: string;
  vehicleId: string;
  regNumber: string;
  expiresAt: string;
  url: string;
}

export interface CommandLog {
  id: string;
  vehicleId: string;
  regNumber: string;
  command: string;
  channel: 'GPRS' | 'SMS';
  status: 'ACKED' | 'SENT' | 'REJECTED';
  detail: string;
  createdAt: string;
}

export interface ScheduledReport {
  id: string;
  tenantId?: string;
  reportKey: string;
  title: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  sendTime: string;
  format: 'PDF' | 'EXCEL' | 'CSV';
  channels: { email: boolean; whatsapp: boolean };
  recipients: string;
  enabled: boolean;
  lastSentDate?: string;
}

export interface AlertPreferences {
  pushEnabled: boolean;
  soundEnabled: boolean;
  soundVolumePct: number;
  whatsappEnabled: boolean;
  smsEnabled: boolean;
  emailEnabled: boolean;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  defaultCooldownSec: number;
  digestEmail: string;
}

export interface UnregisteredDevice {
  imei: string;
  protocol: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103';
  remoteIp: string;
  packetCount: number;
  lastLat?: number;
  lastLng?: number;
  lastSpeedKmph?: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface DeviceStockItem {
  id: string;
  tenantId: string;
  imei: string;
  protocol: 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103';
  deviceModel: string;
  vtsNumber?: string;
  iccid?: string;
  simNumber: string;
  simProvider: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  simApn: string;
  secondarySimNumber?: string;
  secondarySimProvider?: 'Airtel IoT' | 'Jio' | 'Vi' | 'BSNL';
  secondarySimApn?: string;
  isAis140: boolean;
  hasNavic: boolean;
  sosCount: number;
  status: 'STOCK' | 'ASSIGNED';
  assignedVehicleId?: string;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  roleId: string;
  authorities: string[];
  passwordHash: string;
  safetyPinHash: string;
  createdAt: string;
}

export interface VehicleExpense {
  id: string;
  tenantId: string;
  vehicleId: string;
  regNumber: string;
  category: 'FUEL' | 'SERVICE' | 'TOLL' | 'INSURANCE' | 'TYRE' | 'PERMIT' | 'OTHER';
  amountInr: number;
  odometerKm?: number;
  vendor?: string;
  notes?: string;
  spentAt: string;
  createdAt: string;
}

export interface OutboundWebhook {
  id: string;
  tenantId: string;
  name: string;
  url: string;
  secret: string;
  events: ('position' | 'alert' | 'vehicle')[];
  enabled: boolean;
  lastStatus?: number | null;
  lastTriggeredAt?: string;
  createdAt: string;
}
