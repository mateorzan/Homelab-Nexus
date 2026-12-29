export type UserRole = 'admin' | 'viewer';

export interface StoredUser {
  id: string;
  username: string;
  role: UserRole;
  enabled: boolean;
  passwordHash: string;
  passwordSalt: string;
  createdAt: number;
  updatedAt: number;
}

export interface PublicUser {
  id: string;
  username: string;
  role: UserRole;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SessionRecord {
  id: string;
  userId: string;
  username: string;
  role: UserRole;
  ip: string;
  userAgent: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
}

export interface PublicSession {
  id: string;
  userId: string;
  username: string;
  role: UserRole;
  ip: string;
  userAgent: string;
  createdAt: number;
  expiresAt: number;
  current: boolean;
}

export interface JwtPayload {
  sub: string;
  jti: string;
  username: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface AuthConfig {
  enabled: boolean;
  jwtSecret?: string;
  adminUser?: string;
  adminPassword?: string;
  sessionTtlSeconds: number;
  cookieSecure: boolean;
  cookieName: string;
  storePath: string;
  rateLimitMaxAttempts: number;
  rateLimitWindowMs: number;
}

export interface AuthContext {
  user: PublicUser;
  session: SessionRecord;
}

export interface RequestMeta {
  ip: string;
  userAgent: string;
}

export interface CreateUserInput {
  username: string;
  password: string;
  role: UserRole;
}

export interface UpdateUserInput {
  role?: UserRole;
  enabled?: boolean;
  password?: string;
}

export interface LoginResult {
  token: string;
  user: PublicUser;
  session: PublicSession;
  expiresAt: number;
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}
