import type { RoleDefinition, Tenant, UserRecord, Vehicle } from '../types.js';

export type AuthorityCategory =
  | 'Platform & Billing'
  | 'Vehicle Control & Security'
  | 'Compliance & India APIs'
  | 'Alerts & Channels'
  | 'Reports & Geofencing'
  | 'Field Ops & Support CRM';

export interface AuthorityMeta {
  code: string;
  label: string;
  category: AuthorityCategory;
  description: string;
  enforcedOnApi: boolean;
}

export const SYSTEM_ROLE_IDS = new Set([
  'role-admin',
  'role-dealer',
  'role-fleet',
  'role-personal',
  'role-tech',
  'role-support',
]);

/**
 * Authoritative RBAC catalog for VandeTrack.
 * `enforcedOnApi` is strictly honest: `true` only when a backend Express route
 * actively checks `requireAuthority(code)` (or `ALL_AUTHORITIES`).
 */
export const AUTHORITY_CATALOG: AuthorityMeta[] = [
  // Platform & Billing
  {
    code: 'ALL_AUTHORITIES',
    label: 'Full Super Admin Access',
    category: 'Platform & Billing',
    description: 'Unrestricted access across all tenants, RBAC roles, raw GPS diagnostics, and watchdog triggers.',
    enforcedOnApi: true,
  },
  {
    code: 'COIN_BANKING_AUTHORITY',
    label: 'Coin Banking & Wallet',
    category: 'Platform & Billing',
    description: 'Transfer subscription coins, recharge alert wallets, and verify Razorpay payments.',
    enforcedOnApi: true,
  },
  {
    code: 'CLIENT_THEME_CHANGE_AUTHORITY',
    label: 'White-Label Branding',
    category: 'Platform & Billing',
    description: 'Update brand name, primary/accent colors, and custom domain on accessible tenants.',
    enforcedOnApi: true,
  },
  {
    code: 'SUPPORT_BILLING_AUTHORITY',
    label: 'Billing, Preflight & Broadcasts',
    category: 'Platform & Billing',
    description: 'Create sub-tenants, view launch preflight checks, and publish/delete announcements.',
    enforcedOnApi: true,
  },

  // Vehicle Control & Security
  {
    code: 'USER_VEHICLE_LOCK_AUTHORITY',
    label: 'Vehicle Immobilizer / Relay Cut',
    category: 'Vehicle Control & Security',
    description: 'Issue safe engine cut/restore commands (<5 km/h) with hashed Safety PIN verification.',
    enforcedOnApi: true,
  },
  {
    code: 'VEHICLE_LOCK_PASSWORD_AUTHORITY',
    label: 'Immobilizer PIN Management',
    category: 'Vehicle Control & Security',
    description: 'Manage Safety PIN requirements for remote immobilizer relay actions.',
    enforcedOnApi: false,
  },
  {
    code: 'UNLOCKING_IN_GEOFENCE_WITH_OTP_AUTHORITY',
    label: 'Geofence OTP Unlock',
    category: 'Vehicle Control & Security',
    description: 'Require OTP verification before unlocking immobilized vehicles inside designated geofences.',
    enforcedOnApi: false,
  },
  {
    code: 'PARKED_SCHEDULAR_AUTHORITY',
    label: 'Safe Parking Scheduler',
    category: 'Vehicle Control & Security',
    description: 'Arm and schedule automatic Safe Parking movement guards on assigned vehicles.',
    enforcedOnApi: false,
  },

  // Compliance & India APIs
  {
    code: 'AIS140_CERT_AUTHORITY',
    label: 'AIS-140 / NavIC Certificates',
    category: 'Compliance & India APIs',
    description: 'Generate 3-copy RTO/Dealer/Customer AIS-140 VLTD fitment certificates with KYC & photos.',
    enforcedOnApi: false,
  },
  {
    code: 'VAHAN_API_ACCESS',
    label: 'VAHAN RC Verification',
    category: 'Compliance & India APIs',
    description: 'Query VAHAN vehicle registration, fitness, and insurance status lookups.',
    enforcedOnApi: false,
  },
  {
    code: 'SARATHI_API_ACCESS_AUTHORITY',
    label: 'SARATHI DL Verification',
    category: 'Compliance & India APIs',
    description: 'Query SARATHI driving license validity and transport endorsement status.',
    enforcedOnApi: false,
  },
  {
    code: 'UPLOAD_DOCUMENTS_AUTHORITY',
    label: 'Document Vault Uploads',
    category: 'Compliance & India APIs',
    description: 'Upload and maintain vehicle RC, Insurance, PUC, Permit, Fitness, and DL records.',
    enforcedOnApi: false,
  },

  // Alerts & Channels
  {
    code: 'WEB_NOTIFICATIONS_AUTHORITY',
    label: 'Web & Push Alerts',
    category: 'Alerts & Channels',
    description: 'Receive live browser/APK push notifications and configure alert preferences.',
    enforcedOnApi: false,
  },
  {
    code: 'SMS_AUTHORITY',
    label: 'SMS Alert Channel (MSG91)',
    category: 'Alerts & Channels',
    description: 'Route critical fleet alerts via MSG91 SMS gateway.',
    enforcedOnApi: false,
  },
  {
    code: 'WHATSAPP_AUTHORITY',
    label: 'WhatsApp Alert Channel',
    category: 'Alerts & Channels',
    description: 'Route fleet alerts and scheduled digests via WhatsApp Cloud API.',
    enforcedOnApi: false,
  },
  {
    code: 'EMAIL_AUTHORITY',
    label: 'Email Alert & Digest Channel',
    category: 'Alerts & Channels',
    description: 'Send email alerts and scheduled CSV report digests via Resend/SMTP.',
    enforcedOnApi: false,
  },

  // Reports & Geofencing
  {
    code: 'KML_UPLOAD_AUTHORITY',
    label: 'KML / Corridor Geofences',
    category: 'Reports & Geofencing',
    description: 'Import KML polygons, create corridor speed zones, and manage geofence boundaries.',
    enforcedOnApi: false,
  },
  {
    code: 'SCHEDULED_REPORT_NEW',
    label: 'Scheduled Auto-Reports',
    category: 'Reports & Geofencing',
    description: 'Create and manage recurring daily, weekly, or monthly fleet report schedules.',
    enforcedOnApi: false,
  },
  {
    code: 'FUEL_REPORT_AUTHORITY',
    label: 'Fuel & Mileage Analytics',
    category: 'Reports & Geofencing',
    description: 'View fuel fill, drop/theft detection, and km/L mileage analytics reports.',
    enforcedOnApi: false,
  },
  {
    code: 'TEMPERATURE_REPORT_AUTHORITY',
    label: 'Cold-Chain Reefer Reports',
    category: 'Reports & Geofencing',
    description: 'View reefer temperature excursion timelines and cold-chain breach logs.',
    enforcedOnApi: false,
  },
  {
    code: 'DMS_REPORT_AUTHORITY',
    label: 'Driver Monitoring (DMS / AI)',
    category: 'Reports & Geofencing',
    description: 'Access AI fatigue, distraction, and driver monitoring event reports.',
    enforcedOnApi: false,
  },
  {
    code: 'ADAS_REPORT_AUTHORITY',
    label: 'ADAS Safety Reports',
    category: 'Reports & Geofencing',
    description: 'Access lane departure, forward collision, and harsh-driving safety reports.',
    enforcedOnApi: false,
  },

  // Field Ops & Support CRM
  {
    code: 'JOBSHEET_AUTHORITY',
    label: 'Technician JobSheets',
    category: 'Field Ops & Support CRM',
    description: 'Create, assign, and complete field installation, SIM swap, and wiring job sheets.',
    enforcedOnApi: false,
  },
  {
    code: 'SUPPORT_TICKET_ANSWER_AUTHORITY',
    label: 'Support Ticket Desk',
    category: 'Field Ops & Support CRM',
    description: 'Triage, update status, and resolve dealer/customer support SLA tickets.',
    enforcedOnApi: false,
  },
  {
    code: 'CLICK_TO_CALL_AUTHORITY',
    label: 'Click-to-Call (Exotel)',
    category: 'Field Ops & Support CRM',
    description: 'Initiate masked Exotel/Knowlarity calls to drivers, dealers, and CRM leads.',
    enforcedOnApi: false,
  },
  {
    code: 'ENQUIRY_MANAGE_AUTHORITY',
    label: 'Sales Enquiries & Leads',
    category: 'Field Ops & Support CRM',
    description: 'Create and advance sales enquiries through the dealer CRM pipeline.',
    enforcedOnApi: false,
  },
];

export const VALID_AUTHORITY_CODES = new Set(AUTHORITY_CATALOG.map((a) => a.code));

/** Compute real active user counts directly from `users` (zero hardcoded dummy numbers!) */
export function enrichRolesWithLiveUsers(
  roles: RoleDefinition[],
  users: Pick<UserRecord, 'roleId'>[]
): RoleDefinition[] {
  const counts = new Map<string, number>();
  for (const u of users) {
    counts.set(u.roleId, (counts.get(u.roleId) || 0) + 1);
  }
  return roles.map((r) => ({
    ...r,
    isSystem: r.isSystem ?? SYSTEM_ROLE_IDS.has(r.id),
    userCount: counts.get(r.id) || 0,
  }));
}

/**
 * Compute live direct vehicle count, full sub-tree hierarchy vehicle count,
 * and direct sub-tenant count for every tenant (replaces stale hardcoded `vehicleCount`).
 */
export function enrichTenantsWithLiveStats(
  scopedTenants: Tenant[],
  allTenants: Tenant[],
  allVehicles: Pick<Vehicle, 'tenantId'>[]
): Tenant[] {
  const directVehicles = new Map<string, number>();
  for (const v of allVehicles) {
    directVehicles.set(v.tenantId, (directVehicles.get(v.tenantId) || 0) + 1);
  }

  const childrenByParent = new Map<string, string[]>();
  for (const t of allTenants) {
    if (!t.parentId) continue;
    const arr = childrenByParent.get(t.parentId) || [];
    arr.push(t.id);
    childrenByParent.set(t.parentId, arr);
  }

  const countSubtreeVehicles = (rootId: string): number => {
    let total = 0;
    const visited = new Set<string>();
    const queue = [rootId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      total += directVehicles.get(cur) || 0;
      for (const childId of childrenByParent.get(cur) || []) {
        if (!visited.has(childId)) queue.push(childId);
      }
    }
    return total;
  };

  return scopedTenants.map((t) => ({
    ...t,
    vehicleCount: directVehicles.get(t.id) || 0,
    totalHierarchyVehicles: countSubtreeVehicles(t.id),
    subTenantCount: (childrenByParent.get(t.id) || []).length,
  }));
}

/** Returns true if setting `tenantId.parentId = newParentId` would create a cycle */
export function wouldCreateTenantCycle(
  tenantId: string,
  newParentId: string | null,
  allTenants: Pick<Tenant, 'id' | 'parentId'>[]
): boolean {
  if (!newParentId) return false;
  if (newParentId === tenantId) return true;
  const byId = new Map(allTenants.map((t) => [t.id, t]));
  const visited = new Set<string>([tenantId]);
  let cur: string | null = newParentId;
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}
