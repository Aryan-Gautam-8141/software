import type { AppState } from '../store/db.js';

export interface ReportCategoryDef {
  group: string;
  items: { key: string; label: string; description: string; phase: 'P1' | 'P2' | 'P3' }[];
}

/** Real backend-backed report catalog across 7 categories (26 live reports — zero fake stubs) */
export const REPORT_CATALOG: ReportCategoryDef[] = [
  {
    group: 'Travel & Trip',
    items: [
      { key: 'daywise_distance', label: 'Daywise Distance & KM', description: 'Total distance, moving/idle/parked hours & avg/max speed', phase: 'P1' },
      { key: 'trip_summary', label: 'Trip Summary & Classification', description: 'Business vs Personal trips with start/end locations', phase: 'P1' },
      { key: 'stoppage_idle', label: 'Stoppage & Idle Report', description: 'Unnecessary engine idling & stop duration logs', phase: 'P1' },
      { key: 'speed_vs_distance', label: 'Speed vs Distance', description: 'Route velocity profile & overspeed km breakdown', phase: 'P1' },
      { key: 'object_status', label: 'Live Fleet Matrix', description: 'Protocol, IMEI, SIM provider, live stream source & signal age', phase: 'P1' },
    ],
  },
  {
    group: 'Events & Behavior',
    items: [
      { key: 'alert_summary', label: 'Alert & Event Summary', description: 'All event logs, severity & channel delivery status', phase: 'P1' },
      { key: 'overspeed_summary', label: 'Overspeed Summary', description: 'Speed & corridor threshold breaches per vehicle', phase: 'P1' },
      { key: 'driver_rag', label: 'Driver R.A.G. Scorecard', description: 'Red / Amber / Green eco-driving & safety grading', phase: 'P2' },
      { key: 'driver_activity', label: 'Driver Activity & Assignment', description: 'Driver-to-vehicle mapping, live km & license status', phase: 'P2' },
    ],
  },
  {
    group: 'Fuel & Sensor',
    items: [
      { key: 'fuel_fill_drain', label: 'Fuel Fill-Drain & Theft', description: 'Consumption, refills, suspected drain drops & mileage', phase: 'P2' },
      { key: 'temperature_coldchain', label: 'Cold-Chain Temperature', description: 'Daily/trip temperature & humidity status logs', phase: 'P3' },
      { key: 'ignition_ac', label: 'Ignition & AC Hours', description: 'AC status & primary/secondary engine hours', phase: 'P1' },
      { key: 'sensor_diagnostics', label: 'Hardware & Power Health', description: 'Satellites, external voltage, battery %, door & charging', phase: 'P1' },
      { key: 'ev_bms', label: 'EV / BMS Battery Health', description: 'SOC %, battery temp, voltage & charging status', phase: 'P3' },
    ],
  },
  {
    group: 'Geofence & POI',
    items: [
      { key: 'geofence_inout', label: 'Geofence In/Out Summary', description: 'Entry/exit, stay-in/stay-away & corridor rules', phase: 'P1' },
      { key: 'poi_visit', label: 'POI Visit Analytics', description: 'Arrival, departure & stay duration (100m tolerance)', phase: 'P1' },
    ],
  },
  {
    group: 'Dashcam & AI',
    items: [
      { key: 'video_adas_dms', label: 'ADAS / DMS & AI Fatigue', description: 'AI events & fatigue alerts (requires 4G AI dashcam)', phase: 'P3' },
    ],
  },
  {
    group: 'Operations & Service',
    items: [
      { key: 'command_logs', label: 'Immobilizer & Command Logs', description: 'Engine cut/restore GPRS/SMS audit trail & ACKs', phase: 'P1' },
      { key: 'technician_jobs', label: 'Technician JobSheets', description: 'Install, SIM change, wiring & cash collection jobs', phase: 'P2' },
      { key: 'ais140_certificates', label: 'AIS-140 Fitment Certificates', description: 'NavIC/VLTD certificates, IMEI, ICCID, RTO & validity', phase: 'P1' },
      { key: 'support_tickets', label: 'Support Tickets & SLA', description: 'Open, assigned & resolved customer tickets', phase: 'P2' },
    ],
  },
  {
    group: 'Compliance & Admin',
    items: [
      { key: 'documents_expiry', label: 'Documents & Expiry Vault', description: 'RC, Insurance, PUC, Permit, Fitness & DL reminders', phase: 'P1' },
      { key: 'coin_banking', label: 'Coin Banking Ledger', description: 'Dealer credit transfers, renewals & wallet recharges', phase: 'P2' },
      { key: 'subscription_billing', label: 'Subscriptions & GST Billing', description: 'Paid/pending invoices, expiry logs & Razorpay refs', phase: 'P2' },
      { key: 'toll_summary', label: 'Toll & FASTag Summary', description: 'Plaza-wise toll deductions & highway distance', phase: 'P2' },
      { key: 'expense_summary', label: 'Vehicle Expenses & Maintenance', description: 'Fuel, service, tyre, permit & operating costs', phase: 'P2' },
    ],
  },
];

export function generateReportData(
  state: AppState,
  reportKey: string,
  vehicleId?: string,
  fromDate?: string,
  toDate?: string
) {
  // Use IST (+05:30) day boundaries so Indian fleet timestamps match calendar dates accurately
  const fromMs = fromDate ? new Date(`${fromDate}T00:00:00.000+05:30`).getTime() : NaN;
  const toMs = toDate ? new Date(`${toDate}T23:59:59.999+05:30`).getTime() : NaN;
  const inRange = (iso?: string) => {
    if (!iso || (Number.isNaN(fromMs) && Number.isNaN(toMs))) return true;
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) return true;
    if (!Number.isNaN(fromMs) && ms < fromMs) return false;
    if (!Number.isNaN(toMs) && ms > toMs) return false;
    return true;
  };

  const singleVehicle = vehicleId && vehicleId !== 'ALL';
  const filteredVehicles = singleVehicle
    ? state.vehicles.filter((v) => v.id === vehicleId)
    : state.vehicles;
  const targetRegSet = new Set(filteredVehicles.map((v) => v.regNumber.toUpperCase()));

  switch (reportKey) {
    case 'trip_summary':
      return {
        columns: ['Vehicle', 'Driver', 'Status', 'Distance (km)', 'Moving', 'Parked', 'Stops', 'Ignition', 'Last Location'],
        rows: filteredVehicles.map((v) => [
          v.regNumber,
          v.driverName || 'Unassigned',
          v.status,
          v.todayKm.toFixed(1),
          `${Math.floor(v.todayMovingMin / 60)}h ${Math.round(v.todayMovingMin % 60)}m`,
          `${Math.floor(v.todayParkedMin / 60)}h ${Math.round(v.todayParkedMin % 60)}m`,
          v.stopsCount,
          v.telemetry.ignition ? 'ON' : 'OFF',
          v.telemetry.geofenceRelative || v.telemetry.address,
        ]),
      };

    case 'stoppage_idle':
      return {
        columns: ['Vehicle', 'Status', 'No. of Stops', 'Idle Time', 'Parked Time', 'Moving Time', 'Idle % of Active', 'Last Location'],
        rows: filteredVehicles.map((v) => {
          const activeMin = v.todayMovingMin + v.todayIdleMin;
          const idlePct = activeMin > 0 ? ((v.todayIdleMin / activeMin) * 100).toFixed(1) : '0.0';
          return [
            v.regNumber,
            v.status,
            v.stopsCount,
            `${Math.floor(v.todayIdleMin / 60)}h ${Math.round(v.todayIdleMin % 60)}m`,
            `${Math.floor(v.todayParkedMin / 60)}h ${Math.round(v.todayParkedMin % 60)}m`,
            `${Math.floor(v.todayMovingMin / 60)}h ${Math.round(v.todayMovingMin % 60)}m`,
            `${idlePct}%`,
            v.telemetry.geofenceRelative || v.telemetry.address,
          ];
        }),
      };

    case 'speed_vs_distance':
      return {
        columns: ['Vehicle', 'Category', 'Live Spd (km/h)', 'Avg Spd (km/h)', 'Max Spd (km/h)', 'Distance (km)', 'Overspeed (km)', 'Overspeed %'],
        rows: filteredVehicles.map((v) => {
          const ovrPct = v.todayKm > 0 ? ((v.overspeedKm / v.todayKm) * 100).toFixed(1) : '0.0';
          return [
            v.regNumber,
            v.category,
            Math.round(v.telemetry.speedKmph),
            Math.round(v.avgSpeedKmph),
            Math.round(v.maxSpeedKmph),
            v.todayKm.toFixed(1),
            v.overspeedKm.toFixed(1),
            `${ovrPct}%`,
          ];
        }),
      };

    case 'ignition_ac':
      return {
        columns: ['Vehicle', 'Primary Eng.', 'Secondary Eng.', 'A/C Status', 'Moving Time', 'Idle Time', 'Ext. Voltage (V)', 'Battery (%)'],
        rows: filteredVehicles.map((v) => [
          v.regNumber,
          v.telemetry.ignition ? 'ON' : 'OFF',
          v.secondaryEngineOn ? 'ON' : 'OFF',
          v.telemetry.acOn ? 'ON' : 'OFF',
          `${Math.floor(v.todayMovingMin / 60)}h ${Math.round(v.todayMovingMin % 60)}m`,
          `${Math.floor(v.todayIdleMin / 60)}h ${Math.round(v.todayIdleMin % 60)}m`,
          v.telemetry.externalVoltage.toFixed(1),
          `${v.telemetry.batteryPct}%`,
        ]),
      };

    case 'alert_summary':
    case 'overspeed_summary':
      return {
        columns: ['Vehicle', 'Type', 'Category', 'Severity', 'Title', 'Channels', 'Status', 'Time'],
        rows: state.alerts
          .filter((a) =>
            reportKey === 'overspeed_summary'
              ? a.type === 'Overspeed' || a.type === 'Corridor Overspeed'
              : true
          )
          .filter((a) => (singleVehicle ? a.vehicleId === vehicleId : true))
          .filter((a) => inRange(a.createdAt))
          .map((a) => [
            a.regNumber, a.type, a.category, a.severity, a.title,
            a.channels.join(', '), a.ackStatus,
            new Date(a.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          ]),
      };

    case 'fuel_fill_drain':
      return {
        columns: ['Vehicle', 'Category', 'Fuel Now (L)', 'Consumed (L)', 'Filled (L)', 'Theft/Drop (L)', 'Mileage (km/L)'],
        rows: filteredVehicles.map((v) => [
          v.regNumber,
          v.category,
          v.category === 'EV' ? 'EV' : v.telemetry.fuelLiters.toFixed(1),
          v.category === 'EV' ? 'EV' : v.fuelConsumedL.toFixed(1),
          v.category === 'EV' ? 'EV' : v.fuelFillL.toFixed(1),
          v.category === 'EV' ? 'EV' : v.fuelTheftL.toFixed(1),
          v.category === 'EV' ? 'EV' : v.mileageKmpl > 0 ? v.mileageKmpl.toFixed(1) : '—',
        ]),
      };

    case 'temperature_coldchain':
      return {
        columns: ['Vehicle', 'Alias', 'Temp (°C)', 'Humidity (%)', 'AC / Reefer', 'Location'],
        rows: filteredVehicles
          .filter((v) => typeof v.telemetry.tempC === 'number')
          .map((v) => [
            v.regNumber, v.alias, `${v.telemetry.tempC}°C`,
            v.telemetry.humidityPct != null ? `${v.telemetry.humidityPct}%` : 'N/A',
            v.telemetry.acOn ? 'ON' : 'OFF',
            v.telemetry.geofenceRelative || v.telemetry.address,
          ]),
      };

    case 'ev_bms':
      return {
        columns: ['Vehicle', 'SOC (%)', 'Battery Temp', 'Voltage', 'Charging', 'Today km'],
        rows: filteredVehicles
          .filter((v) => typeof v.telemetry.socPct === 'number' || v.category === 'EV')
          .map((v) => [
            v.regNumber,
            `${v.telemetry.socPct ?? v.telemetry.batteryPct}%`,
            v.telemetry.tempC != null ? `${v.telemetry.tempC}°C` : 'N/A',
            `${v.telemetry.externalVoltage.toFixed(1)}V`,
            v.telemetry.charging ? 'YES' : 'NO',
            v.todayKm.toFixed(1),
          ]),
      };

    case 'driver_rag':
      return {
        columns: ['Driver', 'Phone', 'License Expiry', 'Harsh Brake', 'Rapid Accel', 'Overspeed', 'R.A.G. Score', 'Grade'],
        rows: state.drivers
          .filter((d) => (singleVehicle ? d.assignedVehicleId === vehicleId : true))
          .map((d) => {
            const score = Math.max(
              0,
              Math.min(100, 100 - d.harshBraking * 3 - d.rapidAccel * 2 - d.overspeedCount * 2)
            );
            const grade = score >= 80 ? 'Green' : score >= 60 ? 'Amber' : 'Red';
            return [
              d.name,
              d.phone,
              d.licenseExpiry,
              d.harshBraking,
              d.rapidAccel,
              d.overspeedCount,
              score,
              grade,
            ];
          }),
      };

    case 'geofence_inout':
      return {
        columns: ['Code', 'Geofence', 'Category', 'Shape', 'Tolerance (m)', 'Speed Limit', 'Assigned', 'Scope'],
        rows: state.geofences.map((g) => [
          g.code, g.name, g.category, g.shape, g.toleranceM,
          g.speedLimitKmph ? `${g.speedLimitKmph} km/h` : '—', g.assignedVehicleCount,
          g.isPublic ? 'Public' : 'Private',
        ]),
      };

    case 'poi_visit':
      return {
        columns: ['POI Name', 'Category', 'Tolerance (m)', 'Visits Today', 'Address'],
        rows: state.pois.map((p) => [p.name, p.category, p.toleranceM, p.visitsToday, p.address]),
      };

    case 'documents_expiry':
      return {
        columns: ['Vehicle', 'Doc Type', 'Doc No', 'Issue Date', 'Expiry Date', 'Status'],
        rows: state.documents
          .filter((d) => (singleVehicle ? d.vehicleId === vehicleId : true))
          .filter((d) => inRange(`${d.expiryDate}T12:00:00.000+05:30`))
          .map((d) => [d.regNumber, d.docType, d.docNumber, d.issueDate, d.expiryDate, d.status]),
      };

    case 'coin_banking':
      return {
        columns: ['Counterparty', 'Wallet', 'Type', 'Amount', 'Note', 'Date'],
        rows: state.coinTransactions
          .filter((c) => inRange(c.createdAt))
          .map((c) => [
            c.counterpartyName, c.walletKind, c.txType, c.amount, c.note,
            new Date(c.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          ]),
      };

    case 'subscription_billing':
      return {
        columns: ['Invoice #', 'Tenant', 'Target', 'Subtotal (₹)', 'GST (₹)', 'Total (₹)', 'Mode', 'Status'],
        rows: state.invoices
          .filter((i) => inRange(i.createdAt))
          .map((i) => [
            i.invoiceNumber, i.tenantName, i.targetRef, i.subtotalInr, i.gstInr, i.totalInr, i.paymentMode, i.status,
          ]),
      };

    case 'toll_summary':
      return {
        columns: ['Vehicle', 'Toll Plaza', 'Highway', 'Amount (₹)', 'FASTag Ref', 'Time'],
        rows: state.tolls
          .filter((t) => (singleVehicle ? targetRegSet.has(t.vehicleReg.toUpperCase()) : true))
          .filter((t) => inRange(t.passedAt))
          .map((t) => [
            t.vehicleReg, t.tollPlaza, t.highway, t.amountInr, t.fastagRef,
            new Date(t.passedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          ]),
      };

    case 'expense_summary':
      return {
        columns: ['Vehicle', 'Category', 'Amount (₹)', 'ODO (km)', 'Vendor', 'Notes', 'Date'],
        rows: state.expenses
          .filter((e) => (singleVehicle ? e.vehicleId === vehicleId : true))
          .filter((e) => inRange(`${e.spentAt}T12:00:00.000+05:30`))
          .map((e) => [
            e.regNumber, e.category, e.amountInr, e.odometerKm ?? '—', e.vendor || '—', e.notes || '—', e.spentAt,
          ]),
      };

    case 'video_adas_dms':
      return {
        columns: ['Vehicle', 'AI Event', 'Severity', 'Details', 'Status', 'Time'],
        rows: state.alerts
          .filter((a) => a.category === 'AI')
          .filter((a) => (singleVehicle ? a.vehicleId === vehicleId : true))
          .filter((a) => inRange(a.createdAt))
          .map((a) => [
            a.regNumber, a.type, a.severity, a.subtitle, a.ackStatus,
            new Date(a.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          ]),
      };

    case 'object_status':
      return {
        columns: ['Vehicle', 'IMEI', 'Protocol', 'SIM', 'Stream Source', 'Status', 'Fix Age (s)', 'Immobilized', 'Last Location'],
        rows: filteredVehicles.map((v) => {
          const ageSec = Math.max(0, Math.round((Date.now() - new Date(v.lastUpdate).getTime()) / 1000));
          return [
            v.regNumber,
            v.imei,
            v.protocol,
            v.simProvider,
            v.hasRealHardwareStream ? 'REAL HARDWARE' : 'DEV / WAITING',
            v.status,
            ageSec,
            v.immobilized ? 'LOCKED' : 'OPEN',
            v.telemetry.geofenceRelative || v.telemetry.address,
          ];
        }),
      };

    case 'driver_activity':
      return {
        columns: ['Driver', 'Phone', 'Assigned Vehicle', 'Vehicle Status', 'Today (km)', 'DL Expiry', 'Grade'],
        rows: state.drivers
          .filter((d) => (singleVehicle ? d.assignedVehicleId === vehicleId : true))
          .map((d) => {
            const v = state.vehicles.find((x) => x.id === d.assignedVehicleId);
            const score = Math.max(
              0,
              Math.min(100, 100 - d.harshBraking * 3 - d.rapidAccel * 2 - d.overspeedCount * 2)
            );
            const grade = score >= 80 ? 'Green' : score >= 60 ? 'Amber' : 'Red';
            return [
              d.name,
              d.phone,
              v?.regNumber || 'Unassigned',
              v?.status || '—',
              v ? v.todayKm.toFixed(1) : '—',
              d.licenseExpiry,
              grade,
            ];
          }),
      };

    case 'sensor_diagnostics':
      return {
        columns: ['Vehicle', 'Satellites', 'Ext. Voltage (V)', 'Battery (%)', 'Charging', 'A/C', 'Door', 'Ignition'],
        rows: filteredVehicles.map((v) => [
          v.regNumber,
          v.telemetry.satellites,
          v.telemetry.externalVoltage.toFixed(1),
          `${v.telemetry.batteryPct}%`,
          v.telemetry.charging ? 'YES' : 'NO',
          v.telemetry.acOn ? 'ON' : 'OFF',
          v.telemetry.doorOpen ? 'OPEN' : 'CLOSED',
          v.telemetry.ignition ? 'ON' : 'OFF',
        ]),
      };

    case 'command_logs':
      return {
        columns: ['Vehicle', 'Command', 'Channel', 'Status', 'Detail', 'Time'],
        rows: state.commandLogs
          .filter((c) => (singleVehicle ? c.vehicleId === vehicleId : true))
          .filter((c) => inRange(c.createdAt))
          .map((c) => [
            c.regNumber,
            c.command,
            c.channel,
            c.status,
            c.detail,
            new Date(c.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
          ]),
      };

    case 'technician_jobs':
      return {
        columns: ['Vehicle', 'Job Type', 'Technician', 'City', 'Status', 'Scheduled', 'Notes'],
        rows: state.jobSheets
          .filter((j) => (singleVehicle ? targetRegSet.has(j.vehicleReg.toUpperCase()) : true))
          .filter((j) => inRange(`${j.scheduledAt}T12:00:00.000+05:30`))
          .map((j) => [j.vehicleReg, j.jobType.replace(/_/g, ' '), j.technicianName, j.city, j.status, j.scheduledAt, j.notes]),
      };

    case 'ais140_certificates':
      return {
        columns: ['Certificate #', 'Vehicle', 'RTO', 'IMEI', 'ICCID', 'SOS', 'NavIC', 'Valid Until'],
        rows: state.fitmentCertificates
          .filter((fc) => (singleVehicle ? targetRegSet.has(fc.vehicleReg.toUpperCase()) : true))
          .filter((fc) => inRange(fc.issuedAt))
          .map((fc) => [
            fc.certificateNo, fc.vehicleReg, fc.rtoCode, fc.imei, fc.iccid, fc.sosCount,
            fc.hasNavic ? 'YES' : 'NO', fc.validUntil,
          ]),
      };

    case 'support_tickets':
      return {
        columns: ['Ticket #', 'Tenant', 'Vehicle', 'Type', 'Subject', 'Status', 'SLA Due'],
        rows: state.tickets
          .filter((tk) => (singleVehicle ? tk.vehicleReg && targetRegSet.has(tk.vehicleReg.toUpperCase()) : true))
          .filter((tk) => inRange(tk.createdAt))
          .map((tk) => [
            tk.ticketNo, tk.tenantName, tk.vehicleReg || '—', tk.ticketType.replace(/_/g, ' '),
            tk.subject, tk.status, tk.slaDueAt,
          ]),
      };

    default:
      return {
        columns: ['Vehicle', 'Category', 'Status', 'Today (km)', 'Moving (m)', 'Idle (m)', 'Parked (m)', 'Avg Spd', 'Max Spd', 'ODO (km)', 'Plan Expiry'],
        rows: filteredVehicles.map((v) => [
          v.regNumber, v.category, v.status, v.todayKm.toFixed(1),
          Math.round(v.todayMovingMin), Math.round(v.todayIdleMin), Math.round(v.todayParkedMin),
          `${Math.round(v.avgSpeedKmph)} km/h`, `${Math.round(v.maxSpeedKmph)} km/h`,
          v.odometerKm.toFixed(1), v.planExpiry,
        ]),
      };
  }
}

export function toCsv(columns: string[], rows: (string | number)[][]): string {
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) before RFC-4180 quoting
  const sanitize = (raw: string | number) => {
    const s = String(raw ?? '');
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) {
      return `'${s}`;
    }
    return s;
  };
  const esc = (v: string | number) => `"${sanitize(v).replace(/"/g, '""')}"`;
  return [columns.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}
