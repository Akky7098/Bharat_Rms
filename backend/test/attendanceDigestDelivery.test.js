const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function harness() {
  const claims = new Map();
  let sends = 0;
  const model = {
    async create(record) {
      if (claims.has(record._id)) throw Object.assign(new Error("duplicate"), { code: 11000 });
      claims.set(record._id, { ...record });
    },
    async updateOne(query, update) { Object.assign(claims.get(query._id), update.$set); },
  };
  const context = { require: () => model, module: { exports: {} }, console: { log() {} }, Intl, Date };
  vm.runInNewContext(fs.readFileSync(require.resolve("../services/attendanceDigestDeliveryService"), "utf8"), context);
  const deliver = options => context.module.exports.deliverAttendanceDigestOnce({
    slot: "morning", recipient: "123@g.us", message: "Attendance report",
    now: new Date("2026-11-02T04:45:00Z"), send: async () => { sends++; }, ...options,
  });
  return { deliver, claims, sends: () => sends, model };
}

test("concurrent workers send one digest, including normalized group IDs", async () => {
  const h = harness();
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => h.deliver({ recipient: i % 2 ? "123" : "123@g.us" })));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(h.sends(), 1);
  assert.equal([...h.claims.values()][0].status, "sent");
});
test("morning, evening, different groups and next IST date have separate claims", async () => {
  const h = harness();
  await h.deliver();
  await h.deliver({ slot: "evening" });
  await h.deliver({ recipient: "456@g.us" });
  await h.deliver({ now: new Date("2026-11-02T18:31:00Z") });
  assert.equal(h.sends(), 4);
  assert.ok([...h.claims.keys()].some(key => key.includes("2026-11-03")));
});
test("uncertain send failure retains claim and does not retry the message", async () => {
  const h = harness(); let attempts = 0;
  await assert.rejects(h.deliver({ send: async () => { attempts++; throw new Error("timeout"); } }), /timeout/);
  assert.equal(await h.deliver(), false);
  assert.equal(attempts, 1);
  assert.equal(h.sends(), 0);
  assert.equal([...h.claims.values()][0].status, "failed");
});
test("database claim failure prevents WhatsApp send", async () => {
  const h = harness(); h.model.create = async () => { throw new Error("database unavailable"); };
  await assert.rejects(h.deliver(), /database unavailable/);
  assert.equal(h.sends(), 0);
});
