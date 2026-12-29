import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { Aggregator } from '../src/aggregator.js';
import type { AuthConfig } from '../src/auth/types.js';

function makeAuthConfig(tmpDir: string, overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    enabled: true,
    jwtSecret: 'test-jwt-secret-that-is-at-least-32-bytes-long',
    adminUser: 'admin',
    adminPassword: 'AdminPassword123!',
    sessionTtlSeconds: 3600,
    cookieSecure: true,
    cookieName: 'hn_session',
    storePath: path.join(tmpDir, 'auth.json'),
    rateLimitMaxAttempts: 5,
    rateLimitWindowMs: 60_000,
    ...overrides,
  };
}

function extractCookiePair(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!first) return '';
  return first.split(';')[0] ?? '';
}

describe('Auth API integration', () => {
  let tmpDir: string;
  let disabledApp: FastifyInstance;
  let authApp: FastifyInstance;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-auth-test-'));

    disabledApp = await buildApp({
      aggregator: new Aggregator([], {}, 5000),
      raw: { port: 0, host: '127.0.0.1', pollIntervalMs: 5000 },
      services: [],
      authConfig: makeAuthConfig(tmpDir, { enabled: false }),
    });
    await disabledApp.ready();

    authApp = await buildApp({
      aggregator: new Aggregator([], {}, 5000),
      raw: { port: 0, host: '127.0.0.1', pollIntervalMs: 5000 },
      services: [],
      authConfig: makeAuthConfig(tmpDir),
    });
    await authApp.ready();
  });

  afterAll(async () => {
    await disabledApp.close();
    await authApp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('keeps dashboard open when AUTH_ENABLED=false', async () => {
    const summary = await disabledApp.inject({ method: 'GET', url: '/api/summary' });
    expect(summary.statusCode).toBe(200);
    const me = await disabledApp.inject({ method: 'GET', url: '/api/auth/me' });
    expect(me.statusCode).toBe(404);
  });

  it('exempts /api/health and /login.html when auth is enabled', async () => {
    const health = await authApp.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const loginPage = await authApp.inject({ method: 'GET', url: '/login.html' });
    expect(loginPage.statusCode).toBe(200);
  });

  it('protects API with 401 and redirects HTML root to /login.html', async () => {
    const apiRes = await authApp.inject({ method: 'GET', url: '/api/summary' });
    expect(apiRes.statusCode).toBe(401);
    const pageRes = await authApp.inject({ method: 'GET', url: '/' });
    expect(pageRes.statusCode).toBe(302);
    expect(pageRes.headers.location).toBe('/login.html');
  });

  it('supports login cookie (HttpOnly, SameSite=Strict, Secure), user CRUD, session revocation and logout', async () => {
    const loginRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookieHeader = String(loginRes.headers['set-cookie']);
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Strict');
    expect(setCookieHeader).toContain('Secure');
    const cookie = extractCookiePair(loginRes.headers['set-cookie']);

    const summary = await authApp.inject({
      method: 'GET',
      url: '/api/summary',
      headers: { cookie },
    });
    expect(summary.statusCode).toBe(200);

    const createUser = await authApp.inject({
      method: 'POST',
      url: '/api/auth/users',
      headers: { cookie },
      payload: { username: 'viewer1', password: 'ViewerPassword1!', role: 'viewer' },
    });
    expect(createUser.statusCode).toBe(201);
    const viewerId = createUser.json().user.id;

    const viewerLogin = await authApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'viewer1', password: 'ViewerPassword1!' },
    });
    const viewerCookie = extractCookiePair(viewerLogin.headers['set-cookie']);
    const viewerListUsers = await authApp.inject({
      method: 'GET',
      url: '/api/auth/users',
      headers: { cookie: viewerCookie },
    });
    expect(viewerListUsers.statusCode).toBe(403);

    const delUser = await authApp.inject({
      method: 'DELETE',
      url: `/api/auth/users/${viewerId}`,
      headers: { cookie },
    });
    expect(delUser.statusCode).toBe(200);

    const logoutRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await authApp.inject({
      method: 'GET',
      url: '/api/summary',
      headers: { cookie },
    });
    expect(afterLogout.statusCode).toBe(401);
  });
});
