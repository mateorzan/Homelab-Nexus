import { describe, it, expect, beforeEach } from 'vitest';
import { AuthService } from '../src/auth/auth-service.js';
import { Hs256TokenService, ScryptPasswordHasher } from '../src/auth/crypto.js';
import { MemoryLoginRateLimiter } from '../src/auth/rate-limiter.js';
import type { SessionRepository, UserRepository } from '../src/auth/interfaces.js';
import type { SessionRecord, StoredUser } from '../src/auth/types.js';

class InMemoryUserRepo implements UserRepository {
  private readonly map = new Map<string, StoredUser>();
  findById(id: string) { const u = this.map.get(id); return u ? { ...u } : undefined; }
  findByUsername(name: string) {
    const target = name.trim().toLowerCase();
    for (const u of this.map.values()) if (u.username.toLowerCase() === target) return { ...u };
    return undefined;
  }
  list() { return [...this.map.values()].map((u) => ({ ...u })); }
  save(u: StoredUser) { this.map.set(u.id, { ...u }); }
  delete(id: string) { return this.map.delete(id); }
  count() { return this.map.size; }
}

class InMemorySessionRepo implements SessionRepository {
  private readonly map = new Map<string, SessionRecord>();
  findById(id: string) { const s = this.map.get(id); return s ? { ...s } : undefined; }
  listActive(now: number) { return [...this.map.values()].filter((s) => !s.revokedAt && s.expiresAt > now); }
  listActiveByUser(uid: string, now: number) { return this.listActive(now).filter((s) => s.userId === uid); }
  save(s: SessionRecord) { this.map.set(s.id, { ...s }); }
  revoke(id: string, now: number) {
    const s = this.map.get(id);
    if (!s || s.revokedAt) return false;
    s.revokedAt = now;
    return true;
  }
  revokeAllForUser(uid: string, now: number) {
    let c = 0;
    for (const s of this.map.values()) {
      if (s.userId === uid && !s.revokedAt) { s.revokedAt = now; c += 1; }
    }
    return c;
  }
  pruneExpired(now: number) {
    let c = 0;
    for (const [id, s] of this.map) {
      if (s.expiresAt <= now || s.revokedAt) { this.map.delete(id); c += 1; }
    }
    return c;
  }
}

describe('AuthService', () => {
  let service: AuthService;
  let nowMs: number;

  beforeEach(() => {
    nowMs = 1_700_000_000_000;
    service = new AuthService({
      users: new InMemoryUserRepo(),
      sessions: new InMemorySessionRepo(),
      hasher: new ScryptPasswordHasher(),
      tokens: new Hs256TokenService('s'.repeat(40)),
      rateLimiter: new MemoryLoginRateLimiter(3, 60_000),
      sessionTtlSeconds: 3600,
      now: () => nowMs,
    });
    service.bootstrapAdmin('admin', 'AdminPass123!');
  });

  it('bootstraps admin only when store is empty', () => {
    expect(service.bootstrapAdmin('other', 'OtherPass123!')).toBe(false);
  });

  it('logs in, authenticates token, and revokes on logout', () => {
    const result = service.login('admin', 'AdminPass123!', { ip: '127.0.0.1', userAgent: 'vitest' });
    const ctx = service.authenticateToken(result.token);
    expect(ctx?.user.username).toBe('admin');

    service.logout(result.session.id);
    expect(service.authenticateToken(result.token)).toBeNull();
  });

  it('rate limits repeated invalid logins', () => {
    const meta = { ip: '10.0.0.2', userAgent: 'test' };
    for (let i = 0; i < 3; i++) {
      expect(() => service.login('admin', 'wrong', meta)).toThrow(/incorrectos/);
    }
    expect(() => service.login('admin', 'AdminPass123!', meta)).toThrow(/Demasiados intentos/);
  });

  it('enforces admin role and last-admin invariants', () => {
    const adminLogin = service.login('admin', 'AdminPass123!', { ip: '127.0.0.1', userAgent: 't' });
    const adminCtx = service.authenticateToken(adminLogin.token)!;

    expect(() => service.updateUser(adminCtx, adminCtx.user.id, { enabled: false })).toThrow(/último administrador/);
    expect(() => service.deleteUser(adminCtx, adminCtx.user.id)).toThrow(/propio usuario/);

    const viewer = service.createUser(adminCtx, { username: 'alice', password: 'AlicePass1!', role: 'viewer' });
    const viewerLogin = service.login('alice', 'AlicePass1!', { ip: '127.0.0.2', userAgent: 't' });
    const viewerCtx = service.authenticateToken(viewerLogin.token)!;

    expect(() => service.listUsers(viewerCtx)).toThrow(/administrador/);
    expect(() => service.revokeSession(viewerCtx, adminCtx.session.id)).toThrow(/otro usuario/);

    // Disabling user revokes active sessions immediately
    service.updateUser(adminCtx, viewer.id, { enabled: false });
    expect(service.authenticateToken(viewerLogin.token)).toBeNull();
  });
});
