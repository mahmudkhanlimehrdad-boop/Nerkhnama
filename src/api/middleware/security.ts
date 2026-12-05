import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {SystemRepository} from '../../database/SystemRepository.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      buckets.set(key, {count: 1, resetAt: now + options.windowMs});
      next();
      return;
    }

    if (bucket.count >= options.maxRequests) {
      res.status(429).json({
        error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی صبر کنید.',
        retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
      });
      return;
    }

    bucket.count += 1;
    next();
  };
}

export function hashPassword(password: string, saltHex?: string): {hash: string; salt: string} {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return {hash: derived, salt};
}

export function verifyPasswordTimingSafe(input: string, storedHashHex: string, saltHex: string): boolean {
  const {hash} = hashPassword(input, saltHex);
  const bufA = Buffer.from(hash, 'hex');
  const bufB = Buffer.from(storedHashHex, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminPassword(candidate: string): boolean {
  const envPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (envPassword) {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(envPassword, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const stored = SystemRepository.getAdminCredential();
  if (!stored) return false;
  return verifyPasswordTimingSafe(candidate, stored.password_hash, stored.salt);
}

export function getAdminAuthState(): {envConfigured: boolean; claimed: boolean; needsSetup: boolean} {
  const envConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
  const claimed = Boolean(SystemRepository.getAdminCredential());
  return {
    envConfigured,
    claimed,
    needsSetup: !envConfigured && !claimed,
  };
}

export function issueAdminToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && Date.now() < decoded.exp;
  } catch {
    return false;
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match || !verifyAdminToken(match[1])) {
    res.status(401).json({error: 'دسترسی غیرمجاز. لطفاً وارد پنل مدیریت شوید.'});
    return;
  }
  next();
}
