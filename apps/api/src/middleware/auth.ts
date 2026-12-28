import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import type { UserRecord } from '../types.js';

export interface AuthTokenPayload {
  sub: string;
  tenantId: string;
  email: string;
  name: string;
  roleId: string;
  authorities: string[];
  iat: number;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthTokenPayload;
    }
  }
}

const SCRYPT_KEY_LEN = 64;

/** Hash a password or Safety PIN using scrypt with a random 16-byte salt */
export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, SCRYPT_KEY_LEN).toString('hex');
  return `${salt}:${derived}`;
}

/** Constant-time verification of a password or Safety PIN against a stored scrypt hash */
export function verifySecret(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(plain, salt, keyBuf.length);
    return keyBuf.length === derived.length && crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

/** Sign a compact HS256 JWT without external dependencies */
export function signJwt(user: Pick<UserRecord, 'id' | 'tenantId' | 'email' | 'name' | 'roleId' | 'authorities'>): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AuthTokenPayload = {
    sub: user.id,
    tenantId: user.tenantId,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    authorities: user.authorities,
    iat: nowSec,
    exp: nowSec + config.jwtExpiresInSec,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

/** Verify an HS256 JWT signature and expiry using timingSafeEqual */
export function verifyJwt(token: string | undefined | null): AuthTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(base64UrlDecode(body)) as AuthTokenPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.header('Authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

/** Express middleware requiring a valid Bearer JWT */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = verifyJwt(token);
  if (!payload) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  req.auth = payload;
  next();
}

let liveAuthorityResolver: ((userId: string) => string[] | null) | null = null;

/**
 * Registers a live store lookup so `requireAuthority()` immediately reflects
 * RBAC role edits or role reassignments without waiting for existing JWTs to expire.
 */
export function setLiveAuthorityResolver(resolver: ((userId: string) => string[] | null) | null) {
  liveAuthorityResolver = resolver;
}

/** Express middleware requiring a specific authority code (or ALL_AUTHORITIES) */
export function requireAuthority(authority: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const liveAuths = liveAuthorityResolver ? liveAuthorityResolver(req.auth.sub) : null;
    const auths = liveAuths ?? req.auth.authorities ?? [];
    if (auths.includes('ALL_AUTHORITIES') || auths.includes(authority)) {
      return next();
    }
    return res.status(403).json({ error: `Missing required authority: ${authority}` });
  };
}

/**
 * Compute all tenant IDs accessible to a caller (caller tenant + all descendants).
 * Exact in-memory equivalent of the PostgreSQL recursive `is_tenant_accessible()` RLS policy.
 */
export function getAccessibleTenantIds(
  auth: AuthTokenPayload | undefined,
  tenants: { id: string; parentId: string | null }[]
): Set<string> {
  const allowed = new Set<string>();
  if (!auth) return allowed;
  if ((auth.authorities || []).includes('ALL_AUTHORITIES')) {
    for (const t of tenants) allowed.add(t.id);
    allowed.add(auth.tenantId);
    return allowed;
  }
  const queue = [auth.tenantId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (allowed.has(cur)) continue;
    allowed.add(cur);
    for (const t of tenants) {
      if (t.parentId === cur && !allowed.has(t.id)) {
        queue.push(t.id);
      }
    }
  }
  return allowed;
}

export function canAccessTenant(
  auth: AuthTokenPayload | undefined,
  targetTenantId: string | undefined,
  tenants: { id: string; parentId: string | null }[]
): boolean {
  if (!auth || !targetTenantId) return false;
  return getAccessibleTenantIds(auth, tenants).has(targetTenantId);
}

/** Lightweight in-memory sliding-window rate limiter (per IP + route bucket) with stale pruning */
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  let lastPruneMs = Date.now();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (now - lastPruneMs > windowMs || buckets.size > 1000) {
      lastPruneMs = now;
      for (const [k, stamps] of buckets.entries()) {
        const alive = stamps.filter((ts) => now - ts < windowMs);
        if (alive.length === 0) buckets.delete(k);
        else buckets.set(k, alive);
      }
    }
    const key = `${req.ip || req.socket.remoteAddress || 'unknown'}:${req.path}`;
    const recent = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please wait and try again.' });
    }
    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}
