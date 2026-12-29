import type { FastifyInstance } from 'fastify';
import { validateAuthConfig } from './config.js';
import { Hs256TokenService, ScryptPasswordHasher } from './crypto.js';
import { JsonAuthStore, JsonSessionRepository, JsonUserRepository } from './store.js';
import { MemoryLoginRateLimiter } from './rate-limiter.js';
import { AuthService } from './auth-service.js';
import { AuthController } from './auth-controller.js';
import { createAuthMiddleware } from './auth-middleware.js';
import type { AuthConfig } from './types.js';

const LOGIN_BODY_SCHEMA = {
  type: 'object',
  properties: {
    username: { type: 'string', minLength: 1, maxLength: 64 },
    password: { type: 'string', minLength: 1, maxLength: 256 },
  },
  required: ['username', 'password'],
  additionalProperties: false,
} as const;

const ID_PARAM_SCHEMA = {
  type: 'object',
  properties: { id: { type: 'string', minLength: 1, maxLength: 128 } },
  required: ['id'],
  additionalProperties: false,
} as const;

const CREATE_USER_BODY_SCHEMA = {
  type: 'object',
  properties: {
    username: { type: 'string', minLength: 3, maxLength: 32 },
    password: { type: 'string', minLength: 8, maxLength: 256 },
    role: { type: 'string', enum: ['admin', 'viewer'] },
  },
  required: ['username', 'password', 'role'],
  additionalProperties: false,
} as const;

const UPDATE_USER_BODY_SCHEMA = {
  type: 'object',
  properties: {
    role: { type: 'string', enum: ['admin', 'viewer'] },
    enabled: { type: 'boolean' },
    password: { type: 'string', minLength: 8, maxLength: 256 },
  },
  additionalProperties: false,
} as const;

/** Orchestrator: wires auth dependencies, bootstrap admin, middleware and routes. */
export function registerAuth(app: FastifyInstance, config: AuthConfig): AuthService | null {
  if (!config.enabled) return null;
  validateAuthConfig(config);

  const store = new JsonAuthStore(config.storePath);
  const service = new AuthService({
    users: new JsonUserRepository(store),
    sessions: new JsonSessionRepository(store),
    hasher: new ScryptPasswordHasher(),
    tokens: new Hs256TokenService(config.jwtSecret!),
    rateLimiter: new MemoryLoginRateLimiter(
      config.rateLimitMaxAttempts,
      config.rateLimitWindowMs,
    ),
    sessionTtlSeconds: config.sessionTtlSeconds,
  });

  const bootstrapped = service.bootstrapAdmin(config.adminUser, config.adminPassword);
  if (bootstrapped) {
    // eslint-disable-next-line no-console
    console.info(`[auth] Initial admin user '${config.adminUser}' created.`);
  } else if (store.countUsers() === 0) {
    // eslint-disable-next-line no-console
    console.warn(
      '[auth] AUTH_ENABLED=true but no users exist yet. Set AUTH_ADMIN_USER and AUTH_ADMIN_PASSWORD to bootstrap an admin.',
    );
  }

  const controller = new AuthController(service, config);
  app.addHook('onRequest', createAuthMiddleware(service, config.cookieName));

  app.post('/api/auth/login', { schema: { body: LOGIN_BODY_SCHEMA } }, controller.login);
  app.post('/api/auth/logout', controller.logout);
  app.get('/api/auth/me', controller.me);
  app.get('/api/auth/sessions', controller.listSessions);
  app.delete('/api/auth/sessions/:id', { schema: { params: ID_PARAM_SCHEMA } }, controller.revokeSession);
  app.get('/api/auth/users', controller.listUsers);
  app.post('/api/auth/users', { schema: { body: CREATE_USER_BODY_SCHEMA } }, controller.createUser);
  app.patch('/api/auth/users/:id', { schema: { params: ID_PARAM_SCHEMA, body: UPDATE_USER_BODY_SCHEMA } }, controller.updateUser);
  app.delete('/api/auth/users/:id', { schema: { params: ID_PARAM_SCHEMA } }, controller.deleteUser);

  return service;
}
