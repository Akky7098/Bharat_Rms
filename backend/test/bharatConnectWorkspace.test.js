const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function load(name, stubs, env = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../services/bharatConnect', name + '.js'), 'utf8'), {
    module, exports: module.exports, process: { env }, console, URL, Buffer,
    require: key => stubs[key] || {},
  });
  return module.exports;
}
const helpers = { serviceError: (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code }),
  pageSize: n => n, decodeCursor: () => null, encodeCursor: (date, id) => `${date}:${id}`, objectId: x => x };
function workspace(scope) {
  let pipeline;
  const chain = { select() { return this; }, maxTimeMS() { return this; }, lean: async () => [] };
  const api = load('conversationService', {
    './models': { Message: { collection: { name: 'messages' }, find: () => chain },
      Mailbox: { aggregate: stages => { pipeline = stages; return { option: async () => [] }; } } },
    './config': { config: { mongoTimeoutMs: 1000 } }, './helpers': helpers,
    './accessService': { getMailboxFilter: async () => scope }, './auditService': { writeAudit: async () => {} },
  });
  return { api, pipeline: () => pipeline };
}
test('mailbox search scopes authorization before message lookup and escapes regex', async () => {
  const w = workspace({ accountId: 'authorized', visibility: 'business' });
  const result = await w.api.listMailbox({}, { search: 'ACME.*', folder: 'unread', limit: 20 });
  const stages = w.pipeline();
  assert.equal(stages[0].$match.$and[0].accountId, 'authorized');
  assert.equal(stages[0].$match.$and[1].isUnread, true);
  assert.equal(stages[2].$match.$or[0]['preview.subject'].$regex, 'ACME\\.\\*');
  assert.equal(stages[4].$limit, 21);
  assert.equal(result.nextCursor, null);
});
test('mailbox rejects oversized search and invalid folders', async () => {
  const w = workspace({ accountId: 'authorized' });
  await assert.rejects(w.api.listMailbox({}, { search: 'x'.repeat(201) }), { code: 'INVALID_SEARCH' });
  await assert.rejects(w.api.listMailbox({}, { folder: 'unknown' }), { code: 'INVALID_FOLDER' });
});
test('disabled sending rejects before account access or outbox mutation', async () => {
  const api = load('emailSendService', { './helpers': helpers,
    './accessService': { assertOwnAccount: () => { throw Error('must not access'); } } });
  await assert.rejects(api.queueEmail({}, 'account', {}), { code: 'SENDING_DISABLED', statusCode: 403 });
});
test('sync pause fences old workers and restricts employee to own account', async () => {
  let accountFilter, update;
  const chain = value => ({ select() { return this; }, lean: async () => value });
  const api = load('syncControlService', { './helpers': helpers,
    './models': { Account: { findOne: filter => { accountFilter = filter; return chain({ _id: 'a' }); } },
      Sync: { findOneAndUpdate: (filter, value) => { update = value; return chain({ _id: 's' }); } } },
    './auditService': { auditBestEffort: async () => {} } });
  await api.setPaused({ _id: 'employee', role: 'user' }, 'a', true);
  assert.equal(accountFilter.userId, 'employee');
  assert.equal(accountFilter.businessUseApproved, true);
  assert.equal(update.$inc.lockVersion, 1);
  assert.equal(update.$set.syncStatus, 'paused');
  assert.equal(update.$set.lockExpiresAt, undefined);
});
test('sync controls refuse unauthorized accounts without state changes', async () => {
  const api = load('syncControlService', { './helpers': helpers,
    './models': { Account: { findOne: () => ({ select() { return this; }, lean: async () => null }) } } });
  await assert.rejects(api.setPaused({ _id: 'employee', role: 'user' }, 'other', false), { code: 'SYNC_ACCESS_DENIED' });
});

test('conversation search runs after mailbox authorization and before pagination limit', async () => {
  let stages;
  const customer = { select() { return this; }, maxTimeMS() { return this; }, lean: async () => ({ _id: 'customer' }) };
  const api = load('conversationService', {
    './communicationCategoryService': require('../services/bharatConnect/communicationCategoryService'),
    './models': { Customer: { findOne: () => customer },
      CustomerLink: { aggregate: pipeline => { stages = pipeline; return { option: async () => [] }; } },
      Mailbox: { collection: { name: 'mailboxes' } }, Message: { collection: { name: 'messages' } } },
    './config': { config: { mongoTimeoutMs: 1000 } }, './helpers': helpers,
    './accessService': { getMailboxFilter: async () => ({ accountId: 'own' }), assertCustomerAccess: async () => {} },
    './auditService': { writeAudit: async () => {} },
  });
  const result = await api.getCustomerTimeline({}, 'customer', { search: 'invoice.*', limit: 25 });
  assert.equal(stages[1].$lookup.pipeline[0].$match.$and[0].accountId, 'own');
  const searchIndex = stages.findIndex(stage => stage.$match?.$or?.[0]?.['searchMessage.subject']);
  assert.ok(searchIndex > 1);
  assert.equal(stages[searchIndex].$match.$or[0]['searchMessage.subject'].$regex, 'invoice\\.\\*');
  assert.ok(stages.findIndex(stage => stage.$limit) > searchIndex);
  assert.equal(result.items.length, 0);
});

test('directory previews use authorized mailbox copies and overwrite global activity', async () => {
  let stages;
  const customerRows = [{ _id: 'c', companyName: 'Acme', lastCommunicationAt: 'private-global-date' }];
  const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, lean: async () => value });
  const api = load('conversationService', {
    './models': { Customer: { find: () => chain(customerRows) },
      CustomerLink: { aggregate: pipeline => { stages = pipeline; return { option: async () => [] }; } },
      Mailbox: { collection: { name: 'mailboxes' } }, Message: {} },
    './config': { config: { mongoTimeoutMs: 1000 } }, './helpers': helpers,
    './accessService': { getMailboxFilter: async () => ({ accountId: 'authorized' }) },
    './auditService': { writeAudit: async () => {} },
  });
  const result = await api.listCustomers({ role: 'super_admin' }, { view: 'all_customers', limit: 25 });
  assert.equal(stages[1].$lookup.pipeline[0].$match.$and[0].accountId, 'authorized');
  assert.equal(stages[0].$match.matchStatus, 'confirmed');
  assert.equal(result.items[0].lastCommunicationAt, null);
  assert.equal(result.items[0].latestMessage, null);
  assert.equal(result.items[0].unreadCount, 0);
});

test('ERP incremental sync is opt-in and requires explicit start before database access', async () => {
  const stubs = { './helpers': helpers };
  assert.equal((await load('customerImportService', stubs).runIncrementalCustomerSync()).skipped, true);
  await assert.rejects(load('customerImportService', stubs, { BHARAT_CONNECT_ERP_SYNC_ENABLED: 'true' })
    .runIncrementalCustomerSync(), { code: 'ERP_SYNC_START_REQUIRED' });
});
test('ERP incremental scan uses persisted timestamp/id cursors with bounded batches', async () => {
  const filters = [], sorts = [], updates = [];
  const checkpoint = { updatedAt: new Date('2026-12-26T00:00:00Z'), recordId: 'last-id' };
  const model = { find(filter) { filters.push(filter); return {
    select(fields) { assert.match(fields, /updatedAt/); return this; },
    sort(sort) { sorts.push(sort); return this; }, limit(n) { assert.equal(n, 10); return this; },
    maxTimeMS() { return this; }, lean: async () => [],
  }; } };
  const api = load('customerImportService', {
    '../../model/enquiryModel': model, '../../model/salesOrderModel': model, '../../model/coldCallModel': model,
    './models': { Customer: { db: { collection: () => ({ findOne: async () => checkpoint,
      updateOne: (...args) => updates.push(args) }) } } },
    './helpers': helpers, './config': { config: { mongoTimeoutMs: 1000 } },
    './customerIdentityLock': { withCustomerIdentityLock: handler => handler() },
  }, { BHARAT_CONNECT_ERP_SYNC_ENABLED: 'true', BHARAT_CONNECT_ERP_SYNC_FROM: '2026-12-25T00:00:00Z' });
  await api.runIncrementalCustomerSync();
  assert.equal(filters.length, 3);
  assert.equal(filters[0].$or[1]._id.$gt, 'last-id');
  assert.equal(filters[0].isActive.$ne, false);
  assert.equal(sorts[0].updatedAt, 1);
  assert.equal(sorts[0]._id, 1);
  assert.equal(updates.length, 0);
});

test('ERP review persistence precedes checkpoint; a failed review write never advances it', async () => {
  const calls = [];
  const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; },
    maxTimeMS() { return this; }, lean: async () => value });
  const record = { _id: 'record', companyName: '', updatedAt: new Date('2026-12-26T00:00:00Z') };
  const checkpoints = { findOne: async () => null, updateOne: async () => { calls.push('checkpoint'); } };
  const reviews = { updateOne: async () => { calls.push('review'); throw Error('write failed'); } };
  const api = load('customerImportService', {
    '../../model/salesOrderModel': { find: () => chain([record]) },
    './models': { Customer: { db: { collection: name => name.endsWith('checkpoints') ? checkpoints : reviews } },
      BusinessLink: { find: () => chain([]) } },
    './helpers': { ...helpers, normalizeCompanyName: () => '', normalizeEmail: () => '' },
    './customerIdentityService': { normalizeGSTIN: () => '' },
    './config': { config: { mongoTimeoutMs: 1000 } },
    './customerIdentityLock': { withCustomerIdentityLock: handler => handler() },
  }, { BHARAT_CONNECT_ERP_SYNC_ENABLED: 'true', BHARAT_CONNECT_ERP_SYNC_FROM: '2026-12-25T00:00:00Z' });
  await assert.rejects(api.runIncrementalCustomerSync(), /write failed/);
  assert.deepEqual(calls, ['review']);
});

test('Bharat Connect requires Super Admin and retains mailbox filters', async () => {
  let filter;
  const api = load('accessService', {
    './config': { config: { enabled: true } }, './helpers': helpers,
    './models': { Account: { find(query) {
      filter = query;
      return { select() { return this; }, lean() { return this; }, maxTimeMS: async () => [] };
    } } },
  }, { JWT_SECRET: 'x'.repeat(40) });
  const user = { _id: 'owner', role: 'user' };
  assert.throws(() => api.requireActor({ user }), { code: 'SECURE_SESSION_REQUIRED' });
  const auth = { tokenSource: 'current' };
  for (const role of ['user', 'admin']) {
    assert.throws(() => api.requireActor({ user: { ...user, role }, auth }),
      { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED' });
  }
  const superAdmin = { ...user, role: 'super_admin' };
  assert.equal(api.requireActor({ user: superAdmin, auth }), superAdmin);
  await api.getMailboxFilter(user);
  assert.equal(filter.userId, 'owner');
  await assert.rejects(api.getMailboxFilter(user, 'all_customers'), { statusCode: 403 });
  const scope = await api.getMailboxFilter({ ...user, role: 'super_admin' }, 'all_customers');
  assert.equal(filter.userId, undefined);
  assert.equal(scope.visibility, 'business');
});

test('production OAuth accepts the HTTPS dashboard only and defaults to read-only', () => {
  const env = { NODE_ENV: 'production', BHARAT_CONNECT_GOOGLE_CLIENT_ID: 'id',
    BHARAT_CONNECT_GOOGLE_CLIENT_SECRET: 'secret', BHARAT_CONNECT_SEND_ENABLED: 'false' };
  const api = load('config', {}, env);
  assert.ok(!api.config.scopes.some(scope => scope.endsWith('gmail.send')));
  for (const uri of ['http://example.test/dashboard', 'https://localhost/dashboard', 'https://example.test/other']) {
    env.BHARAT_CONNECT_GOOGLE_REDIRECT_URI = uri;
    assert.throws(api.getGoogleConfig);
  }
  env.BHARAT_CONNECT_GOOGLE_REDIRECT_URI = 'https://example.test/dashboard';
  assert.equal(api.getGoogleConfig().redirectUri, env.BHARAT_CONNECT_GOOGLE_REDIRECT_URI);
});

test('RMS JWT expiry rejects before database lookup', async () => {
  const jwt = require('jsonwebtoken');
  const env = { JWT_SECRET: 's'.repeat(40) };
  const token = jwt.sign({ id: 'employee' }, env.JWT_SECRET, { expiresIn: -1 });
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../util/auth.js'), 'utf8'), {
    process: { env }, module: mod, console: { error() {} },
    require: key => ({ jsonwebtoken: jwt, dotenv: { config() {} } })[key] || {},
  });
  const res = { status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; } };
  await mod.exports.protect({ headers: { authorization: 'Bearer ' + token } }, res, assert.fail);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'SESSION_EXPIRED');
});

test('expired Gmail history resumes a paginated gap without resetting completed import', async () => {
  const state = { initialSyncCompleted: true, lastHistoryId: '7', lastSyncCompletedAt: new Date(),
    backfillPageToken: 'original', backfillQuery: 'original query' };
  const chain = value => ({ select() { return this; }, maxTimeMS() { return this; }, lean: async () => value });
  const updates = [];
  const Sync = { findOneAndUpdate: () => chain(state), findOne: () => chain({}),
    updateOne: async (_, op) => { updates.push(op.$set); return { matchedCount: 1 }; } };
  const gmail = { users: {
    history: { list: async () => { throw Object.assign(Error(), { status: 404 }); } },
    getProfile: async () => ({ data: { historyId: '99' } }),
    messages: { list: async ({ q, pageToken }) => {
      assert.match(q, /^after:/);
      return { data: { messages: [], nextPageToken: pageToken ? null : 'next' } };
    } },
  } };
  const api = load('gmailSyncService', {
    'node:crypto': require('node:crypto'),
    './config': { config: { enabled: true, syncIntervalMs: 120000, leaseMs: 180000 } },
    './models': { Sync, Account: { exists: async () => true, findOne: () => chain({}), updateOne: async () => {} },
      User: { findById: () => chain({}) } },
    '../../util/userAccountStatus': { isUserActive: () => true },
    './gmailClientService': { getGmailClient: async () => ({ gmail }) },
    './helpers': { statusOf: error => error.status, mapLimit: async () => [] },
    './gmailPushService': { mongoHistoryNumber: x => x, ensureGmailWatch: async () => {},
      validHistoryId: Boolean, historyAhead: () => false },
  });
  await api.runAccountStep('mailbox', []);
  assert.equal(state.lastHistoryId, '99');
  await api.runAccountStep('mailbox', []);
  assert.equal(state.recoveryPageToken, 'next');
  await api.runAccountStep('mailbox', []);
  assert.equal(state.recoveryQuery, '');
  assert.equal(state.backfillPageToken, 'original');
  assert.ok(updates.every(update => update.initialSyncCompleted !== false));
});

test('Gmail watch renewal records a target without advancing the sync checkpoint', async () => {
  let watches = 0;
  const api = load('gmailPushService', {
    './config': { config: { enabled: true } },
    './models': { Sync: { collection: { updateMany: async () => {} } } },
  }, { BHARAT_CONNECT_PUSH_ENABLED: 'true', BHARAT_CONNECT_PUSH_TOPIC: 'projects/test/topics/mail',
    BHARAT_CONNECT_PUSH_SUBSCRIPTION: 'mail' });
  const state = { lastHistoryId: '10' };
  const context = { state, account: { _id: 'a' }, renewLease: async () => {},
    updateCheckpoint: async (s, changes) => Object.assign(s, changes),
    gmail: { users: { watch: async () => {
      watches++;
      return { data: { historyId: '20', expiration: Date.now() + 7 * 86400000 } };
    } } } };
  await api.ensureGmailWatch(context);
  await api.ensureGmailWatch(context);
  assert.equal(watches, 1);
  state.watchRenewAt = new Date(0);
  await api.ensureGmailWatch(context);
  assert.equal(watches, 2);
  assert.equal(state.lastHistoryId, '10');
  assert.equal(state.pushHistoryId, '20');
});

test('dedicated worker suppresses only the embedded Gmail tick', async () => {
  const calls = [];
  const api = load('backgroundWorker', {
    './gmailSyncService': { runSyncTick: () => calls.push('gmail') },
    './customerImportService': { runIncrementalCustomerSync: () => calls.push('erp') },
    './emailSendService': { runOutboxTick: () => calls.push('send') },
  }, { BHARAT_CONNECT_ENABLED: 'true', ENABLE_BACKGROUND_JOBS: 'true',
    BHARAT_CONNECT_WORKER_ENABLED: 'true', BHARAT_CONNECT_ERP_SYNC_ENABLED: 'true',
    BHARAT_CONNECT_SEND_ENABLED: 'false' });
  await api.runWorkerTick();
  assert.deepEqual(calls, ['erp']);
});

test('production CORS preflight allows RMS dashboard origin and bearer header only for Connect', () => {
  const env = { NODE_ENV: 'production', BHARAT_CONNECT_ENABLED: 'true',
    BHARAT_CONNECT_GOOGLE_CLIENT_ID: 'id', BHARAT_CONNECT_GOOGLE_CLIENT_SECRET: 'secret',
    BHARAT_CONNECT_GOOGLE_REDIRECT_URI: 'https://rms.test/dashboard' };
  const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const handlers = [];
  vm.runInNewContext(source.slice(source.indexOf('const isConnectRequest'), source.indexOf('/* ===', source.indexOf('const connectCors'))), {
    app: { use: fn => handlers.push(fn) }, process: { env }, URL, cors: require('cors'),
    require: () => load('config', {}, env),
  });
  function preflight(origin, path) {
    const req = { method: 'OPTIONS', path, headers: { origin, 'access-control-request-headers': 'authorization' } };
    const headers = {};
    const res = { header: (key, value) => { headers[key] = value; }, vary() {}, sendStatus() {}, end() {},
      getHeader: key => headers[key], setHeader: (key, value) => { headers[key] = value; } };
    handlers[0](req, res, () => handlers[1](req, res, assert.fail));
    return headers;
  }
  const headers = preflight('https://rms.test', '/api/bharat-connect/live');
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://rms.test');
  assert.match(headers['Access-Control-Allow-Headers'], /Authorization/);
  assert.notEqual(preflight('https://other.test', '/api/bharat-connect/live')['Access-Control-Allow-Origin'], 'https://other.test');
  assert.equal(preflight('https://other.test', '/api/auth/login')['Access-Control-Allow-Origin'], '*');
});
