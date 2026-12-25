import { z } from 'zod';

export const LoginSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(4, 'Password is required'),
});

export const ChangePinSchema = z.object({
  currentPin: z.string().regex(/^\d{4,6}$/, 'Current PIN must be 4–6 digits'),
  newPin: z.string().regex(/^\d{4,6}$/, 'New PIN must be 4–6 digits'),
});

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(128),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

export const SimulatePacketSchema = z.object({
  protocol: z.enum(['AIS140', 'GT06']).default('AIS140'),
  imei: z.string().trim().regex(/^\d{15}$/, 'IMEI must be exactly 15 digits'),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speedKmph: z.number().finite().min(0).max(240).default(0),
});

export const CreateVehicleSchema = z.object({
  regNumber: z.string().trim().min(4, 'Vehicle registration number required').max(20),
  alias: z.string().trim().max(60).optional(),
  category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).default('CAR'),
  groupName: z.string().trim().max(40).optional(),
  imei: z.string().trim().regex(/^\d{15}$/, 'IMEI must be exactly 15 digits'),
  vtsNumber: z.string().trim().max(32).optional(),
  protocol: z.enum(['AIS140', 'GT06', 'OBD', 'DASHCAM']).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  isAis140: z.boolean().optional(),
  hasNavic: z.boolean().optional(),
  simNumber: z.string().trim().min(10, 'SIM number must be at least 10 digits').max(20),
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  simApn: z.string().trim().max(40).optional(),
  driverName: z.string().trim().max(60).optional(),
  driverPhone: z.string().trim().max(20).optional(),
  tenantId: z.string().trim().optional(),
  planTerm: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']).optional(),
  odometerKm: z.number().min(0).max(2_000_000).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  address: z.string().trim().max(120).optional(),
});

export const UpdateVehicleSchema = z.object({
  alias: z.string().trim().min(1).max(60).optional(),
  category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).optional(),
  groupName: z.string().trim().max(40).optional(),
  driverName: z.string().trim().max(60).optional(),
  driverPhone: z.string().trim().max(20).optional(),
  simNumber: z.string().trim().min(10).max(20).optional(),
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  protocol: z.enum(['AIS140', 'GT06', 'OBD', 'DASHCAM']).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  isAis140: z.boolean().optional(),
  hasNavic: z.boolean().optional(),
  planTerm: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']).optional(),
  status: z.enum(['MOVING', 'IDLE', 'PARKED', 'NO_DATA', 'EXPIRED', 'DISABLED']).optional(),
});

export const ImmobilizeSchema = z.object({
  action: z.enum(['LOCK', 'UNLOCK']),
  otp: z.string().trim().min(4, 'Safety PIN is required').max(6),
});

export const WalletRechargeSchema = z.object({
  amountInr: z.number().finite().positive('Amount must be positive').max(500_000, 'Max ₹5,00,000 per transaction'),
});

export const CoinTransferSchema = z
  .object({
    fromTenantId: z.string().trim().optional(),
    toTenantId: z.string().trim().min(1, 'Target tenant required'),
    amount: z.number().int('Coins must be a whole number').positive('Coin amount must be positive').max(100_000),
    note: z.string().trim().max(120).optional(),
  })
  .refine((d) => !d.fromTenantId || d.fromTenantId !== d.toTenantId, {
    message: 'Cannot transfer coins to the same account',
  });

const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const GeofenceSchema = z
  .object({
    name: z.string().trim().min(2, 'Geofence name required').max(80),
    code: z.string().trim().max(20).optional(),
    groupName: z.string().trim().max(40).optional(),
    category: z.enum(['AREA', 'STAY_IN', 'STAY_AWAY', 'RISKY', 'CORRIDOR']).default('AREA'),
    shape: z.enum(['CIRCLE', 'POLYGON', 'RECTANGLE', 'CORRIDOR']).default('CIRCLE'),
    center: LatLngSchema.optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    radiusM: z.number().min(0).max(200_000).default(2000),
    points: z.array(LatLngSchema).default([]),
    toleranceM: z.number().min(0).max(5000).default(100),
    speedLimitKmph: z.number().min(10).max(200).optional(),
    transitTimeDays: z.number().min(0).max(365).default(1),
    isPublic: z.boolean().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be hex #RRGGBB').optional(),
    address: z.string().trim().max(120).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.shape === 'CIRCLE' && data.radiusM < 25) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Circle radius must be at least 25 meters' });
    }
    if ((data.shape === 'POLYGON' || data.shape === 'RECTANGLE') && data.points.length < 3) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${data.shape} requires at least 3 vertex points` });
    }
    if (data.shape === 'CORRIDOR' && data.points.length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Corridor requires at least 2 route points' });
    }
  });

export const UpdateGeofenceSchema = z.object({
  name: z.string().trim().min(2, 'Geofence name required').max(80).optional(),
  code: z.string().trim().max(20).optional(),
  groupName: z.string().trim().max(40).optional(),
  category: z.enum(['AREA', 'STAY_IN', 'STAY_AWAY', 'RISKY', 'CORRIDOR']).optional(),
  shape: z.enum(['CIRCLE', 'POLYGON', 'RECTANGLE', 'CORRIDOR']).optional(),
  center: LatLngSchema.optional(),
  radiusM: z.number().min(0).max(200_000).optional(),
  points: z.array(LatLngSchema).max(4000).optional(),
  toleranceM: z.number().min(0).max(5000).optional(),
  speedLimitKmph: z.union([z.number().min(10).max(200), z.null()]).optional(),
  transitTimeDays: z.number().min(0).max(365).optional(),
  isPublic: z.boolean().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be hex #RRGGBB').optional(),
  address: z.string().trim().max(120).optional(),
});

export const ImportKmlSchema = z.object({
  name: z.string().trim().min(2, 'Zone name required').max(80).default('Imported KML Zone'),
  kmlText: z.string().min(10, 'KML XML content required').max(200_000, 'KML payload too large (max 200 KB)'),
  category: z.enum(['AREA', 'STAY_IN', 'STAY_AWAY', 'RISKY', 'CORRIDOR']).default('AREA'),
});

export const AlertRuleSchema = z.object({
  name: z.string().trim().min(2, 'Rule name required').max(80),
  eventType: z.string().trim().min(2).max(60),
  conditionOp: z.enum(['EQ', 'GT', 'LT', 'GTE', 'LTE', 'RANGE']).default('GT'),
  thresholdValue: z.number().finite().min(-1000).max(1_000_000).default(80),
  thresholdMax: z.number().finite().min(-1000).max(1_000_000).optional(),
  geofenceFilter: z.enum(['ANY', 'INSIDE_ANY', 'OUTSIDE_ANY']).default('ANY'),
  tripFilter: z.enum(['ANY', 'ON_TRIP', 'OFF_TRIP']).default('ANY'),
  channels: z
    .object({
      push: z.boolean().default(true),
      sound: z.boolean().default(true),
      whatsapp: z.boolean().default(false),
      sms: z.boolean().default(false),
      email: z.boolean().default(false),
      telegram: z.boolean().default(false),
    })
    .optional(),
  cooldownSeconds: z.number().int().min(10).max(86400).optional(),
  messageTemplate: z.string().trim().min(2).max(320).optional(),
});

export const AlertBulkAckSchema = z.object({
  status: z.enum(['SEEN', 'RESOLVED']),
  category: z.enum(['STANDARD', 'AI', 'ALL']).optional(),
  ids: z.array(z.string().trim().min(1)).max(500).optional(),
});

export const AlertPreferencesSchema = z.object({
  pushEnabled: z.boolean().optional(),
  soundEnabled: z.boolean().optional(),
  soundVolumePct: z.number().min(0).max(100).optional(),
  whatsappEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  quietEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  defaultCooldownSec: z.number().min(10).max(86400).optional(),
  digestEmail: z.string().email().optional(),
});

export const OnboardDeviceSchema = z.object({
  regNumber: z.string().trim().min(4).max(20),
  alias: z.string().trim().max(60).optional(),
  category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).default('TRUCK'),
  simNumber: z.string().trim().min(10).max(20),
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  isAis140: z.boolean().optional(),
});

export const DriverSchema = z.object({
  name: z.string().trim().min(2, 'Driver name required').max(80),
  phone: z.string().trim().min(8, 'Valid phone number required').max(20),
  licenseNumber: z.string().trim().min(4, 'License number required').max(40),
  licenseExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  rfidTag: z.string().trim().max(40).optional(),
  assignedVehicleId: z.string().trim().optional(),
});

export const UpdateDriverSchema = z.object({
  name: z.string().trim().min(2, 'Driver name required').max(80).optional(),
  phone: z.string().trim().min(8, 'Valid phone number required').max(20).optional(),
  licenseNumber: z.string().trim().min(4, 'License number required').max(40).optional(),
  licenseExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
  rfidTag: z.string().trim().max(40).optional(),
  assignedVehicleId: z.union([z.string().trim(), z.null()]).optional(),
});

export const DocumentSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required'),
  docType: z.enum(['RC', 'INSURANCE', 'PUC', 'PERMIT', 'FITNESS', 'AIS140_CERT', 'DL']),
  docNumber: z.string().trim().min(3, 'Document number required').max(60),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
});

export const UpdateDocumentSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required').optional(),
  docType: z.enum(['RC', 'INSURANCE', 'PUC', 'PERMIT', 'FITNESS', 'AIS140_CERT', 'DL']).optional(),
  docNumber: z.string().trim().min(3, 'Document number required').max(60).optional(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
});

export const TollSchema = z.object({
  vehicleReg: z.string().trim().min(4).max(24),
  tollPlaza: z.string().trim().min(2).max(100),
  highway: z.string().trim().min(2).max(60),
  amountInr: z.number().finite().positive().max(50_000),
  fastagRef: z.string().trim().max(40).optional(),
  passedAt: z.string().trim().optional(),
});

export const UpdateTollSchema = z.object({
  vehicleReg: z.string().trim().min(4).max(24).optional(),
  tollPlaza: z.string().trim().min(2).max(100).optional(),
  highway: z.string().trim().min(2).max(60).optional(),
  amountInr: z.number().finite().positive().max(50_000).optional(),
  fastagRef: z.string().trim().min(3).max(40).optional(),
  passedAt: z.string().trim().optional(),
});

export const ExpenseSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required'),
  category: z.enum(['FUEL', 'SERVICE', 'TOLL', 'INSURANCE', 'TYRE', 'PERMIT', 'OTHER']),
  amountInr: z.number().finite().positive('Amount must be positive').max(5_000_000),
  odometerKm: z.number().min(0).max(2_000_000).optional(),
  vendor: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(240).optional(),
  spentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const UpdateExpenseSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required').optional(),
  category: z.enum(['FUEL', 'SERVICE', 'TOLL', 'INSURANCE', 'TYRE', 'PERMIT', 'OTHER']).optional(),
  amountInr: z.number().finite().positive('Amount must be positive').max(5_000_000).optional(),
  odometerKm: z.union([z.number().min(0).max(2_000_000), z.null()]).optional(),
  vendor: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(240).optional(),
  spentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const BulkImportVehiclesSchema = z.object({
  vehicles: z.array(CreateVehicleSchema).min(1, 'At least one vehicle row required').max(500),
});

export const RazorpayOrderSchema = z.object({
  amountInr: z.number().finite().positive('Amount must be positive').max(500_000),
  receipt: z.string().trim().min(2).max(40).optional(),
});

export const RazorpayVerifySchema = z.object({
  orderId: z.string().trim().min(4),
  paymentId: z.string().trim().min(4),
  signature: z.string().trim().min(10),
  amountInr: z.number().finite().positive().max(500_000).optional(),
});

export const OutboundWebhookSchema = z.object({
  name: z.string().trim().min(2).max(80),
  url: z.string().url('Valid HTTPS/HTTP URL required'),
  secret: z.string().trim().min(8, 'Secret must be at least 8 characters').max(128).optional(),
  events: z.array(z.enum(['position', 'alert', 'vehicle'])).min(1, 'Select at least one event'),
});

export const PoiSchema = z.object({
  name: z.string().trim().min(2, 'POI name required').max(80),
  category: z.enum(['DEPOT', 'CLIENT', 'FUEL', 'WORKSHOP', 'SCHOOL', 'TOLL', 'WAREHOUSE']).default('CLIENT'),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  toleranceM: z.number().min(10).max(5000).default(100),
  address: z.string().trim().max(160).optional(),
});

export const UpdatePoiSchema = z.object({
  name: z.string().trim().min(2, 'POI name required').max(80).optional(),
  category: z.enum(['DEPOT', 'CLIENT', 'FUEL', 'WORKSHOP', 'SCHOOL', 'TOLL', 'WAREHOUSE']).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  toleranceM: z.number().min(10).max(5000).optional(),
  address: z.string().trim().max(160).optional(),
});

export const ThemeUpdateSchema = z.object({
  customDomain: z.string().trim().max(120).optional(),
  theme: z
    .object({
      brandName: z.string().trim().min(1).max(60).optional(),
      primary: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Primary color must be hex #RRGGBB').optional(),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Accent color must be hex #RRGGBB').optional(),
      logoUrl: z.string().trim().max(240).optional(),
    })
    .optional(),
});

export const VahanRcSchema = z.object({
  regNumber: z.string().trim().min(4).max(20),
});

export const SarathiDlSchema = z.object({
  dlNumber: z.string().trim().min(5).max(32),
  dob: z.string().trim().optional(),
});

export const InvoiceSchema = z.object({
  tenantId: z.string().trim().optional(),
  tenantName: z.string().trim().min(2, 'Client/tenant name required').max(100),
  targetType: z.enum(['VEHICLE', 'TRANSPORTER']).default('TRANSPORTER'),
  targetRef: z.string().trim().min(2, 'Invoice reference required').max(120),
  subtotalInr: z.number().finite().positive('Invoice subtotal must be positive').max(10_000_000),
  gstPct: z.number().finite().min(0).max(28).default(18),
  paymentMode: z.enum(['RAZORPAY_UPI', 'CARD', 'NEFT', 'CASH_TECH', 'PENDING']).default('PENDING'),
  status: z.enum(['PAID', 'PENDING', 'PARTIAL']).default('PENDING'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
});

export const UpdateInvoiceSchema = z.object({
  status: z.enum(['PAID', 'PENDING', 'PARTIAL']),
  paymentMode: z.enum(['RAZORPAY_UPI', 'CARD', 'NEFT', 'CASH_TECH', 'PENDING']).optional(),
});

export const JobSheetSchema = z.object({
  vehicleReg: z.string().trim().min(3, 'Vehicle number required').max(24),
  technicianName: z.string().trim().min(2).max(80).optional(),
  technicianPhone: z.string().trim().min(8).max(20).optional(),
  jobType: z.enum([
    'NEW_INSTALLATION',
    'SIM_CHANGE',
    'DEVICE_CHANGE',
    'WIRE',
    'PAYMENT_COLLECTION',
    'UPLOAD_DOCUMENTS',
    'OTHER',
  ]).default('NEW_INSTALLATION'),
  notes: z.string().trim().max(400).optional(),
  city: z.string().trim().max(60).optional(),
  scheduledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
});

export const UpdateJobSheetSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED']).optional(),
  technicianName: z.string().trim().min(2).max(80).optional(),
  technicianPhone: z.string().trim().min(8).max(20).optional(),
  notes: z.string().trim().max(400).optional(),
  city: z.string().trim().max(60).optional(),
  scheduledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
});

export const FitmentCertSchema = z.object({
  vehicleReg: z.string().trim().min(4, 'Vehicle registration required').max(24),
  vehicleCategory: z.string().trim().min(2).max(60).optional(),
  chassisNumber: z.string().trim().max(40).optional(),
  engineNumber: z.string().trim().max(40).optional(),
  rtoCode: z.string().trim().min(2, 'RTO code required').max(16),
  imei: z.string().trim().regex(/^\d{15}$/, 'IMEI must be exactly 15 digits'),
  iccid: z.string().trim().max(30).optional(),
  deviceModel: z.string().trim().max(80).optional(),
  sosCount: z.number().int().min(1).max(8).default(2),
  hasNavic: z.boolean().default(true),
  dealerName: z.string().trim().max(100).optional(),
});

export const CallInitiateSchema = z.object({
  contactName: z.string().trim().min(1, 'Contact name required').max(80),
  contactType: z.enum(['DRIVER', 'DEALER', 'ENQUIRY', 'CLIENT']).default('DRIVER'),
  phone: z.string().trim().min(8, 'Valid phone number required').max(20),
});

export const TicketSchema = z.object({
  tenantName: z.string().trim().max(100).optional(),
  vehicleReg: z.string().trim().max(24).optional(),
  ticketType: z.enum([
    'VEHICLE_OFFLINE',
    'ACCOUNT_RELATED',
    'SOFTWARE_DEMO',
    'VIDEO_DEMO',
    'FEATURE_EXPLAIN',
    'SOFTWARE_ERROR',
  ]).default('VEHICLE_OFFLINE'),
  subject: z.string().trim().min(3, 'Ticket subject required').max(200),
});

export const UpdateTicketSchema = z.object({
  status: z.enum(['OPEN', 'ASSIGNED', 'RESOLVED']),
});

export const AnnouncementSchema = z.object({
  title: z.string().trim().min(2, 'Announcement headline required').max(120),
  body: z.string().trim().max(1000).default(''),
  targetScope: z.enum(['ALL_TRANSPORTERS', 'DEALERS', 'CLIENTS']).default('ALL_TRANSPORTERS'),
  messageType: z.enum(['TEXT', 'IMAGE']).default('TEXT'),
  validUnit: z.enum(['HOURS', 'DAYS']).default('DAYS'),
  validCount: z.number().int().min(1).max(365).default(7),
  requireProfileUpdate: z.boolean().default(false),
});

export const EnquirySchema = z.object({
  leadName: z.string().trim().min(2, 'Lead name required').max(80),
  company: z.string().trim().max(100).optional(),
  phone: z.string().trim().min(8, 'Valid phone number required').max(20),
  city: z.string().trim().max(60).optional(),
  vehicleCount: z.number().int().min(1).max(100_000).default(1),
  nextFollowup: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
  notes: z.string().trim().max(400).optional(),
});

export const UpdateEnquirySchema = z.object({
  stage: z.enum(['NEW', 'CONTACTED', 'DEMO', 'NEGOTIATION', 'WON']).optional(),
  notes: z.string().trim().max(400).optional(),
  nextFollowup: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
  vehicleCount: z.number().int().min(1).max(100_000).optional(),
});
