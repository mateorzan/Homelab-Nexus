import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { PasswordHasher, TokenService } from './interfaces.js';
import type { JwtPayload } from './types.js';

const SCRYPT_KEY_LEN = 64;
const SALT_BYTES = 16;

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class ScryptPasswordHasher implements PasswordHasher {
  hash(password: string): { hash: string; salt: string } {
    const salt = randomBytes(SALT_BYTES).toString('hex');
    const derived = scryptSync(password, salt, SCRYPT_KEY_LEN).toString('hex');
    return { hash: derived, salt };
  }

  verify(password: string, hash: string, salt: string): boolean {
    if (!password || !hash || !salt) return false;
    try {
      const expected = Buffer.from(hash, 'hex');
      const actual = scryptSync(password, salt, SCRYPT_KEY_LEN);
      if (expected.length !== actual.length) return false;
      return timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }
}

export class Hs256TokenService implements TokenService {
  private readonly encodedHeader = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));

  constructor(private readonly secret: string) {
    if (!secret) throw new Error('JWT secret must not be empty');
  }

  sign(payload: JwtPayload): string {
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${this.encodedHeader}.${encodedPayload}`;
    const signature = this.computeSignature(signingInput);
    return `${signingInput}.${signature}`;
  }

  verify(token: string, nowSeconds: number): JwtPayload | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [headerPart, payloadPart, signaturePart] = parts;
    if (!headerPart || !payloadPart || !signaturePart) return null;

    const signingInput = `${headerPart}.${payloadPart}`;
    const expectedSig = this.computeSignature(signingInput);
    if (!safeEqualStrings(signaturePart, expectedSig)) return null;

    const header = this.parseJson<{ alg?: string; typ?: string }>(headerPart);
    if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const payload = this.parseJson<JwtPayload>(payloadPart);
    if (!this.isValidPayload(payload, nowSeconds)) return null;
    return payload;
  }

  private computeSignature(signingInput: string): string {
    return createHmac('sha256', this.secret).update(signingInput).digest('base64url');
  }

  private parseJson<T>(segment: string): T | null {
    try {
      return JSON.parse(base64UrlDecode(segment).toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  private isValidPayload(payload: JwtPayload | null, nowSeconds: number): payload is JwtPayload {
    if (!payload) return false;
    if (typeof payload.sub !== 'string' || !payload.sub) return false;
    if (typeof payload.jti !== 'string' || !payload.jti) return false;
    if (typeof payload.username !== 'string' || !payload.username) return false;
    if (payload.role !== 'admin' && payload.role !== 'viewer') return false;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return false;
    if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 60) return false;
    return true;
  }
}
