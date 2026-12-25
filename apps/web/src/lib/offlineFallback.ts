import type { BootstrapPayload, Vehicle } from './types';

/**
 * Bundled Standalone Fallback Dataset for the VandeTrack Android APK.
 * If the phone opens the APK outside Wi-Fi (or before a Cloud VPS is live),
 * the app stays 100% functional instead of showing a blank network error.
 */
export function createOfflineBootstrap(): BootstrapPayload {
  const nowIso = new Date().toISOString();
  const ago = (m: number) => new Date(Date.now() - m * 60 * 1000).toISOString();
  const future = (d: number) => new Date(Date.now() + d * 86400 * 1000).toISOString().slice(0, 10);

  const vehicles: Vehicle[] = [
    {
      id: 'veh-1', tenantId: 't-cli-1', regNumber: 'RJ14 VT 1001', alias: 'NH48 Container 01',
      category: 'TRUCK', groupName: 'North Highway', imei: '860000000001001', vtsNumber: 'VTS-RJ-1001',
      protocol: 'AIS140', deviceModel: 'VandeTrack VT-140 Pro (AIS-140)', isAis140: true, hasNavic: true,
      simNumber: '899100000101', simProvider: 'Airtel IoT', simApn: 'airteliot.com',
      driverName: 'Ramesh Yadav', driverPhone: '+91-98111-00001', status: 'MOVING', statusSince: ago(65),
      lastUpdate: nowIso, odometerKm: 48210.4, todayKm: 184.6, todayMovingMin: 215, todayIdleMin: 28,
      todayParkedMin: 180, avgSpeedKmph: 51, maxSpeedKmph: 86, overspeedKm: 6.2, stopsCount: 4,
      fuelConsumedL: 42.5, fuelFillL: 80, fuelTheftL: 0, mileageKmpl: 4.3, secondaryEngineOn: false,
      safeParking: { enabled: false, scheduleEnabled: true, start: '23:00', end: '05:30' },
      immobilized: false, planTerm: 'YEARLY', planExpiry: future(210),
      telemetry: {
        lat: 27.2745, lng: 76.0912, speedKmph: 68, heading: 48, ignition: true, acOn: true,
        doorOpen: false, charging: true, externalVoltage: 24.4, batteryPct: 96, satellites: 13,
        fuelLiters: 148, fuelCapacity: 240, recordedAt: nowIso, address: 'NH-48 near Shahpura, Rajasthan',
        geofenceRelative: 'Inside GeoFence: NH-48 Jaipur-Delhi Corridor',
      },
      playbackHistory: [
        { lat: 26.9124, lng: 75.7873, speedKmph: 0, heading: 45, ignition: false, acOn: false, doorOpen: false, charging: true, externalVoltage: 24.2, batteryPct: 96, satellites: 12, fuelLiters: 162, fuelCapacity: 240, recordedAt: ago(120), address: 'Jaipur Transport Hub' },
        { lat: 27.2745, lng: 76.0912, speedKmph: 68, heading: 48, ignition: true, acOn: true, doorOpen: false, charging: true, externalVoltage: 24.4, batteryPct: 96, satellites: 13, fuelLiters: 148, fuelCapacity: 240, recordedAt: ago(40), address: 'NH-48 Shahpura' },
        { lat: 27.795, lng: 76.382, speedKmph: 72, heading: 42, ignition: true, acOn: true, doorOpen: false, charging: true, externalVoltage: 24.5, batteryPct: 95, satellites: 13, fuelLiters: 139, fuelCapacity: 240, recordedAt: nowIso, address: 'Behror Express Way' },
      ],
    },
    {
      id: 'veh-2', tenantId: 't-cli-1', regNumber: 'MH12 VT 2042', alias: 'Cold-Chain Reefer 04',
      category: 'TEMP_VAN', groupName: 'West Cold-Chain', imei: '860000000002042', vtsNumber: 'VTS-MH-2042',
      protocol: 'AIS140', deviceModel: 'VandeTrack VT-140 Pro', isAis140: true, hasNavic: true,
      simNumber: '899100000202', simProvider: 'Jio', simApn: 'jionet',
      driverName: 'Mahesh Patil', driverPhone: '+91-98111-00002', status: 'MOVING', statusSince: ago(54),
      lastUpdate: nowIso, odometerKm: 62915, todayKm: 132.4, todayMovingMin: 168, todayIdleMin: 19,
      todayParkedMin: 210, avgSpeedKmph: 47, maxSpeedKmph: 94, overspeedKm: 11.4, stopsCount: 3,
      fuelConsumedL: 24, fuelFillL: 0, fuelTheftL: 0, mileageKmpl: 5.5, secondaryEngineOn: true,
      safeParking: { enabled: false, scheduleEnabled: false, start: '22:00', end: '06:00' },
      immobilized: false, planTerm: 'YEARLY', planExpiry: future(14),
      telemetry: {
        lat: 18.92, lng: 73.21, speedKmph: 84, heading: 125, ignition: true, acOn: true,
        doorOpen: false, charging: true, externalVoltage: 13.4, batteryPct: 88, satellites: 12,
        fuelLiters: 54, fuelCapacity: 90, tempC: 3.4, humidityPct: 68, recordedAt: nowIso,
        address: 'Mumbai-Pune Expressway near Khalapur', geofenceRelative: '2.1 kms from Khalapur Toll Plaza',
      },
      playbackHistory: [],
    },
    {
      id: 'veh-3', tenantId: 't-dlr-tn', regNumber: 'TN36 VT 3008', alias: 'Kongu Express EV Bus',
      category: 'EV', groupName: 'South EV Fleet', imei: '860000000003008', protocol: 'AIS140',
      deviceModel: 'VandeTrack VT-140 EV-BMS (AIS-140)', isAis140: true, hasNavic: true,
      simNumber: '899100000303', simProvider: 'Airtel IoT', simApn: 'airteliot.com',
      driverName: 'Karthik Selvan', driverPhone: '+91-98111-00003', status: 'IDLE', statusSince: ago(14),
      lastUpdate: nowIso, odometerKm: 29480.8, todayKm: 196, todayMovingMin: 245, todayIdleMin: 14,
      todayParkedMin: 140, avgSpeedKmph: 48, maxSpeedKmph: 68, overspeedKm: 0, stopsCount: 5,
      fuelConsumedL: 0, fuelFillL: 0, fuelTheftL: 0, mileageKmpl: 0, secondaryEngineOn: false,
      safeParking: { enabled: false, scheduleEnabled: true, start: '22:30', end: '05:00' },
      immobilized: false, planTerm: 'YEARLY', planExpiry: future(320),
      telemetry: {
        lat: 11.341, lng: 77.7172, speedKmph: 0, heading: 72, ignition: true, acOn: true,
        doorOpen: false, charging: false, externalVoltage: 24.8, batteryPct: 91, satellites: 14,
        fuelLiters: 0, fuelCapacity: 0, socPct: 71, tempC: 31.2, recordedAt: nowIso,
        address: 'NH-544 near Erode Bypass, Tamil Nadu', geofenceRelative: '44.0 kms from Salem EV Fast Charger',
      },
      playbackHistory: [],
    },
    {
      id: 'veh-4', tenantId: 't-root', regNumber: 'DL01 VT 8818', alias: 'Personal Commuter Bike',
      category: 'BIKE', groupName: 'Personal', imei: '860000000008818', protocol: 'GT06',
      deviceModel: 'VandeTrack Mini Waterproof', isAis140: false, hasNavic: false,
      simNumber: '899100000808', simProvider: 'Jio', simApn: 'jionet',
      driverName: 'Self (Personal)', driverPhone: '+91-98111-00008', status: 'PARKED', statusSince: ago(88),
      lastUpdate: nowIso, odometerKm: 9240.3, todayKm: 19.2, todayMovingMin: 44, todayIdleMin: 6,
      todayParkedMin: 380, avgSpeedKmph: 26, maxSpeedKmph: 58, overspeedKm: 0, stopsCount: 3,
      fuelConsumedL: 0.4, fuelFillL: 0, fuelTheftL: 0, mileageKmpl: 48, secondaryEngineOn: false,
      safeParking: { enabled: true, scheduleEnabled: true, start: '21:30', end: '07:00' },
      immobilized: true, planTerm: 'YEARLY', planExpiry: future(305),
      telemetry: {
        lat: 28.6139, lng: 77.209, speedKmph: 0, heading: 0, ignition: false, acOn: false,
        doorOpen: false, charging: true, externalVoltage: 12.4, batteryPct: 87, satellites: 10,
        fuelLiters: 6.2, fuelCapacity: 11, recordedAt: nowIso, address: 'Connaught Place Parking, New Delhi',
      },
      playbackHistory: [],
    },
  ];

  return {
    brand: {
      id: 't-root', parentId: null, name: 'VandeTrack HQ (Offline Demo)', type: 'SUPER_ADMIN',
      customDomain: 'app.vandetrack.com', city: 'Jaipur', state: 'Rajasthan', phone: '+91-98000-10001',
      email: 'ops@vandetrack.com', coinBalance: 12500, alertWalletInr: 18450, dataRestrictionDays: 365,
      nearestPoiRadiusM: 5000, minAddressDistanceM: 100, defaultLanguage: 'en',
      theme: { primary: '#0e7a3d', accent: '#f2790d', brandName: 'VandeTrack', logoUrl: '/images/vandetrack-logo.png' },
      vehicleCount: vehicles.length, status: 'ACTIVE',
    },
    counts: { ALL: 4, MOVING: 2, IDLE: 1, PARKED: 1, NO_DATA: 0, EXPIRED: 0, DISABLED: 0, AIS140: 3 },
    tenants: [
      { id: 't-root', parentId: null, name: 'VandeTrack HQ', type: 'SUPER_ADMIN', customDomain: 'app.vandetrack.com', city: 'Jaipur', state: 'Rajasthan', phone: '+91-98000-10001', email: 'ops@vandetrack.com', coinBalance: 12500, alertWalletInr: 18450, dataRestrictionDays: 365, nearestPoiRadiusM: 5000, minAddressDistanceM: 100, defaultLanguage: 'en', theme: { primary: '#0e7a3d', accent: '#f2790d', brandName: 'VandeTrack', logoUrl: '/images/vandetrack-logo.png' }, vehicleCount: 4, status: 'ACTIVE' },
    ],
    vehicles,
    geofences: [
      { id: 'gf-1', code: 'GF-JPR-01', name: 'Jaipur Transport Hub', groupName: 'North Depots', category: 'AREA', shape: 'CIRCLE', center: { lat: 26.9124, lng: 75.7873 }, radiusM: 4500, points: [], toleranceM: 100, speedLimitKmph: 45, transitTimeDays: 1, isPublic: true, color: '#0e7a3d', badge: 'JP', address: 'Transport Nagar, Jaipur', assignedVehicleCount: 2 },
    ],
    pois: [
      { id: 'poi-1', name: 'Khalapur Toll Plaza', category: 'TOLL', lat: 18.83, lng: 73.29, toleranceM: 180, address: 'Mumbai-Pune Expressway', visitsToday: 14 },
    ],
    alerts: [
      { id: 'alt-1', vehicleId: 'veh-2', regNumber: 'MH12 VT 2042', type: 'Overspeed', category: 'STANDARD', severity: 'CRITICAL', title: 'Overspeed: 84 km/h (Limit 75)', subtitle: 'Mumbai-Pune Expressway · Offline Preview Mode', badge: 'OS', badgeColor: '#dc2626', lat: 18.92, lng: 73.21, channels: ['PUSH', 'SOUND'], ackStatus: 'NEW', createdAt: ago(4) },
    ],
    alertRules: [
      { id: 'rule-1', name: 'Highway Overspeed Siren', eventType: 'Overspeed', conditionOp: 'GT', thresholdValue: 82, geofenceFilter: 'ANY', tripFilter: 'ANY', channels: { push: true, sound: true, whatsapp: true, sms: false, email: false, telegram: false }, cooldownSeconds: 240, messageTemplate: '{VehicleNumber} ({VehicleType}): {Speed} km/h — {Address} ({Time})', enabled: true },
    ],
    alertMeta: {
      eventTypes: ['Overspeed', 'Ignition On', 'Ignition Off', 'GeoFence In', 'GeoFence Out', 'Panic / SOS On', 'Fuel Drop / Theft', 'Power Cut', 'Temperature Breach', 'Towing Alert'],
      templateTokens: ['{VehicleNumber}', '{VehicleAlias}', '{IMEI}', '{Latitude}', '{Longitude}', '{Address}', '{Speed}', '{Time}', '{Status}', '{SensorValue}', '{VehicleType}'],
    },
    drivers: [
      { id: 'drv-1', name: 'Ramesh Yadav', phone: '+91-98111-00001', licenseNumber: 'RJ14-2019-0041231', licenseExpiry: future(420), rfidTag: 'RF-9901', ragScore: 92, safetyGrade: 'G', harshBraking: 1, rapidAccel: 2, overspeedCount: 1, assignedVehicleId: 'veh-1' },
    ],
    documents: [
      { id: 'doc-1', vehicleId: 'veh-1', regNumber: 'RJ14 VT 1001', docType: 'INSURANCE', docNumber: 'INS-994021', issueDate: future(-155), expiryDate: future(210), status: 'VALID' },
    ],
    tolls: [
      { id: 'tol-1', vehicleReg: 'RJ14 VT 1001', tollPlaza: 'Manoharpur Toll Plaza', highway: 'NH-48', amountInr: 315, passedAt: ago(68), fastagRef: 'FT-88291041' },
    ],
    coinTransactions: [],
    invoices: [],
    jobSheets: [],
    fitmentCertificates: [
      { id: 'fc-1', certificateNo: 'VT-AIS140-2026-00891', vehicleReg: 'RJ14 VT 1001', vehicleCategory: 'National Permit Truck', chassisNumber: 'MAT448010M1A00101', engineNumber: 'CUM6BT992101', rtoCode: 'RJ-14', imei: '860000000001001', iccid: '8991000001018812', deviceModel: 'VandeTrack VT-140 Pro (AIS-140)', sosCount: 2, hasNavic: true, vendorName: 'VandeTrack Telematics Pvt. Ltd.', dealerName: 'VandeTrack HQ, Jaipur', issuedAt: ago(2000), validUntil: future(350), copies: ['DEALER', 'CUSTOMER', 'DEPARTMENT'] },
    ],
    tickets: [],
    enquiries: [],
    callLogs: [],
    announcements: [],
    roles: [{ id: 'role-admin', name: 'Super Admin', scope: 'ADMIN', userCount: 1, authorities: ['ALL_AUTHORITIES'] }],
    scheduledReports: [],
    reportCatalog: [
      { group: 'Travel & Trip', items: [{ key: 'daywise_distance', label: 'Daywise Distance & KM', description: 'Offline preview (connect live server for full 18 reports)', phase: 'P1' }] },
      { group: 'Events & Behavior', items: [{ key: 'alert_summary', label: 'Alert & Event Summary', description: 'Event logs & severity summary', phase: 'P1' }] },
    ],
    commandLogs: [],
  };
}
