import path from 'node:path';
import { resolveOptional } from '../config.js';
import type { AuthConfig } from './types.js';

const DEFAULT_COOKIE_NAME = 'hn_session';
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const DEFAULT_RATE_LIMIT_MAX = 10;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const MIN_JWT_SECRET_LENGTH = 32;

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

export async function loadAuthConfig(dataDir: string): Promise<AuthConfig> {
  const enabledRaw = await resolveOptional('auth_enabled', 'AUTH_ENABLED');
  const enabled = parseBoolean(enabledRaw, false);
  const jwtSecret = await resolveOptional('auth_jwt_secret', 'AUTH_JWT_SECRET');
  const adminUser = await resolveOptional('auth_admin_user', 'AUTH_ADMIN_USER');
  const adminPassword = await resolveOptional('auth_admin_password', 'AUTH_ADMIN_PASSWORD');
  const cookieSecureRaw = await resolveOptional('auth_cookie_secure', 'AUTH_COOKIE_SECURE');
  const defaultSecure = process.env.NODE_ENV === 'production';

  return {
    enabled,
    jwtSecret,
    adminUser,
    adminPassword,
    sessionTtlSeconds: parsePositiveInt(process.env.AUTH_SESSION_TTL_SECONDS, DEFAULT_TTL_SECONDS),
    cookieSecure: parseBoolean(cookieSecureRaw, defaultSecure),
    cookieName: DEFAULT_COOKIE_NAME,
    storePath: path.join(dataDir, 'auth.json'),
    rateLimitMaxAttempts: parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_MAX),
    rateLimitWindowMs: parsePositiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, DEFAULT_RATE_LIMIT_WINDOW_MS),
  };
}

/** Guard clause validator for enabled auth configuration. */
export function validateAuthConfig(config: AuthConfig): void {
  if (!config.enabled) return;
  if (!config.jwtSecret || config.jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `AUTH_ENABLED=true requires AUTH_JWT_SECRET with at least ${MIN_JWT_SECRET_LENGTH} characters.`,
    );
  }
}
