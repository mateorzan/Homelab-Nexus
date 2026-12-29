import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './auth-service.js';
import {
  AuthError,
  type AuthConfig,
  type AuthContext,
  type CreateUserInput,
  type UpdateUserInput,
} from './types.js';

export type AuthenticatedRequest = FastifyRequest & { authContext?: AuthContext };

export class AuthController {
  constructor(
    private readonly service: AuthService,
    private readonly config: AuthConfig,
  ) {}

  login = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = request.body as { username?: string; password?: string };
    try {
      const result = this.service.login(body.username ?? '', body.password ?? '', {
        ip: request.ip,
        userAgent: String(request.headers['user-agent'] ?? ''),
      });
      reply.header('set-cookie', this.buildSessionCookie(result.token, this.config.sessionTtlSeconds));
      return { user: result.user, session: result.session, expiresAt: result.expiresAt };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  logout = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    this.service.logout(ctx.session.id);
    reply.header('set-cookie', this.buildSessionCookie('', 0));
    return { ok: true };
  };

  me = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    return {
      user: ctx.user,
      sessionId: ctx.session.id,
      expiresAt: ctx.session.expiresAt,
    };
  };

  listSessions = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    return { sessions: this.service.listSessions(ctx) };
  };

  revokeSession = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    const { id } = request.params as { id: string };
    try {
      this.service.revokeSession(ctx, id);
      if (id === ctx.session.id) {
        reply.header('set-cookie', this.buildSessionCookie('', 0));
      }
      return { ok: true };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  listUsers = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    try {
      return { users: this.service.listUsers(ctx) };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  createUser = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    const body = request.body as CreateUserInput;
    try {
      const user = this.service.createUser(ctx, body);
      reply.code(201);
      return { user };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  updateUser = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    const { id } = request.params as { id: string };
    const body = request.body as UpdateUserInput;
    try {
      return { user: this.service.updateUser(ctx, id, body) };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  deleteUser = async (request: AuthenticatedRequest, reply: FastifyReply) => {
    const ctx = this.requireContext(request, reply);
    if (!ctx) return;
    const { id } = request.params as { id: string };
    try {
      this.service.deleteUser(ctx, id);
      return { ok: true };
    } catch (err) {
      return this.handleError(err, reply);
    }
  };

  private requireContext(request: AuthenticatedRequest, reply: FastifyReply): AuthContext | null {
    if (request.authContext) return request.authContext;
    reply.code(401).send({ error: 'No autenticado', code: 'UNAUTHORIZED' });
    return null;
  }

  private buildSessionCookie(value: string, maxAgeSeconds: number): string {
    const parts = [
      `${this.config.cookieName}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${Math.max(0, maxAgeSeconds)}`,
    ];
    if (this.config.cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }

  private handleError(err: unknown, reply: FastifyReply) {
    if (err instanceof AuthError) {
      reply.code(err.statusCode);
      return { error: err.message, code: err.code };
    }
    throw err;
  }
}
