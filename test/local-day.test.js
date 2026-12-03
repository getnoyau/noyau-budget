process.env.TZ = "Europe/Paris";
const { default: assert } = await import("node:assert/strict");
const { default: test } = await import("node:test");
const { FinanceService } = await import("../lib/finance-service.js");

test("a charge without a date starts today, local time, just after midnight", async () => {
  const data = {};
  const store = { get: (id) => data[id] || null, all: () => data, set: async (id, value) => { data[id] = value; }, setMany: async (entries) => { for (const [id, value] of entries) data[id] = value; }, remove: async (id) => { delete data[id]; } };
  const service = new FinanceService({ store, now: () => new Date("2026-03-09T23:30:00Z") });
  const rule = await service.addRecurring({ description: "Loyer", amount: 800 });
  assert.equal(rule.startDate, "2026-03-10");
});
