import type { JwtPayload, SessionRecord, StoredUser } from './types.js';

export interface UserRepository {
  findById(id: string): StoredUser | undefined;
  findByUsername(username: string): StoredUser | undefined;
  list(): StoredUser[];
  save(user: StoredUser): void;
  delete(id: string): boolean;
  count(): number;
}

export interface SessionRepository {
  findById(id: string): SessionRecord | undefined;
  listActive(now: number): SessionRecord[];
  listActiveByUser(userId: string, now: number): SessionRecord[];
  save(session: SessionRecord): void;
  revoke(id: string, now: number): boolean;
  revokeAllForUser(userId: string, now: number): number;
  pruneExpired(now: number): number;
}

export interface PasswordHasher {
  hash(password: string): { hash: string; salt: string };
  verify(password: string, hash: string, salt: string): boolean;
}

export interface TokenService {
  sign(payload: JwtPayload): string;
  verify(token: string, nowSeconds: number): JwtPayload | null;
}

export interface LoginRateLimiter {
  isBlocked(key: string, now: number): boolean;
  recordFailure(key: string, now: number): void;
  reset(key: string): void;
}
