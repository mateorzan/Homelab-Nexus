import { randomUUID } from 'node:crypto';
import type {
  LoginRateLimiter,
  PasswordHasher,
  SessionRepository,
  TokenService,
  UserRepository,
} from './interfaces.js';
import {
  AuthError,
  type AuthContext,
  type CreateUserInput,
  type LoginResult,
  type PublicSession,
  type PublicUser,
  type RequestMeta,
  type SessionRecord,
  type StoredUser,
  type UpdateUserInput,
} from './types.js';

const MIN_USERNAME_LENGTH = 3;
const MAX_USERNAME_LENGTH = 32;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const MIN_PASSWORD_LENGTH = 8;

export interface AuthServiceDeps {
  users: UserRepository;
  sessions: SessionRepository;
  hasher: PasswordHasher;
  tokens: TokenService;
  rateLimiter: LoginRateLimiter;
  sessionTtlSeconds: number;
  now?: () => number;
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly sessions: SessionRepository;
  private readonly hasher: PasswordHasher;
  private readonly tokens: TokenService;
  private readonly rateLimiter: LoginRateLimiter;
  private readonly sessionTtlSeconds: number;
  private readonly now: () => number;

  constructor(deps: AuthServiceDeps) {
    this.users = deps.users;
    this.sessions = deps.sessions;
    this.hasher = deps.hasher;
    this.tokens = deps.tokens;
    this.rateLimiter = deps.rateLimiter;
    this.sessionTtlSeconds = deps.sessionTtlSeconds;
    this.now = deps.now ?? (() => Date.now());
  }

  /** Orchestrator: creates the initial admin user if the store is empty. */
  bootstrapAdmin(username?: string, password?: string): boolean {
    if (this.users.count() > 0) return false;
    if (!username || !password) return false;
    this.createUserRecord({ username, password, role: 'admin' });
    return true;
  }

  /** Orchestrator: validates rate limit, credentials, creates session and signs JWT. */
  login(username: string, password: string, meta: RequestMeta): LoginResult {
    const nowMs = this.now();
    const rateKey = this.rateLimitKey(meta.ip, username);
    this.assertNotRateLimited(rateKey, nowMs);

    const user = this.authenticateUser(username, password, rateKey, nowMs);
    this.rateLimiter.reset(rateKey);
    this.sessions.pruneExpired(nowMs);

    const session = this.createSession(user, meta, nowMs);
    const token = this.signSessionToken(user, session, nowMs);

    return {
      token,
      user: this.toPublicUser(user),
      session: this.toPublicSession(session, session.id),
      expiresAt: session.expiresAt,
    };
  }

  logout(sessionId: string): void {
    this.sessions.revoke(sessionId, this.now());
  }

  /** Orchestrator: verifies JWT signature/expiry, active session, and enabled user. */
  authenticateToken(token: string | undefined): AuthContext | null {
    if (!token) return null;
    const nowMs = this.now();
    const payload = this.tokens.verify(token, Math.floor(nowMs / 1000));
    if (!payload) return null;

    const session = this.sessions.findById(payload.jti);
    if (!this.isActiveSession(session, nowMs)) return null;

    const user = this.users.findById(payload.sub);
    if (!user || !user.enabled) return null;

    return { user: this.toPublicUser(user), session };
  }

  listSessions(actor: AuthContext): PublicSession[] {
    const nowMs = this.now();
    const records = actor.user.role === 'admin'
      ? this.sessions.listActive(nowMs)
      : this.sessions.listActiveByUser(actor.user.id, nowMs);
    return records.map((s) => this.toPublicSession(s, actor.session.id));
  }

  revokeSession(actor: AuthContext, sessionId: string): void {
    const target = this.sessions.findById(sessionId);
    if (!target || target.revokedAt) {
      throw new AuthError(404, 'SESSION_NOT_FOUND', 'Sesión no encontrada');
    }
    if (actor.user.role !== 'admin' && target.userId !== actor.user.id) {
      throw new AuthError(403, 'FORBIDDEN', 'No puedes revocar sesiones de otro usuario');
    }
    this.sessions.revoke(sessionId, this.now());
  }

  listUsers(actor: AuthContext): PublicUser[] {
    this.assertAdmin(actor);
    return this.users.list().map((u) => this.toPublicUser(u));
  }

  createUser(actor: AuthContext, input: CreateUserInput): PublicUser {
    this.assertAdmin(actor);
    return this.toPublicUser(this.createUserRecord(input));
  }

  /** Orchestrator: validates permissions, last-admin invariant, updates fields and revokes sessions if needed. */
  updateUser(actor: AuthContext, userId: string, input: UpdateUserInput): PublicUser {
    this.assertAdmin(actor);
    const existing = this.users.findById(userId);
    if (!existing) {
      throw new AuthError(404, 'USER_NOT_FOUND', 'Usuario no encontrado');
    }

    const updated = this.applyUserUpdates(existing, input);
    if (this.wouldRemoveLastActiveAdmin(existing, updated)) {
      throw new AuthError(400, 'LAST_ADMIN', 'No puedes desactivar o degradar al último administrador activo');
    }

    this.users.save(updated);
    if (!updated.enabled || input.password) {
      this.sessions.revokeAllForUser(updated.id, this.now());
    }
    return this.toPublicUser(updated);
  }

  deleteUser(actor: AuthContext, userId: string): void {
    this.assertAdmin(actor);
    if (actor.user.id === userId) {
      throw new AuthError(400, 'SELF_DELETE', 'No puedes eliminar tu propio usuario');
    }
    const existing = this.users.findById(userId);
    if (!existing) {
      throw new AuthError(404, 'USER_NOT_FOUND', 'Usuario no encontrado');
    }
    if (existing.role === 'admin' && existing.enabled && this.countActiveAdmins() <= 1) {
      throw new AuthError(400, 'LAST_ADMIN', 'No puedes eliminar al último administrador activo');
    }
    this.sessions.revokeAllForUser(userId, this.now());
    this.users.delete(userId);
  }

  // --- Helpers ---

  private rateLimitKey(ip: string, username: string): string {
    return `${ip || 'unknown'}:${(username || '').trim().toLowerCase()}`;
  }

  private assertNotRateLimited(key: string, nowMs: number): void {
    if (!this.rateLimiter.isBlocked(key, nowMs)) return;
    throw new AuthError(429, 'RATE_LIMITED', 'Demasiados intentos de inicio de sesión. Intenta más tarde.');
  }

  private authenticateUser(
    username: string,
    password: string,
    rateKey: string,
    nowMs: number,
  ): StoredUser {
    const cleanUser = (username ?? '').trim();
    if (!cleanUser || !password) {
      this.rateLimiter.recordFailure(rateKey, nowMs);
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos');
    }

    const user = this.users.findByUsername(cleanUser);
    if (!user || !user.enabled) {
      this.rateLimiter.recordFailure(rateKey, nowMs);
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos');
    }

    const valid = this.hasher.verify(password, user.passwordHash, user.passwordSalt);
    if (!valid) {
      this.rateLimiter.recordFailure(rateKey, nowMs);
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos');
    }
    return user;
  }

  private createSession(user: StoredUser, meta: RequestMeta, nowMs: number): SessionRecord {
    const session: SessionRecord = {
      id: randomUUID(),
      userId: user.id,
      username: user.username,
      role: user.role,
      ip: meta.ip || 'unknown',
      userAgent: (meta.userAgent || '').slice(0, 200),
      createdAt: nowMs,
      expiresAt: nowMs + this.sessionTtlSeconds * 1000,
    };
    this.sessions.save(session);
    return session;
  }

  private signSessionToken(user: StoredUser, session: SessionRecord, nowMs: number): string {
    const iat = Math.floor(nowMs / 1000);
    return this.tokens.sign({
      sub: user.id,
      jti: session.id,
      username: user.username,
      role: user.role,
      iat,
      exp: iat + this.sessionTtlSeconds,
    });
  }

  private createUserRecord(input: CreateUserInput): StoredUser {
    const username = input.username.trim();
    this.assertValidUsername(username);
    this.assertValidPassword(input.password);
    if (this.users.findByUsername(username)) {
      throw new AuthError(409, 'USER_EXISTS', 'El nombre de usuario ya existe');
    }
    const { hash, salt } = this.hasher.hash(input.password);
    const nowMs = this.now();
    const user: StoredUser = {
      id: randomUUID(),
      username,
      role: input.role,
      enabled: true,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    this.users.save(user);
    return user;
  }

  private applyUserUpdates(existing: StoredUser, input: UpdateUserInput): StoredUser {
    const next: StoredUser = { ...existing, updatedAt: this.now() };
    if (input.role !== undefined) next.role = input.role;
    if (input.enabled !== undefined) next.enabled = input.enabled;
    if (input.password !== undefined) {
      this.assertValidPassword(input.password);
      const { hash, salt } = this.hasher.hash(input.password);
      next.passwordHash = hash;
      next.passwordSalt = salt;
    }
    return next;
  }

  private assertValidUsername(username: string): void {
    if (
      username.length < MIN_USERNAME_LENGTH
      || username.length > MAX_USERNAME_LENGTH
      || !USERNAME_PATTERN.test(username)
    ) {
      throw new AuthError(
        400,
        'INVALID_USERNAME',
        `El usuario debe tener entre ${MIN_USERNAME_LENGTH} y ${MAX_USERNAME_LENGTH} caracteres (letras, números, . _ -)`,
      );
    }
  }

  private assertValidPassword(password: string): void {
    if (!password || password.length < MIN_PASSWORD_LENGTH) {
      throw new AuthError(
        400,
        'WEAK_PASSWORD',
        `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`,
      );
    }
  }

  private assertAdmin(actor: AuthContext): void {
    if (actor.user.role === 'admin') return;
    throw new AuthError(403, 'FORBIDDEN', 'Se requieren permisos de administrador');
  }

  private isActiveSession(session: SessionRecord | undefined, nowMs: number): session is SessionRecord {
    return Boolean(session && !session.revokedAt && session.expiresAt > nowMs);
  }

  private countActiveAdmins(): number {
    return this.users.list().filter((u) => u.role === 'admin' && u.enabled).length;
  }

  private wouldRemoveLastActiveAdmin(before: StoredUser, after: StoredUser): boolean {
    const wasActiveAdmin = before.role === 'admin' && before.enabled;
    const isStillActiveAdmin = after.role === 'admin' && after.enabled;
    if (!wasActiveAdmin || isStillActiveAdmin) return false;
    return this.countActiveAdmins() <= 1;
  }

  private toPublicUser(user: StoredUser): PublicUser {
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      enabled: user.enabled,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  private toPublicSession(session: SessionRecord, currentSessionId: string): PublicSession {
    return {
      id: session.id,
      userId: session.userId,
      username: session.username,
      role: session.role,
      ip: session.ip,
      userAgent: session.userAgent,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      current: session.id === currentSessionId,
    };
  }
}
