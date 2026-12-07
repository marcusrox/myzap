import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { fixture } from './fixture.js';
const origin = 'http://localhost:5173';
describe('HTTP security and authorization', () => {
  it('isolates two users and clears the server session on logout', async () => {
    const f = await fixture(); const { app, auth, store } = buildApp(f.config, f.connection, { logger: false, clock: f.clock, serveStatic: false });
    try {
      async function register(email: string) {
        const token = await auth.invite(email);
        const reg = await app.inject({ method: 'POST', url: '/api/auth/register', headers: { origin }, payload: { token, password: 'test long password' } });
        expect(reg.statusCode).toBe(201);
        const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { email, password: 'test long password' } });
        expect(res.statusCode).toBe(200);
        return { cookie: res.headers['set-cookie']!.toString().split(';')[0], user: res.json().user };
      }
      const a = await register('a@example.test'); const b = await register('b@example.test');
      await store.repositories.accounts.create({ id: 'account-a', ownerUserId: a.user.id, providerId: 'local', externalSessionId: 'secret-fixture', createdAt: f.clock().toISOString() });
      const own = await app.inject({ url: '/api/accounts/account-a', headers: { cookie: a.cookie } });
      expect(own.statusCode).toBe(200); expect(own.body).not.toContain('secret-fixture'); expect(own.body).not.toContain('ownerUserId');
      const other = await app.inject({ url: '/api/accounts/account-a', headers: { cookie: b.cookie } });
      expect(other.statusCode).toBe(404);
      expect((await app.inject({ url: '/api/accounts', headers: { cookie: b.cookie } })).json()).toEqual({ accounts: [] });
      expect((await app.inject({ url: '/api/accounts' })).statusCode).toBe(401);
      const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { origin, cookie: a.cookie }, payload: {} });
      expect(logout.statusCode).toBe(204); expect(logout.headers['set-cookie']).toContain('Max-Age=0');
      expect((await app.inject({ url: '/api/auth/me', headers: { cookie: a.cookie } })).statusCode).toBe(401);
    } finally { await app.close(); await f.close(); }
  });
  it('rejects missing/hostile origins, non-JSON, invalid inputs and limits attempts', async () => {
    const f = await fixture(); const { app } = buildApp({ ...f.config, authRateLimit: 2 }, f.connection, { logger: false, clock: f.clock, serveStatic: false });
    try {
      const payload = { email: 'a@example.test', password: 'incorrect password' };
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://other.test' }, payload })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin, 'content-type': 'text/plain' }, payload: 'password' })).statusCode).toBe(415);
      for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload })).statusCode).toBe(429);
      f.advance(1);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { ...payload, password: 'short' } })).statusCode).toBe(400);
      const reg = { method: 'POST' as const, url: '/api/auth/register', headers: { origin }, payload: { token: 'x'.repeat(43), password: 'a valid test password' } };
      await app.inject(reg); await app.inject(reg);
      expect((await app.inject(reg)).statusCode).toBe(429);
    } finally { await app.close(); await f.close(); }
  });
  it('returns readiness 503 before migration, without mutating the schema', async () => {
    const f = await fixture(false); const { app } = buildApp(f.config, f.connection, { logger: false, serveStatic: false });
    try {
      expect((await app.inject('/health/live')).statusCode).toBe(200);
      expect((await app.inject('/health/ready')).statusCode).toBe(503);
      expect((await app.inject('/api/accounts')).statusCode).toBe(503);
      expect(f.connection.native.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([]);
    } finally { await app.close(); await f.close(); }
  });
  it('does not expose secrets in logs/errors and uses production cookie attributes', async () => {
    const f = await fixture(); let logs = '';
    const config = { ...f.config, environment: 'production' as const, origin: 'https://myzap.example' };
    const { app, auth } = buildApp(config, f.connection, { logStream: { write: message => { logs += message; } }, clock: f.clock, serveStatic: false });
    try {
      const secret = await auth.invite('a@example.test'); await auth.register(secret, 'sensitive password 123');
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: config.origin, 'x-api-key': 'fake-waha-secret' }, payload: { email: 'a@example.test', password: 'sensitive password 123' } });
      const setCookie = login.headers['set-cookie']!.toString(); const cookie = setCookie.split(';')[0];
      expect(setCookie).toContain('__Host-myzap_session='); expect(setCookie).toContain('Secure'); expect(setCookie).toContain('HttpOnly'); expect(setCookie).toContain('SameSite=Lax'); expect(setCookie).not.toContain('Domain=');
      const result = await app.inject({ url: '/api/auth/me?secret=do-not-log-query', headers: { cookie } });
      expect(result.headers['cache-control']).toBe('no-store');
      const bad = await app.inject({ method: 'POST', url: '/api/auth/register', headers: { origin: config.origin }, payload: { token: secret, password: 'short-secret' } });
      expect(bad.statusCode).toBe(400); expect(bad.body).not.toContain(secret);
      for (const secretValue of [secret, 'sensitive password 123', 'fake-waha-secret', 'do-not-log-query', cookie.split('=')[1]]) expect(logs).not.toContain(secretValue);
      expect(logs).toContain('request completed');
      const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { origin: config.origin, cookie }, payload: {} });
      expect(logout.headers['set-cookie']).toContain('__Host-myzap_session=;'); expect(logout.headers['set-cookie']).toContain('Secure');
    } finally { await app.close(); await f.close(); }
  });
  it('validates configuration without leaking values or needing WAHA', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://secret-value.test' }, false)).toThrow('PUBLIC_ORIGIN');
    expect(() => loadConfig({ PORT: 'secret-invalid' }, false)).toThrow('PORT');
    expect(loadConfig({ NODE_ENV: 'test' }, false).environment).toBe('test');
  });
});
