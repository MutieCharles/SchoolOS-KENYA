import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import type { Pool } from 'pg';
import { createApiApp } from '../app.ts';
import { OidcIdentityAdapter } from './oidc-adapter.ts';

const tenantId = '6b8b8d7e-2c0e-4b4c-ae70-7e2b6fbc0101';
const userId = '7b8b8d7e-2c0e-4b4c-ae70-7e2b6fbc0101';
const issuer = 'https://identity.schoolos.test';
const clientId = 'schoolos-web';

function signToken(privateKey: crypto.KeyObject, nonce: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'school-test-key' });
  const payload = encode({ iss: issuer, aud: clientId, sub: 'verified-person', nonce, exp: Math.floor(Date.now() / 1000) + 300 });
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

test('school login requires a verified identity and active membership in the requested tenant', async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  let nonce = '';
  let membershipActive = true;
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    }
    if (url === `${issuer}/keys`) {
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'school-test-key', use: 'sig' }] });
    }
    if (url === `${issuer}/token`) return Response.json({ id_token: signToken(privateKey, nonce) });
    return new Response(null, { status: 404 });
  };
  const adapter = new OidcIdentityAdapter({ issuerUrl: issuer, clientId, clientSecret: 'test', redirectUri: 'https://schoolos.test/api/v1/auth/oidc/callback', scopes: 'openid' }, mockFetch);
  const row = {
    user_id: userId, tenant_id: tenantId, tenant_slug: 'acacia-ridge', tenant_name: 'Acacia',
    oidc_subject: 'verified-person', email: 'user@example.test', full_name: 'Test User',
    role_code: 'PRINCIPAL', role_label: 'Principal', school_ids: [], assigned_class_ids: [], assigned_service_point_ids: ['desk-1'], linked_learner_ids: [],
  };
  const pool = {
    async connect() {
      return {
        async query(sql: string, params: unknown[] = []) {
          if (sql.includes('FROM platform.tenant_memberships m')) {
            if (sql.includes('m.oidc_issuer = $1')) {
              assert.match(sql, /t\.tenant_key = \$3/);
              assert.match(sql, /m\.status = 'ACTIVE'/);
              assert.match(sql, /t\.status = 'ACTIVE'/);
              const match = membershipActive && params[0] === issuer && params[1] === 'verified-person' && (params[2] === null || params[2] === row.tenant_slug);
              return { rows: match ? [row] : [] };
            }
            assert.match(sql, /m\.tenant_id = \$2/);
            const match = membershipActive && params[0] === userId && params[1] === tenantId;
            return { rows: match ? [row] : [] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  } as unknown as Pool;
  const server = createApiApp({ oidcRuntime: { adapter, pool } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;

  async function begin(school: string) {
    const res = await fetch(`${base}/api/v1/auth/oidc/login?school=${encodeURIComponent(school)}`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    const authorization = new URL(res.headers.get('location')!);
    nonce = authorization.searchParams.get('nonce')!;
    const state = authorization.searchParams.get('state')!;
    const txCookie = res.headers.getSetCookie().find((cookie) => cookie.startsWith('schoolos_oidc_tx='))!.split(';')[0];
    return { state, txCookie };
  }

  const invalid = await fetch(`${base}/api/v1/auth/oidc/login?school=../other`, { redirect: 'manual' });
  assert.equal(invalid.status, 400);
  const duplicate = await fetch(`${base}/api/v1/auth/oidc/login?school=acacia-ridge&school=other`, { redirect: 'manual' });
  assert.equal(duplicate.status, 400);

  const wrongSchool = await begin('coastline-prep');
  const denied = await fetch(`${base}/api/v1/auth/oidc/callback?code=valid&state=${wrongSchool.state}`, { headers: { cookie: wrongSchool.txCookie }, redirect: 'manual' });
  assert.equal(denied.status, 302);
  assert.match(denied.headers.get('location')!, /^\/schools\/coastline-prep\?oidc_error=/);
  assert.ok(!denied.headers.getSetCookie().some((cookie) => cookie.startsWith('schoolos_session=')));

  const good = await begin('acacia-ridge');
  const tampered = await fetch(`${base}/api/v1/auth/oidc/callback?code=valid&state=${good.state}`, { headers: { cookie: `${good.txCookie}x` }, redirect: 'manual' });
  assert.ok(!tampered.headers.getSetCookie().some((cookie) => cookie.startsWith('schoolos_session=')));
  const accepted = await fetch(`${base}/api/v1/auth/oidc/callback?code=valid&state=${good.state}`, { headers: { cookie: good.txCookie }, redirect: 'manual' });
  assert.equal(accepted.headers.get('location'), '/schools/acacia-ridge');
  const sessionCookie = accepted.headers.getSetCookie().find((cookie) => cookie.startsWith('schoolos_session='))!.split(';')[0];
  const session = await fetch(`${base}/api/v1/auth/oidc/session`, { headers: { cookie: sessionCookie } });
  assert.equal(session.status, 200);
  const sessionData = await session.json();
  assert.equal(sessionData.tenant.slug, 'acacia-ridge');
  assert.deepEqual(sessionData.user.assignedServicePointIds, ['desk-1']);
  membershipActive = false;
  const revoked = await fetch(`${base}/api/v1/auth/oidc/session`, { headers: { cookie: sessionCookie } });
  assert.equal(revoked.status, 401);
  const suspended = await begin('acacia-ridge');
  const suspendedResult = await fetch(`${base}/api/v1/auth/oidc/callback?code=valid&state=${suspended.state}`, { headers: { cookie: suspended.txCookie }, redirect: 'manual' });
  assert.ok(!suspendedResult.headers.getSetCookie().some((cookie) => cookie.startsWith('schoolos_session=')));
});
