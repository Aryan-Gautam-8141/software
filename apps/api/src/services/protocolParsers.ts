/**
 * Byte-accurate, TCP-stream-framed GPS protocol parsers for VandeTrack:
 *   1. AIS-140 / VandeTrack VT-140 / NavIC ($LGN, $HEL, $PVT, $NMP, $EPB + $GPRMC/$GNRMC) — primary
 *   2. Concox / GT06 / Wetrack Binary (0x7878 & 0x7979: Login, Heartbeat, Location, Alarm) — primary
 *   3. Teltonika Codec 8/8E AVL (optional compat listener, ported 2026-12-30 from
 *      devrana778410-arch/vandetrack-portal `server/gps/parsers.js` — see docs/07 Phase 2)
 *   4. Coban / TK103 ASCII (optional compat listener, same portal source)
 */

export type SupportedProtocol = 'AIS140' | 'GT06' | 'TELTONIKA' | 'TK103';

export interface ParsedFrame {
  protocol: SupportedProtocol;
  kind: 'LOGIN' | 'HEARTBEAT' | 'POSITION' | 'ALARM' | 'OTHER';
  imei?: string;
  vreg?: string;
  lat?: number;
  lng?: number;
  speedKmph?: number;
  heading?: number;
  ignition?: boolean;
  acOn?: boolean;
  doorOpen?: boolean;
  sos?: boolean;
  powerCut?: boolean;
  tamper?: boolean;
  gpsValid?: boolean;
  isHistory?: boolean;
  satellites?: number;
  externalVoltage?: number;
  batteryPct?: number;
  gsmSignal?: number;
  recordedAt?: string;
  note?: string;
  ack?: string;
  ackBuf?: Buffer;
  rawText?: string;
  rawHex?: string;
}

const CRC_ITU_TABLE = [
  0x0000, 0x1189, 0x2312, 0x329b, 0x4624, 0x57ad, 0x6536, 0x74bf,
  0x8c48, 0x9dc1, 0xaf5a, 0xbed3, 0xca6c, 0xdbe5, 0xe97e, 0xf8f7,
  0x1081, 0x0108, 0x3393, 0x221a, 0x56a5, 0x472c, 0x75b7, 0x643e,
  0x9cc9, 0x8d40, 0xbfdb, 0xae52, 0xdaed, 0xcb64, 0xf9ff, 0xe876,
  0x2102, 0x308b, 0x0210, 0x1399, 0x6726, 0x76af, 0x4434, 0x55bd,
  0xad4a, 0xbcc3, 0x8e58, 0x9fd1, 0xeb6e, 0xfae7, 0xc87c, 0xd9f5,
  0x3183, 0x200a, 0x1291, 0x0318, 0x77a7, 0x662e, 0x54b5, 0x453c,
  0xbdcb, 0xac42, 0x9ed9, 0x8f50, 0xfbef, 0xea66, 0xd8fd, 0xc974,
  0x4204, 0x538d, 0x6116, 0x709f, 0x0420, 0x15a9, 0x2732, 0x36bb,
  0xce4c, 0xdfc5, 0xed5e, 0xfcd7, 0x8868, 0x99e1, 0xab7a, 0xbaf3,
  0x5285, 0x430c, 0x7197, 0x601e, 0x14a1, 0x0528, 0x37b3, 0x263a,
  0xdecd, 0xcf44, 0xfddf, 0xec56, 0x98e9, 0x8960, 0xbbfb, 0xaa72,
  0x6306, 0x728f, 0x4014, 0x519d, 0x2522, 0x34ab, 0x0630, 0x17b9,
  0xef4e, 0xfec7, 0xcc5c, 0xddd5, 0xa96a, 0xb8e3, 0x8a78, 0x9bf1,
  0x7387, 0x620e, 0x5095, 0x411c, 0x35a3, 0x242a, 0x16b1, 0x0738,
  0xffcf, 0xee46, 0xdcdd, 0xcd54, 0xb9eb, 0xa862, 0x9af9, 0x8b70,
  0x8408, 0x9581, 0xa71a, 0xb693, 0xc22c, 0xd3a5, 0xe13e, 0xf0b7,
  0x0840, 0x19c9, 0x2b52, 0x3adb, 0x4e64, 0x5fed, 0x6d76, 0x7cff,
  0x9489, 0x8500, 0xb79b, 0xa612, 0xd2ad, 0xc324, 0xf1bf, 0xe036,
  0x18c1, 0x0948, 0x3bd3, 0x2a5a, 0x5ee5, 0x4f6c, 0x7df7, 0x6c7e,
  0xa50a, 0xb483, 0x8618, 0x9791, 0xe32e, 0xf2a7, 0xc03c, 0xd1b5,
  0x2942, 0x38cb, 0x0a50, 0x1bd9, 0x6f66, 0x7eef, 0x4c74, 0x5dfd,
  0xb58b, 0xa402, 0x9699, 0x8710, 0xf3af, 0xe226, 0xd0bd, 0xc134,
  0x39c3, 0x284a, 0x1ad1, 0x0b58, 0x7fe7, 0x6e6e, 0x5cf5, 0x4d7c,
  0xc60c, 0xd785, 0xe51e, 0xf497, 0x8028, 0x91a1, 0xa33a, 0xb2b3,
  0x4a44, 0x5bcd, 0x6956, 0x78df, 0x0c60, 0x1de9, 0x2f72, 0x3efb,
  0xd68d, 0xc704, 0xf59f, 0xe416, 0x90a9, 0x8120, 0xb3bb, 0xa232,
  0x5ac5, 0x4b4c, 0x79d7, 0x685e, 0x1ce1, 0x0d68, 0x3ff3, 0x2e7a,
  0xe70e, 0xf687, 0xc41c, 0xd595, 0xa12a, 0xb0a3, 0x8238, 0x93b1,
  0x6b46, 0x7acf, 0x4854, 0x59dd, 0x2d62, 0x3ceb, 0x0e70, 0x1ff9,
  0xf78f, 0xe606, 0xd49d, 0xc514, 0xb1ab, 0xa022, 0x92b9, 0x8330,
  0x7bc7, 0x6a4e, 0x58d5, 0x495c, 0x3de3, 0x2c6a, 0x1ef1, 0x0f78,
];

export function crcItu(buf: Buffer): number {
  let fcs = 0xffff;
  for (let i = 0; i < buf.length; i++) {
    fcs = (fcs >> 8) ^ CRC_ITU_TABLE[(fcs ^ buf[i]) & 0xff];
  }
  return ~fcs & 0xffff;
}

export function buildGt06Ack(protocolByte: number, serialHi: number, serialLo: number): Buffer {
  const payload = Buffer.from([0x05, protocolByte, serialHi, serialLo]);
  const crc = crcItu(payload);
  return Buffer.from([
    0x78, 0x78, 0x05, protocolByte, serialHi, serialLo,
    (crc >> 8) & 0xff, crc & 0xff, 0x0d, 0x0a,
  ]);
}

/** Build GT06 0x80 GPRS command packet (e.g. "RELAY,1#" for engine stop, "RELAY,0#" for restore) */
export function buildGt06Command(commandText: string, serial = 1, serverFlag = 1): Buffer {
  const cmdBuf = Buffer.from(commandText, 'ascii');
  const contentLen = 4 + cmdBuf.length; // serverFlag(4) + command bytes
  const pktLen = 1 + 1 + contentLen + 2 + 2; // proto(1) + len(1) + content + serial(2) + crc(2)
  const body = Buffer.alloc(1 + 1 + 1 + contentLen + 2);
  body[0] = pktLen;
  body[1] = 0x80;
  body[2] = contentLen;
  body.writeUInt32BE(serverFlag, 3);
  cmdBuf.copy(body, 7);
  body.writeUInt16BE(serial & 0xffff, 7 + cmdBuf.length);
  const crc = crcItu(body);
  return Buffer.concat([
    Buffer.from([0x78, 0x78]),
    body,
    Buffer.from([(crc >> 8) & 0xff, crc & 0xff, 0x0d, 0x0a]),
  ]);
}

/**
 * Safely parses decimal degrees (26.92550) or NMEA DDMM.MMMM (2655.5300 / 07548.1200)
 * and enforces strict geographic bounds (lat ∈ [-90, 90], lng ∈ [-180, 180]).
 */
export function parseCoord(raw: string | undefined, dir: string | undefined, maxDeg: 90 | 180): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num === 0) return null;
  let deg = Math.abs(num);
  // NMEA DDMM.MMMM / DDDMM.MMMM detection: > maxDeg OR 4-5 digits before decimal
  if (deg > maxDeg || /^\d{4,5}\.\d+$/.test(trimmed)) {
    const whole = Math.floor(deg / 100);
    const mins = deg - whole * 100;
    if (mins >= 60) return null;
    deg = whole + mins / 60;
  }
  if (deg < 0 || deg > maxDeg) return null;
  const hemi = (dir || '').trim().toUpperCase();
  if (hemi === 'S' || hemi === 'W' || num < 0) deg = -deg;
  return Number(deg.toFixed(6));
}

/** Verify optional NMEA/AIS-140 XOR checksum (*HH at end of sentence) */
export function verifyXorChecksum(line: string): boolean {
  const starIdx = line.lastIndexOf('*');
  if (starIdx === -1) return true; // checksum absent
  const csHex = line.slice(starIdx + 1).trim();
  if (csHex.length !== 2 || !/^[0-9a-fA-F]{2}$/.test(csHex)) return true; // trailing bare '*' used by some Indian VLTDs
  const start = line.startsWith('$') ? 1 : 0;
  let x = 0;
  for (let i = start; i < starIdx; i++) x ^= line.charCodeAt(i);
  return x === parseInt(csHex, 16);
}

/** Parse AIS-140 DDMMYYYY + HHMMSS UTC strings into ISO timestamp */
function parseAis140Timestamp(dateStr?: string, timeStr?: string): string | undefined {
  if (!dateStr || !timeStr) return undefined;
  const d = dateStr.trim();
  const t = timeStr.trim();
  if (!/^\d{6,8}$/.test(d) || !/^\d{6}/.test(t)) return undefined;
  const day = Number(d.slice(0, 2));
  const mon = Number(d.slice(2, 4));
  const yrRaw = d.slice(4);
  const year = yrRaw.length === 2 ? 2000 + Number(yrRaw) : Number(yrRaw);
  const hh = Number(t.slice(0, 2));
  const mm = Number(t.slice(2, 4));
  const ss = Number(t.slice(4, 6));
  const ms = Date.UTC(year, mon - 1, day, hh, mm, ss);
  if (!Number.isFinite(ms)) return undefined;
  const dt = new Date(ms);
  if (dt.getUTCFullYear() < 2020 || dt.getUTCFullYear() > 2100) return undefined;
  return dt.toISOString();
}

/** Extract complete GT06 frames (both 0x7878 and 0x7979) from a TCP stream buffer */
export function extractGt06Frames(buffer: Buffer): { frames: Buffer[]; remainder: Buffer } {
  const frames: Buffer[] = [];
  let offset = 0;

  while (offset + 5 <= buffer.length) {
    const is7878 = buffer[offset] === 0x78 && buffer[offset + 1] === 0x78;
    const is7979 = buffer[offset] === 0x79 && buffer[offset + 1] === 0x79;
    if (!is7878 && !is7979) {
      offset += 1;
      continue;
    }

    const headerLen = is7979 ? 4 : 3;
    if (offset + headerLen > buffer.length) break;

    const pktLen = is7979 ? buffer.readUInt16BE(offset + 2) : buffer[offset + 2];
    const totalLen = headerLen + pktLen + 2; // +2 for 0x0D 0x0A stop bytes
    if (pktLen < 5 || totalLen > 4096) {
      offset += 1;
      continue;
    }
    if (offset + totalLen > buffer.length) break; // wait for next TCP chunk

    if (buffer[offset + totalLen - 2] === 0x0d && buffer[offset + totalLen - 1] === 0x0a) {
      frames.push(buffer.subarray(offset, offset + totalLen));
      offset += totalLen;
    } else {
      offset += 1;
    }
  }

  return { frames, remainder: buffer.subarray(offset) };
}

/** Parse a single validated GT06 frame (supports 0x7878 and 0x7979 extended frames) */
export function parseGt06Frame(frame: Buffer): ParsedFrame | null {
  if (frame.length < 10) return null;
  const is7979 = frame[0] === 0x79 && frame[1] === 0x79;
  const is7878 = frame[0] === 0x78 && frame[1] === 0x78;
  if (!is7878 && !is7979) return null;

  const headerLen = is7979 ? 4 : 3;
  const pktLen = is7979 ? frame.readUInt16BE(2) : frame[2];
  const expectedTotal = headerLen + pktLen + 2;
  if (frame.length !== expectedTotal) return null;

  // Verify incoming CRC-ITU across length field -> end of serial bytes
  const serialOffset = headerLen + pktLen - 4;
  const crcOffset = headerLen + pktLen - 2;
  const computedCrc = crcItu(frame.subarray(2, crcOffset));
  const receivedCrc = frame.readUInt16BE(crcOffset);
  if (computedCrc !== receivedCrc) {
    return {
      protocol: 'GT06',
      kind: 'OTHER',
      note: `GT06 CRC mismatch (got 0x${receivedCrc.toString(16)}, expected 0x${computedCrc.toString(16)})`,
      rawHex: frame.toString('hex').toUpperCase(),
    };
  }

  const proto = frame[headerLen];
  const serialHi = frame[serialOffset];
  const serialLo = frame[serialOffset + 1];
  const ackBuf = buildGt06Ack(proto, serialHi, serialLo);
  const rawHex = frame.toString('hex').toUpperCase();

  // 0x01 Login packet (8-byte BCD IMEI)
  if (proto === 0x01 && frame.length >= headerLen + 9) {
    const imeiHex = frame.subarray(headerLen + 1, headerLen + 9).toString('hex');
    const imei = imeiHex.slice(-15);
    return {
      protocol: 'GT06',
      kind: 'LOGIN',
      imei,
      note: 'GT06 Login verified (CRC OK, ACK queued)',
      ackBuf,
      rawHex,
    };
  }

  // 0x13 / 0x23 Heartbeat packet
  if ((proto === 0x13 || proto === 0x23) && frame.length >= headerLen + 4) {
    const termInfo = frame[headerLen + 1];
    const ignition = (termInfo & 0x02) !== 0;
    const charging = (termInfo & 0x04) !== 0;
    const alarmBits = (termInfo & 0x38) >> 3;
    const sos = alarmBits === 0x04;
    const powerCut = alarmBits === 0x02;
    const voltageLevel = frame[headerLen + 2];
    const gsmSignal = Math.min(4, frame[headerLen + 3] ?? 0);
    return {
      protocol: 'GT06',
      kind: sos || powerCut ? 'ALARM' : 'HEARTBEAT',
      ignition,
      sos,
      powerCut,
      batteryPct: Math.min(100, Math.round((voltageLevel / 6) * 100)),
      gsmSignal,
      note: `GT06 Heartbeat (IGN=${ignition ? 'ON' : 'OFF'}, CHG=${charging ? 'Y' : 'N'}, GSM=${gsmSignal}/4)`,
      ackBuf,
      rawHex,
    };
  }

  // 0x12 / 0x22 Location & 0x16 / 0x26 Alarm packets
  if ((proto === 0x12 || proto === 0x22 || proto === 0x16 || proto === 0x26) && frame.length >= headerLen + 20) {
    const yy = 2000 + frame[headerLen + 1];
    const mo = frame[headerLen + 2];
    const dd = frame[headerLen + 3];
    const hh = frame[headerLen + 4];
    const mi = frame[headerLen + 5];
    const ss = frame[headerLen + 6];
    const fixMs = Date.UTC(yy, mo - 1, dd, hh, mi, ss);
    const recordedAt = Number.isFinite(fixMs) ? new Date(fixMs).toISOString() : undefined;

    const satellites = frame[headerLen + 7] & 0x0f;
    const latRaw = frame.readUInt32BE(headerLen + 8);
    const lngRaw = frame.readUInt32BE(headerLen + 12);
    const speedKmph = frame[headerLen + 16];
    const courseStatus = frame.readUInt16BE(headerLen + 17);

    const gpsValid = (courseStatus & 0x1000) !== 0;
    const isNorth = (courseStatus & 0x0400) !== 0;
    const isWest = (courseStatus & 0x0800) !== 0;
    const heading = courseStatus & 0x03ff;

    let lat = latRaw / 1800000;
    let lng = lngRaw / 1800000;
    if (!isNorth) lat = -lat;
    if (isWest) lng = -lng;
    lat = Number(lat.toFixed(6));
    lng = Number(lng.toFixed(6));

    const validCoords = gpsValid && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

    let ignition: boolean | undefined;
    let sos = false;
    let powerCut = false;
    let tamper = false;

    if (proto === 0x22 && serialOffset >= headerLen + 27) {
      ignition = frame[headerLen + 26] === 1;
    } else if ((proto === 0x16 || proto === 0x26) && serialOffset >= headerLen + 29) {
      const termInfo = frame[headerLen + 26];
      ignition = (termInfo & 0x02) !== 0;
      const alarmType = frame[headerLen + 29]; // 0x01 SOS, 0x02 Power Cut, 0x03 Vibration
      sos = alarmType === 0x01 || ((termInfo & 0x38) >> 3) === 0x04;
      powerCut = alarmType === 0x02 || ((termInfo & 0x38) >> 3) === 0x02;
      tamper = alarmType === 0x03;
    }

    return {
      protocol: 'GT06',
      kind: proto === 0x16 || proto === 0x26 || sos || powerCut ? 'ALARM' : 'POSITION',
      lat: validCoords ? lat : undefined,
      lng: validCoords ? lng : undefined,
      speedKmph,
      heading,
      ignition,
      sos,
      powerCut,
      tamper,
      gpsValid: validCoords,
      satellites,
      recordedAt,
      note: validCoords
        ? `GT06 0x${proto.toString(16).toUpperCase()} parsed`
        : `GT06 0x${proto.toString(16).toUpperCase()} invalid/no-fix GPS`,
      ackBuf,
      rawHex,
    };
  }

  return {
    protocol: 'GT06',
    kind: 'OTHER',
    note: `GT06 Proto 0x${proto.toString(16).toUpperCase()} (ACK sent)`,
    ackBuf,
    rawHex,
  };
}

/** Extract complete AIS-140 / NMEA line frames from a TCP stream buffer */
export function extractLineFrames(buffer: Buffer): { lines: string[]; remainder: Buffer } {
  const text = buffer.toString('utf8');
  const parts = text.split(/[\r\n;]+/);
  const remainderStr = parts.pop() || '';
  const lines = parts.map((l) => l.trim()).filter(Boolean);
  // If multiple '$' packets arrived concatenated with no newline, split them cleanly
  const expanded: string[] = [];
  for (const line of lines) {
    if (line.includes('$') && line.lastIndexOf('$') > 0) {
      for (const seg of line.split(/(?=\$)/)) {
        const s = seg.trim();
        if (s) expanded.push(s);
      }
    } else {
      expanded.push(line);
    }
  }
  return { lines: expanded, remainder: Buffer.from(remainderStr, 'utf8') };
}

/**
 * Parse Indian AIS-140 / VandeTrack VT-140 sentences:
 *   $LGN (Login), $HEL (Heartbeat), $PVT (Normal/History telemetry),
 *   $NMP (GPCB variant), $EPB (Emergency Panic Button), $GPRMC/$GNRMC
 */
export function parseAis140Line(line: string): ParsedFrame | null {
  const clean = line.trim();
  if (!clean.startsWith('$')) return null;

  if (!verifyXorChecksum(clean)) {
    return {
      protocol: 'AIS140',
      kind: 'OTHER',
      note: 'AIS-140 checksum mismatch',
      rawText: clean,
    };
  }

  const body = clean.includes('*') ? clean.slice(0, clean.lastIndexOf('*')) : clean;
  const parts = body.split(',').map((p) => p.trim());
  const header = parts[0].toUpperCase();

  // $LGN login frame
  if (header === '$LGN' && parts.length >= 3) {
    const imeiMatch = clean.match(/\b(\d{15})\b/);
    const imei = imeiMatch?.[1] || (parts[2]?.length === 15 ? parts[2] : undefined);
    const lat = parseCoord(parts[5], 'N', 90);
    const lng = parseCoord(parts[6], 'E', 180);
    return {
      protocol: 'AIS140',
      kind: 'LOGIN',
      imei,
      vreg: parts[1] || undefined,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
      note: 'AIS-140 $LGN Login',
      ack: imei ? `$ACK,LGN,${imei}*\r\n` : undefined,
      rawText: clean,
    };
  }

  // $HEL heartbeat frame
  if (header === '$HEL' && parts.length >= 4) {
    const imeiMatch = clean.match(/\b(\d{15})\b/);
    const imei = imeiMatch?.[1] || parts[3];
    const batteryPct = Number.isFinite(Number(parts[4])) ? Math.min(100, Math.max(0, Number(parts[4]))) : undefined;
    return {
      protocol: 'AIS140',
      kind: 'HEARTBEAT',
      imei,
      batteryPct,
      note: 'AIS-140 $HEL Heartbeat',
      ack: imei ? `$ACK,HEL,${imei}*\r\n` : undefined,
      rawText: clean,
    };
  }

  // $EPB emergency panic button frame
  if (header === '$EPB' && parts.length >= 10) {
    const mode = (parts[1] || '').toUpperCase();
    const imeiMatch = clean.match(/\b(\d{15})\b/);
    const imei = imeiMatch?.[1] || parts[2];
    const lat = parseCoord(parts[6], parts[7], 90);
    const lng = parseCoord(parts[8], parts[9], 180);
    const speed = Number(parts[10]);
    const valid = lat !== null && lng !== null && !(lat === 0 && lng === 0);
    return {
      protocol: 'AIS140',
      kind: 'ALARM',
      imei,
      vreg: parts[14] || undefined,
      lat: valid ? lat! : undefined,
      lng: valid ? lng! : undefined,
      speedKmph: Number.isFinite(speed) && speed >= 0 && speed <= 250 ? speed : undefined,
      sos: mode === 'EMR' || mode === 'SOS' || /EPB,EMR/i.test(clean),
      gpsValid: valid,
      note: `AIS-140 $EPB ${mode || 'ALERT'}`,
      ack: imei ? `$ACK,EPB,${mode || 'EMR'},${imei}*\r\n` : undefined,
      rawText: clean,
    };
  }

  // $PVT / $NMP primary location & telemetry packet
  if ((header === '$PVT' || header === '$NMP') && parts.length >= 16) {
    const packetStatus = (parts[5] || 'L').toUpperCase();
    const isHistory = packetStatus === 'H';
    const imeiMatch = clean.match(/\b(\d{15})\b/);
    const imei = imeiMatch?.[1] || parts[6];

    // Dynamically locate (lat, N/S, lng, E/W) so multi-vendor AIS-140 variants work seamlessly
    let lat: number | null = null;
    let lng: number | null = null;
    let speedKmph: number | undefined;
    let heading: number | undefined;
    let coordIdx = -1;

    for (let i = 0; i < parts.length - 3; i++) {
      const h1 = parts[i + 1].toUpperCase();
      const h2 = parts[i + 3].toUpperCase();
      if ((h1 === 'N' || h1 === 'S') && (h2 === 'E' || h2 === 'W')) {
        const parsedLat = parseCoord(parts[i], h1, 90);
        const parsedLng = parseCoord(parts[i + 2], h2, 180);
        if (parsedLat !== null && parsedLng !== null) {
          lat = parsedLat;
          lng = parsedLng;
          coordIdx = i;
          const spd = Number(parts[i + 4]);
          if (Number.isFinite(spd) && spd >= 0 && spd <= 250) speedKmph = spd;
          const hdg = Number(parts[i + 5]);
          if (Number.isFinite(hdg) && hdg >= 0 && hdg <= 360) heading = hdg;
          break;
        }
      }
    }

    // Standard AIS-140 offsets relative to coordinates:
    // +6=sats, +7=alt, +8=pdop, +9=hdop, +10=operator, +11=ign, +12=mainPower, +13=mainV, +14=batV, +15=emg, +16=tamper
    const fixFlag = coordIdx >= 7 ? parts[4] : '1';
    const gpsFix = fixFlag === '1' || fixFlag === 'A' || parts[coordIdx + 12] === '1' || (parts.length > 23 && parts[23] === '1');
    const satellites = coordIdx >= 0 && Number.isFinite(Number(parts[coordIdx + 6])) ? Number(parts[coordIdx + 6]) : undefined;
    const ignitionRaw = parts.length > 8 && (parts[8] === '0' || parts[8] === '1') && coordIdx === 11
      ? parts[8]
      : coordIdx >= 0 ? parts[coordIdx + 11] : undefined;
    const ignition = ignitionRaw === '1' ? true : ignitionRaw === '0' ? false : undefined;

    const mainPowerRaw = coordIdx >= 0 ? parts[coordIdx + 12] : undefined;
    const externalVoltage = coordIdx >= 0 && Number.isFinite(Number(parts[coordIdx + 13])) ? Number(parts[coordIdx + 13]) : undefined;
    const internalVoltage = coordIdx >= 0 && Number.isFinite(Number(parts[coordIdx + 14])) ? Number(parts[coordIdx + 14]) : undefined;
    const tamperRaw = coordIdx >= 0 ? (parts[coordIdx + 15] || '').toUpperCase() : '';
    const emgRaw = coordIdx >= 0 ? (parts[coordIdx + 16] || '').toUpperCase() : '';

    const powerCut = mainPowerRaw === '0' || (typeof externalVoltage === 'number' && externalVoltage > 0 && externalVoltage < 5);
    const tamper = tamperRaw === 'O' && parts[3] === 'TA' || /TAMP/i.test(clean);
    const sos = emgRaw === 'E' || parts[3] === 'EA' || /\b(EMR|SOS|EPB)\b/i.test(clean);

    const recordedAt = coordIdx >= 2 ? parseAis140Timestamp(parts[coordIdx - 2], parts[coordIdx - 1]) : undefined;
    const valid = lat !== null && lng !== null && !(lat === 0 && lng === 0) && (gpsFix || fixFlag !== '0');

    return {
      protocol: 'AIS140',
      kind: sos || powerCut ? 'ALARM' : 'POSITION',
      imei,
      vreg: parts[7] || undefined,
      lat: valid ? lat! : undefined,
      lng: valid ? lng! : undefined,
      speedKmph,
      heading,
      ignition,
      sos,
      powerCut,
      tamper,
      gpsValid: valid,
      isHistory,
      satellites,
      externalVoltage,
      batteryPct: typeof internalVoltage === 'number' ? Math.min(100, Math.max(0, Math.round(((internalVoltage - 3.2) / 1.0) * 100))) : undefined,
      recordedAt,
      note: valid
        ? `AIS-140 ${header} (${isHistory ? 'History' : 'Live'}) parsed`
        : `AIS-140 ${header} no valid GPS fix`,
      ack: imei ? `$ACK,${header.slice(1)},${imei}*\r\n` : undefined,
      rawText: clean,
    };
  }

  // $GPRMC / $GNRMC fallback
  if ((header === '$GPRMC' || header === '$GNRMC') && parts.length >= 10) {
    if (parts[2] !== 'A') return { protocol: 'AIS140', kind: 'OTHER', gpsValid: false, note: 'NMEA void fix (V)', rawText: clean };
    const lat = parseCoord(parts[3], parts[4], 90);
    const lng = parseCoord(parts[5], parts[6], 180);
    const knots = Number(parts[7]);
    const speedKmph = Number.isFinite(knots) ? Number((knots * 1.852).toFixed(1)) : undefined;
    const heading = Number.isFinite(Number(parts[8])) ? Number(parts[8]) : undefined;
    if (lat === null || lng === null) return null;
    return {
      protocol: 'AIS140',
      kind: 'POSITION',
      lat,
      lng,
      speedKmph,
      heading,
      gpsValid: true,
      note: 'NMEA RMC parsed',
      rawText: clean,
    };
  }

  return {
    protocol: 'AIS140',
    kind: 'OTHER',
    imei: clean.match(/\b(\d{15})\b/)?.[1],
    note: `AIS-140 ${header} logged`,
    rawText: clean,
  };
}

// ── Teltonika Codec 8/8E — optional compat listener ──────────────────────────
// Ported 2026-12-30 from devrana778410-arch/vandetrack-portal
// `server/gps/parsers.js` (readTeltonikaIoAndAdvance / parseTeltonikaBinary),
// adapted to this repo's ParsedFrame shape. AIS-140/GT06 remain primary.

function readTeltonikaIoAndAdvance(
  buf: Buffer,
  startPos: number,
  limit: number,
  codec: number
): { nextPos: number; ignition?: boolean } {
  let ignition: boolean | undefined;
  const is8e = codec === 0x8e;
  const idBytes = is8e ? 2 : 1;
  const countBytes = is8e ? 2 : 1;
  let pos = startPos;

  if (pos + idBytes * 2 > limit) return { nextPos: limit, ignition };
  pos += idBytes * 2; // eventIoId + totalIoCount

  for (const valSize of [1, 2, 4, 8]) {
    if (pos + countBytes > limit) return { nextPos: limit, ignition };
    const n = is8e ? buf.readUInt16BE(pos) : buf[pos];
    pos += countBytes;
    for (let k = 0; k < n; k++) {
      if (pos + idBytes + valSize > limit) return { nextPos: limit, ignition };
      const ioId = is8e ? buf.readUInt16BE(pos) : buf[pos];
      if (ioId === 239 && valSize === 1) {
        ignition = buf[pos + idBytes] ? true : false;
      }
      pos += idBytes + valSize;
    }
  }

  if (is8e && pos + 2 <= limit) {
    const nx = buf.readUInt16BE(pos);
    pos += 2;
    for (let k = 0; k < nx; k++) {
      if (pos + 4 > limit) return { nextPos: limit, ignition };
      const ioLen = buf.readUInt16BE(pos + 2);
      pos += 4 + ioLen;
    }
  }

  return { nextPos: pos, ignition };
}

/**
 * Parse one Teltonika frame.
 * Handshake: 2-byte BE IMEI length (15) + ASCII IMEI -> LOGIN, ack 0x01.
 * AVL data: 4-byte zero preamble + 4-byte data length + CodecID (0x08/0x8E) + AVL count + records.
 * Returns one ParsedFrame per AVL record (ackBuf count on the last record only), or [] if invalid.
 */
export function parseTeltonikaPacket(buf: Buffer): ParsedFrame[] {
  if (!buf) return [];
  // Handshake: IMEI packet
  if (buf.length >= 17 && buf.readUInt16BE(0) === 15) {
    const maybeImei = buf.subarray(2, 17).toString('ascii');
    if (/^\d{15}$/.test(maybeImei)) {
      return [{
        protocol: 'TELTONIKA',
        kind: 'LOGIN',
        imei: maybeImei,
        ackBuf: Buffer.from([0x01]),
        rawHex: buf.subarray(0, 17).toString('hex').toUpperCase(),
      }];
    }
  }

  // AVL data packet
  if (buf.length >= 25 && buf.readUInt32BE(0) === 0) {
    const dataLen = buf.readUInt32BE(4);
    const frameEnd = Math.min(buf.length, 12 + dataLen);
    const codec = buf[8];
    const is8e = codec === 0x8e;
    const count = is8e ? buf.readUInt16BE(9) : buf[9];
    if ((codec === 0x08 || codec === 0x8e) && count >= 1) {
      const ackBuf = Buffer.alloc(4);
      ackBuf.writeUInt32BE(count, 0);

      const records: ParsedFrame[] = [];
      let pos = is8e ? 11 : 10;
      const limit = frameEnd > 12 ? frameEnd - 5 : buf.length; // exclude recordCount2 + CRC(4)
      for (let i = 0; i < count && pos + 24 <= buf.length; i++) {
        const tsMs = Number(buf.readBigUInt64BE(pos));
        const packetTime = tsMs > 1_000_000_000_000 && tsMs < 3_000_000_000_000
          ? new Date(tsMs).toISOString()
          : undefined;
        const lngRaw = buf.readInt32BE(pos + 9);
        const latRaw = buf.readInt32BE(pos + 13);
        const direction = buf.readUInt16BE(pos + 19);
        const sats = buf[pos + 21];
        const speed = buf.readUInt16BE(pos + 22);
        const { nextPos, ignition: ioIgn } = readTeltonikaIoAndAdvance(buf, pos + 24, limit + 1, codec);
        pos = nextPos;

        records.push({
          protocol: 'TELTONIKA',
          kind: 'POSITION',
          lat: latRaw / 1e7,
          lng: lngRaw / 1e7,
          speedKmph: speed,
          heading: direction % 360,
          satellites: sats,
          ignition: ioIgn !== undefined ? ioIgn : speed > 0,
          gpsValid: sats > 0,
          recordedAt: packetTime,
          rawHex: buf.subarray(0, Math.min(buf.length, 64)).toString('hex').toUpperCase(),
          ...(i === count - 1 ? { ackBuf } : {}),
        });
      }

      if (records.length > 0 && !records[records.length - 1].ackBuf) {
        records[records.length - 1].ackBuf = ackBuf;
      }
      return records;
    }
  }
  return [];
}

/** Extract complete Teltonika frames (IMEI handshake + AVL packets) from a TCP stream buffer. */
export function extractTeltonikaFrames(buffer: Buffer): { frames: ParsedFrame[]; remainder: Buffer } {
  const frames: ParsedFrame[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const remaining = buffer.length - offset;
    if (remaining < 2) break;
    // IMEI handshake packet (17 bytes)
    if (buffer.readUInt16BE(offset) === 15) {
      if (remaining < 17) break; // wait for the rest of the handshake
      const parsed = parseTeltonikaPacket(buffer.subarray(offset, offset + 17));
      if (parsed.length > 0) {
        frames.push(...parsed);
        offset += 17;
        continue;
      }
    }
    // AVL data packet (4-byte zero preamble + 4-byte length)
    if (remaining >= 8 && buffer.readUInt32BE(offset) === 0) {
      const dataLen = buffer.readUInt32BE(offset + 4);
      if (dataLen <= 0 || dataLen > 65536) {
        offset += 1; // resync past a bogus preamble
        continue;
      }
      const totalLen = 12 + dataLen;
      if (remaining < totalLen) break; // wait for the rest of the AVL packet
      const parsed = parseTeltonikaPacket(buffer.subarray(offset, offset + totalLen));
      if (parsed.length > 0) frames.push(...parsed);
      offset += totalLen;
      continue;
    }
    offset += 1; // resync: skip one garbage byte
  }
  return { frames, remainder: buffer.subarray(offset) };
}

// ── Coban / TK103 ASCII — optional compat listener ───────────────────────────
// Ported 2026-12-30 from vandetrack-portal `parseCobanTk103`, adapted to ParsedFrame.

export function parseTk103Line(line: string): ParsedFrame | null {
  const clean = line.trim().replace(/;$/, '');
  if (!clean) return null;
  if (clean.startsWith('##,imei:')) {
    const m = clean.match(/imei:(\d{10,20})/i);
    if (!m) return null;
    return { protocol: 'TK103', kind: 'LOGIN', imei: m[1], ack: 'LOAD', rawText: clean };
  }
  if (/^\d{10,20}$/.test(clean)) {
    return { protocol: 'TK103', kind: 'HEARTBEAT', imei: clean, ack: 'ON', rawText: clean };
  }
  if (clean.includes('imei:')) {
    const parts = clean.split(',');
    const m = clean.match(/imei:(\d{10,20})/i);
    if (!m) return null;
    const imei = m[1];
    const aIdx = parts.findIndex((p) => p.trim() === 'A' || p.trim() === 'V');
    if (aIdx >= 0 && parts.length >= aIdx + 6) {
      const lat = parseCoord(parts[aIdx + 1], parts[aIdx + 2], 90);
      const lng = parseCoord(parts[aIdx + 3], parts[aIdx + 4], 180);
      const knots = Number(parts[aIdx + 5]);
      const speedKmph = Number.isFinite(knots) ? Number((knots * 1.852).toFixed(1)) : 0;
      const dirRaw = Number(parts[aIdx + 6]);
      const heading = Number.isFinite(dirRaw) ? Math.round(dirRaw) % 360 : undefined;
      const accOn = parts.some((p) => p.toLowerCase().includes('acc on'));
      if (lat !== null && lng !== null) {
        return {
          protocol: 'TK103',
          kind: 'POSITION',
          imei,
          lat,
          lng,
          speedKmph,
          heading,
          ignition: accOn ? true : speedKmph > 1,
          gpsValid: parts[aIdx].trim() === 'A',
          ack: 'ON',
          rawText: clean,
        };
      }
    }
  }
  return null;
}

/** Extract complete TK103 frames (';'-terminated ASCII packets) from a TCP stream buffer. */
export function extractTk103Frames(buffer: Buffer): { lines: string[]; remainder: Buffer } {
  const text = buffer.toString('utf8');
  const parts = text.split(';');
  const remainderStr = parts.pop() || '';
  const lines = parts.map((l) => l.trim()).filter(Boolean);
  return { lines, remainder: Buffer.from(remainderStr, 'utf8') };
}
