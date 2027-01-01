export type TabKey =
  | 'vehicles'
  | 'map'
  | 'reports'
  | 'alerts'
  | 'drivers'
  | 'geofences'
  | 'dealer'
  | 'account';

export type LangKey = 'en' | 'hi' | 'ta';
export type UserMode = 'BUSINESS' | 'PERSONAL';

export interface LatLng {
  lat: number;
  lng: number;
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
  category: 'CAR' | 'BIKE' | 'TRUCK' | 'BUS' | 'SCHOOL_BUS' | 'EV' | 'CAB' | 'TEMP_VAN';
  groupName: string;
  imei: string;
  vtsNumber?: string;
  protocol: string;
  deviceModel: string;
  isAis140: boolean;
  hasNavic: boolean;
  hasRealHardwareStream?: boolean;
  lastFixAt?: string;
  simNumber: string;
  simProvider: string;
  simApn: string;
  secondarySimNumber?: string;
  secondarySimProvider?: string;
  secondarySimApn?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  status: 'MOVING' | 'IDLE' | 'PARKED' | 'NO_DATA' | 'EXPIRED' | 'DISABLED';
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
  fuelConsumedL: number;
  fuelFillL: number;
  fuelTheftL: number;
  mileageKmpl: number;
  secondaryEngineOn: boolean;
  safeParking: { enabled: boolean; scheduleEnabled: boolean; start: string; end: string };
  immobilized: boolean;
  planTerm: string;
  planExpiry: string;
  telemetry: TelemetryPoint;
  playbackHistory: TelemetryPoint[];
  attributes?: Record<string, string>;
}

export interface Tenant {
  id: string;
  parentId: string | null;
  name: string;
  type: string;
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
  defaultLanguage: LangKey;
  theme: { primary: string; accent: string; brandName: string; logoUrl: string };
  vehicleCount: number;
  totalHierarchyVehicles?: number;
  subTenantCount?: number;
  status: string;
  username?: string;
  address?: string;
  subscriptionStartDate?: string;
  subscriptionDueDate?: string;
  createdAt?: string;
}

export interface Geofence {
  id: string;
  code: string;
  name: string;
  groupName: string;
  category: 'AREA' | 'STAY_IN' | 'STAY_AWAY' | 'RISKY' | 'CORRIDOR';
  shape: 'CIRCLE' | 'POLYGON' | 'RECTANGLE' | 'CORRIDOR';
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
  name: string;
  category: string;
  lat: number;
  lng: number;
  toleranceM: number;
  address: string;
  visitsToday: number;
}

export interface AlertItem {
  id: string;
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
  name: string;
  eventType: string;
  conditionOp: string;
  thresholdValue: number;
  thresholdMax?: number;
  geofenceFilter: string;
  tripFilter: string;
  channels: { push: boolean; sound: boolean; whatsapp: boolean; sms: boolean; email: boolean; telegram: boolean };
  cooldownSeconds: number;
  messageTemplate: string;
  enabled: boolean;
}

export interface Driver {
  id: string;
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

export interface VehicleDocument {
  id: string;
  vehicleId: string;
  regNumber: string;
  docType: string;
  docNumber: string;
  issueDate: string;
  expiryDate: string;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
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

export interface VehicleExpense {
  id: string;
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

export interface CoinTransaction {
  id: string;
  counterpartyName: string;
  walletKind: 'COIN' | 'ALERT_INR';
  txType: string;
  amount: number;
  note: string;
  createdAt: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  tenantId?: string;
  tenantName: string;
  targetType: string;
  targetRef: string;
  subtotalInr: number;
  gstPct: number;
  gstInr: number;
  totalInr: number;
  gstMode?: 'CGST_SGST' | 'IGST';
  buyerGstin?: string;
  paymentMode: string;
  status: string;
  dueDate: string;
  createdAt: string;
}

export interface JobSheet {
  id: string;
  vehicleReg: string;
  technicianName: string;
  technicianPhone: string;
  jobType: string;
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
  copies: string[];
  panNumber?: string;
  aadhaarLast4?: string;
  fitmentImages?: string[];
}

export interface SupportTicket {
  id: string;
  tenantId?: string;
  ticketNo: string;
  tenantName: string;
  vehicleReg?: string;
  ticketType: string;
  subject: string;
  status: string;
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
  stage: string;
  nextFollowup: string;
  notes: string;
}

export interface CallLog {
  id: string;
  tenantId?: string;
  contactName: string;
  contactType: string;
  phone: string;
  durationSec: number;
  provider: string;
  outcome: string;
  createdAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  targetScope: string;
  messageType: string;
  validUnit: string;
  validCount: number;
  requireProfileUpdate: boolean;
  createdAt: string;
}

export interface AuthorityMeta {
  code: string;
  label: string;
  category: string;
  description: string;
  enforcedOnApi: boolean;
}

export interface SafeUserRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  roleId: string;
  authorities: string[];
  createdAt?: string;
}

export interface RoleDefinition {
  id: string;
  name: string;
  scope: 'ADMIN' | 'TRANSPORTER' | 'USER' | 'TECHNICIAN' | 'SUPPORT' | string;
  description?: string;
  isSystem?: boolean;
  userCount: number;
  authorities: string[];
}

export interface ScheduledReport {
  id: string;
  reportKey: string;
  title: string;
  frequency: string;
  sendTime: string;
  format: string;
  channels: { email: boolean; whatsapp: boolean };
  recipients: string;
  enabled: boolean;
}

export interface ReportCatalogGroup {
  group: string;
  items: { key: string; label: string; description: string; phase: string }[];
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

export interface BootstrapPayload {
  brand: Tenant;
  simulatorEnabled?: boolean;
  counts: Record<string, number>;
  tenants: Tenant[];
  vehicles: Vehicle[];
  geofences: Geofence[];
  pois: Poi[];
  alerts: AlertItem[];
  alertRules: AlertRule[];
  alertPreferences?: AlertPreferences;
  alertMeta: { eventTypes: string[]; templateTokens: string[] };
  unregisteredDevices?: UnregisteredDevice[];
  drivers: Driver[];
  documents: VehicleDocument[];
  tolls: TollRecord[];
  expenses?: VehicleExpense[];
  coinTransactions: CoinTransaction[];
  invoices: Invoice[];
  jobSheets: JobSheet[];
  fitmentCertificates: FitmentCertificate[];
  tickets: SupportTicket[];
  enquiries: EnquiryLead[];
  callLogs: CallLog[];
  announcements: Announcement[];
  roles: RoleDefinition[];
  users?: SafeUserRecord[];
  authorityCatalog?: AuthorityMeta[];
  scheduledReports: ScheduledReport[];
  reportCatalog: ReportCatalogGroup[];
  commandLogs: { id: string; vehicleId: string; regNumber: string; command: string; channel: string; status: string; detail: string; createdAt: string }[];
}
