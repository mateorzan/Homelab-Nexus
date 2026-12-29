import fs from 'node:fs';
import path from 'node:path';
import type { SessionRepository, UserRepository } from './interfaces.js';
import type { SessionRecord, StoredUser } from './types.js';

interface AuthStoreData {
  version: 1;
  updatedAt: number;
  users: StoredUser[];
  sessions: SessionRecord[];
}

const MAX_SESSIONS_KEPT = 200;

export class JsonAuthStore {
  private readonly users = new Map<string, StoredUser>();
  private readonly sessions = new Map<string, SessionRecord>();

  constructor(private readonly filePath: string) {
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AuthStoreData>;
      for (const user of raw.users ?? []) {
        if (!user?.id || !user?.username) continue;
        this.users.set(user.id, user);
      }
      for (const session of raw.sessions ?? []) {
        if (!session?.id || !session?.userId) continue;
        this.sessions.set(session.id, session);
      }
    } catch {
      // Corrupt store file: start empty without crashing the server.
    }
  }

  private persist(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const data: AuthStoreData = {
      version: 1,
      updatedAt: Date.now(),
      users: [...this.users.values()],
      sessions: [...this.sessions.values()].slice(-MAX_SESSIONS_KEPT),
    };
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  findUserById(id: string): StoredUser | undefined {
    const user = this.users.get(id);
    return user ? { ...user } : undefined;
  }

  findUserByUsername(username: string): StoredUser | undefined {
    const normalized = username.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.username.toLowerCase() === normalized) return { ...user };
    }
    return undefined;
  }

  listUsers(): StoredUser[] {
    return [...this.users.values()]
      .sort((a, b) => a.username.localeCompare(b.username))
      .map((u) => ({ ...u }));
  }

  saveUser(user: StoredUser): void {
    this.users.set(user.id, { ...user });
    this.persist();
  }

  deleteUser(id: string): boolean {
    const deleted = this.users.delete(id);
    if (!deleted) return false;
    this.persist();
    return true;
  }

  countUsers(): number {
    return this.users.size;
  }

  findSessionById(id: string): SessionRecord | undefined {
    const session = this.sessions.get(id);
    return session ? { ...session } : undefined;
  }

  listActiveSessions(now: number): SessionRecord[] {
    return [...this.sessions.values()]
      .filter((s) => !s.revokedAt && s.expiresAt > now)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({ ...s }));
  }

  listActiveSessionsByUser(userId: string, now: number): SessionRecord[] {
    return this.listActiveSessions(now).filter((s) => s.userId === userId);
  }

  saveSession(session: SessionRecord): void {
    this.sessions.set(session.id, { ...session });
    this.persist();
  }

  revokeSession(id: string, now: number): boolean {
    const session = this.sessions.get(id);
    if (!session || session.revokedAt) return false;
    session.revokedAt = now;
    this.persist();
    return true;
  }

  revokeAllSessionsForUser(userId: string, now: number): number {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.userId !== userId || session.revokedAt) continue;
      session.revokedAt = now;
      count += 1;
    }
    if (count > 0) this.persist();
    return count;
  }

  pruneExpiredSessions(now: number): number {
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (session.expiresAt > now && !session.revokedAt) continue;
      this.sessions.delete(id);
      removed += 1;
    }
    if (removed > 0) this.persist();
    return removed;
  }
}

export class JsonUserRepository implements UserRepository {
  constructor(private readonly store: JsonAuthStore) {}
  findById(id: string): StoredUser | undefined { return this.store.findUserById(id); }
  findByUsername(username: string): StoredUser | undefined { return this.store.findUserByUsername(username); }
  list(): StoredUser[] { return this.store.listUsers(); }
  save(user: StoredUser): void { this.store.saveUser(user); }
  delete(id: string): boolean { return this.store.deleteUser(id); }
  count(): number { return this.store.countUsers(); }
}

export class JsonSessionRepository implements SessionRepository {
  constructor(private readonly store: JsonAuthStore) {}
  findById(id: string): SessionRecord | undefined { return this.store.findSessionById(id); }
  listActive(now: number): SessionRecord[] { return this.store.listActiveSessions(now); }
  listActiveByUser(userId: string, now: number): SessionRecord[] { return this.store.listActiveSessionsByUser(userId, now); }
  save(session: SessionRecord): void { this.store.saveSession(session); }
  revoke(id: string, now: number): boolean { return this.store.revokeSession(id, now); }
  revokeAllForUser(userId: string, now: number): number { return this.store.revokeAllSessionsForUser(userId, now); }
  pruneExpired(now: number): number { return this.store.pruneExpiredSessions(now); }
}
