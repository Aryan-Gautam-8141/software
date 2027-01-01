import { z } from 'zod';
import {
  isValidCalendarDate,
  normalizeIndianDl,
  normalizeIndianPhone,
  normalizeIndianReg,
  normalizeRtoCode,
  normalizeSimNumber,
} from '../utils/validation.js';

const IndianPhoneSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeIndianPhone(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid 10-digit Indian mobile number (starting with 6–9).',
      });
      return z.NEVER;
    }
    return norm;
  });

const OptionalIndianPhoneSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  IndianPhoneSchema.optional()
);

const IndianDlSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeIndianDl(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid Indian DL number (e.g. RJ14-2019-0041231).',
      });
      return z.NEVER;
    }
    return norm;
  });

const IndianRegSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeIndianReg(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid Indian vehicle registration number (e.g. RJ14 VT 1001).',
      });
      return z.NEVER;
    }
    return norm;
  });

const SimNumberSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeSimNumber(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'SIM number must be 10–22 digits only (no letters).',
      });
      return z.NEVER;
    }
    return norm;
  });

const OptionalSimNumberSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  SimNumberSchema.optional()
);

const RtoCodeSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeRtoCode(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid Indian RTO code (e.g. RJ-14).',
      });
      return z.NEVER;
    }
    return norm;
  });

const CalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
  .refine(isValidCalendarDate, 'Enter a valid calendar date.');

const OptionalEmailSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().email('Enter a valid email address').optional()
);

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
  protocol: z.enum(['AIS140', 'GT06', 'TELTONIKA', 'TK103']).default('AIS140'),
  imei: z.string().trim().regex(/^\d{15}$/, 'IMEI must be exactly 15 digits'),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speedKmph: z.number().finite().min(0).max(240).default(0),
});

const OptionalVtsSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9\-_/.]{3,32}$/, 'VTS Serial must be 3–32 characters (letters, digits, -, _, /, .)')
    .optional()
);

const OptionalIccidSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{18,22}$/, 'eSIM ICCID must be 18–22 alphanumeric characters (no spaces)')
    .optional()
);

const OptionalApnSchema = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9.-]{2,40}$/, 'SIM APN must be 2–40 valid hostname characters (no spaces)')
    .optional()
);

export const CreateDeviceStockSchema = z.object({
  tenantId: z.string().trim().optional(),
  imei: z
    .string()
    .trim()
    .regex(/^\d{15}$/, 'IMEI must be exactly 15 numeric digits')
    .refine((v) => !/^0{15}$/.test(v), 'IMEI cannot be all zeros'),
  protocol: z.enum(['AIS140', 'GT06', 'TELTONIKA', 'TK103']).default('AIS140'),
  deviceModel: z.string().trim().max(60).optional(),
  vtsNumber: OptionalVtsSchema,
  iccid: OptionalIccidSchema,
  simNumber: SimNumberSchema,
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).default('Airtel IoT'),
  simApn: OptionalApnSchema,
  secondarySimNumber: OptionalSimNumberSchema,
  secondarySimProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  secondarySimApn: OptionalApnSchema,
  isAis140: z.boolean().optional(),
  hasNavic: z.boolean().optional(),
  sosCount: z.number().int().min(0).max(8).optional(),
});

export const UpdateDeviceStockSchema = z.object({
  tenantId: z.string().trim().optional(),
  protocol: z.enum(['AIS140', 'GT06', 'TELTONIKA', 'TK103']).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  vtsNumber: z.union([z.literal(''), OptionalVtsSchema]).optional(),
  iccid: z.union([z.literal(''), OptionalIccidSchema]).optional(),
  simNumber: SimNumberSchema.optional(),
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  simApn: OptionalApnSchema,
  secondarySimNumber: z.union([z.literal(''), OptionalSimNumberSchema]).optional(),
  secondarySimProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  secondarySimApn: z.union([z.literal(''), OptionalApnSchema]).optional(),
  isAis140: z.boolean().optional(),
  hasNavic: z.boolean().optional(),
  sosCount: z.number().int().min(0).max(8).optional(),
});

export const CreateVehicleSchema = z
  .object({
    regNumber: IndianRegSchema,
    alias: z.string().trim().max(60).optional(),
    category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).default('CAR'),
    groupName: z.string().trim().max(40).optional(),
    imei: z
      .string()
      .trim()
      .regex(/^\d{15}$/, 'IMEI must be exactly 15 digits')
      .refine((v) => !/^0{15}$/.test(v), 'IMEI cannot be all zeros'),
    vtsNumber: OptionalVtsSchema,
    protocol: z.enum(['AIS140', 'GT06', 'OBD', 'DASHCAM', 'TELTONIKA', 'TK103']).optional(),
    deviceModel: z.string().trim().max(60).optional(),
    isAis140: z.boolean().optional(),
    hasNavic: z.boolean().optional(),
    simNumber: SimNumberSchema,
    simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
    simApn: OptionalApnSchema,
    secondarySimNumber: OptionalSimNumberSchema,
    secondarySimProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
    secondarySimApn: OptionalApnSchema,
    driverName: z.string().trim().max(60).optional(),
    driverPhone: OptionalIndianPhoneSchema,
    tenantId: z.string().trim().optional(),
    planTerm: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']).optional(),
    planExpiry: CalendarDateSchema.optional(),
    odometerKm: z.number().finite().min(0).max(2_000_000).optional(),
    fuelCapacity: z.number().finite().min(0).max(5000).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    address: z.string().trim().max(120).optional(),
    attributes: z.record(z.string().trim().min(1).max(60), z.string().trim().max(200)).optional(),
  })
  .superRefine((data, ctx) => {
    const hasLat = typeof data.lat === 'number';
    const hasLng = typeof data.lng === 'number';
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide both latitude and longitude together, or omit both.',
        path: ['lat'],
      });
    } else if (hasLat && hasLng && Math.abs(data.lat!) < 0.0001 && Math.abs(data.lng!) < 0.0001) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Initial coordinates cannot be Null Island (0, 0). Omit coordinates to await first GPS fix.',
        path: ['lat'],
      });
    }
  });

export const CreateTenantSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(60)
    .regex(/^[A-Za-z0-9_\-*@]+$/, 'Username may only contain letters, digits, _, -, *, @')
    .refine((v) => /[A-Za-z0-9]/.test(v), 'Username must contain at least one letter or digit'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  companyName: z.string().trim().min(2, 'Company name is required').max(100),
  type: z.enum(['MASTER_RESELLER', 'RESELLER', 'DEALER', 'SUB_DEALER', 'CLIENT', 'PERSONAL']).default('CLIENT'),
  parentId: z.string().trim().max(60).optional(),
  customDomain: z.string().trim().max(120).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (v) => v === '' || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
      'GSTIN must be a valid 15-character Indian GST number'
    )
    .optional(),
  timezone: z.string().trim().max(60).default('Asia/Kolkata'),
  inactiveTimeHours: z.number().finite().min(1).max(720).default(12),
  defaultLanguage: z.enum(['en', 'hi', 'ta']).default('en'),
  contactName: z.string().trim().max(80).optional(),
  email: OptionalEmailSchema,
  phone: OptionalIndianPhoneSchema,
  address: z.string().trim().max(200).optional(),
  city: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  subscriptionStartDate: CalendarDateSchema,
  subscriptionDueDate: CalendarDateSchema,
  subscriptionExtendDate: CalendarDateSchema.optional(),
  subscriptionExpiryCount: z.number().int().min(0).max(365).default(10),
  nearestPoiRadiusM: z.number().min(10).max(100_000).default(500),
  minAddressDistanceM: z.number().min(0).max(100_000).default(50),
  dataRestrictionDays: z.number().int().min(1).max(3650).default(180),
  active: z.boolean().default(true),
  overwriteSubscriptionForAll: z.boolean().default(false),
  inactiveAfterExpiry: z.boolean().default(false),
  authorities: z.array(z.string().trim().min(2).max(80)).optional(),
});

export const UpdateVehicleSchema = z.object({
  regNumber: IndianRegSchema.optional(),
  alias: z.string().trim().min(1).max(60).optional(),
  category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).optional(),
  groupName: z.string().trim().max(40).optional(),
  driverName: z.string().trim().max(60).optional(),
  driverPhone: z.union([z.literal(''), IndianPhoneSchema]).optional(),
  simNumber: SimNumberSchema.optional(),
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  simApn: z.string().trim().max(40).optional(),
  secondarySimNumber: z.union([z.literal(''), OptionalSimNumberSchema]).optional(),
  secondarySimProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  secondarySimApn: z.union([z.literal(''), OptionalApnSchema]).optional(),
  vtsNumber: z.string().trim().max(32).optional(),
  protocol: z.enum(['AIS140', 'GT06', 'OBD', 'DASHCAM', 'TELTONIKA', 'TK103']).optional(),
  deviceModel: z.string().trim().max(60).optional(),
  isAis140: z.boolean().optional(),
  hasNavic: z.boolean().optional(),
  planTerm: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']).optional(),
  planExpiry: CalendarDateSchema.optional(),
  odometerKm: z.number().finite().min(0).max(2_000_000).optional(),
  fuelCapacity: z.number().finite().min(0).max(5000).optional(),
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

export const UpdateAlertRuleSchema = z.object({
  name: z.string().trim().min(2, 'Rule name required').max(80).optional(),
  eventType: z.string().trim().min(2).max(60).optional(),
  conditionOp: z.enum(['EQ', 'GT', 'LT', 'GTE', 'LTE', 'RANGE']).optional(),
  thresholdValue: z.number().finite().min(-1000).max(1_000_000).optional(),
  thresholdMax: z.union([z.number().finite().min(-1000).max(1_000_000), z.null()]).optional(),
  geofenceFilter: z.enum(['ANY', 'INSIDE_ANY', 'OUTSIDE_ANY']).optional(),
  tripFilter: z.enum(['ANY', 'ON_TRIP', 'OFF_TRIP']).optional(),
  channels: z
    .object({
      push: z.boolean(),
      sound: z.boolean(),
      whatsapp: z.boolean(),
      sms: z.boolean(),
      email: z.boolean(),
      telegram: z.boolean(),
    })
    .optional(),
  cooldownSeconds: z.number().int().min(10).max(86400).optional(),
  messageTemplate: z.string().trim().min(2).max(320).optional(),
  enabled: z.boolean().optional(),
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
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use valid 24-hour HH:MM time').optional(),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use valid 24-hour HH:MM time').optional(),
  defaultCooldownSec: z.number().min(10).max(86400).optional(),
  digestEmail: z.string().email().optional(),
});

export const OnboardDeviceSchema = z.object({
  regNumber: IndianRegSchema,
  alias: z.string().trim().max(60).optional(),
  category: z.enum(['CAR', 'BIKE', 'TRUCK', 'BUS', 'SCHOOL_BUS', 'EV', 'CAB', 'TEMP_VAN']).default('TRUCK'),
  simNumber: SimNumberSchema,
  simProvider: z.enum(['Airtel IoT', 'Jio', 'Vi', 'BSNL']).optional(),
  isAis140: z.boolean().optional(),
});

export const DriverSchema = z.object({
  name: z.string().trim().min(2, 'Driver name must be at least 2 characters').max(80),
  phone: IndianPhoneSchema,
  licenseNumber: IndianDlSchema,
  licenseExpiry: CalendarDateSchema,
  rfidTag: z.string().trim().max(40).optional(),
  assignedVehicleId: z.string().trim().optional(),
});

export const UpdateDriverSchema = z.object({
  name: z.string().trim().min(2, 'Driver name must be at least 2 characters').max(80).optional(),
  phone: IndianPhoneSchema.optional(),
  licenseNumber: IndianDlSchema.optional(),
  licenseExpiry: CalendarDateSchema.optional(),
  rfidTag: z.string().trim().max(40).optional(),
  assignedVehicleId: z.union([z.string().trim(), z.null()]).optional(),
});

export const DocumentSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required'),
  docType: z.enum(['RC', 'INSURANCE', 'PUC', 'PERMIT', 'FITNESS', 'AIS140_CERT', 'DL']),
  docNumber: z.string().trim().min(3, 'Document number required').max(60),
  issueDate: CalendarDateSchema,
  expiryDate: CalendarDateSchema,
});

export const UpdateDocumentSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required').optional(),
  docType: z.enum(['RC', 'INSURANCE', 'PUC', 'PERMIT', 'FITNESS', 'AIS140_CERT', 'DL']).optional(),
  docNumber: z.string().trim().min(3, 'Document number required').max(60).optional(),
  issueDate: CalendarDateSchema.optional(),
  expiryDate: CalendarDateSchema.optional(),
});

export const TollSchema = z.object({
  vehicleReg: IndianRegSchema,
  tollPlaza: z.string().trim().min(2).max(100),
  highway: z.string().trim().min(2).max(60),
  amountInr: z.number().finite().positive().max(50_000),
  fastagRef: z.string().trim().max(40).optional(),
  passedAt: z.string().trim().optional(),
});

export const UpdateTollSchema = z.object({
  vehicleReg: IndianRegSchema.optional(),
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
  spentAt: CalendarDateSchema.optional(),
});

export const UpdateExpenseSchema = z.object({
  vehicleId: z.string().trim().min(1, 'Vehicle required').optional(),
  category: z.enum(['FUEL', 'SERVICE', 'TOLL', 'INSURANCE', 'TYRE', 'PERMIT', 'OTHER']).optional(),
  amountInr: z.number().finite().positive('Amount must be positive').max(5_000_000).optional(),
  odometerKm: z.union([z.number().min(0).max(2_000_000), z.null()]).optional(),
  vendor: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(240).optional(),
  spentAt: CalendarDateSchema.optional(),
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
  regNumber: IndianRegSchema,
});

export const SarathiDlSchema = z.object({
  dlNumber: IndianDlSchema,
  dob: z.string().trim().optional(),
});

export const InvoiceSchema = z.object({
  tenantId: z.string().trim().optional(),
  tenantName: z.string().trim().min(2, 'Client/tenant name required').max(100),
  targetType: z.enum(['VEHICLE', 'TRANSPORTER']).default('TRANSPORTER'),
  targetRef: z.string().trim().min(2, 'Invoice reference required').max(120),
  subtotalInr: z.number().finite().positive('Invoice subtotal must be positive').max(10_000_000),
  gstPct: z.number().finite().min(0).max(28).default(18),
  gstMode: z.enum(['CGST_SGST', 'IGST']).default('CGST_SGST'),
  buyerGstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (v) => v === '' || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
      'Buyer GSTIN must be a valid 15-character Indian GST number'
    )
    .optional(),
  paymentMode: z.enum(['RAZORPAY_UPI', 'CARD', 'NEFT', 'CASH_TECH', 'PENDING']).default('PENDING'),
  status: z.enum(['PAID', 'PENDING', 'PARTIAL']).default('PENDING'),
  dueDate: CalendarDateSchema.optional(),
});

export const UpdateInvoiceSchema = z.object({
  status: z.enum(['PAID', 'PENDING', 'PARTIAL']),
  paymentMode: z.enum(['RAZORPAY_UPI', 'CARD', 'NEFT', 'CASH_TECH', 'PENDING']).optional(),
});

export const JobSheetSchema = z.object({
  vehicleReg: IndianRegSchema,
  technicianName: z.string().trim().min(2).max(80).optional(),
  technicianPhone: OptionalIndianPhoneSchema,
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
  scheduledAt: CalendarDateSchema.optional(),
});

export const UpdateJobSheetSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED']).optional(),
  technicianName: z.string().trim().min(2).max(80).optional(),
  technicianPhone: OptionalIndianPhoneSchema,
  notes: z.string().trim().max(400).optional(),
  city: z.string().trim().max(60).optional(),
  scheduledAt: CalendarDateSchema.optional(),
});

export const FitmentCertSchema = z.object({
  vehicleReg: IndianRegSchema,
  vehicleCategory: z.string().trim().min(2).max(60).optional(),
  chassisNumber: z.string().trim().max(40).optional(),
  engineNumber: z.string().trim().max(40).optional(),
  rtoCode: RtoCodeSchema,
  imei: z.string().trim().regex(/^\d{15}$/, 'IMEI must be exactly 15 digits'),
  iccid: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().regex(/^[A-Za-z0-9]{18,22}$/, 'eSIM ICCID must be 18–22 characters').optional()
  ),
  deviceModel: z.string().trim().max(80).optional(),
  sosCount: z.number().int().min(1).max(8).default(2),
  hasNavic: z.boolean().default(true),
  dealerName: z.string().trim().max(100).optional(),
  panNumber: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().regex(/^[A-Za-z]{5}\d{4}[A-Za-z]$/, 'Enter a valid PAN number (e.g. ABCDE1234F).').optional()
  ),
  aadhaarLast4: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().regex(/^\d{4}$/, 'Store only last 4 digits of Aadhaar for privacy.').optional()
  ),
  fitmentImages: z
    .array(
      z
        .string()
        .max(700_000, 'Each fitment photo must be under ~500 KB')
        .refine(
          (s) => /^https:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s),
          'Images must be HTTPS URLs or JPEG/PNG/WebP data URIs.'
        )
    )
    .max(4, 'Maximum 4 fitment photos allowed.')
    .optional(),
});

export const CallInitiateSchema = z.object({
  contactName: z.string().trim().min(1, 'Contact name required').max(80),
  contactType: z.enum(['DRIVER', 'DEALER', 'ENQUIRY', 'CLIENT']).default('DRIVER'),
  phone: IndianPhoneSchema,
});

export const TicketSchema = z.object({
  tenantName: z.string().trim().max(100).optional(),
  vehicleReg: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    IndianRegSchema.optional()
  ),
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
  phone: IndianPhoneSchema,
  city: z.string().trim().max(60).optional(),
  vehicleCount: z.number().int().min(1).max(100_000).default(1),
  nextFollowup: CalendarDateSchema.optional(),
  notes: z.string().trim().max(400).optional(),
});

export const UpdateEnquirySchema = z.object({
  stage: z.enum(['NEW', 'CONTACTED', 'DEMO', 'NEGOTIATION', 'WON']).optional(),
  notes: z.string().trim().max(400).optional(),
  nextFollowup: CalendarDateSchema.optional(),
  vehicleCount: z.number().int().min(1).max(100_000).optional(),
});

export const ScheduledReportSchema = z.object({
  reportKey: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9_-]+$/i, 'Invalid report key'),
  title: z.string().trim().min(2, 'Schedule title required').max(100),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']).default('DAILY'),
  sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use valid 24-hour HH:MM time'),
  format: z.enum(['PDF', 'EXCEL', 'CSV']).default('PDF'),
  channels: z
    .object({
      email: z.boolean().default(true),
      whatsapp: z.boolean().default(false),
    })
    .refine((c) => c.email || c.whatsapp, 'Select at least one delivery channel (Email or WhatsApp).'),
  recipients: z.string().trim().min(3, 'Recipient email or 10-digit WhatsApp number required').max(160),
});

export const BulkUpdateVehiclesSchema = z.object({
  vehicleIds: z.array(z.string().trim().min(1)).min(1, 'Select at least one vehicle').max(200),
  groupName: z.string().trim().min(1).max(40).optional(),
  planTerm: z.enum(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']).optional(),
  planExpiry: CalendarDateSchema.optional(),
  status: z.enum(['MOVING', 'IDLE', 'PARKED', 'NO_DATA', 'EXPIRED', 'DISABLED']).optional(),
  isAis140: z.boolean().optional(),
});

export const PushTokenSchema = z.object({
  token: z.string().trim().min(16, 'Valid device push token required').max(512),
  platform: z.enum(['android', 'ios', 'web']).default('android'),
});

const RoleScopeEnum = z.enum(['ADMIN', 'TRANSPORTER', 'USER', 'TECHNICIAN', 'SUPPORT']);

export const CreateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(60),
  scope: RoleScopeEnum.default('USER'),
  description: z.string().trim().max(220).optional(),
  authorities: z
    .array(z.string().trim().min(2).max(80))
    .min(1, 'Select at least one permission authority')
    .max(50),
});

export const UpdateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(60).optional(),
  scope: RoleScopeEnum.optional(),
  description: z.string().trim().max(220).optional(),
  authorities: z
    .array(z.string().trim().min(2).max(80))
    .min(1, 'Select at least one permission authority')
    .max(50)
    .optional(),
});

export const AssignUserRoleSchema = z.object({
  roleId: z.string().trim().min(2, 'Target role ID is required').max(60),
});

export const UpdateTenantSchema = z.object({
  name: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(100).optional(),
  type: z.enum(['SUPER_ADMIN', 'MASTER_RESELLER', 'RESELLER', 'DEALER', 'SUB_DEALER', 'CLIENT', 'PERSONAL']).optional(),
  parentId: z.string().trim().max(60).nullable().optional(),
  customDomain: z.string().trim().max(120).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (v) => v === '' || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
      'GSTIN must be a valid 15-character Indian GST number'
    )
    .optional(),
  city: z.string().trim().min(2, 'City must be at least 2 characters').max(60).optional(),
  state: z.string().trim().min(2, 'State must be at least 2 characters').max(60).optional(),
  phone: OptionalIndianPhoneSchema,
  email: OptionalEmailSchema,
  dataRestrictionDays: z.number().int().min(1).max(3650).optional(),
  nearestPoiRadiusM: z.number().finite().min(10).max(100_000).optional(),
  minAddressDistanceM: z.number().finite().min(0).max(100_000).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  subscriptionStartDate: CalendarDateSchema.optional(),
  subscriptionDueDate: CalendarDateSchema.optional(),
});
