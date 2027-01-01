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
  extractTeltonikaFrames,
  extractTk103Frames,
  parseAis140Line,
  parseCoord,
  parseGt06Frame,
  parseTeltonikaPacket,
  parseTk103Line,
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

test('Teltonika/TK103 compat listeners stay off unless explicitly enabled (Phase 2)', async () => {
  const info = getListenerInfo();
  assert.equal(info.teltonikaEnabled, false);
  assert.equal(info.tk103Enabled, false);
  assert.equal(info.ports.some((p) => p.protocol === 'TELTONIKA'), false);
  assert.equal(info.ports.some((p) => p.protocol === 'TK103'), false);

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


// ── Phase 2 compat protocols (portal port): Teltonika Codec 8/8E + Coban TK103 ──
function buildTeltonikaAvl(options: {
  codec?: 0x08 | 0x8e;
  lat: number;
  lng: number;
  speed: number;
  heading: number;
  sats?: number;
  ignition?: boolean;
  timestampMs?: number;
}): Buffer {
  const codec = options.codec ?? 0x08;
  const is8e = codec === 0x8e;
  const countBytes = is8e ? 2 : 1;
  const rec = Buffer.alloc(48);
  rec.writeBigUInt64BE(BigInt(options.timestampMs ?? Date.now()), 0);
  rec.writeInt32BE(Math.round(options.lng * 1e7), 9);
  rec.writeInt32BE(Math.round(options.lat * 1e7), 13);
  rec.writeUInt16BE(options.heading, 19);
  rec.writeUInt8(options.sats ?? 8, 21);
  rec.writeUInt16BE(options.speed, 22);
  let pos = 24;
  const u16 = (v: number) => { rec.writeUInt16BE(v, pos); pos += 2; };
  const u8 = (v: number) => { rec.writeUInt8(v, pos); pos += 1; };
  if (is8e) { u16(0); u16(1); } else { u8(0); u8(1); }
  // 1-byte values: IO 239 (ignition)
  if (is8e) u16(1); else u8(1);
  if (is8e) u16(239); else u8(239);
  u8(options.ignition === false ? 0 : 1);
  // 2-byte values: none
  if (is8e) u16(0); else u8(0);
  // 4-byte values: none
  if (is8e) u16(0); else u8(0);
  // 8-byte values: none
  if (is8e) u16(0); else u8(0);
  // Codec 8E extended IO
  if (is8e) u16(0);
  const body = Buffer.alloc(1 + countBytes + rec.length + countBytes);
  let p = 0;
  body.writeUInt8(codec, p); p += 1;
  if (is8e) { body.writeUInt16BE(1, p); p += 2; } else { body.writeUInt8(1, p); p += 1; }
  rec.copy(body, p); p += rec.length;
  if (is8e) { body.writeUInt16BE(1, p); p += 2; } else { body.writeUInt8(1, p); p += 1; }
  // Frame: preamble(4) + dataLen(4, excludes CRC) + body + CRC(4 zero placeholder — parser ignores it)
  const frame = Buffer.alloc(12 + body.length);
  frame.writeUInt32BE(0, 0);
  frame.writeUInt32BE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

test('regression #20: Teltonika IMEI handshake + Codec 8/8E AVL parse (portal port)', async () => {
  const imei = '356938035643809';
  const handshake = Buffer.concat([Buffer.from([0x00, 0x0f]), Buffer.from(imei, 'ascii')]);
  assert.deepEqual(parseTeltonikaPacket(handshake).map((f) => f.kind), ['LOGIN']);
  assert.equal(parseTeltonikaPacket(handshake)[0].imei, imei);

  const pts = { lat: 21.1702, lng: 72.8311, speed: 42, heading: 90, sats: 9, ignition: true };
  for (const codec of [0x08, 0x8e] as const) {
    const frames = parseTeltonikaPacket(buildTeltonikaAvl({ codec, ...pts }));
    assert.equal(frames.length, 1, `codec ${codec.toString(16)} should parse`);
    const f = frames[0];
    assert.equal(f.protocol, 'TELTONIKA');
    assert.equal(f.kind, 'POSITION');
    assert.ok(Math.abs((f.lat ?? 0) - pts.lat) < 1e-6, `lat ${f.lat}`);
    assert.ok(Math.abs((f.lng ?? 0) - pts.lng) < 1e-6, `lng ${f.lng}`);
    assert.equal(f.speedKmph, pts.speed);
    assert.equal(f.heading, pts.heading);
    assert.equal(f.satellites, pts.sats);
    assert.equal(f.ignition, true);
    assert.ok(f.ackBuf && f.ackBuf.readUInt32BE(0) === 1, 'ackBuf must carry record count BE32');
    assert.ok(f.recordedAt, 'timestamp should decode to ISO');
  }

  // streaming extractor: two concatenated AVL frames
  const both = Buffer.concat([
    buildTeltonikaAvl({ codec: 0x08, ...pts }),
    buildTeltonikaAvl({ codec: 0x08, ...pts, speed: 10 }),
  ]);
  const { frames, remainder } = extractTeltonikaFrames(both);
  assert.equal(frames.length, 2);
  assert.equal(remainder.length, 0);
  assert.equal(frames[1].speedKmph, 10);
});

test('regression #21: Coban TK103 login/heartbeat/location parse (portal port)', async () => {
  const login = parseTk103Line('##,imei:356938035643809,A');
  assert.equal(login?.kind, 'LOGIN');
  assert.equal(login?.ack, 'LOAD');

  const hb = parseTk103Line('356938035643809');
  assert.equal(hb?.kind, 'HEARTBEAT');
  assert.equal(hb?.ack, 'ON');

  const loc = parseTk103Line(
    '356938035643809,imei:356938035643809,A,2110.2120,N,07249.8660,E,22.5,90.0,021126,,,acc on,,N*40;'
  );
  assert.equal(loc?.kind, 'POSITION');
  assert.ok(Math.abs((loc?.lat ?? 0) - 21.1702) < 0.01, `lat ${loc?.lat}`);
  assert.ok(Math.abs((loc?.lng ?? 0) - 72.8311) < 0.01, `lng ${loc?.lng}`);
  assert.ok(Math.abs((loc?.speedKmph ?? 0) - 41.7) < 0.1, `knots->kmph ${loc?.speedKmph}`);
  assert.equal(loc?.heading, 90);
  assert.equal(loc?.ignition, true);
  assert.equal(loc?.ack, 'ON');

  const { lines, remainder } = extractTk103Frames(
    Buffer.from('356938035643809;##,imei:356938035643809,A;partial-no-semicolon')
  );
  assert.equal(lines.length, 2);
  assert.equal(remainder.toString(), 'partial-no-semicolon');
});

test('Phase 2 live TCP loop: Teltonika handshake+AVL ack, TK103 LOAD/ON acks, honest Teltonika downlink guard', async () => {
  const prev = {
    teltonikaPort: config.teltonikaPort,
    tk103Port: config.tk103Port,
    teltonikaEnabled: config.teltonikaEnabled,
    tk103Enabled: config.tk103Enabled,
    directTcpEnabled: config.directTcpEnabled,
    traccarEnabled: config.traccarEnabled,
  };
  config.teltonikaPort = 18501;
  config.tk103Port = 18787;
  config.teltonikaEnabled = true;
  config.tk103Enabled = true;
  config.directTcpEnabled = true;
  config.traccarEnabled = false;

  const { io } = makeMockIo();
  startGpsTcpListeners(io);
  await new Promise((r) => setTimeout(r, 200));

  try {
    const imei = state.vehicles[0].imei;

    // 1. Teltonika: IMEI handshake -> 0x01, then AVL -> 4-byte BE count ack; downlink must honestly refuse
    let ttCmd: { sent: boolean; detail: string } | undefined;
    const tt = await new Promise<Buffer>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: 18501 });
      const chunks: Buffer[] = [];
      sock.on('connect', () => {
        sock.write(Buffer.concat([Buffer.from([0x00, 0x0f]), Buffer.from(imei, 'ascii')]));
        setTimeout(() => sock.write(buildTeltonikaAvl({ codec: 0x08, lat: 21.1702, lng: 72.8311, speed: 42, heading: 90, sats: 9 })), 80);
      });
      sock.on('data', (d) => {
        chunks.push(d);
        const total = Buffer.concat(chunks);
        if (total.length >= 5) {
          ttCmd = sendCommandToDeviceSocket(imei, 'setdigout 1');
          sock.destroy();
          resolve(total);
        }
      });
      sock.on('error', reject);
      setTimeout(() => { sock.destroy(); reject(new Error('Teltonika loopback timed out')); }, 5000);
    });
    assert.equal(tt[0], 0x01);
    assert.equal(tt.readUInt32BE(1), 1);
    assert.equal(ttCmd?.sent, false);
    assert.ok(ttCmd?.detail.includes('SMS'), `expected honest SMS notice, got: ${ttCmd?.detail}`);

    // 2. TK103: login -> LOAD, location -> ON, downlink command over live socket succeeds
    let tkCmdSent = false;
    const tk = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: 18787 });
      let buf = '';
      sock.on('connect', () => {
        sock.write(`##,imei:${imei},A;`);
        setTimeout(() => {
          sock.write(`${imei},imei:${imei},A,2110.2120,N,07249.8660,E,22.5,90.0,021126,,,acc on,,N*40;`);
          const res = sendCommandToDeviceSocket(imei, 'MOTOR OFF');
          tkCmdSent = res.sent;
        }, 80);
      });
      sock.on('data', (d) => {
        buf += d.toString();
        if (buf.includes('LOAD') && buf.includes('ON')) { sock.destroy(); resolve(buf); }
      });
      sock.on('error', reject);
      setTimeout(() => { sock.destroy(); reject(new Error('TK103 loopback timed out')); }, 5000);
    });
    assert.ok(tk.includes('LOAD'));
    assert.ok(tk.includes('ON'));
    assert.equal(tkCmdSent, true);
  } finally {
    await stopGpsTcpListeners();
    config.teltonikaPort = prev.teltonikaPort;
    config.tk103Port = prev.tk103Port;
    config.teltonikaEnabled = prev.teltonikaEnabled;
    config.tk103Enabled = prev.tk103Enabled;
    config.directTcpEnabled = prev.directTcpEnabled;
    config.traccarEnabled = prev.traccarEnabled;
  }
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

  // 7. Corridor overspeed alert + GPS jitter hysteresis + defaultCooldownSec + honest IN_APP fallback
  const { evaluateAlertRulesForVehicle, resetAlertStateForTests } = await import('../services/alerts.js');
  resetAlertStateForTests();
  const jitterV = {
    ...state.vehicles[0],
    telemetry: { ...state.vehicles[0].telemetry, speedKmph: 82 },
  };
  const jitterAlerts = evaluateAlertRulesForVehicle(jitterV, [], ['NH-48 Corridor'], {
    tenant: { ...state.tenants[0], alertWalletInr: 100 },
    alertPreferences: { ...state.alertPreferences, defaultCooldownSec: 180 },
    corridorSpeedLimitKmph: 80,
    corridorName: 'NH-48 Corridor',
  });
  assert.equal(jitterAlerts.length, 0, '82 km/h in 80 km/h corridor should stay within +3 km/h GPS jitter tolerance');

  const sampleV = {
    ...state.vehicles[0],
    telemetry: { ...state.vehicles[0].telemetry, speedKmph: 105 },
  };
  const zeroWalletTenant = { ...state.tenants[0], alertWalletInr: 0 };
  const corrAlerts = evaluateAlertRulesForVehicle(sampleV, [], ['NH-48 Corridor'], {
    tenant: zeroWalletTenant,
    alertPreferences: {
      ...state.alertPreferences,
      pushEnabled: false,
      soundEnabled: false,
      smsEnabled: true,
      whatsappEnabled: true,
      defaultCooldownSec: 180,
    },
    corridorSpeedLimitKmph: 80,
    corridorName: 'NH-48 Corridor',
  });
  assert.equal(corrAlerts.length, 1);
  assert.equal(corrAlerts[0].type, 'Corridor Overspeed');
  assert.equal(corrAlerts[0].channels.includes('SMS'), false);
  assert.equal(corrAlerts[0].channels.includes('WHATSAPP'), false);
  assert.deepEqual(corrAlerts[0].channels, ['IN_APP']);

  const immediateDup = evaluateAlertRulesForVehicle(sampleV, [], ['NH-48 Corridor'], {
    tenant: zeroWalletTenant,
    alertPreferences: { ...state.alertPreferences, defaultCooldownSec: 180 },
    corridorSpeedLimitKmph: 80,
    corridorName: 'NH-48 Corridor',
  });
  assert.equal(immediateDup.length, 0, 'Corridor Overspeed must respect defaultCooldownSec (no immediate spam)');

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

test('RBAC Roles: live user counts, custom role CRUD, immediate live authority sync, and lockout guards', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { hashSecret, signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminUser = state.users[0];
  const adminToken = signJwt(adminUser);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const tempUserId = `usr-rbac-test-${Date.now()}`;
  let createdRoleId = '';

  try {
    // 1. GET /roles returns real computed userCount (zero fake 310/42 dummy counts!)
    const r0 = await fetch(`${base}/roles`, { headers: authH });
    assert.equal(r0.status, 200);
    const j0 = (await r0.json()) as {
      roles: { id: string; userCount: number; isSystem?: boolean }[];
      authorityCatalog: { code: string; enforcedOnApi: boolean }[];
    };
    const adminRole = j0.roles.find((x) => x.id === 'role-admin');
    const personalRole = j0.roles.find((x) => x.id === 'role-personal');
    assert.ok(adminRole && adminRole.userCount >= 1);
    assert.ok(personalRole && personalRole.userCount === state.users.filter((u) => u.roleId === 'role-personal').length);
    assert.ok(j0.authorityCatalog.length >= 25);

    // 2. Reject ALL_AUTHORITIES on non-ADMIN role & unknown authority code
    const badScope = await fetch(`${base}/roles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ name: 'Sneaky User', scope: 'USER', authorities: ['ALL_AUTHORITIES'] }),
    });
    assert.equal(badScope.status, 400);

    const badAuth = await fetch(`${base}/roles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ name: 'Bad Auth Role', scope: 'USER', authorities: ['FAKE_AUTHORITY_XYZ'] }),
    });
    assert.equal(badAuth.status, 400);

    // 3. Create a valid custom role
    const createRes = await fetch(`${base}/roles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        name: `Regional Ops ${Date.now()}`,
        scope: 'TRANSPORTER',
        description: 'Regional billing & theme supervisor',
        authorities: ['CLIENT_THEME_CHANGE_AUTHORITY', 'AIS140_CERT_AUTHORITY'],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdRole = (await createRes.json()) as { id: string; name: string; authorities: string[] };
    createdRoleId = createdRole.id;

    // 4. Duplicate role name rejected (409)
    const dupRes = await fetch(`${base}/roles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        name: createdRole.name,
        scope: 'TRANSPORTER',
        authorities: ['AIS140_CERT_AUTHORITY'],
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. System role deletion blocked (409) & Super Admin ALL_AUTHORITIES removal blocked (400)
    const delSys = await fetch(`${base}/roles/role-admin`, { method: 'DELETE', headers: authH });
    assert.equal(delSys.status, 409);
    const stripAdmin = await fetch(`${base}/roles/role-admin`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ authorities: ['COIN_BANKING_AUTHORITY'] }),
    });
    assert.equal(stripAdmin.status, 400);

    // 6. Last Super Admin demotion blocked (409)
    const onlyOneAdmin = state.users.filter((u) => u.roleId === 'role-admin' || u.authorities.includes('ALL_AUTHORITIES')).length === 1;
    if (onlyOneAdmin) {
      const demoteSelf = await fetch(`${base}/users/${adminUser.id}/role`, {
        method: 'PATCH',
        headers: authH,
        body: JSON.stringify({ roleId: createdRoleId }),
      });
      assert.equal(demoteSelf.status, 409);
    }

    // 7. Assign a test user to the custom role and verify LIVE authority revocation on existing JWT!
    const tempUser = {
      id: tempUserId,
      tenantId: adminUser.tenantId,
      email: `rbac-${Date.now()}@vandetrack.com`,
      name: 'RBAC Test Operator',
      roleId: 'role-fleet',
      authorities: ['USER_VEHICLE_LOCK_AUTHORITY'],
      passwordHash: hashSecret('TestPass123!'),
      safetyPinHash: hashSecret('1234'),
      createdAt: new Date().toISOString(),
    };
    state.users.push(tempUser);
    const tempJwt = signJwt(tempUser); // Old JWT before assignment!

    const assignRes = await fetch(`${base}/users/${tempUserId}/role`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ roleId: createdRoleId }),
    });
    assert.equal(assignRes.status, 200);

    // Cannot delete custom role while user is assigned (409)
    const delInUse = await fetch(`${base}/roles/${createdRoleId}`, { method: 'DELETE', headers: authH });
    assert.equal(delInUse.status, 409);

    // Verify existing JWT immediately gets SUPPORT_BILLING_AUTHORITY when added to role, then loses it when removed!
    const preflightBefore = await fetch(`${base}/ops/preflight`, {
      headers: { Authorization: `Bearer ${tempJwt}` },
    });
    assert.equal(preflightBefore.status, 403);

    const grantRes = await fetch(`${base}/roles/${createdRoleId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ authorities: ['CLIENT_THEME_CHANGE_AUTHORITY', 'SUPPORT_BILLING_AUTHORITY'] }),
    });
    assert.equal(grantRes.status, 200);
    const preflightAfterGrant = await fetch(`${base}/ops/preflight`, {
      headers: { Authorization: `Bearer ${tempJwt}` },
    });
    assert.equal(preflightAfterGrant.status, 200);

    const revokeRes = await fetch(`${base}/roles/${createdRoleId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ authorities: ['AIS140_CERT_AUTHORITY'] }),
    });
    assert.equal(revokeRes.status, 200);
    const preflightAfterRevoke = await fetch(`${base}/ops/preflight`, {
      headers: { Authorization: `Bearer ${tempJwt}` },
    });
    assert.equal(preflightAfterRevoke.status, 403);

    // Reassign test user back to role-fleet & delete custom role cleanly
    const reassignRes = await fetch(`${base}/users/${tempUserId}/role`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ roleId: 'role-fleet' }),
    });
    assert.equal(reassignRes.status, 200);

    const delOk = await fetch(`${base}/roles/${createdRoleId}`, { method: 'DELETE', headers: authH });
    assert.equal(delOk.status, 200);
    createdRoleId = '';
  } finally {
    state.users = state.users.filter((u) => u.id !== tempUserId);
    if (createdRoleId) {
      state.roles = state.roles.filter((r) => r.id !== createdRoleId);
    }
    server.close();
  }
});

test('Multi-tier Resellers & Dealers: live vehicle reconciliation, cycle guard, suspend guard, and safe CRUD', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  let createdTenantId = '';
  try {
    // 1. Live direct vehicle counts sum exactly to total real vehicles (zero stale 16/8/5 counts!)
    const listRes = await fetch(`${base}/tenants`, { headers: authH });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      tenants: { id: string; vehicleCount: number; totalHierarchyVehicles: number; subTenantCount: number }[];
    };
    const sumDirect = listJson.tenants.reduce((s, t) => s + t.vehicleCount, 0);
    assert.equal(sumDirect, state.vehicles.length);
    const rootTenant = listJson.tenants.find((t) => t.id === 't-root');
    assert.ok(rootTenant && rootTenant.totalHierarchyVehicles === state.vehicles.length);

    // 2. Root tenant cannot be suspended or deleted
    const suspRoot = await fetch(`${base}/tenants/t-root`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ status: 'SUSPENDED' }),
    });
    assert.equal(suspRoot.status, 400);
    const delRoot = await fetch(`${base}/tenants/t-root`, { method: 'DELETE', headers: authH });
    assert.equal(delRoot.status, 409);

    // 3. Cannot delete a tenant with children or vehicles
    const delParent = await fetch(`${base}/tenants/t-res-west`, { method: 'DELETE', headers: authH });
    assert.equal(delParent.status, 409);

    // 4. Hierarchy cycle detection blocks placing t-res-west under its own child t-cli-1
    const cycleRes = await fetch(`${base}/tenants/t-res-west`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ parentId: 't-cli-1' }),
    });
    assert.equal(cycleRes.status, 400);

    // 5. Create a new Dealer under t-res-west, verify role-dealer & phone normalization, edit & delete cleanly
    const uniq = Date.now();
    const createRes = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        companyName: `Test Fleet Partner ${uniq}`,
        type: 'DEALER',
        parentId: 't-res-west',
        username: `partner${uniq}`,
        password: 'StrongPassword123!',
        contactName: 'Amit Jain',
        phone: '9876543210',
        email: `partner${uniq}@vandetrack.com`,
        city: 'Pune',
        state: 'Maharashtra',
        gstin: '27AABCP1234F1Z5',
        subscriptionStartDate: '2026-12-26',
        subscriptionDueDate: '2027-12-26',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      tenant: { id: string; parentId: string; phone: string; vehicleCount: number };
      user: { roleId: string };
    };
    createdTenantId = created.tenant.id;
    assert.equal(created.tenant.parentId, 't-res-west');
    assert.equal(created.tenant.phone, '+91-98765-43210');
    assert.equal(created.tenant.vehicleCount, 0);
    assert.equal(created.user.roleId, 'role-dealer');

    // Update & suspend
    const updRes = await fetch(`${base}/tenants/${createdTenantId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ status: 'SUSPENDED', dataRestrictionDays: 120 }),
    });
    assert.equal(updRes.status, 200);
    const updJson = (await updRes.json()) as { tenant: { status: string; dataRestrictionDays: number } };
    assert.equal(updJson.tenant.status, 'SUSPENDED');
    assert.equal(updJson.tenant.dataRestrictionDays, 120);

    // Delete empty leaf tenant cleanly
    const delOk = await fetch(`${base}/tenants/${createdTenantId}`, { method: 'DELETE', headers: authH });
    assert.equal(delOk.status, 200);
    createdTenantId = '';
  } finally {
    if (createdTenantId) {
      state.tenants = state.tenants.filter((t) => t.id !== createdTenantId);
      state.users = state.users.filter((u) => u.tenantId !== createdTenantId);
    }
    server.close();
  }
});

test('Coins & GST Billing: suspended transfer guard, paise GST math, status/mode consistency, and PAID audit lock', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { hashSecret, signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const prevStatus = state.tenants.find((t) => t.id === 't-cli-school')?.status;
  let createdInvId = '';
  const noBillUserId = `usr-nobill-${Date.now()}`;
  try {
    // 1. Coin transfer to SUSPENDED tenant rejected (409)
    const school = state.tenants.find((t) => t.id === 't-cli-school');
    if (school) {
      school.status = 'SUSPENDED';
      const suspTx = await fetch(`${base}/coins/transfer`, {
        method: 'POST',
        headers: authH,
        body: JSON.stringify({ toTenantId: 't-cli-school', amount: 5, note: 'Should fail' }),
      });
      assert.equal(suspTx.status, 409);
      school.status = prevStatus || 'ACTIVE';
    }

    // 2. Non-billing user blocked from creating GST invoices (403)
    const lowUser = {
      id: noBillUserId,
      tenantId: 't-root',
      email: `nobill-${Date.now()}@vandetrack.com`,
      name: 'No Billing User',
      roleId: 'role-personal',
      authorities: ['USER_VEHICLE_LOCK_AUTHORITY'],
      passwordHash: hashSecret('Pass12345!'),
      safetyPinHash: hashSecret('1234'),
      createdAt: new Date().toISOString(),
    };
    state.users.push(lowUser);
    const lowToken = signJwt(lowUser);
    const forbiddenInv = await fetch(`${base}/invoices`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lowToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantName: 'Test Co', targetRef: 'Test', subtotalInr: 1000, gstPct: 18 }),
    });
    assert.equal(forbiddenInv.status, 403);

    // 3. Reject contradictory PAID + PENDING paymentMode (400)
    const badMode = await fetch(`${base}/invoices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        tenantName: 'Surya Highway Logistics',
        targetRef: 'Annual Plan',
        subtotalInr: 1250,
        gstPct: 5,
        status: 'PAID',
        paymentMode: 'PENDING',
      }),
    });
    assert.equal(badMode.status, 400);

    // 4. Create valid invoice with exact 2-decimal paise GST (1250 * 5% = 62.5, total = 1312.5)
    const okInvRes = await fetch(`${base}/invoices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        tenantId: 't-cli-1',
        tenantName: 'Surya Highway Logistics',
        targetRef: 'GPS Renewal 5% Slab',
        subtotalInr: 1250,
        gstPct: 5,
        gstMode: 'IGST',
        buyerGstin: '08AADCS4321P1Z1',
        status: 'PAID',
        paymentMode: 'NEFT',
      }),
    });
    assert.equal(okInvRes.status, 201);
    const inv = (await okInvRes.json()) as {
      id: string;
      gstInr: number;
      totalInr: number;
      gstMode: string;
      buyerGstin: string;
      status: string;
      paymentMode: string;
    };
    createdInvId = inv.id;
    assert.equal(inv.gstInr, 62.5);
    assert.equal(inv.totalInr, 1312.5);
    assert.equal(inv.gstMode, 'IGST');
    assert.equal(inv.buyerGstin, '08AADCS4321P1Z1');

    // 5. Deleting a PAID invoice is blocked (409) for GST audit compliance
    const delPaid = await fetch(`${base}/invoices/${createdInvId}`, { method: 'DELETE', headers: authH });
    assert.equal(delPaid.status, 409);

    // 6. Marking PENDING clears paymentMode to PENDING, then deleting unpaid draft succeeds (200)
    const markUnpaid = await fetch(`${base}/invoices/${createdInvId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ status: 'PENDING' }),
    });
    assert.equal(markUnpaid.status, 200);
    const unpaidJson = (await markUnpaid.json()) as { status: string; paymentMode: string };
    assert.equal(unpaidJson.status, 'PENDING');
    assert.equal(unpaidJson.paymentMode, 'PENDING');

    const delDraft = await fetch(`${base}/invoices/${createdInvId}`, { method: 'DELETE', headers: authH });
    assert.equal(delDraft.status, 200);
    createdInvId = '';
  } finally {
    const school = state.tenants.find((t) => t.id === 't-cli-school');
    if (school && prevStatus) school.status = prevStatus;
    state.users = state.users.filter((u) => u.id !== noBillUserId);
    if (createdInvId) state.invoices = state.invoices.filter((i) => i.id !== createdInvId);
    server.close();
  }
});

test('Dealer Hub Operations: JobSheet phone normalization, AIS-140 cert delete, Enquiry phone normalization & English seed', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { createSeedState } = await import('../store/seed.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  let jobId = '';
  let certId = '';
  let enqId = '';
  try {
    // 1. Seeded announcement is clean English (no Hinglish!)
    const freshSeed = createSeedState();
    assert.equal(freshSeed.announcements.some((a) => /karne wale|milega/i.test(a.body)), false);

    // 2. JobSheet normalizes 10-digit Indian phone & persists scheduledAt
    const jobRes = await fetch(`${base}/jobsheets`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        vehicleReg: 'RJ14 VT 1001',
        jobType: 'NEW_INSTALLATION',
        technicianName: 'Arjun Verma',
        technicianPhone: '9876543210',
        city: 'Jaipur',
        scheduledAt: '2026-12-28',
      }),
    });
    assert.equal(jobRes.status, 201);
    const job = (await jobRes.json()) as { id: string; technicianPhone: string; scheduledAt: string };
    jobId = job.id;
    assert.equal(job.technicianPhone, '+91-98765-43210');
    assert.equal(job.scheduledAt, '2026-12-28');

    const delJob = await fetch(`${base}/jobsheets/${jobId}`, { method: 'DELETE', headers: authH });
    assert.equal(delJob.status, 200);
    jobId = '';

    // 3. AIS-140 Fitment Certificate issue & DELETE
    const certRes = await fetch(`${base}/fitment-certs`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        vehicleReg: 'RJ14 VT 1001',
        rtoCode: 'RJ-14',
        imei: '860000000001001',
        sosCount: 2,
        hasNavic: true,
        panNumber: 'ABCDE1234F',
        aadhaarLast4: '4321',
      }),
    });
    assert.equal(certRes.status, 201);
    const cert = (await certRes.json()) as { id: string; panNumber: string; aadhaarLast4: string };
    certId = cert.id;
    assert.equal(cert.panNumber, 'ABCDE1234F');
    assert.equal(cert.aadhaarLast4, '4321');

    const delCert = await fetch(`${base}/fitment-certs/${certId}`, { method: 'DELETE', headers: authH });
    assert.equal(delCert.status, 200);
    certId = '';

    // 4. Enquiry normalizes Indian phone
    const enqRes = await fetch(`${base}/enquiries`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        leadName: 'Deepak Nair',
        company: 'Kochi Fleet',
        phone: '9876501234',
        city: 'Kochi',
        vehicleCount: 25,
      }),
    });
    assert.equal(enqRes.status, 201);
    const enq = (await enqRes.json()) as { id: string; phone: string };
    enqId = enq.id;
    assert.equal(enq.phone, '+91-98765-01234');

    const delEnq = await fetch(`${base}/enquiries/${enqId}`, { method: 'DELETE', headers: authH });
    assert.equal(delEnq.status, 200);
    enqId = '';
  } finally {
    if (jobId) state.jobSheets = state.jobSheets.filter((j) => j.id !== jobId);
    if (certId) state.fitmentCertificates = state.fitmentCertificates.filter((c) => c.id !== certId);
    if (enqId) state.enquiries = state.enquiries.filter((e) => e.id !== enqId);
    server.close();
  }
});

test('GeoFences & POI Studio: live occupancy, Null Island guards, speedLimit clear, POI visits IST rollover & Driver R.A.G. automation', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const { ingestTelemetry, resetPipelineCountersForTests } = await import('../services/telemetryPipeline.js');
  const { resetAlertStateForTests } = await import('../services/alerts.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  let gfId = '';
  let poiId = '';
  const targetVeh = state.vehicles[0];
  const origVehSnap = JSON.parse(JSON.stringify(targetVeh));
  const assignedDriver = state.drivers.find(
    (d) => (targetVeh.driverId && d.id === targetVeh.driverId) || d.assignedVehicleId === targetVeh.id
  );
  const origDriverSnap = assignedDriver ? JSON.parse(JSON.stringify(assignedDriver)) : null;
  const origPoiVisits = state.pois.map((p) => ({ id: p.id, visitsToday: p.visitsToday }));
  const origAlertsLen = state.alerts.length;

  try {
    // 1. Null Island (0,0) rejected on POST /geofences and POST /pois
    const badGf = await fetch(`${base}/geofences`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ name: 'Zero Zone', shape: 'CIRCLE', center: { lat: 0, lng: 0 }, radiusM: 500 }),
    });
    assert.equal(badGf.status, 400);

    const badPoi = await fetch(`${base}/pois`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ name: 'Zero POI', category: 'WAREHOUSE', lat: 0, lng: 0, toleranceM: 100 }),
    });
    assert.equal(badPoi.status, 400);

    // 2. Create geofence centered directly on targetVeh -> live insideVehicleCount >= 1
    const createGf = await fetch(`${base}/geofences`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        name: 'Test Live Occupancy Zone',
        category: 'STAY_IN',
        shape: 'CIRCLE',
        center: { lat: targetVeh.telemetry.lat, lng: targetVeh.telemetry.lng },
        radiusM: 1500,
        toleranceM: 100,
        speedLimitKmph: 55,
      }),
    });
    assert.equal(createGf.status, 201);
    const gf = (await createGf.json()) as {
      id: string;
      speedLimitKmph?: number;
      insideVehicleCount: number;
      insideVehicleRegs: string[];
    };
    gfId = gf.id;
    assert.equal(gf.speedLimitKmph, 55);
    assert.ok(gf.insideVehicleCount >= 1);
    assert.ok(gf.insideVehicleRegs.includes(targetVeh.regNumber));

    // 3. PATCH /geofences/:id rejects Null Island & clears speedLimitKmph via null
    const patchBadGf = await fetch(`${base}/geofences/${gfId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ center: { lat: 0, lng: 0 } }),
    });
    assert.equal(patchBadGf.status, 400);

    const clearSpeed = await fetch(`${base}/geofences/${gfId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ speedLimitKmph: null }),
    });
    assert.equal(clearSpeed.status, 200);
    const clearedGf = (await clearSpeed.json()) as { speedLimitKmph?: number };
    assert.equal(clearedGf.speedLimitKmph, undefined);

    // 4. Bootstrap includes insideVehicleCount & insideVehicleRegs
    const bootRes = await fetch(`${base}/bootstrap`, { headers: authH });
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      geofences: { id: string; insideVehicleCount?: number; insideVehicleRegs?: string[] }[];
    };
    const foundBootGf = boot.geofences.find((g) => g.id === gfId);
    assert.ok(foundBootGf);
    assert.ok((foundBootGf.insideVehicleCount ?? 0) >= 1);
    assert.ok((foundBootGf.insideVehicleRegs || []).includes(targetVeh.regNumber));

    // 5. Create POI + verify PATCH Null Island rejection
    const poiLat = 26.8512;
    const poiLng = 75.8112;
    const createPoi = await fetch(`${base}/pois`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        name: 'Test Auto Visit Depot',
        category: 'DEPOT',
        lat: poiLat,
        lng: poiLng,
        toleranceM: 150,
        address: 'Sitapura Test Hub',
      }),
    });
    assert.equal(createPoi.status, 201);
    const createdPoi = (await createPoi.json()) as { id: string; visitsToday: number };
    poiId = createdPoi.id;
    assert.equal(createdPoi.visitsToday, 0);

    const patchBadPoi = await fetch(`${base}/pois/${poiId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ lat: 0, lng: 0 }),
    });
    assert.equal(patchBadPoi.status, 400);

    // 6. Telemetry outside -> inside POI increments visitsToday once; staying inside does not double count; next IST day resets to 0
    resetPipelineCountersForTests();
    resetAlertStateForTests();
    const baseMs = Date.now() + 60_000;
    const t0 = new Date(baseMs).toISOString();
    const t1 = new Date(baseMs + 5_000).toISOString(); // +5s
    const t2 = new Date(baseMs + 10_000).toISOString(); // +5s
    const tNextDay = new Date(baseMs + 25 * 3600_000).toISOString(); // guaranteed next IST day

    // First fix outside POI at 10 km/h
    ingestTelemetry(io, {
      imei: targetVeh.imei,
      source: 'TEST',
      lat: poiLat + 0.01,
      lng: poiLng,
      speedKmph: 10,
      ignition: true,
      recordedAt: t0,
    });
    const poiObj = state.pois.find((p) => p.id === poiId)!;
    assert.equal(poiObj.visitsToday, 0);

    // Second fix enters POI at 40 km/h (+30 km/h in 5s => rapidAccel!)
    ingestTelemetry(io, {
      imei: targetVeh.imei,
      source: 'TEST',
      lat: poiLat,
      lng: poiLng,
      speedKmph: 40,
      ignition: true,
      recordedAt: t1,
    });
    assert.equal(poiObj.visitsToday, 1);

    // Third fix stays inside POI and brakes 40 -> 5 km/h in 5s (-35 km/h => harshBraking!)
    ingestTelemetry(io, {
      imei: targetVeh.imei,
      source: 'TEST',
      lat: poiLat + 0.0001,
      lng: poiLng,
      speedKmph: 5,
      ignition: true,
      recordedAt: t2,
    });
    assert.equal(poiObj.visitsToday, 1, 'Staying inside POI must not double-count visit');

    if (assignedDriver && origDriverSnap) {
      assert.equal(assignedDriver.rapidAccel, origDriverSnap.rapidAccel + 1);
      assert.equal(assignedDriver.harshBraking, origDriverSnap.harshBraking + 1);
      const expectedScore = Math.max(
        0,
        Math.min(
          100,
          100 - assignedDriver.harshBraking * 3 - assignedDriver.rapidAccel * 2 - assignedDriver.overspeedCount * 2
        )
      );
      assert.equal(assignedDriver.ragScore, expectedScore);
    }

    // Next IST day resets visitsToday to 0
    ingestTelemetry(io, {
      imei: targetVeh.imei,
      source: 'TEST',
      lat: poiLat + 0.01,
      lng: poiLng,
      speedKmph: 15,
      ignition: true,
      recordedAt: tNextDay,
    });
    assert.equal(poiObj.visitsToday, 0, 'IST day rollover must reset poi.visitsToday to 0');

    // Clean delete via API
    assert.equal((await fetch(`${base}/geofences/${gfId}`, { method: 'DELETE', headers: authH })).status, 200);
    gfId = '';
    assert.equal((await fetch(`${base}/pois/${poiId}`, { method: 'DELETE', headers: authH })).status, 200);
    poiId = '';
  } finally {
    if (gfId) state.geofences = state.geofences.filter((g) => g.id !== gfId);
    if (poiId) state.pois = state.pois.filter((p) => p.id !== poiId);
    Object.assign(targetVeh, origVehSnap);
    if (assignedDriver && origDriverSnap) Object.assign(assignedDriver, origDriverSnap);
    for (const snap of origPoiVisits) {
      const p = state.pois.find((x) => x.id === snap.id);
      if (p) p.visitsToday = snap.visitsToday;
    }
    state.alerts.splice(0, Math.max(0, state.alerts.length - origAlertsLen));
    resetPipelineCountersForTests();
    server.close();
  }
});

test('Map View APIs: IST playback date alignment & tenant-isolated ping relative labels', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const targetVeh = state.vehicles[0];
  const origHistory = [...targetVeh.playbackHistory];
  const origRel = targetVeh.telemetry.geofenceRelative;
  const privateGfId = 'gf-priv-other-tenant-test';

  try {
    // 1. Add a point at 2026-12-26T20:00:00.000Z (= 2026-12-27 01:30:00 IST)
    const istOvernightPt = {
      ...targetVeh.telemetry,
      recordedAt: '2026-12-26T20:00:00.000Z',
      speedKmph: 52,
    };
    targetVeh.playbackHistory = [istOvernightPt];

    const pbIstNext = await (
      await fetch(`${base}/vehicles/${targetVeh.id}/playback?date=2026-12-27`, { headers: authH })
    ).json() as { matchCount: number };
    assert.equal(pbIstNext.matchCount, 1, '01:30 IST point must match 2026-12-27 IST date');

    const pbUtcPrev = await (
      await fetch(`${base}/vehicles/${targetVeh.id}/playback?date=2026-12-26`, { headers: authH })
    ).json() as { matchCount: number };
    assert.equal(pbUtcPrev.matchCount, 0, '01:30 IST point must NOT leak onto 2026-12-26 UTC date');

    // 2. Private geofence belonging to another tenant must NOT leak in /ping geofenceRelative
    state.geofences.unshift({
      id: privateGfId,
      tenantId: 't-other-secret-tenant',
      code: 'SECRET-01',
      name: 'TOP_SECRET_OTHER_TENANT_YARD',
      groupName: 'Private',
      category: 'AREA',
      shape: 'CIRCLE',
      center: { lat: targetVeh.telemetry.lat, lng: targetVeh.telemetry.lng },
      radiusM: 5000,
      points: [],
      toleranceM: 100,
      transitTimeDays: 1,
      isPublic: false,
      color: '#dc2626',
      badge: 'TS',
      address: 'Secret Yard',
      assignedVehicleCount: 0,
    });
    const pingRes = await fetch(`${base}/vehicles/${targetVeh.id}/ping`, { method: 'POST', headers: authH });
    assert.equal(pingRes.status, 200);
    const pingData = (await pingRes.json()) as { vehicle: { telemetry: { geofenceRelative?: string } } };
    assert.equal(
      (pingData.vehicle.telemetry.geofenceRelative || '').includes('TOP_SECRET_OTHER_TENANT_YARD'),
      false,
      'Private geofence of another tenant must never leak into ping label'
    );
  } finally {
    targetVeh.playbackHistory = origHistory;
    targetVeh.telemetry.geofenceRelative = origRel;
    state.geofences = state.geofences.filter((g) => g.id !== privateGfId);
    server.close();
  }
});

test('Vehicle Quick Actions (existing & newly added): Safe Parking schedule, Immobilizer fresh-fix interlock, Live Share unfixed HTML, Edit cascade & Delete cleanup', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  let createdVehId = '';
  let createdDocId = '';
  let createdToken = '';

  try {
    // 1. Create a brand-new vehicle awaiting its first GPS fix (like RJ14 VT 7701)
    const createRes = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 QA 9901',
        alias: 'QA Test Truck',
        category: 'TRUCK',
        imei: '869900112233445',
        simNumber: '899199001122',
        protocol: 'AIS140',
        isAis140: true,
        fuelCapacity: 250,
      }),
    });
    assert.equal(createRes.status, 201);
    const veh = (await createRes.json()) as {
      id: string;
      regNumber: string;
      telemetry: { lat: number; lng: number; fuelCapacity: number };
    };
    createdVehId = veh.id;
    assert.equal(veh.telemetry.lat, 0);
    assert.equal(veh.telemetry.lng, 0);
    assert.equal(veh.telemetry.fuelCapacity, 250);

    // 2. Safe Parking supports instant ON + nightly schedule persistence
    const spRes = await fetch(`${base}/vehicles/${createdVehId}/safe-parking`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ enabled: true, scheduleEnabled: true, start: '21:30', end: '06:15' }),
    });
    assert.equal(spRes.status, 200);
    const spData = (await spRes.json()) as {
      vehicle: { safeParking: { enabled: boolean; scheduleEnabled: boolean; start: string; end: string } };
    };
    assert.equal(spData.vehicle.safeParking.enabled, true);
    assert.equal(spData.vehicle.safeParking.scheduleEnabled, true);
    assert.equal(spData.vehicle.safeParking.start, '21:30');
    assert.equal(spData.vehicle.safeParking.end, '06:15');

    // 3. Immobilizer LOCK blocks unfixed (0,0) vehicle with 409 safety interlock!
    const immUnfixed = await fetch(`${base}/vehicles/${createdVehId}/immobilize`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ action: 'LOCK', otp: '1234' }),
    });
    assert.equal(immUnfixed.status, 409);
    const immUnfixedBody = (await immUnfixed.json()) as { error: string };
    assert.match(immUnfixedBody.error, /no valid GPS lock/i);

    // 4. Immobilizer LOCK also blocks stale (>120s) stationary fix with 409 safety interlock!
    const liveObj = state.vehicles.find((x) => x.id === createdVehId)!;
    liveObj.telemetry.lat = 26.9124;
    liveObj.telemetry.lng = 75.7873;
    liveObj.telemetry.speedKmph = 0;
    liveObj.lastFixAt = new Date(Date.now() - 300_000).toISOString();
    const immStale = await fetch(`${base}/vehicles/${createdVehId}/immobilize`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ action: 'LOCK', otp: '1234' }),
    });
    assert.equal(immStale.status, 409);
    const immStaleBody = (await immStale.json()) as { error: string };
    assert.match(immStaleBody.error, />120s/);

    // Reset back to unfixed (0,0) to verify Live Share HTML handles pending GPS gracefully + auto-polls
    liveObj.telemetry.lat = 0;
    liveObj.telemetry.lng = 0;
    const shareRes = await fetch(`${base}/vehicles/${createdVehId}/share-link`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ hours: 6 }),
    });
    assert.equal(shareRes.status, 201);
    const shareData = (await shareRes.json()) as { token: string };
    createdToken = shareData.token;
    const htmlRes = await fetch(`${base}/public/share/${createdToken}`, { headers: { Accept: 'text/html' } });
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Awaiting first GPS fix'), 'Unfixed share page must warn awaiting first GPS fix');
    assert.ok(html.includes('setInterval'), 'Share page must auto-poll live coordinates');
    assert.ok(html.includes('IST'), 'Share page expiry must display in IST');

    // 5. Add a Document reminder for the new vehicle, then rename regNumber + update fuelCapacity/odometer -> cascades!
    const docRes = await fetch(`${base}/documents`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        vehicleId: createdVehId,
        docType: 'INSURANCE',
        docNumber: 'POL-QA-9901',
        issueDate: '2026-01-01',
        expiryDate: '2027-01-01',
      }),
    });
    assert.equal(docRes.status, 201);
    createdDocId = ((await docRes.json()) as { id: string }).id;

    const patchRes = await fetch(`${base}/vehicles/${createdVehId}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 QA 9902',
        odometerKm: 12345.6,
        fuelCapacity: 320,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      regNumber: string;
      odometerKm: number;
      telemetry: { fuelCapacity: number };
    };
    assert.equal(patched.regNumber, 'RJ14 QA 9902');
    assert.equal(patched.odometerKm, 12345.6);
    assert.equal(patched.telemetry.fuelCapacity, 320);
    const docAfterRename = state.documents.find((d) => d.id === createdDocId);
    assert.equal(docAfterRename?.regNumber, 'RJ14 QA 9902');

    // 6. Deleting the vehicle cascades cleanup of its documents and active share links
    const delRes = await fetch(`${base}/vehicles/${createdVehId}`, { method: 'DELETE', headers: authH });
    assert.equal(delRes.status, 200);
    createdVehId = '';
    assert.equal(state.documents.some((d) => d.id === createdDocId), false);
    createdDocId = '';
    assert.equal(state.shareLinks.some((l) => l.token === createdToken), false);
    createdToken = '';
  } finally {
    if (createdVehId) state.vehicles = state.vehicles.filter((v) => v.id !== createdVehId);
    if (createdDocId) state.documents = state.documents.filter((d) => d.id !== createdDocId);
    if (createdToken) state.shareLinks = state.shareLinks.filter((l) => l.token !== createdToken);
    server.close();
  }
});

test('Independent Device Stock API: create stock device, duplicate checks, auto-pair ASSIGNED on vehicle add, delete guard & release on vehicle delete', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  let devId = '';
  let vehId = '';
  const testImei = '869988776655443';
  const testSim = '899188776655';

  try {
    // 1. Add standalone device into stock
    const createDev = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: testImei,
        protocol: 'AIS140',
        simNumber: testSim,
        simProvider: 'Airtel IoT',
        sosCount: 2,
      }),
    });
    assert.equal(createDev.status, 201);
    const dev = (await createDev.json()) as { id: string; status: string; imei: string };
    devId = dev.id;
    assert.equal(dev.status, 'STOCK');
    assert.equal(dev.imei, testImei);

    // 2. Duplicate IMEI rejected (409)
    const dupDev = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ imei: testImei, protocol: 'AIS140', simNumber: '899188776699' }),
    });
    assert.equal(dupDev.status, 409);

    // 3. GET /api/devices?status=STOCK lists the new stock device
    const listStock = (await (await fetch(`${base}/devices?status=STOCK`, { headers: authH })).json()) as {
      devices: { id: string }[];
    };
    assert.ok(listStock.devices.some((d) => d.id === devId));

    // 4. Registering a vehicle with that IMEI marks stock device ASSIGNED
    const createVeh = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 ST 4433',
        alias: 'Stock Paired Truck',
        category: 'TRUCK',
        imei: testImei,
        simNumber: testSim,
        protocol: 'AIS140',
      }),
    });
    assert.equal(createVeh.status, 201);
    vehId = ((await createVeh.json()) as { id: string }).id;

    const assignedObj = state.devices.find((d) => d.id === devId);
    assert.equal(assignedObj?.status, 'ASSIGNED');
    assert.equal(assignedObj?.assignedVehicleId, vehId);

    // 5. Deleting an ASSIGNED device is blocked (409)
    const delAssigned = await fetch(`${base}/devices/${devId}`, { method: 'DELETE', headers: authH });
    assert.equal(delAssigned.status, 409);

    // 6. Deleting the vehicle releases the device back to STOCK, allowing clean deletion
    assert.equal((await fetch(`${base}/vehicles/${vehId}`, { method: 'DELETE', headers: authH })).status, 200);
    vehId = '';
    assert.equal(state.devices.find((d) => d.id === devId)?.status, 'STOCK');

    assert.equal((await fetch(`${base}/devices/${devId}`, { method: 'DELETE', headers: authH })).status, 200);
    devId = '';
  } finally {
    if (vehId) state.vehicles = state.vehicles.filter((v) => v.id !== vehId);
    if (devId) state.devices = state.devices.filter((d) => d.id !== devId);
    server.close();
  }
});

test('Add Transporter guards: punctuation username block, extendDate < dueDate block, role-matched dealer authorities & unique domain slugs', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  try {
    // 1. Punctuation-only username rejected (400)
    const badUser = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: '___',
        password: 'Password123',
        companyName: 'Bad User Co',
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
      }),
    });
    assert.equal(badUser.status, 400);

    // 2. subscriptionExtendDate < subscriptionDueDate rejected (400)
    const badExt = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: 'qa_ext_check',
        password: 'Password123',
        companyName: 'Ext Check Co',
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
        subscriptionExtendDate: '2027-06-01',
      }),
    });
    assert.equal(badExt.status, 400);

    // 3. Creating a DEALER without explicit authorities inherits role-dealer authorities (never ALL_AUTHORITIES)
    const d1Res = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: 'qa_dom1',
        password: 'Password123',
        companyName: 'QA Dealer One',
        type: 'DEALER',
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
      }),
    });
    assert.equal(d1Res.status, 201);
    const d1 = (await d1Res.json()) as {
      tenant: { id: string; customDomain: string };
      user: { id: string; roleId: string; authorities: string[] };
    };
    createdTenantIds.push(d1.tenant.id);
    createdUserIds.push(d1.user.id);
    assert.equal(d1.user.roleId, 'role-dealer');
    assert.ok(d1.user.authorities.includes('COIN_BANKING_AUTHORITY'));
    assert.equal(d1.user.authorities.includes('ALL_AUTHORITIES'), false);

    // 4. Colliding username slug gets a guaranteed unique customDomain
    const d2Res = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: 'qa*dom1',
        password: 'Password123',
        companyName: 'QA Dealer Two',
        type: 'CLIENT',
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
      }),
    });
    assert.equal(d2Res.status, 201);
    const d2 = (await d2Res.json()) as { tenant: { id: string; customDomain: string }; user: { id: string } };
    createdTenantIds.push(d2.tenant.id);
    createdUserIds.push(d2.user.id);
    assert.notEqual(d2.tenant.customDomain, d1.tenant.customDomain);
  } finally {
    state.tenants = state.tenants.filter((t) => !createdTenantIds.includes(t.id));
    state.users = state.users.filter((u) => !createdUserIds.includes(u.id));
    server.close();
  }
});

test('Add Device guards: protocol/NavIC coherence, provider APN, ICCID/VTS validation, suspended tenant block, PATCH & cross-tenant hijack prevention', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const createdDevIds: string[] = [];
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdVehIds: string[] = [];

  try {
    // 1. All-zero IMEI rejected (400)
    const zeroImei = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ imei: '000000000000000', protocol: 'AIS140', simNumber: '899199001122' }),
    });
    assert.equal(zeroImei.status, 400);

    // 2. GT06 with AIS-140/NavIC enabled rejected (400)
    const badProto = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233445',
        protocol: 'GT06',
        isAis140: true,
        hasNavic: true,
        simNumber: '899199001123',
      }),
    });
    assert.equal(badProto.status, 400);

    // 3. Invalid short ICCID & space-containing APN rejected (400)
    const badIccid = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233446',
        protocol: 'AIS140',
        iccid: '12345',
        simNumber: '899199001124',
      }),
    });
    assert.equal(badIccid.status, 400);

    const badApn = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233446',
        protocol: 'AIS140',
        simApn: 'bad apn value',
        simNumber: '899199001124',
      }),
    });
    assert.equal(badApn.status, 400);

    // 4. AIS-140 with sosCount=0 rejected (400), while GT06 with sosCount=0 & Jio default APN succeeds (201)
    const aisZeroSos = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233447',
        protocol: 'AIS140',
        sosCount: 0,
        simNumber: '899199001125',
      }),
    });
    assert.equal(aisZeroSos.status, 400);

    const gt06Ok = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233448',
        protocol: 'GT06',
        simProvider: 'Jio',
        simNumber: '899199001126',
        iccid: '89910000112233445566',
        vtsNumber: 'VTS-QA-001',
        sosCount: 0,
      }),
    });
    assert.equal(gt06Ok.status, 201);
    const gt06Dev = (await gt06Ok.json()) as {
      id: string;
      simApn: string;
      sosCount: number;
      isAis140: boolean;
      hasNavic: boolean;
    };
    createdDevIds.push(gt06Dev.id);
    assert.equal(gt06Dev.simApn, 'jionet');
    assert.equal(gt06Dev.sosCount, 0);
    assert.equal(gt06Dev.isAis140, false);
    assert.equal(gt06Dev.hasNavic, false);

    // 5. Duplicate ICCID & duplicate VTS rejected (409)
    const dupIccid = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233449',
        protocol: 'AIS140',
        simNumber: '899199001127',
        iccid: '89910000112233445566',
      }),
    });
    assert.equal(dupIccid.status, 409);

    const dupVts = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233450',
        protocol: 'AIS140',
        simNumber: '899199001128',
        vtsNumber: 'vts-qa-001',
      }),
    });
    assert.equal(dupVts.status, 409);

    // 6. Vehicle registration cannot reuse a SIM belonging to a DIFFERENT stock device (409)
    const simStealVeh = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 QA 8877',
        category: 'TRUCK',
        imei: '869900112233999',
        simNumber: '899199001126',
        protocol: 'GT06',
      }),
    });
    assert.equal(simStealVeh.status, 409);

    // 7. PATCH /api/devices/:id updates provider APN & rejects GT06+AIS140 contradiction
    const patchBad = await fetch(`${base}/devices/${gt06Dev.id}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ isAis140: true }),
    });
    assert.equal(patchBad.status, 400);

    const patchOk = await fetch(`${base}/devices/${gt06Dev.id}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ simProvider: 'BSNL', sosCount: 1 }),
    });
    assert.equal(patchOk.status, 200);
    const patched = (await patchOk.json()) as { simApn: string; sosCount: number };
    assert.equal(patched.simApn, 'bsnlnet');
    assert.equal(patched.sosCount, 1);

    // 8. Suspended tenant cannot receive new stock devices (409) & another tenant cannot hijack stock IMEI (403)
    const suspRes = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: 'qa_susp_dev',
        password: 'Password123',
        companyName: 'QA Suspended Co',
        type: 'CLIENT',
        active: false,
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
      }),
    });
    assert.equal(suspRes.status, 201);
    const suspData = (await suspRes.json()) as { tenant: { id: string }; user: { id: string } };
    createdTenantIds.push(suspData.tenant.id);
    createdUserIds.push(suspData.user.id);

    const devOnSusp = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        tenantId: suspData.tenant.id,
        imei: '869900112233451',
        protocol: 'AIS140',
        simNumber: '899199001129',
      }),
    });
    assert.equal(devOnSusp.status, 409);

    // Cross-tenant stock hijack attempt by non-root user trying to claim root's stock IMEI
    const otherUser = state.users.find((u) => u.id === suspData.user.id)!;
    const otherToken = signJwt(otherUser);
    const hijackRes = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${otherToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: suspData.tenant.id,
        regNumber: 'RJ14 HJ 1234',
        category: 'TRUCK',
        imei: '869900112233448',
        simNumber: '899199001126',
        protocol: 'GT06',
      }),
    });
    assert.equal(hijackRes.status, 403);

    // 9. Secondary SIM: same-as-primary blocked (400), valid dual-SIM persisted with provider APN, cross-slot duplicate blocked (409), vehicle pairing inherits & PATCH clears cleanly
    const sameSimRes = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233452',
        protocol: 'AIS140',
        simNumber: '899199001130',
        secondarySimNumber: '899199001130',
      }),
    });
    assert.equal(sameSimRes.status, 400);

    const dualSimRes = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233453',
        protocol: 'AIS140',
        simNumber: '899199001131',
        simProvider: 'Airtel IoT',
        secondarySimNumber: '899199001132',
        secondarySimProvider: 'BSNL',
      }),
    });
    assert.equal(dualSimRes.status, 201);
    const dualDev = (await dualSimRes.json()) as {
      id: string;
      secondarySimNumber?: string;
      secondarySimProvider?: string;
      secondarySimApn?: string;
    };
    createdDevIds.push(dualDev.id);
    assert.equal(dualDev.secondarySimNumber, '899199001132');
    assert.equal(dualDev.secondarySimProvider, 'BSNL');
    assert.equal(dualDev.secondarySimApn, 'bsnlnet');

    // Cross-slot collision: reusing secondary SIM as another device's primary SIM rejected (409)
    const crossSlotRes = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869900112233454',
        protocol: 'AIS140',
        simNumber: '899199001132',
      }),
    });
    assert.equal(crossSlotRes.status, 409);

    // Pairing onto vehicle inherits secondary SIM automatically, and PATCH clearing syncs back to paired device
    const pairVehRes = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 DS 2244',
        category: 'TRUCK',
        imei: '869900112233453',
        simNumber: '899199001131',
        protocol: 'AIS140',
      }),
    });
    assert.equal(pairVehRes.status, 201);
    const pairVeh = (await pairVehRes.json()) as {
      id: string;
      secondarySimNumber?: string;
      secondarySimProvider?: string;
      secondarySimApn?: string;
    };
    createdVehIds.push(pairVeh.id);
    assert.equal(pairVeh.secondarySimNumber, '899199001132');
    assert.equal(pairVeh.secondarySimProvider, 'BSNL');
    assert.equal(pairVeh.secondarySimApn, 'bsnlnet');

    const clearSecRes = await fetch(`${base}/vehicles/${pairVeh.id}`, {
      method: 'PATCH',
      headers: authH,
      body: JSON.stringify({ secondarySimNumber: '' }),
    });
    assert.equal(clearSecRes.status, 200);
    const clearedVeh = (await clearSecRes.json()) as { secondarySimNumber?: string };
    assert.equal(clearedVeh.secondarySimNumber, undefined);
    assert.equal(state.devices.find((d) => d.id === dualDev.id)?.secondarySimNumber, undefined);
  } finally {
    state.devices = state.devices.filter((d) => !createdDevIds.includes(d.id));
    state.vehicles = state.vehicles.filter((v) => !createdVehIds.includes(v.id));
    state.tenants = state.tenants.filter((t) => !createdTenantIds.includes(t.id));
    state.users = state.users.filter((u) => !createdUserIds.includes(u.id));
    server.close();
  }
});

test('Add Vehicle guards: zero IMEI, partial/Null-Island coords, attributes validation, EV fuel=0, suspended/404 tenant, stock metadata inherit & per-vehicle overspeedLimitKmph math', async () => {
  const { createApiRouter } = await import('../routes/api.js');
  const { state } = await import('../store/db.js');
  const { signJwt } = await import('../middleware/auth.js');
  const { ingestTelemetry } = await import('../services/telemetryPipeline.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const { io } = makeMockIo();
  app.use('/api', createApiRouter(io));

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;
  const adminToken = signJwt(state.users[0]);
  const authH = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const createdDevIds: string[] = [];
  const createdVehIds: string[] = [];
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  try {
    // 1. All-zero IMEI, partial lat-only, and Null Island (0,0) rejected (400)
    const zeroImei = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ regNumber: 'RJ14 VA 1001', imei: '000000000000000', simNumber: '899155000001' }),
    });
    assert.equal(zeroImei.status, 400);

    const partialCoord = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({ regNumber: 'RJ14 VA 1002', imei: '869955000000001', simNumber: '899155000002', lat: 26.9 }),
    });
    assert.equal(partialCoord.status, 400);

    const nullIsland = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 VA 1003',
        imei: '869955000000002',
        simNumber: '899155000003',
        lat: 0,
        lng: 0,
      }),
    });
    assert.equal(nullIsland.status, 400);

    // 2. Nonexistent tenant -> 404; suspended tenant -> 409
    const missingTenant = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        tenantId: 't-does-not-exist',
        regNumber: 'RJ14 VA 1004',
        imei: '869955000000003',
        simNumber: '899155000004',
      }),
    });
    assert.equal(missingTenant.status, 404);

    const suspTenantRes = await fetch(`${base}/tenants`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        username: 'qa_susp_veh',
        password: 'Password123',
        companyName: 'QA Susp Veh Co',
        active: false,
        subscriptionStartDate: '2026-12-28',
        subscriptionDueDate: '2027-12-28',
      }),
    });
    assert.equal(suspTenantRes.status, 201);
    const suspData = (await suspTenantRes.json()) as { tenant: { id: string }; user: { id: string } };
    createdTenantIds.push(suspData.tenant.id);
    createdUserIds.push(suspData.user.id);

    const suspVeh = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        tenantId: suspData.tenant.id,
        regNumber: 'RJ14 VA 1005',
        imei: '869955000000004',
        simNumber: '899155000005',
      }),
    });
    assert.equal(suspVeh.status, 409);

    // 3. Invalid protocol/NavIC combo, bad RTO, out-of-range overspeed limit, invalid APN rejected (400)
    assert.equal(
      (
        await fetch(`${base}/vehicles`, {
          method: 'POST',
          headers: authH,
          body: JSON.stringify({
            regNumber: 'RJ14 VA 1006',
            imei: '869955000000005',
            simNumber: '899155000006',
            protocol: 'GT06',
            isAis140: true,
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${base}/vehicles`, {
          method: 'POST',
          headers: authH,
          body: JSON.stringify({
            regNumber: 'RJ14 VA 1006',
            imei: '869955000000005',
            simNumber: '899155000006',
            simApn: 'bad apn',
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${base}/vehicles`, {
          method: 'POST',
          headers: authH,
          body: JSON.stringify({
            regNumber: 'RJ14 VA 1006',
            imei: '869955000000005',
            simNumber: '899155000006',
            attributes: { rtoCode: 'INVALID' },
          }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${base}/vehicles`, {
          method: 'POST',
          headers: authH,
          body: JSON.stringify({
            regNumber: 'RJ14 VA 1006',
            imei: '869955000000005',
            simNumber: '899155000006',
            attributes: { overspeedLimitKmph: '500' },
          }),
        })
      ).status,
      400
    );

    // 4. EV forces fuelCapacity = 0 server-side; AIS-140 respects explicit hasNavic=false
    const evRes = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 EV 3344',
        category: 'EV',
        imei: '869955000000006',
        simNumber: '899155000007',
        simProvider: 'Vi',
        protocol: 'AIS140',
        isAis140: true,
        hasNavic: false,
        fuelCapacity: 120,
        attributes: { rtoCode: 'rj14', overspeedLimitKmph: '55' },
      }),
    });
    assert.equal(evRes.status, 201);
    const ev = (await evRes.json()) as {
      id: string;
      simApn: string;
      hasNavic: boolean;
      telemetry: { fuelCapacity: number };
      attributes?: Record<string, string>;
    };
    createdVehIds.push(ev.id);
    assert.equal(ev.telemetry.fuelCapacity, 0);
    assert.equal(ev.simApn, 'www');
    assert.equal(ev.hasNavic, false);
    assert.equal(ev.attributes?.rtoCode, 'RJ-14');
    assert.equal(ev.attributes?.overspeedLimitKmph, '55');

    // 5. Stock pairing inherits VTS, ICCID, model, SOS count & duplicates on another vehicle are rejected (409)
    const devRes = await fetch(`${base}/devices`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        imei: '869955000000007',
        protocol: 'AIS140',
        deviceModel: 'VandeTrack VT-140 Pro (NavIC)',
        vtsNumber: 'VTS-PAIR-77',
        iccid: '89910000998877665544',
        simNumber: '899155000008',
        sosCount: 3,
      }),
    });
    assert.equal(devRes.status, 201);
    const stockDev = (await devRes.json()) as { id: string };
    createdDevIds.push(stockDev.id);

    const pairedRes = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 PR 7788',
        category: 'SCHOOL_BUS',
        imei: '869955000000007',
        simNumber: '899155000008',
        attributes: { overspeedLimitKmph: '40' },
      }),
    });
    assert.equal(pairedRes.status, 201);
    const pairedVeh = (await pairedRes.json()) as {
      id: string;
      protocol: string;
      deviceModel: string;
      vtsNumber?: string;
      attributes?: Record<string, string>;
      overspeedKm: number;
    };
    createdVehIds.push(pairedVeh.id);
    assert.equal(pairedVeh.protocol, 'AIS140');
    assert.equal(pairedVeh.deviceModel, 'VandeTrack VT-140 Pro (NavIC)');
    assert.equal(pairedVeh.vtsNumber, 'VTS-PAIR-77');
    assert.equal(pairedVeh.attributes?.iccid, '89910000998877665544');
    assert.equal(pairedVeh.attributes?.sosCount, '3');

    // Duplicate VTS on a different vehicle rejected (409)
    const dupVtsVeh = await fetch(`${base}/vehicles`, {
      method: 'POST',
      headers: authH,
      body: JSON.stringify({
        regNumber: 'RJ14 PR 7799',
        imei: '869955000000008',
        simNumber: '899155000009',
        vtsNumber: 'vts-pair-77',
      }),
    });
    assert.equal(dupVtsVeh.status, 409);

    // 6. Per-vehicle overspeedLimitKmph (40 km/h) drives overspeedKm KPI on telemetry packets!
    const t0 = new Date(Date.now() - 20_000).toISOString();
    const t1 = new Date(Date.now() - 10_000).toISOString();
    ingestTelemetry(io, {
      imei: '869955000000007',
      protocol: 'AIS140',
      source: 'HARDWARE',
      lat: 26.9124,
      lng: 75.7873,
      speedKmph: 55,
      ignition: true,
      recordedAt: t0,
    });
    const r2 = ingestTelemetry(io, {
      imei: '869955000000007',
      protocol: 'AIS140',
      source: 'HARDWARE',
      lat: 26.9138,
      lng: 75.7873,
      speedKmph: 55,
      ignition: true,
      recordedAt: t1,
    });
    assert.equal(r2.accepted, true);
    assert.ok((r2.vehicle?.overspeedKm ?? 0) > 0, 'Expected overspeedKm > 0 for 55 km/h vs 40 km/h vehicle limit');
  } finally {
    state.vehicles = state.vehicles.filter((v) => !createdVehIds.includes(v.id));
    state.devices = state.devices.filter((d) => !createdDevIds.includes(d.id));
    state.tenants = state.tenants.filter((t) => !createdTenantIds.includes(t.id));
    state.users = state.users.filter((u) => !createdUserIds.includes(u.id));
    server.close();
  }
});
