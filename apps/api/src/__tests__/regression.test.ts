import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server as SocketServer } from 'socket.io';
import {
  buildGt06Command,
  crcItu,
  extractGt06Frames,
  extractLineFrames,
  parseAis140Line,
  parseCoord,
  parseGt06Frame,
} from '../services/protocolParsers.js';
import { toCsv } from '../services/reports.js';
import { ingestTelemetry } from '../services/telemetryPipeline.js';
import { resetAlertStateForTests } from '../services/alerts.js';
import { getListenerInfo, sendCommandToDeviceSocket, startGpsTcpListeners, stopGpsTcpListeners } from '../services/tcpListener.js';
import { computeDocumentStatus, isWithinScheduleWindow, runWatchdogPass } from '../services/scheduler.js';
import { dispatchAlertChannels } from '../services/notifications.js';
import {
  buildLaunchPreflight,
  buildPhase3Analytics,
  lookupSarathiDl,
  lookupVahanRc,
  signWebhookPayload,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from '../services/integrations.js';
import { buildInsertPositionSql } from '../store/pgRepository.js';
import { buildRoadPolyline, findNearestDistanceOnRoute, samplePointAtDistance } from '../services/roadRouting.js';
import { checkTraccarHealth } from '../services/traccar.js';
import { createApiRouter } from '../routes/api.js';
import { config } from '../config.js';
import { state } from '../store/db.js';
import { loadStateFromDisk, saveStateToDiskSync, setStoreFilePath } from '../store/repository.js';

function makeMockIo() {
  const events: { name: string; payload: unknown }[] = [];
  const io = {
    emit(name: string, payload: unknown) {
      events.push({ name, payload });
      return true;
    },
  } as unknown as SocketServer;
  return { io, events };
}

function buildGt06Login(imei15: string, serial: number): Buffer {
  const bcdHex = imei15.padStart(16, '0');
  const imeiBuf = Buffer.from(bcdHex, 'hex');
  const body = Buffer.alloc(1 + 1 + 8 + 2);
  body[0] = 0x0d; // pktLen = proto(1)+imei(8)+serial(2)+crc(2) = 13
  body[1] = 0x01;
  imeiBuf.copy(body, 2);
  body.writeUInt16BE(serial, 10);
  const crc = crcItu(body);
  return Buffer.concat([Buffer.from([0x78, 0x78]), body, Buffer.from([(crc >> 8) & 0xff, crc & 0xff, 0x0d, 0x0a])]);
}

function buildGt06Location(lat: number, lng: number, speed: number, serial: number, validFix = true): Buffer {
  const payload = Buffer.alloc(1 + 1 + 6 + 1 + 4 + 4 + 1 + 2 + 8 + 2);
  let off = 0;
  payload[off++] = 0x1f; // pktLen = 31
  payload[off++] = 0x12; // location
  // YY MM DD HH MI SS
  payload[off++] = 26; payload[off++] = 12; payload[off++] = 25; payload[off++] = 10; payload[off++] = 0; payload[off++] = 0;
  payload[off++] = 0xca; // 10 sats
  payload.writeUInt32BE(Math.round(Math.abs(lat) * 1800000), off); off += 4;
  payload.writeUInt32BE(Math.round(Math.abs(lng) * 1800000), off); off += 4;
  payload[off++] = speed;
  let courseStatus = 90;
  if (validFix) courseStatus |= 0x1000;
  if (lat >= 0) courseStatus |= 0x0400; // North
  if (lng < 0) courseStatus |= 0x0800; // West
  payload.writeUInt16BE(courseStatus, off); off += 2;
  // 8-byte LBS stub
  off += 8;
  payload.writeUInt16BE(serial, off);
  const crc = crcItu(payload);
  return Buffer.concat([Buffer.from([0x78, 0x78]), payload, Buffer.from([(crc >> 8) & 0xff, crc & 0xff, 0x0d, 0x0a])]);
}

test('GT06 framer handles split chunks, concatenated burst, exact serial ACK, bad CRC, and 0x7979', () => {
  const login = buildGt06Login('860000000001001', 0x0042);
  const loc = buildGt06Location(26.9255, 75.812, 55, 0x0043, true);
  const burst = Buffer.concat([login, loc]);

  // Split in the middle of frame 1
  const part1 = burst.subarray(0, 7);
  const part2 = burst.subarray(7);
  const r1 = extractGt06Frames(part1);
  assert.equal(r1.frames.length, 0);
  const r2 = extractGt06Frames(Buffer.concat([r1.remainder, part2]));
  assert.equal(r2.frames.length, 2);

  // Exact serial echoed in ACK (0x00, 0x42), NOT CRC!
  const parsedLogin = parseGt06Frame(r2.frames[0]);
  assert.ok(parsedLogin);
  assert.equal(parsedLogin.kind, 'LOGIN');
  assert.equal(parsedLogin.imei, '860000000001001');
  assert.ok(parsedLogin.ackBuf);
  assert.equal(parsedLogin.ackBuf[4], 0x00);
  assert.equal(parsedLogin.ackBuf[5], 0x42);

  // Valid location parsed accurately
  const parsedLoc = parseGt06Frame(r2.frames[1]);
  assert.ok(parsedLoc);
  assert.equal(parsedLoc.gpsValid, true);
  assert.ok(Math.abs((parsedLoc.lat ?? 0) - 26.9255) < 0.001);
  assert.ok(Math.abs((parsedLoc.lng ?? 0) - 75.812) < 0.001);
  assert.equal(parsedLoc.speedKmph, 55);
  assert.equal(parsedLoc.ackBuf?.[4], 0x00);
  assert.equal(parsedLoc.ackBuf?.[5], 0x43);

  // Corrupted CRC rejected without ACK
  const bad = Buffer.from(login);
  bad[5] ^= 0xff;
  const parsedBad = parseGt06Frame(bad);
  assert.ok(parsedBad);
  assert.equal(parsedBad.kind, 'OTHER');
  assert.equal(parsedBad.ackBuf, undefined);

  // No-fix GPS bit (0x1000 cleared) omits coordinates
  const noFix = buildGt06Location(26.9255, 75.812, 0, 0x0044, false);
  const parsedNoFix = parseGt06Frame(noFix);
  assert.equal(parsedNoFix?.gpsValid, false);
  assert.equal(parsedNoFix?.lat, undefined);

  // 0x7979 extended packet framing & parsing (pktLen = proto(1)+info(1)+volt(1)+gsm(1)+serial(2)+crc(2) = 8)
  const extBody = Buffer.from([0x00, 0x08, 0x13, 0x06, 0x05, 0x03, 0x00, 0x77]);
  const extCrc = crcItu(extBody);
  const extFrame = Buffer.concat([Buffer.from([0x79, 0x79]), extBody, Buffer.from([(extCrc >> 8) & 0xff, extCrc & 0xff, 0x0d, 0x0a])]);
  const extExtracted = extractGt06Frames(extFrame);
  assert.equal(extExtracted.frames.length, 1);
  const extParsed = parseGt06Frame(extExtracted.frames[0]);
  assert.equal(extParsed?.kind, 'HEARTBEAT');
  assert.equal(extParsed?.ackBuf?.[5], 0x77);

  // Command builder creates valid 0x80 frame
  const cmdBuf = buildGt06Command('RELAY,1#', 9);
  assert.equal(cmdBuf[0], 0x78);
  assert.equal(cmdBuf[3], 0x80);
});

test('AIS-140 parser handles DDMM.MMMM, bounds check, XOR checksum, L-vs-H history, and SOS', () => {
  assert.ok(Math.abs((parseCoord('2655.5300', 'N', 90) ?? 0) - 26.9255) < 0.0002);
  assert.ok(Math.abs((parseCoord('07548.7200', 'E', 180) ?? 0) - 75.812) < 0.0002);
  assert.equal(parseCoord('95.0000', 'N', 90), null);
  assert.equal(parseCoord('2699.0000', 'N', 90), null);

  const liveLine = '$PVT,VNDTK,1.0,NR,1,L,860000000001001,RJ14VT1001,1,251226,100000,2655.5300,N,07548.7200,E,92,45,12,210,1.2,0.8,Airtel,1,1,13.1,4.1,C,N,404,10';
  const parsedLive = parseAis140Line(liveLine);
  assert.ok(parsedLive);
  assert.equal(parsedLive.imei, '860000000001001');
  assert.equal(parsedLive.isHistory, false);
  assert.ok(Math.abs((parsedLive.lat ?? 0) - 26.9255) < 0.0002);
  assert.equal(parsedLive.speedKmph, 92);

  // History ('H') packet flag detected
  const histLine = liveLine.replace(',1,L,', ',1,H,').replace('100000', '090000');
  const parsedHist = parseAis140Line(histLine);
  assert.equal(parsedHist?.isHistory, true);

  // XOR checksum validation rejects corrupted sentence
  let cs = 0;
  const inner = liveLine.slice(1);
  for (let i = 0; i < inner.length; i++) cs ^= inner.charCodeAt(i);
  const validWithCs = `${liveLine}*${cs.toString(16).padStart(2, '0').toUpperCase()}`;
  assert.equal(parseAis140Line(validWithCs)?.kind, 'POSITION');
  const badCs = `${liveLine}*FF`;
  assert.equal(parseAis140Line(badCs)?.kind, 'OTHER');

  // Stream line splitting
  const extracted = extractLineFrames(Buffer.from(`${liveLine}\r\n${histLine}\r\n`));
  assert.equal(extracted.lines.length, 2);
});

test('Unified telemetry pipeline enforces bounds, history ordering, hardware precedence, and alerts', () => {
  resetAlertStateForTests();
  const { io, events } = makeMockIo();
  const v = state.vehicles[0];
  const origLat = v.telemetry.lat;
  const origLng = v.telemetry.lng;

  // Null-island rejected
  assert.equal(ingestTelemetry(io, { imei: v.imei, source: 'HARDWARE', lat: 0, lng: 0 }).accepted, false);
  // Out of bounds rejected
  assert.equal(ingestTelemetry(io, { imei: v.imei, source: 'HARDWARE', lat: 95, lng: 75 }).accepted, false);

  // Valid hardware packet claims vehicle
  const liveTime = new Date().toISOString();
  const resLive = ingestTelemetry(io, {
    imei: v.imei,
    source: 'HARDWARE',
    protocol: 'AIS140',
    lat: origLat + 0.002,
    lng: origLng + 0.002,
    speedKmph: 95,
    ignition: true,
    recordedAt: liveTime,
    sos: true,
  });
  assert.equal(resLive.accepted, true);
  assert.equal(v.hasRealHardwareStream, true);
  assert.ok(events.some((e) => e.name === 'alert:new'));

  // Simulator must yield to real hardware
  const simRes = ingestTelemetry(io, {
    imei: v.imei,
    source: 'SIMULATOR',
    lat: origLat + 0.01,
    lng: origLng + 0.01,
    speedKmph: 50,
  });
  assert.equal(simRes.accepted, false);
  assert.equal(simRes.reason, 'simulator_yielded_to_hardware');

  // Older history packet must NOT overwrite newer live position
  const latBeforeHist = v.telemetry.lat;
  const olderIso = new Date(Date.now() - 3600_000).toISOString();
  const histRes = ingestTelemetry(io, {
    imei: v.imei,
    source: 'HARDWARE',
    lat: 26.5,
    lng: 75.5,
    speedKmph: 40,
    isHistory: true,
    recordedAt: olderIso,
  });
  assert.equal(histRes.accepted, true);
  assert.equal(histRes.isHistory, true);
  assert.equal(v.telemetry.lat, latBeforeHist);
});

test('CSV formula injection neutralization', () => {
  const csv = toCsv(['Note', 'Delta'], [['=CMD|\' /C calc\'!A0', -12.5]]);
  assert.ok(csv.includes('"\'=CMD'));
  assert.ok(csv.includes('"-12.5"'));
});

test('Zero Teltonika or TK103 protocols exposed by listener or Traccar client', async () => {
  const info = getListenerInfo();
  const json = JSON.stringify(info).toLowerCase();
  assert.equal(json.includes('teltonika'), false);
  assert.equal(json.includes('tk103'), false);

  const trc = await checkTraccarHealth();
  const trcJson = JSON.stringify(trc).toLowerCase();
  assert.equal(trcJson.includes('teltonika'), false);
  assert.equal(trcJson.includes('tk103'), false);
});

test('API security, validation, share expiry, webhook secret, diagnostics, and disk persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-test-'));
  const tmpStore = path.join(tmpDir, 'store.json');
  setStoreFilePath(tmpStore);

  const { io } = makeMockIo();
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  app.use(express.json({
    verify: (req, _res, buf) => {
      (req as http.IncomingMessage).rawBody = buf.toString('utf8');
    },
  }));
  app.use('/api', createApiRouter(io));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Sensitive endpoints reject unauthenticated requests (401)
    for (const p of ['/bootstrap', '/vehicles', '/diagnostics/run', '/expenses', '/reports/daywise_distance', '/ops/preflight', '/analytics/phase3', '/gps/raw-packets', '/alert-preferences']) {
      assert.equal((await fetch(`${base}${p}`)).status, 401, `Expected 401 for unauthenticated GET ${p}`);
    }
    const unauth = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ regNumber: 'RJ14XX9999', imei: '860000000009999', simNumber: '9876543210' }),
    });
    assert.equal(unauth.status, 401);

    // 2. Login with configured admin credentials returns JWT + security headers present
    const loginRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(loginRes.headers.get('x-frame-options'), 'DENY');
    const { token } = (await loginRes.json()) as { token: string };
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // 3. Both GET and POST /diagnostics/run work when authenticated (no 404)
    assert.equal((await fetch(`${base}/diagnostics/run`, { headers: authHeaders })).status, 200);
    assert.equal((await fetch(`${base}/diagnostics/run`, { method: 'POST', headers: authHeaders })).status, 200);

    // 4. Negative wallet recharge rejected (400)
    const negRecharge = await fetch(`${base}/wallet/recharge`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ amountInr: -5000 }),
    });
    assert.equal(negRecharge.status, 400);

    // 5. Wrong Safety PIN on immobilize rejected (403)
    const wrongPin = await fetch(`${base}/vehicles/${state.vehicles[0].id}/immobilize`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'LOCK', otp: '9999' }),
    });
    assert.equal(wrongPin.status, 403);

    // 6. Duplicate IMEI rejected (409)
    const dupImei = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        regNumber: 'RJ14DUP01',
        imei: state.vehicles[0].imei,
        simNumber: '9876543210',
      }),
    });
    assert.equal(dupImei.status, 409);

    // 7. Unauthenticated Traccar webhook ALWAYS returns 401
    const badHook = await fetch(`${base}/webhooks/traccar/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badHook.status, 401);

    // 8. Share link HTML map view + enforced expiry (410 Gone)
    const shareCreate = await fetch(`${base}/vehicles/${state.vehicles[0].id}/share-link`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ hours: 1 }),
    });
    assert.equal(shareCreate.status, 201);
    const share = (await shareCreate.json()) as { token: string };
    const htmlRes = await fetch(`${base}/public/share/${share.token}`, {
      headers: { Accept: 'text/html' },
    });
    assert.equal(htmlRes.status, 200);
    assert.ok((htmlRes.headers.get('content-type') || '').includes('text/html'));
    const htmlBody = await htmlRes.text();
    assert.ok(htmlBody.includes('leaflet'));

    // Force-expire and verify 410 Gone
    const storedLink = state.shareLinks.find((l) => l.token === share.token);
    assert.ok(storedLink);
    storedLink.expiresAt = new Date(Date.now() - 10_000).toISOString();
    const expiredRes = await fetch(`${base}/public/share/${share.token}`);
    assert.equal(expiredRes.status, 410);

    // 9. Atomic disk persistence save + reload round-trip
    state.alertPreferences.digestEmail = 'persisted@vandetrack.com';
    saveStateToDiskSync(state);
    state.alertPreferences.digestEmail = 'changed@vandetrack.com';
    const loaded = loadStateFromDisk(state);
    assert.equal(loaded, true);
    assert.equal(state.alertPreferences.digestEmail, 'persisted@vandetrack.com');

    // 10. Bulk import (1 valid + 1 duplicate IMEI)
    const bulkRes = await fetch(`${base}/vehicles/bulk-import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        vehicles: [
          { regNumber: 'RJ14BK7701', imei: '860000000007701', simNumber: '9876543211', protocol: 'AIS140', category: 'TRUCK' },
          { regNumber: 'RJ14BK7702', imei: state.vehicles[0].imei, simNumber: '9876543212', protocol: 'GT06', category: 'CAR' },
        ],
      }),
    });
    assert.equal(bulkRes.status, 201);
    const bulkJson = (await bulkRes.json()) as { importedCount: number; errorCount: number };
    assert.equal(bulkJson.importedCount, 1);
    assert.equal(bulkJson.errorCount, 1);

    // 11. Drivers, Documents (auto-status), Tolls & Expenses CRUD + Expense Report
    // 11a. Strict Indian validation rejects >10-digit phone, garbage DL, invalid SIM & invalid recipient
    const badPhone = await fetch(`${base}/drivers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Bad Phone', phone: '11111111111111', licenseNumber: 'RJ14-2021-0099124', licenseExpiry: '2029-01-01' }),
    });
    assert.equal(badPhone.status, 400);
    const badDl = await fetch(`${base}/drivers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Bad DL', phone: '9876543210', licenseNumber: 'GSZXGCHGJGJHBKHMVCJFH', licenseExpiry: '2029-01-01' }),
    });
    assert.equal(badDl.status, 400);
    const badSim = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ regNumber: 'RJ14 VT 9988', imei: '860000000099988', simNumber: '98AB543210' }),
    });
    assert.equal(badSim.status, 400);
    const badSched = await fetch(`${base}/scheduled-reports`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        reportKey: 'daywise_distance',
        title: 'Bad Recip',
        frequency: 'DAILY',
        sendTime: '08:00',
        format: 'PDF',
        channels: { email: true, whatsapp: false },
        recipients: 'not-an-email-or-phone',
      }),
    });
    assert.equal(badSched.status, 400);

    const drvRes = await fetch(`${base}/drivers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Test Driver', phone: '+919999900001', licenseNumber: 'RJ14-2021-0099123', licenseExpiry: '2029-01-01' }),
    });
    assert.equal(drvRes.status, 201);
    const drv = (await drvRes.json()) as { id: string; phone: string };
    assert.equal(drv.phone, '+91-99999-00001');
    const dupPhone = await fetch(`${base}/drivers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Dup Phone', phone: '9999900001', licenseNumber: 'RJ14-2022-0099125', licenseExpiry: '2029-01-01' }),
    });
    assert.equal(dupPhone.status, 409);
    assert.equal((await fetch(`${base}/drivers/${drv.id}`, { method: 'DELETE', headers: authHeaders })).status, 200);

    const expSoonDate = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    const docRes = await fetch(`${base}/documents`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ vehicleId: state.vehicles[0].id, docType: 'PUC', docNumber: 'PUC-TEST-1', issueDate: '2026-01-01', expiryDate: expSoonDate }),
    });
    assert.equal(docRes.status, 201);
    const doc = (await docRes.json()) as { id: string; status: string };
    assert.equal(doc.status, 'EXPIRING_SOON');
    assert.equal((await fetch(`${base}/documents/${doc.id}`, { method: 'DELETE', headers: authHeaders })).status, 200);

    const expRes = await fetch(`${base}/expenses`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ vehicleId: state.vehicles[0].id, category: 'FUEL', amountInr: 1234, vendor: 'Test Pump' }),
    });
    assert.equal(expRes.status, 201);
    const exp = (await expRes.json()) as { id: string };
    const repRes = await fetch(`${base}/reports/expense_summary`, { headers: authHeaders });
    assert.equal(repRes.status, 200);
    const repJson = (await repRes.json()) as { rows: unknown[][] };
    assert.ok(repJson.rows.some((r) => r[2] === 1234));
    assert.equal((await fetch(`${base}/expenses/${exp.id}`, { method: 'DELETE', headers: authHeaders })).status, 200);

    // 12. DELETE missing record returns 404 (not silent 200)
    assert.equal((await fetch(`${base}/drivers/does-not-exist`, { method: 'DELETE', headers: authHeaders })).status, 404);
    assert.equal((await fetch(`${base}/geofences/does-not-exist`, { method: 'DELETE', headers: authHeaders })).status, 404);
    assert.equal((await fetch(`${base}/pois/does-not-exist`, { method: 'DELETE', headers: authHeaders })).status, 404);

    // 13. SSRF protection blocks loopback/private/metadata webhook URLs
    for (const badUrl of ['http://127.0.0.1:4000/hook', 'http://169.254.169.254/latest/meta-data', 'http://192.168.1.1/admin']) {
      const ssrfRes = await fetch(`${base}/integrations/webhooks`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'Bad Hook', url: badUrl, events: ['alert'] }),
      });
      assert.equal(ssrfRes.status, 400, `Expected SSRF block (400) for ${badUrl}`);
    }

    // 14. CSS injection check on tenant theme update
    const badTheme = await fetch(`${base}/tenants/${state.tenants[0].id}/theme`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ theme: { primary: 'red;background:url(evil)' } }),
    });
    assert.equal(badTheme.status, 400);

    // 15. Razorpay webhook validates exact rawBody bytes (including extra whitespace)
    const prevRzpSecret = config.razorpayWebhookSecret;
    config.razorpayWebhookSecret = 'test_rzp_wh_secret_123';
    try {
      const rawWithSpaces = '{  "event" :  "payment.captured" }';
      const validRawSig = signWebhookPayload(config.razorpayWebhookSecret, rawWithSpaces);
      const rzpOk = await fetch(`${base}/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': validRawSig },
        body: rawWithSpaces,
      });
      assert.equal(rzpOk.status, 200);
      const rzpBad = await fetch(`${base}/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'tampered' },
        body: rawWithSpaces,
      });
      assert.equal(rzpBad.status, 401);
    } finally {
      config.razorpayWebhookSecret = prevRzpSecret;
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Watchdog scheduler, document status, overnight window, and DRY_RUN notifications', async () => {
  assert.equal(computeDocumentStatus('2020-01-01'), 'EXPIRED');
  const in5Days = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  assert.equal(computeDocumentStatus(in5Days), 'EXPIRING_SOON');
  assert.equal(isWithinScheduleWindow('22:00', '06:00', new Date('2026-12-25T23:30:00')), true);
  assert.equal(isWithinScheduleWindow('22:00', '06:00', new Date('2026-12-25T14:00:00')), false);

  const { io } = makeMockIo();
  const staleV = state.vehicles[state.vehicles.length - 1];
  const savedStatus = staleV.status;
  const savedUpdate = staleV.lastUpdate;
  staleV.status = 'MOVING';
  staleV.lastUpdate = new Date(Date.now() - 2 * 3600_000).toISOString();
  const out = runWatchdogPass(io);
  assert.ok(out.markedOffline >= 1);
  assert.equal(staleV.status, 'NO_DATA');
  staleV.status = savedStatus;
  staleV.lastUpdate = savedUpdate;

  const delivery = await dispatchAlertChannels(['SMS', 'WHATSAPP'], '+919999999999', 'Test', 'Body');
  assert.equal(delivery.length, 2);
  assert.equal(delivery[0].status, 'DRY_RUN');
  assert.equal(delivery[1].status, 'DRY_RUN');
});

test('Live TCP socket loop: GT06 login ACK + outbound 0x80 relay command + AIS-140 unknown IMEI queue', async () => {
  const prevAis = config.ais140Port;
  const prevGt = config.gt06Port;
  const prevDirect = config.directTcpEnabled;
  const prevTrc = config.traccarEnabled;
  config.ais140Port = 15170;
  config.gt06Port = 15023;
  config.directTcpEnabled = true;
  config.traccarEnabled = false;

  const { io } = makeMockIo();
  startGpsTcpListeners(io);
  await new Promise((r) => setTimeout(r, 150));

  try {
    // 1. Live GT06 client connects, sends Login, receives exact serial ACK, then receives server 0x80 relay cmd
    const imei = state.vehicles[0].imei;
    const gtResult = await new Promise<{ ack: Buffer; cmd: Buffer }>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: 15023 });
      const chunks: Buffer[] = [];
      let sentCmd = false;
      sock.on('connect', () => sock.write(buildGt06Login(imei, 0x0055)));
      sock.on('data', (d) => {
        chunks.push(d);
        if (!sentCmd && chunks.length >= 1) {
          sentCmd = true;
          const res = sendCommandToDeviceSocket(imei, 'RELAY,1#');
          assert.equal(res.sent, true);
        }
        const total = Buffer.concat(chunks);
        if (total.length >= 20) {
          sock.destroy();
          resolve({ ack: total.subarray(0, 10), cmd: total.subarray(10) });
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('GT06 TCP loopback timed out'));
      }, 4000);
    });
    assert.equal(gtResult.ack[4], 0x00);
    assert.equal(gtResult.ack[5], 0x55);
    assert.equal(gtResult.cmd[0], 0x78);
    assert.equal(gtResult.cmd[3], 0x80);

    // 2. Live AIS-140 client sends packet from unregistered IMEI -> queued in state.unregisteredDevices
    const newImei = '869999888877776';
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: 15170 });
      sock.on('connect', () => {
        sock.write(`$PVT,VNDTK,1.0,NR,1,L,${newImei},NEWTRK,1,251226,100000,2655.5300,N,07548.7200,E,42,45,10,210,1.2,0.8,Airtel,1,1,13.1,4.1,C,N,404,10\r\n`);
      });
      sock.on('data', () => {
        sock.destroy();
        resolve();
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('AIS-140 TCP loopback timed out'));
      }, 4000);
    });
    assert.ok(state.unregisteredDevices.some((d) => d.imei === newImei));
    state.unregisteredDevices = state.unregisteredDevices.filter((d) => d.imei !== newImei);
  } finally {
    await stopGpsTcpListeners();
    config.ais140Port = prevAis;
    config.gt06Port = prevGt;
    config.directTcpEnabled = prevDirect;
    config.traccarEnabled = prevTrc;
  }
});

test('Phase 3: Postgres SQL builder, Razorpay HMAC, VAHAN/SARATHI, analytics, webhooks, and secret-safe preflight', async () => {
  // 1. Parameterized PostGIS/TimescaleDB SQL check
  const sql = buildInsertPositionSql('00000000-0000-0000-0000-000000000001', state.vehicles[0].telemetry, 48210.4);
  assert.ok(sql.text.includes('ST_SetSRID(ST_MakePoint($3::double precision, $4::double precision), 4326)::geography'));
  assert.equal(sql.values.length, 19);

  // 2. Razorpay HMAC verification (valid + tampered)
  const testSecret = 'rzp_test_secret_12345';
  const orderId = 'order_test_001';
  const paymentId = 'pay_test_001';
  const validSig = (await import('node:crypto'))
    .createHmac('sha256', testSecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  assert.equal(verifyRazorpaySignature(orderId, paymentId, validSig, testSecret), true);
  assert.equal(verifyRazorpaySignature(orderId, paymentId, `${validSig.slice(0, -1)}x`, testSecret), false);

  const whRaw = '{"event":"payment.captured"}';
  const whSig = signWebhookPayload(testSecret, whRaw);
  assert.equal(verifyRazorpayWebhookSignature(whRaw, whSig, testSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(whRaw, 'bad-sig', testSecret), false);

  // 3. Honest NOT_CONFIGURED responses for India compliance APIs
  assert.equal((await lookupVahanRc('RJ14 VT 1001')).mode, 'NOT_CONFIGURED');
  assert.equal((await lookupSarathiDl('RJ14-2019-0041231')).mode, 'NOT_CONFIGURED');

  // 4. Phase 3 analytics rollups
  const analytics = buildPhase3Analytics(state);
  assert.ok(analytics.ev.count >= 1);
  assert.ok(analytics.coldChain.count >= 1);
  assert.ok(analytics.cost.operatingCostInr > 0);

  // 5. Launch preflight never leaks secret values
  const preflight = buildLaunchPreflight();
  const pfStr = JSON.stringify(preflight);
  assert.equal(pfStr.includes(config.jwtSecret), false);
  assert.equal(pfStr.includes(config.traccarWebhookSecret), false);
  assert.ok(preflight.requiredTotal >= 4);

  // 6. Road polyline sampling & distance-based heading
  const route = buildRoadPolyline(
    [
      { lat: 26.9, lng: 75.8 },
      { lat: 26.91, lng: 75.8 },
      { lat: 26.92, lng: 75.81 },
    ],
    'OSRM'
  );
  assert.ok(route.totalDistM > 2000);
  const mid = samplePointAtDistance(route, 550, 1);
  assert.ok(mid.lat > 26.9 && mid.lat < 26.91);
  assert.ok(Math.abs(mid.heading) < 5 || Math.abs(mid.heading - 360) < 5); // heading North
  const rev = samplePointAtDistance(route, 550, -1);
  assert.ok(Math.abs(rev.heading - 180) < 5); // heading South on return
  const nearest = findNearestDistanceOnRoute(route, { lat: 26.91, lng: 75.8 });
  assert.ok(nearest > 1000 && nearest < 1300);

  // 7. Corridor overspeed alert + critical wallet/prefs guard
  const { evaluateAlertRulesForVehicle, resetAlertStateForTests } = await import('../services/alerts.js');
  resetAlertStateForTests();
  const sampleV = {
    ...state.vehicles[0],
    telemetry: { ...state.vehicles[0].telemetry, speedKmph: 105 },
  };
  const zeroWalletTenant = { ...state.tenants[0], alertWalletInr: 0 };
  const corrAlerts = evaluateAlertRulesForVehicle(sampleV, [], ['NH-48 Corridor'], {
    tenant: zeroWalletTenant,
    alertPreferences: { ...state.alertPreferences, smsEnabled: true, whatsappEnabled: true },
    corridorSpeedLimitKmph: 80,
    corridorName: 'NH-48 Corridor',
  });
  assert.equal(corrAlerts.length, 1);
  assert.equal(corrAlerts[0].type, 'Corridor Overspeed');
  assert.equal(corrAlerts[0].channels.includes('SMS'), false);
  assert.equal(corrAlerts[0].channels.includes('WHATSAPP'), false);

  // 8. Scheduled report runner triggers once per IST date match
  const { runWatchdogPass } = await import('../services/scheduler.js');
  const testDate = new Date('2026-12-25T03:00:00.000Z'); // 08:30 IST
  const srId = `sr-test-${Date.now()}`;
  state.scheduledReports.unshift({
    id: srId,
    reportKey: 'daywise_distance',
    title: 'Test Morning Digest',
    frequency: 'DAILY',
    sendTime: '08:30',
    format: 'PDF',
    channels: { email: true, whatsapp: false },
    recipients: 'ops@vandetrack.com',
    enabled: true,
  });
  const { io: mockIo } = makeMockIo();
  const wd1 = runWatchdogPass(mockIo, testDate.getTime());
  assert.equal(wd1.scheduledReportsTriggered, 1);
  const wd2 = runWatchdogPass(mockIo, testDate.getTime());
  assert.equal(wd2.scheduledReportsTriggered, 0);
  state.scheduledReports = state.scheduledReports.filter((s) => s.id !== srId);

  // 8b. IST schedule window works accurately regardless of VPS UTC timezone
  const { isWithinScheduleWindow } = await import('../services/scheduler.js');
  // 17:00 UTC = 22:30 IST (inside 22:00-06:00 IST overnight window)
  assert.equal(isWithinScheduleWindow('22:00', '06:00', new Date('2026-12-25T17:00:00.000Z')), true);
  // 04:30 UTC = 10:00 IST (outside 22:00-06:00 IST window)
  assert.equal(isWithinScheduleWindow('22:00', '06:00', new Date('2026-12-25T04:30:00.000Z')), false);

  // 8c. Rapid test packets never collide on packet ID
  const { injectTestPacket } = await import('../services/tcpListener.js');
  const pkt1 = injectTestPacket(mockIo, 'AIS140', state.vehicles[0].imei, 26.9124, 75.7873, 40);
  const pkt2 = injectTestPacket(mockIo, 'AIS140', state.vehicles[0].imei, 26.9125, 75.7874, 42);
  assert.notEqual(pkt1.id, pkt2.id);

  // 9. Recursive multi-tenant isolation helper (prevents cross-tenant data access!)
  const { getAccessibleTenantIds, canAccessTenant } = await import('../middleware/auth.js');
  const mockTenants = [
    { id: 'root', parentId: null },
    { id: 'dealer-a', parentId: 'root' },
    { id: 'client-a1', parentId: 'dealer-a' },
    { id: 'dealer-b', parentId: 'root' },
    { id: 'client-b1', parentId: 'dealer-b' },
  ];
  const dealerAAuth = {
    sub: 'u-a',
    tenantId: 'dealer-a',
    email: 'a@test.com',
    name: 'Dealer A',
    roleId: 'r-dealer',
    authorities: ['USER_VEHICLE_LOCK_AUTHORITY'],
    iat: 0,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  const aAllowed = getAccessibleTenantIds(dealerAAuth, mockTenants);
  assert.equal(aAllowed.has('dealer-a'), true);
  assert.equal(aAllowed.has('client-a1'), true);
  assert.equal(aAllowed.has('dealer-b'), false);
  assert.equal(canAccessTenant(dealerAAuth, 'client-b1', mockTenants), false);
  assert.equal(canAccessTenant(dealerAAuth, 'client-a1', mockTenants), true);
  // 10. Preflight reports public demo OSRM/Nominatim & wildcard CORS honestly
  assert.ok(preflight.items.some((i) => i.key === 'osrm_self_hosted'));
  assert.ok(preflight.items.some((i) => i.key === 'admin_password'));
  assert.ok(preflight.items.some((i) => i.key === 'cors_locked'));

  // 11. Mathematical KPI engine (distance, duration, avg/max speed, overspeed km, stops, fuel, mileage, IST rollover)
  const { applyTelemetryKpis, computeStatsFromHistory, resetDailyCounters } = await import('../services/kpiMath.js');
  const vMath = JSON.parse(JSON.stringify(state.vehicles[0]));
  vMath.category = 'TRUCK';
  vMath.odometerKm = 1000;
  resetDailyCounters(vMath, '2026-12-25');
  const p0 = {
    lat: 26.9, lng: 75.8, speedKmph: 0, heading: 0, ignition: true, acOn: false, doorOpen: false, charging: true,
    externalVoltage: 12.6, batteryPct: 90, satellites: 10, fuelLiters: 100, fuelCapacity: 200,
    recordedAt: '2026-12-25T05:00:00.000Z', address: 'Start',
  };
  const p1 = { ...p0, lat: 26.909, speedKmph: 90, fuelLiters: 99.8, recordedAt: '2026-12-25T05:00:40.000Z' }; // ~1.0 km in 40s (overspeed > 80!)
  const p2 = { ...p1, speedKmph: 0, ignition: true, fuelLiters: 99.8, recordedAt: '2026-12-25T05:01:40.000Z' }; // 60s idle, +1 stop
  const p3 = { ...p2, ignition: false, fuelLiters: 94.8, recordedAt: '2026-12-25T05:02:40.000Z' }; // 60s parked, -5L theft
  const p4 = { ...p3, ignition: true, fuelLiters: 114.8, recordedAt: '2026-12-25T05:03:40.000Z' }; // +20L refill
  applyTelemetryKpis(vMath, p0, p1, 40, 80);
  applyTelemetryKpis(vMath, p1, p2, 60, 80);
  applyTelemetryKpis(vMath, p2, p3, 60, 80);
  applyTelemetryKpis(vMath, p3, p4, 60, 80);
  assert.ok(vMath.todayKm > 0.9 && vMath.todayKm < 1.1);
  assert.equal(vMath.overspeedKm, vMath.todayKm);
  assert.equal(vMath.maxSpeedKmph, 90);
  assert.ok(Math.abs(vMath.todayMovingMin - 40 / 60) < 0.01);
  assert.ok(Math.abs(vMath.todayIdleMin - 2) < 0.01);
  assert.ok(Math.abs(vMath.todayParkedMin - 1) < 0.01);
  assert.equal(vMath.stopsCount, 1);
  assert.equal(vMath.fuelConsumedL, 0.2);
  assert.equal(vMath.fuelTheftL, 5);
  assert.equal(vMath.fuelFillL, 20);
  // Below MIN_MILEAGE_FUEL_L (0.5L) threshold, mileageKmpl stays 0 to prevent wild sensor-glitch ratios
  assert.equal(vMath.mileageKmpl, 0);
  // First-fix / sensor reconnect from 0L -> 150L must NOT fabricate a fake Fuel Fill!
  const pZeroFuel = { ...p0, fuelLiters: 0 };
  const pBootFuel = { ...p0, fuelLiters: 150, recordedAt: '2026-12-25T05:00:10.000Z' };
  const vBoot = structuredClone(state.vehicles[0]);
  resetDailyCounters(vBoot, '2026-12-25');
  applyTelemetryKpis(vBoot, pZeroFuel, pBootFuel, 10, 80);
  assert.equal(vBoot.fuelFillL, 0);
  // Pure analytics excludes EV vehicles from fuel totals and computes exact cost/km
  const p3Check = buildPhase3Analytics({
    ...state,
    vehicles: [
      { ...vMath, category: 'TRUCK', todayKm: 100, fuelConsumedL: 20, fuelFillL: 25, fuelTheftL: 0 },
      { ...vMath, category: 'EV', todayKm: 100, fuelConsumedL: 99, fuelFillL: 99, fuelTheftL: 99 },
    ],
    expenses: [{ id: 'e1', tenantId: 't-root', vehicleId: vMath.id, regNumber: vMath.regNumber, category: 'FUEL', amountInr: 1000, spentAt: '2026-12-25', createdAt: '2026-12-25T00:00:00Z' }],
    tolls: [{ id: 't1', vehicleReg: vMath.regNumber, tollPlaza: 'P1', highway: 'NH-48', amountInr: 200, passedAt: '2026-12-25T00:00:00Z', fastagRef: '' }],
  });
  assert.equal(p3Check.fuel.consumedL, 20);
  assert.equal(p3Check.fuel.fillL, 25);
  assert.equal(p3Check.cost.operatingCostInr, 1200);
  assert.equal(p3Check.cost.costPerKmInr, 6);
  // IST rollover next day resets today* counters while keeping odometerKm
  const odoBefore = vMath.odometerKm;
  const pNextDay = { ...p4, recordedAt: '2026-12-26T00:05:00.000Z' };
  const ro = applyTelemetryKpis(vMath, p4, pNextDay, 60, 80);
  assert.equal(ro.rolledOver, true);
  assert.equal(vMath.todayKm, 0);
  assert.equal(vMath.odometerKm, odoBefore);
  // History-derived stats match
  const hist = computeStatsFromHistory([p0, p1, p2, p3, p4], 'TRUCK', 80);
  assert.equal(hist.stopsCount, 1);
  assert.equal(hist.fuelFillL, 20);
  assert.equal(hist.fuelTheftL, 5);
});
