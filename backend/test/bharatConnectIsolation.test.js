const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

function boot(mode) {
  const assert = require('node:assert/strict');
  const Module = require('node:module');
  const http = require('node:http');
  const load = Module._load;
  const jobs = [];
  const imports = [];
  require('dotenv').config = () => ({ parsed: {} });
  const keys = require('web-push').generateVAPIDKeys();
  process.env.WEB_PUSH_PUBLIC_KEY = keys.publicKey;
  process.env.WEB_PUSH_PRIVATE_KEY = keys.privateKey;
  require('mongoose').connect = () => { throw Error('database forbidden'); };
  if (mode !== 'absent') process.env.BHARAT_CONNECT_ENABLED = 'true';
  const dashboard = 'https://dashboard.bharatspecialsteels.com';
  if (mode === 'cors') Object.assign(process.env, {
    BHARAT_CONNECT_GOOGLE_CLIENT_ID: 'test', BHARAT_CONNECT_GOOGLE_CLIENT_SECRET: 'test',
    BHARAT_CONNECT_GOOGLE_REDIRECT_URI: dashboard + '/dashboard',
  });
  if (mode === 'cron failure') process.env.BHARAT_CONNECT_ERP_SYNC_ENABLED = 'true';
  Module._load = function (name, parent, main) {
    if (/bharatConnect/i.test(name)) imports.push(name);
    if (name === './routes/bharatConnectRoutes' && mode === 'route failure') throw Error('route failure');
    if (name === './cron/bharatConnectCron' && mode === 'cron failure') throw Error('cron failure');
    if (parent?.filename.endsWith('/server.js')) {
      if (name === './db') return async () => {};
      if (name === './socket') return { initSocket() {} };
      if (name.endsWith('/redisClient')) return { connectRedis: async () => null };
      if (name === './util/baileysClient') return { initBaileysClient: async () => jobs.push('whatsapp') };
      if (name.startsWith('./cron/') && !name.includes('bharatConnect')) return () => jobs.push(name);
    }
    return load.apply(this, arguments);
  };
  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (_, ready) {
    return listen.call(this, 0, '127.0.0.1', async () => {
      ready();
      try {
        const base = 'http://127.0.0.1:' + this.address().port;
        const health = await fetch(base + '/api/cors-test');
        assert.equal(health.status, 200);
        assert.equal(health.headers.get('access-control-allow-origin'), '*');
        assert.equal((await fetch(base + '/api/auth/login', { method: 'OPTIONS' })).status, 204);
        assert.equal((await fetch(base + '/api/auth/google/link', { method: 'POST' })).status, 401);
        assert.equal((await fetch(base + '/api/unknown-isolation-check')).status, 404);
        const connect = await fetch(base + '/api/bharat-connect/health');
        if (mode === 'absent' || mode === 'route failure') assert.equal(connect.status, 503);
        else assert.equal(connect.status, 401);
        if (mode === 'absent') {
          assert.deepEqual(imports, []);
          assert.equal((await connect.json()).code, 'BHARAT_CONNECT_DISABLED');
        }
        if (mode === 'cors') {
          const local = 'http://localhost:3000';
          for (const enabled of [false, true]) {
            if (enabled) process.env.CORS_ALLOW_LOCALHOST = 'true';
            for (const origin of [dashboard, local, 'http://localhost:3001', dashboard + '.evil.test', 'null']) {
              const allowed = origin === dashboard || (enabled && origin === local);
              for (const method of ['OPTIONS', 'GET']) {
                const headers = { origin };
                if (method === 'OPTIONS') Object.assign(headers, {
                  'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization',
                });
                const response = await fetch(base + '/api/bharat-connect/health', { method, headers });
                assert.equal(response.status, allowed ? (method === 'OPTIONS' ? 204 : 401) : 403);
                assert.equal(response.headers.get('access-control-allow-origin'), allowed ? origin : null);
                assert.match(response.headers.get('vary'), /Origin/);
                if (allowed && method === 'OPTIONS') {
                  assert.match(response.headers.get('access-control-allow-headers'), /Authorization/);
                  assert.match(response.headers.get('access-control-allow-methods'), /GET/);
                }
              }
            }
          }
        }
        assert.ok(!imports.some(name => name.includes('backgroundWorker')));
        assert.equal(jobs.length, 8);
        console.log('BOOT_OK');
        process.exit(0);
      } catch (error) { console.error(error); process.exit(1); }
    });
  };
  require('./server');
}

for (const mode of ['absent', 'missing credentials', 'route failure', 'cron failure', 'cors']) {
  test('isolated RMS production startup: ' + mode, () => {
    const result = spawnSync(process.execPath, ['-e', '(' + boot + ')(' + JSON.stringify(mode) + ')'], {
      cwd: require('node:path').join(__dirname, '..'), timeout: 15000, encoding: 'utf8',
      env: { NODE_ENV: 'production', ENABLE_BACKGROUND_JOBS: 'true', JWT_SECRET: 'x'.repeat(40) },
    });
    assert.ok(result.status === 0 && result.stdout.includes('BOOT_OK'), result.stderr + result.stdout.slice(-300));
  });
}
