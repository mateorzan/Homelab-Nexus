import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './auth-service.js';
import type { AuthenticatedRequest } from './auth-controller.js';

const PUBLIC_EXACT_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/login.html',
  '/login.js',
  '/login.css',
  '/favicon.svg',
  '/favicon-32.png',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/logo.svg',
]);

const PUBLIC_PREFIXES = ['/fonts/'];

export function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawVal = pair.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return undefined;
}

function stripQuery(url: string): string {
  const qIndex = url.indexOf('?');
  return qIndex === -1 ? url : url.slice(0, qIndex);
}

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function createAuthMiddleware(service: AuthService, cookieName: string) {
  return async function authMiddleware(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (request.method === 'OPTIONS') return;

    const pathname = stripQuery(request.url);
    if (isPublicPath(pathname)) return;

    const token = parseCookie(request.headers.cookie, cookieName);
    const context = service.authenticateToken(token);
    if (context) {
      (request as AuthenticatedRequest).authContext = context;
      return;
    }

    if (pathname.startsWith('/api/')) {
      reply.code(401).send({ error: 'No autenticado', code: 'UNAUTHORIZED' });
      return;
    }

    reply.redirect('/login.html');
  };
}
