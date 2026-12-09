import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loginSchema, registerSchema, type PublicAccount } from '@myzap/contracts';
import { ZodError } from 'zod';
import { AuthService,tokenHash } from './auth.js';
import { DomainError, type Account } from './domain.js';
import { ROOT, type Config } from './config.js';
import { isReady, type Connection } from './persistence/database.js';
import { persistence } from './persistence/repositories.js';
import { registerIntegration, sendIntegrationError } from './integration/routes.js';
import { IntegrationError, type Gateway } from './integration/model.js';
import type { ReceiptGateway } from './pwa/receipts.js';
import type {TextGateway} from './outbound/gateway.js';

export function buildApp(config: Config, connection: Connection, options: {
  clock?: () => Date; logger?: boolean; logStream?: { write(message: string): void }; serveStatic?: boolean;
  gateway?:Gateway; autoWorker?:boolean;receiptGateway?:ReceiptGateway;textGateway?:TextGateway;
} = {}) {
  const clock = options.clock ?? (() => new Date());
  const loggerOptions = { redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-api-key"]', 'res.headers["set-cookie"]', 'password', 'token'] };
  const app = Fastify({ bodyLimit: 16384, trustProxy: false, logController: new LogController({ disableRequestLogging: true }),
    logger: options.logger === false ? false : { ...loggerOptions, ...(options.logStream ? { stream: options.logStream } : {}) } });
  const store = persistence(connection.db);
  const auth = new AuthService(store, clock, config.sessionHours, config.inviteHours);
  const secure = config.environment === 'production';
  const cookieName = secure ? '__Host-myzap_session' : 'myzap_dev_session';
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  const attempts = new Map<string, { count: number; expires: number }>();
  function limited(key: string): boolean {
    const now = clock().getTime();
    for (const [k, value] of attempts) if (value.expires <= now) attempts.delete(k);
    const entry = attempts.get(key);
    if (!entry) {
      // Bound memory; refuse new buckets until old entries expire.
      if (attempts.size >= 10000) return true;
      attempts.set(key, { count: 1, expires: now + config.authRateWindowSeconds * 1000 });
      return false;
    }
    entry.count++;
    return entry.count > config.authRateLimit;
  }
  app.register(cookie);
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY');
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers.origin !== config.origin) return reply.code(403).send({ error: 'Origem não permitida.' });
      if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? '')) {
        return reply.code(415).send({ error: 'Use application/json.' });
      }
    }
  });
  app.addHook('preHandler', async (req, reply) => {
    if (req.url.startsWith('/api/') && !await isReady(connection)) return reply.code(503).send({ error: 'Banco indisponível ou migrations pendentes.' });
  });
  app.addHook('onResponse', async (req, reply) => {
    app.log.info({ method: req.method, route: req.routeOptions.url ?? 'unmatched', statusCode: reply.statusCode }, 'request completed');
  });
  app.setErrorHandler((error, req, reply) => {
    if(error instanceof IntegrationError)return sendIntegrationError(error,reply);
    if (error instanceof ZodError) return reply.code(400).send({ error: 'Dados inválidos.',...(req.routeOptions.url?.startsWith('/api/accounts/')?{code:'INVALID_REQUEST'}:{}) });
    if (error instanceof DomainError) {
      return reply.code(error.code === 'INVALID_CREDENTIALS' ? 401 : 400).send({
        error: error.code === 'INVALID_CREDENTIALS' ? 'Email ou senha inválidos.' : 'Convite inválido ou indisponível.',
      });
    }
    const errorStatus = (error as { statusCode?: number } | null)?.statusCode;
    const status = typeof errorStatus === 'number' && errorStatus >= 400 && errorStatus < 500 ? errorStatus : 500;
    app.log.error({ statusCode: status }, 'request failed');
    return reply.code(status).send({ error: status === 500 ? 'Erro interno.' : 'Requisição inválida.' });
  });
  async function requireUser(req: FastifyRequest, reply: FastifyReply) {
    const user = await auth.identify(req.cookies[cookieName]);
    if (!user) reply.code(401).send({ error: 'Autenticação necessária.' });
    return user;
  }
  const publicAccount = (a: Account): PublicAccount => ({ id: a.id, providerId: a.providerId, createdAt: a.createdAt });
  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async (_req, reply) => {
    const ready = await isReady(connection);
    return reply.code(ready ? 200 : 503).send({ status: ready ? 'ok' : 'unavailable' });
  });
  app.post('/api/auth/register', async (req, reply) => {
    if (limited('register:' + req.ip)) return reply.code(429).send({ error: 'Muitas tentativas. Aguarde.' });
    const data = registerSchema.parse(req.body);
    await auth.register(data.token, data.password);
    return reply.code(201).send({ status: 'created' });
  });
  app.post('/api/auth/login', async (req, reply) => {
    if (limited('login-ip:' + req.ip)) return reply.code(429).send({ error: 'Muitas tentativas. Aguarde.' });
    const data = loginSchema.parse(req.body);
    const key = createHash('sha256').update(data.email).digest('hex');
    if (limited('login-user:' + key)) return reply.code(429).send({ error: 'Muitas tentativas. Aguarde.' });
    const result = await auth.login(data.email, data.password);
    reply.setCookie(cookieName, result.secret, { ...cookieOptions, maxAge: config.sessionHours * 3600 });
    return { user: result.user };
  });
  app.post('/api/auth/logout', async (req, reply) => {
    await auth.logout(req.cookies[cookieName]);
    if(req.cookies[cookieName])await integration.outbound.store.cancelSession(tokenHash(req.cookies[cookieName]),clock().toISOString());
    return reply.clearCookie(cookieName, cookieOptions).code(204).send();
  });
  app.get('/api/auth/me', async (req, reply) => {
    const user = await requireUser(req, reply); if (!user) return;
    return { user };
  });
  app.get('/api/accounts', async (req, reply) => {
    const user = await requireUser(req, reply); if (!user) return;
    return { accounts: (await store.repositories.accounts.listByOwner(user.id)).map(publicAccount) };
  });
  app.get<{ Params: { id: string } }>('/api/accounts/:id', async (req, reply) => {
    const user = await requireUser(req, reply); if (!user) return;
    const account = await store.repositories.accounts.findByOwner(user.id, req.params.id);
    if (!account) return reply.code(404).send({ error: 'Conta não encontrada.' });
    return { account: publicAccount(account) };
  });
  const webRoot = resolve(ROOT, 'apps/web/dist');
  if (options.serveStatic !== false && existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot, index: 'index.html' });
  }
  app.setNotFoundHandler((req, reply) => {
    if (options.serveStatic !== false && existsSync(webRoot) && req.method === 'GET' &&
        !req.url.startsWith('/api') && !req.url.startsWith('/health') && req.headers.accept?.includes('text/html')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'Não encontrado.' });
  });
  const integration=registerIntegration(app,config,connection,req=>auth.identify(req.cookies[cookieName]),{clock,gateway:options.gateway,autoWorker:options.autoWorker,receiptGateway:options.receiptGateway,textGateway:options.textGateway,sessionHash:req=>tokenHash(req.cookies[cookieName]??'')});
  return { app, auth, store, integration };
}
