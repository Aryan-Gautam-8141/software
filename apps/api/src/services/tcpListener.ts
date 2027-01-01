import crypto from 'node:crypto';
import net from 'net';
import os from 'os';
import type { Server as SocketServer } from 'socket.io';
import { config } from '../config.js';
import {
  buildGt06Command,
  extractGt06Frames,
  extractLineFrames,
  parseAis140Line,
  parseGt06Frame,
  parseTk103Line,
  extractTeltonikaFrames,
  extractTk103Frames,
  type SupportedProtocol,
} from './protocolParsers.js';
import { ingestTelemetry, recordUnregisteredDevice } from './telemetryPipeline.js';
import { emitToRoot } from './socketRooms.js';
import { state } from '../store/db.js';

export interface RawGpsPacket {
  id: string;
  protocol: SupportedProtocol;
  port: number;
  remoteIp: string;
  byteLength: number;
  hexPreview: string;
  asciiPreview: string;
  imei?: string;
  parsed?: {
    kind?: string;
    lat?: number;
    lng?: number;
    speedKmph?: number;
    heading?: number;
    ignition?: boolean;
    sos?: boolean;
    powerCut?: boolean;
    isHistory?: boolean;
    gpsValid?: boolean;
    note?: string;
  };
  receivedAt: string;
}

export interface ListenerPortStatus {
  protocol: SupportedProtocol;
  label: string;
  port: number;
  listening: boolean;
  error?: string;
  packetsReceived: number;
  lastPacketAt?: string;
  activeConnections: number;
}

const MAX_RAW_PACKETS = 150;
const MAX_SOCKET_BUFFER_BYTES = 64 * 1024;
const SOCKET_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export const rawPackets: RawGpsPacket[] = [];
const portStatuses: ListenerPortStatus[] = [];
const servers: net.Server[] = [];

/** Live device socket registry so GT06/AIS-140 commands can be sent directly over open TCP */
export const activeDeviceSockets = new Map<string, { protocol: SupportedProtocol; socket: net.Socket }>();
let gt06CmdSerial = 1;

export function sendCommandToDeviceSocket(imei: string, commandText: string): { sent: boolean; detail: string } {
  const entry = activeDeviceSockets.get(imei);
  if (!entry || entry.socket.destroyed) {
    return { sent: false, detail: `No active TCP socket for IMEI ${imei}` };
  }
  try {
    if (entry.protocol === 'GT06') {
      gt06CmdSerial = (gt06CmdSerial + 1) & 0xffff;
      const buf = buildGt06Command(commandText, gt06CmdSerial);
      entry.socket.write(buf);
      return { sent: true, detail: `GT06 0x80 command "${commandText}" sent on live TCP socket` };
    }
    if (entry.protocol === 'TELTONIKA') {
      return {
        sent: false,
        detail: `Teltonika downlink "${commandText}" needs SMS/GPRS codec command — not sent over TCP (data-only listener)`,
      };
    }
    if (entry.protocol === 'TK103') {
      entry.socket.write(`${commandText};`);
      return { sent: true, detail: `TK103 command "${commandText}" sent on live TCP socket` };
    }
    entry.socket.write(`${commandText}\r\n`);
    return { sent: true, detail: `AIS-140 command "${commandText}" sent on live TCP socket` };
  } catch (err) {
    return { sent: false, detail: err instanceof Error ? err.message : 'TCP write failed' };
  }
}

export function getLanAddresses(): { interface: string; address: string; preferred: boolean }[] {
  const result: { interface: string; address: string; preferred: boolean }[] = [];
  const nets = os.networkInterfaces();
  for (const [name, list] of Object.entries(nets)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        const isVirtual =
          info.address.startsWith('192.168.56.') ||
          /virtualbox|vmware|hyper-v|vethernet|wsl|docker|loopback/i.test(name);
        result.push({ interface: name, address: info.address, preferred: !isVirtual });
      }
    }
  }
  return result.sort((a, b) => Number(b.preferred) - Number(a.preferred));
}

export function getListenerInfo() {
  return {
    directTcpEnabled: config.directTcpEnabled,
    traccarEnabled: config.traccarEnabled,
    teltonikaEnabled: config.teltonikaEnabled,
    tk103Enabled: config.tk103Enabled,
    lanAddresses: getLanAddresses(),
    apiPort: config.port,
    ports: portStatuses,
    totalPackets: rawPackets.length,
    activeDeviceCount: activeDeviceSockets.size,
    smsConfigExamples: [
      {
        device: 'AIS-140 / VandeTrack VT-140 (Primary)',
        port: config.ais140Port,
        command: `IP1:<PUBLIC_IP_OR_DOMAIN>:${config.ais140Port}`,
      },
      {
        device: 'Concox / GT06 / Wetrack',
        port: config.gt06Port,
        command: `SERVER,1,<PUBLIC_IP_OR_DOMAIN>,${config.gt06Port},0#`,
      },
    ],
    firewallCommandWinAdmin: `New-NetFirewallRule -DisplayName "VandeTrack GPS Ports" -Direction Inbound -Protocol TCP -LocalPort ${config.port},${config.gt06Port},${config.ais140Port} -Action Allow`,
  };
}

function recordPacket(
  io: SocketServer,
  status: ListenerPortStatus,
  rec: RawGpsPacket
) {
  status.packetsReceived += 1;
  status.lastPacketAt = rec.receivedAt;
  rawPackets.unshift(rec);
  if (rawPackets.length > MAX_RAW_PACKETS) rawPackets.pop();
  emitToRoot(io, 'gps:raw_packet', rec);
}

export function startGpsTcpListeners(io: SocketServer) {
  if (!config.directTcpEnabled || config.traccarEnabled || servers.length > 0) return;

  const specs: { protocol: SupportedProtocol; label: string; port: number }[] = [
    { protocol: 'AIS140', label: 'AIS-140 / VandeTrack VT-140 / NavIC', port: config.ais140Port },
    { protocol: 'GT06', label: 'Concox / GT06 / Wetrack', port: config.gt06Port },
  ];
  // Optional compat listeners (portal Phase 2) — off by default, never steal a port from an existing deployment
  if (config.teltonikaEnabled) {
    specs.push({ protocol: 'TELTONIKA', label: 'Teltonika Codec 8/8E (compat)', port: config.teltonikaPort });
  }
  if (config.tk103Enabled) {
    specs.push({ protocol: 'TK103', label: 'Coban / TK103 (compat)', port: config.tk103Port });
  }

  for (const spec of specs) {
    const status: ListenerPortStatus = {
      protocol: spec.protocol,
      label: spec.label,
      port: spec.port,
      listening: false,
      packetsReceived: 0,
      activeConnections: 0,
    };
    portStatuses.push(status);

    const server = net.createServer((socket) => {
      status.activeConnections += 1;
      let sessionImei: string | undefined;
      let acc: Buffer = Buffer.alloc(0);
      const remoteIp = socket.remoteAddress || 'unknown';

      socket.setTimeout(SOCKET_IDLE_TIMEOUT_MS, () => {
        socket.destroy();
      });

      socket.on('data', (chunk) => {
        acc = Buffer.concat([acc, chunk]);
        if (acc.length > MAX_SOCKET_BUFFER_BYTES) {
          acc = Buffer.alloc(0);
          socket.destroy();
          return;
        }

        const nowIso = new Date().toISOString();

        if (spec.protocol === 'GT06') {
          const { frames, remainder } = extractGt06Frames(acc);
          acc = remainder;

          for (const frame of frames) {
            const parsed = parseGt06Frame(frame);
            if (!parsed) continue;
            if (parsed.imei) {
              sessionImei = parsed.imei;
              activeDeviceSockets.set(sessionImei, { protocol: 'GT06', socket });
            }
            if (parsed.ackBuf) socket.write(parsed.ackBuf);

            const rec: RawGpsPacket = {
              id: `pkt-${crypto.randomUUID().slice(0, 12)}`,
              protocol: 'GT06',
              port: spec.port,
              remoteIp,
              byteLength: frame.length,
              hexPreview: (parsed.rawHex || frame.toString('hex').toUpperCase()).slice(0, 180),
              asciiPreview: '',
              imei: sessionImei,
              parsed: {
                kind: parsed.kind,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                sos: parsed.sos,
                powerCut: parsed.powerCut,
                gpsValid: parsed.gpsValid,
                note: parsed.note,
              },
              receivedAt: nowIso,
            };
            recordPacket(io, status, rec);

            if (sessionImei && parsed.kind === 'LOGIN') {
              const known = state.vehicles.some((v) => v.imei === sessionImei);
              if (!known) {
                recordUnregisteredDevice({
                  imei: sessionImei,
                  source: 'HARDWARE',
                  protocol: 'GT06',
                  remoteIp,
                  lat: 0,
                  lng: 0,
                });
              }
            }

            if (sessionImei && (parsed.kind === 'POSITION' || parsed.kind === 'ALARM')) {
              if (typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
                ingestTelemetry(io, {
                  imei: sessionImei,
                  source: 'HARDWARE',
                  protocol: 'GT06',
                  remoteIp,
                  lat: parsed.lat,
                  lng: parsed.lng,
                  speedKmph: parsed.speedKmph,
                  heading: parsed.heading,
                  ignition: parsed.ignition,
                  satellites: parsed.satellites,
                  batteryPct: parsed.batteryPct,
                  recordedAt: parsed.recordedAt,
                  sos: parsed.sos,
                  powerCut: parsed.powerCut,
                  tamper: parsed.tamper,
                  rawPayload: parsed.rawHex,
                });
              } else if (parsed.sos || parsed.powerCut || parsed.tamper) {
                const v = state.vehicles.find((item) => item.imei === sessionImei);
                if (v) {
                  ingestTelemetry(io, {
                    imei: sessionImei,
                    source: 'HARDWARE',
                    protocol: 'GT06',
                    remoteIp,
                    lat: v.telemetry.lat,
                    lng: v.telemetry.lng,
                    speedKmph: v.telemetry.speedKmph,
                    sos: parsed.sos,
                    powerCut: parsed.powerCut,
                    tamper: parsed.tamper,
                    rawPayload: parsed.rawHex,
                  });
                }
              }
            }
          }
        } else if (spec.protocol === 'TELTONIKA') {
          const { frames, remainder } = extractTeltonikaFrames(acc);
          acc = remainder;

          for (const parsed of frames) {
            if (parsed.imei) {
              sessionImei = parsed.imei;
              activeDeviceSockets.set(sessionImei, { protocol: 'TELTONIKA', socket });
            }
            if (parsed.ackBuf) socket.write(parsed.ackBuf);

            const rec: RawGpsPacket = {
              id: `pkt-${crypto.randomUUID().slice(0, 12)}`,
              protocol: 'TELTONIKA',
              port: spec.port,
              remoteIp,
              byteLength: 0,
              hexPreview: (parsed.rawHex || '').slice(0, 180),
              asciiPreview: '',
              imei: sessionImei,
              parsed: {
                kind: parsed.kind,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                gpsValid: parsed.gpsValid,
                note: parsed.note,
              },
              receivedAt: nowIso,
            };
            recordPacket(io, status, rec);

            if (sessionImei && parsed.kind === 'LOGIN') {
              const known = state.vehicles.some((v) => v.imei === sessionImei);
              if (!known) {
                recordUnregisteredDevice({
                  imei: sessionImei,
                  source: 'HARDWARE',
                  protocol: 'TELTONIKA',
                  remoteIp,
                  lat: typeof parsed.lat === 'number' ? parsed.lat : 0,
                  lng: typeof parsed.lng === 'number' ? parsed.lng : 0,
                });
              }
            }

            if (sessionImei && parsed.kind === 'POSITION' && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
              ingestTelemetry(io, {
                imei: sessionImei,
                source: 'HARDWARE',
                protocol: 'TELTONIKA',
                remoteIp,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                satellites: parsed.satellites,
                recordedAt: parsed.recordedAt,
                rawPayload: parsed.rawHex,
              });
            }
          }
        } else if (spec.protocol === 'TK103') {
          const { lines, remainder } = extractTk103Frames(acc);
          acc = remainder;

          for (const line of lines) {
            const parsed = parseTk103Line(line);
            if (!parsed) continue;
            if (parsed.imei) {
              sessionImei = parsed.imei;
              activeDeviceSockets.set(sessionImei, { protocol: 'TK103', socket });
            }
            if (parsed.ack) socket.write(parsed.ack);

            const rec: RawGpsPacket = {
              id: `pkt-${crypto.randomUUID().slice(0, 12)}`,
              protocol: 'TK103',
              port: spec.port,
              remoteIp,
              byteLength: Buffer.byteLength(line),
              hexPreview: Buffer.from(line).toString('hex').toUpperCase().slice(0, 120),
              asciiPreview: line.slice(0, 180),
              imei: parsed.imei || sessionImei,
              parsed: {
                kind: parsed.kind,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                gpsValid: parsed.gpsValid,
                note: parsed.note,
              },
              receivedAt: nowIso,
            };
            recordPacket(io, status, rec);

            const activeImei = parsed.imei || sessionImei;
            if (!activeImei) continue;

            if (parsed.kind === 'LOGIN') {
              const known = state.vehicles.some((v) => v.imei === activeImei);
              if (!known) {
                recordUnregisteredDevice({
                  imei: activeImei,
                  source: 'HARDWARE',
                  protocol: 'TK103',
                  remoteIp,
                  lat: typeof parsed.lat === 'number' ? parsed.lat : 0,
                  lng: typeof parsed.lng === 'number' ? parsed.lng : 0,
                });
              }
            }

            if (parsed.kind === 'POSITION' && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
              ingestTelemetry(io, {
                imei: activeImei,
                source: 'HARDWARE',
                protocol: 'TK103',
                remoteIp,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                rawPayload: line,
              });
            }
          }
        } else if (spec.protocol === 'AIS140') {
          const { lines, remainder } = extractLineFrames(acc);
          acc = remainder;

          for (const line of lines) {
            const parsed = parseAis140Line(line);
            if (!parsed) continue;
            if (parsed.imei) {
              sessionImei = parsed.imei;
              activeDeviceSockets.set(sessionImei, { protocol: 'AIS140', socket });
            }
            if (parsed.ack) socket.write(parsed.ack);

            const rec: RawGpsPacket = {
              id: `pkt-${crypto.randomUUID().slice(0, 12)}`,
              protocol: 'AIS140',
              port: spec.port,
              remoteIp,
              byteLength: Buffer.byteLength(line),
              hexPreview: Buffer.from(line).toString('hex').toUpperCase().slice(0, 120),
              asciiPreview: line.slice(0, 180),
              imei: parsed.imei || sessionImei,
              parsed: {
                kind: parsed.kind,
                lat: parsed.lat,
                lng: parsed.lng,
                speedKmph: parsed.speedKmph,
                heading: parsed.heading,
                ignition: parsed.ignition,
                sos: parsed.sos,
                powerCut: parsed.powerCut,
                isHistory: parsed.isHistory,
                gpsValid: parsed.gpsValid,
                note: parsed.note,
              },
              receivedAt: nowIso,
            };
            recordPacket(io, status, rec);

            const activeImei = parsed.imei || sessionImei;
            if (!activeImei) continue;

            if (parsed.kind === 'LOGIN') {
              const known = state.vehicles.some((v) => v.imei === activeImei);
              if (!known) {
                recordUnregisteredDevice({
                  imei: activeImei,
                  source: 'HARDWARE',
                  protocol: 'AIS140',
                  remoteIp,
                  lat: parsed.lat ?? 0,
                  lng: parsed.lng ?? 0,
                });
              }
            }

            if (parsed.kind === 'POSITION' || parsed.kind === 'ALARM') {
              if (typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
                ingestTelemetry(io, {
                  imei: activeImei,
                  source: 'HARDWARE',
                  protocol: 'AIS140',
                  remoteIp,
                  lat: parsed.lat,
                  lng: parsed.lng,
                  speedKmph: parsed.speedKmph,
                  heading: parsed.heading,
                  ignition: parsed.ignition,
                  satellites: parsed.satellites,
                  externalVoltage: parsed.externalVoltage,
                  batteryPct: parsed.batteryPct,
                  recordedAt: parsed.recordedAt,
                  isHistory: parsed.isHistory,
                  sos: parsed.sos,
                  powerCut: parsed.powerCut,
                  tamper: parsed.tamper,
                  rawPayload: line,
                });
              } else if (parsed.sos || parsed.powerCut || parsed.tamper) {
                const v = state.vehicles.find((item) => item.imei === activeImei);
                if (v) {
                  ingestTelemetry(io, {
                    imei: activeImei,
                    source: 'HARDWARE',
                    protocol: 'AIS140',
                    remoteIp,
                    lat: v.telemetry.lat,
                    lng: v.telemetry.lng,
                    speedKmph: v.telemetry.speedKmph,
                    sos: parsed.sos,
                    powerCut: parsed.powerCut,
                    tamper: parsed.tamper,
                    rawPayload: line,
                  });
                }
              }
            }
          }
        }
      });

      socket.on('close', () => {
        status.activeConnections = Math.max(0, status.activeConnections - 1);
        if (sessionImei && activeDeviceSockets.get(sessionImei)?.socket === socket) {
          activeDeviceSockets.delete(sessionImei);
        }
      });
      socket.on('error', () => {
        // Ignore abrupt tracker disconnects
      });
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
      status.listening = false;
      status.error = err.code === 'EADDRINUSE' ? `Port ${spec.port} already in use` : err.message;
      console.warn(`[VandeTrack TCP ${spec.protocol}] Port ${spec.port} failed: ${status.error}`);
    });

    server.listen(spec.port, '0.0.0.0', () => {
      status.listening = true;
      console.log(`[VandeTrack TCP ${spec.protocol}] Listening on 0.0.0.0:${spec.port}`);
    });

    servers.push(server);
  }
}

export function stopGpsTcpListeners(): Promise<void> {
  return new Promise((resolve) => {
    const toClose = servers.splice(0, servers.length);
    portStatuses.length = 0;
    if (toClose.length === 0) return resolve();
    let remaining = toClose.length;
    for (const s of toClose) {
      s.close(() => {
        remaining -= 1;
        if (remaining === 0) resolve();
      });
    }
  });
}

export function injectTestPacket(
  io: SocketServer,
  protocol: SupportedProtocol,
  imei: string,
  lat: number,
  lng: number,
  speedKmph: number
) {
  const nowIso = new Date().toISOString();
  const sampleAscii = `$PVT,VNDTK,1.0,NR,1,L,${imei},RJ14VT1001,1,221226,090000,${lat.toFixed(5)},N,${lng.toFixed(5)},E,${speedKmph},45,12,210,1.2,0.8,Airtel,1,1,13.1,4.1,0,C,404,10`;
  const rec: RawGpsPacket = {
    id: `pkt-test-${crypto.randomUUID().slice(0, 12)}`,
    protocol,
    port: protocol === 'AIS140' ? config.ais140Port : config.gt06Port,
    remoteIp: '127.0.0.1 (self-test)',
    byteLength: Buffer.byteLength(sampleAscii),
    hexPreview: Buffer.from(sampleAscii).toString('hex').toUpperCase().slice(0, 120),
    asciiPreview: sampleAscii,
    imei,
    parsed: { kind: 'POSITION', lat, lng, speedKmph, heading: 45, ignition: true, gpsValid: true, note: 'Self-test GPS packet' },
    receivedAt: nowIso,
  };
  rawPackets.unshift(rec);
  if (rawPackets.length > MAX_RAW_PACKETS) rawPackets.pop();
  const st = portStatuses.find((p) => p.protocol === protocol);
  if (st) {
    st.packetsReceived += 1;
    st.lastPacketAt = nowIso;
  }
  emitToRoot(io, 'gps:raw_packet', rec);
  ingestTelemetry(io, {
    imei,
    source: 'TEST',
    protocol,
    remoteIp: '127.0.0.1',
    lat,
    lng,
    speedKmph,
    heading: 45,
    ignition: true,
    rawPayload: sampleAscii,
  });
  return rec;
}
