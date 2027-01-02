import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createStudentRuntime } from '../src/lib/runtime.mjs';
import { createTrialRuntime } from '../src/lib/trial-runtime.mjs';
import { opaqueAccessScopeId } from '../src/lib/access-scope.mjs';
import { pointerKey, versionKey, stableStringify, sha256Hex } from '../src/lib/read-model-resolver.mjs';

const origin = 'https://portal.example.test';
const base = '2027-01-02T12:34:56.789Z';
const later = '2027-01-05T01:02:03.456Z';
const earlier = '2027-01-01T00:00:00.000Z';

async function fixture(t, { id = 'pupil1', user = {}, account = {}, failures = [], missing = false } = {}) {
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
      async put(key, value) { fallback.push([key, value]); }
    },
    READ_MODELS_KV:{ get:async key => access.get(key) },
    DB:{ prepare(sql) { return { bind(...args) { return { async run() {
      if (sql.includes('portal_login_activity')) {
        writes.push(args);
        const mode = failures.shift();
        if (mode === 'throw') throw new Error('unavailable');
        if (mode === 'unsuccessful') return { success:false };
      }
      return { success:true, meta:db.prepare(sql).run(...args) };
    } }; } }; } }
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
    return runtime.fetch(new Request(origin + '/api/v2/' + path, options), env);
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

test('a successful login records the normalised ID once and never moves the last login backwards', async t => {
  const f = await fixture(t);
  const result = await f.login();
  await success(result);
  assert.deepEqual({ ...f.row() }, {
    portal_user_id_norm:'pupil1', first_observed_at:base, last_login_at:base, tracking_gap_at:null
  });
  assert.deepEqual(f.writes, [['pupil1', base, base]]);
  const cookie = result.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.request('student/home', { headers:{ cookie } })).status, 200);
  assert.equal((await f.request('auth/logout', { method:'POST', headers:{ cookie, origin } })).status, 200);
  assert.equal(f.writes.length, 1);
  for (const when of [later, earlier, later]) await success(await f.login(when));
  assert.equal(f.row().first_observed_at, base);
  assert.equal(f.row().last_login_at, later);
  assert.deepEqual(f.fallback, []);
});

test('the first successful login on a pre-existing observation keeps its original start', async t => {
  const f = await fixture(t);
  f.db.prepare('INSERT INTO portal_login_activity VALUES (?, ?, NULL, NULL)').run('pupil1', earlier);
  await success(await f.login());
  assert.equal(f.row().first_observed_at, earlier);
  assert.equal(f.row().last_login_at, base);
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

test('a transient D1 failure is retried with the same values', async t => {
  const f = await fixture(t, { failures:['throw'] });
  await success(await f.login());
  assert.equal(f.writes.length, 2);
  assert.deepEqual(f.writes[0], f.writes[1]);
  assert.equal(f.row().last_login_at, base);
  assert.equal(f.row().tracking_gap_at, null);
  assert.deepEqual(f.fallback, []);
});

test('a D1 gap never overwrites an observed login or moves a newer gap backwards', async t => {
  const failures = ['throw', 'unsuccessful'];
  const f = await fixture(t, { failures });
  await success(await f.login());
  assert.equal(f.row().tracking_gap_at, base);
  assert.equal(f.row().last_login_at, null);
  await success(await f.login(later));
  failures.push('throw', 'throw');
  await success(await f.login(earlier));
  assert.equal(f.row().tracking_gap_at, base);
  assert.equal(f.row().last_login_at, later);
  assert.deepEqual(f.fallback, []);
});

test('only complete D1 failure writes the isolated KV gap and access survives a KV write outage', async t => {
  const f = await fixture(t, { failures:['throw', 'throw', 'throw'] });
  await success(await f.login());
  assert.equal(f.writes.length, 3);
  assert.deepEqual(f.fallback, [['login-gap:pupil1', base]]);
  assert.equal(f.row(), undefined);
  delete f.env.DB;
  f.env.STUDENTS_KV.put = async () => { throw new Error('unavailable'); };
  const warning = t.mock.method(console, 'warn', () => {});
  await success(await f.login(later));
  assert.deepEqual(warning.mock.calls.map(call => call.arguments), [['PORTAL_LOGIN_ACTIVITY_UNAVAILABLE']]);
});
