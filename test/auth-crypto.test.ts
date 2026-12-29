import { describe, it, expect } from 'vitest';
import { Hs256TokenService, ScryptPasswordHasher } from '../src/auth/crypto.js';
import { MemoryLoginRateLimiter } from '../src/auth/rate-limiter.js';
import { validateAuthConfig } from '../src/auth/config.js';
import type { AuthConfig, JwtPayload } from '../src/auth/types.js';

const SECRET = 'a'.repeat(40);

describe('ScryptPasswordHasher', () => {
  const hasher = new ScryptPasswordHasher();

  it('hashes and verifies matching passwords', () => {
    const { hash, salt } = hasher.hash('SuperSecret123!');
    expect(hash).toBeTruthy();
    expect(salt).toBeTruthy();
    expect(hasher.verify('SuperSecret123!', hash, salt)).toBe(true);
    expect(hasher.verify('WrongPassword', hash, salt)).toBe(false);
  });

  it('generates unique salts for the same password', () => {
    const first = hasher.hash('SamePassword1!');
    const second = hasher.hash('SamePassword1!');
    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);
  });

  it('rejects empty inputs cleanly', () => {
    expect(hasher.verify('', 'abc', 'def')).toBe(false);
    expect(hasher.verify('pass', '', 'def')).toBe(false);
    expect(hasher.verify('pass', 'abc', '')).toBe(false);
  });
});

describe('Hs256TokenService', () => {
  const service = new Hs256TokenService(SECRET);
  const now = 1_700_000_000;
  const payload: JwtPayload = {
    sub: 'user-1',
    jti: 'sess-1',
    username: 'admin',
    role: 'admin',
    iat: now,
    exp: now + 3600,
  };

  it('signs and verifies a valid token', () => {
    const token = service.sign(payload);
    expect(service.verify(token, now + 10)).toEqual(payload);
  });

  it('rejects expired tokens', () => {
    const token = service.sign(payload);
    expect(service.verify(token, now + 3600)).toBeNull();
  });

  it('rejects tampered tokens and wrong secrets', () => {
    const token = service.sign(payload);
    const other = new Hs256TokenService('b'.repeat(40));
    expect(other.verify(token, now + 10)).toBeNull();
    expect(service.verify(`${token}x`, now + 10)).toBeNull();
    expect(service.verify('not.a.valid.jwt', now + 10)).toBeNull();
  });
});

describe('MemoryLoginRateLimiter', () => {
  it('blocks after max attempts and resets after window', () => {
    const limiter = new MemoryLoginRateLimiter(3, 10_000);
    expect(limiter.isBlocked('1.1.1.1:admin', 1000)).toBe(false);
    limiter.recordFailure('1.1.1.1:admin', 1000);
    limiter.recordFailure('1.1.1.1:admin', 2000);
    expect(limiter.isBlocked('1.1.1.1:admin', 2500)).toBe(false);
    limiter.recordFailure('1.1.1.1:admin', 3000);
    expect(limiter.isBlocked('1.1.1.1:admin', 3500)).toBe(true);
    expect(limiter.isBlocked('1.1.1.1:admin', 11_001)).toBe(false);
  });

  it('resets manually on successful login', () => {
    const limiter = new MemoryLoginRateLimiter(2, 10_000);
    limiter.recordFailure('ip:u', 100);
    limiter.recordFailure('ip:u', 200);
    expect(limiter.isBlocked('ip:u', 300)).toBe(true);
    limiter.reset('ip:u');
    expect(limiter.isBlocked('ip:u', 300)).toBe(false);
  });
});

describe('validateAuthConfig', () => {
  const base: AuthConfig = {
    enabled: false,
    sessionTtlSeconds: 3600,
    cookieSecure: true,
    cookieName: 'hn_session',
    storePath: '/tmp/auth.json',
    rateLimitMaxAttempts: 5,
    rateLimitWindowMs: 60_000,
  };

  it('does not throw when disabled without secret', () => {
    expect(() => validateAuthConfig(base)).not.toThrow();
  });

  it('throws when enabled with missing or short secret', () => {
    expect(() => validateAuthConfig({ ...base, enabled: true })).toThrow();
    expect(() => validateAuthConfig({ ...base, enabled: true, jwtSecret: 'short' })).toThrow();
    expect(() => validateAuthConfig({ ...base, enabled: true, jwtSecret: SECRET })).not.toThrow();
  });
});
