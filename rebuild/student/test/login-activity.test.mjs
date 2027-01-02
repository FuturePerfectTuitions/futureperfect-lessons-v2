import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthenticatedSession } from '../../shared/auth/auth-core.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createStudentRuntime } from '../src/lib/runtime.mjs';
import { createTrialRuntime } from '../src/lib/trial-runtime.mjs';
import { opaqueAccessScopeId } from '../src/lib/access-scope.mjs';
import { pointerKey, versionKey, stableStringify, sha256Hex } from '../src/lib/read-model-resolver.mjs';

const origin = 'https://portal.example.test';
const base = '2027-01-02T12:34:56.789Z';
const later = '2027-01-05T01:02:03.456Z';
const earlier = '2027-01-01T00:00:00.000Z';

async function fixture(t, { id = 'pupil1', user = {}, account = {}, missing = false } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE portal_login_activity (portal_user_id_norm TEXT PRIMARY KEY,
    first_observed_at TEXT NOT NULL, last_login_at TEXT, tracking_gap_at TEXT);
    CREATE TABLE trial_login_consumptions (portal_user_id_norm TEXT PRIMARY KEY,
    consumed_at TEXT, first_session_token_hash TEXT);`);
  const writes = [], fallback = [], access = new Map();
  const env = {
    ENVIRONMENT:'production', STUDENT_LOGIN_ENABLED:'true', ALLOWED_ORIGINS:origin,
    AUTH_SIGNING_SECRET:'s'.repeat(40), ACCESS_SCOPE_SECRET:'a'.repeat(40),
    STUDENTS_KV:{
      async get(key) { return key === 'user:' + id ? { status:'active', p:'A2bc', ...user } : null; },
      async put(key, value) { fallback.push([key, value]); },
      async delete(key) { fallback.push([key]); }
    },
    READ_MODELS_KV:{ get:async key => access.get(key) },
    DB:{ prepare(sql) {
      if (!sql.includes('trial_login_consumptions')) writes.push(sql);
      return { bind(...args) { return { async run() {
        return { success:true, meta:db.prepare(sql).run(...args) };
      } }; } };
    } }
  };
  const scopeId = await opaqueAccessScopeId(id, env.ACCESS_SCOPE_SECRET);
  const scope = 'access:' + scopeId;
  if (!missing) {
    const payload = { kind:'prepared-access-read-model', scopeId, snapshot:{ account, views:[] } };
    const current = { version:'one', sha256:await sha256Hex(stableStringify(payload)) };
    access.set(pointerKey(scope), { kind:'prepared-read-model-pointer', current });
    access.set(versionKey(scope, current.version), {
      schemaVersion:1, kind:'prepared-read-model-envelope', scope, ...current, payload
    });
  }
  let time = Date.parse(base);
  const runtime = createTrialRuntime(createStudentRuntime({ now:() => time }));
  function request(path, options) {
    return runtime.fetch(new Request(new URL(path, origin + '/api/v2/'), options), env);
  }
  function login(at = base, password = 'A2bc') {
    time = Date.parse(at);
    return request('auth/login', {
      method:'POST', headers:{ origin, 'content-type':'application/json' },
      body:JSON.stringify({ username:' ' + id.toUpperCase() + ' ', password })
    });
  }
  const row = () => db.prepare('SELECT * FROM portal_login_activity').get();
  return { env, db, request, login, row, writes, fallback };
}

async function success(result) {
  assert.equal(result.status, 200);
  assert.match(result.headers.get('set-cookie'), /^fpt_session=/);
  const body = await result.json();
  assert.equal(body.ok, true);
  assert.equal('trackLogin' in body, false);
  return body;
}

test('successful ordinary logins, home and logout perform no D1 or KV tracking writes', async t => {
  const f = await fixture(t);
  const result = await f.login();
  await success(result);
  const cookie = result.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.request('student/home', { headers:{ cookie } })).status, 200);
  assert.equal((await f.request('auth/logout', { method:'POST', headers:{ cookie, origin } })).status, 200);
  await success(await f.login(later));
  assert.equal(f.row(), undefined);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.fallback, []);
  const { auth } = await (await f.request('/health')).json();
  assert.equal(auth.activityWrites, false);
  assert.equal(auth.d1SessionLookup, false);
});

test('a pre-existing login and gap record remains unchanged on repeated logins', async t => {
  const f = await fixture(t);
  f.db.prepare('INSERT INTO portal_login_activity VALUES (?, ?, ?, ?)').run('pupil1', earlier, earlier, base);
  const prior = f.row();
  await success(await f.login(base));
  await success(await f.login(later));
  assert.deepEqual(f.row(), prior);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.fallback, []);
});

test('an already issued cookie remains valid without a database connection', async t => {
  const f = await fixture(t);
  const issued = await createAuthenticatedSession({
    secret:f.env.AUTH_SIGNING_SECRET, userId:'pupil1', now:Date.parse(base) - 60000
  });
  const cookie = issued.setCookie.split(';')[0];
  delete f.env.DB;
  assert.equal((await f.request('student/home', { headers:{ cookie } })).status, 200);
  await success(await f.login());
  assert.equal((await f.request('student/home', { headers:{ cookie } })).status, 200);
  assert.deepEqual(f.fallback, []);
});

test('failed credentials and unavailable prepared access never record a login', async t => {
  const f = await fixture(t, { missing:true });
  assert.equal((await f.login(base, 'Z2zz')).status, 401);
  assert.equal((await f.login()).status, 503);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.fallback, []);
});

test('admin, trial, disabled and expired logins retain existing responses without tracking', async t => {
  for (const options of [
    { id:'admin' }, { id:'admintrial' }, { id:'trial123' },
    { user:{ role:'admin' } }, { user:{ isStaff:true } }, { user:{ accountType:'demo' } }, { account:{ superuser:true } },
    { user:{ trialViews:['maths-year4'] } }, { account:{ trial:true } },
    { user:{ accountStatus:'disabled' } }, { user:{ expiresOn:'2026-12-31' } },
    { account:{ status:'withdrawn' } }, { account:{ expiresOn:'2026-12-31' } }
  ]) {
    const f = await fixture(t, options);
    const body = await success(await f.login());
    if (options.id === 'admin') assert.equal(body.principal, 'admin');
    if (options.account?.status || options.account?.expiresOn) assert.equal(body.accountLocked, true);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.fallback, []);
  }
});

test('trial one-use login still works, including rejection of the second attempt', async t => {
  const f = await fixture(t, { id:'trial1', account:{ trial:true, trialViews:['maths-year4'] } });
  await success(await f.login());
  const denied = await f.login();
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.has('set-cookie'), false);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.fallback, []);
});
