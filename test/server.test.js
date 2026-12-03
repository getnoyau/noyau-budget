import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";
import { testPlugin } from "@noyau/plugin-sdk";
import { validateManifest } from "@noyau/plugin-sdk/manifest";
import plugin from "../server.js";
import { KEY_SECRET } from "../lib/account.js";
import { compactPayload, SNAPSHOT_MAX } from "../lib/advisor.js";

const manifest = JSON.parse(await fs.readFile(new URL("../noyau-plugin.json", import.meta.url), "utf8"));
const PERMISSIONS = manifest.permissions;
const PEM = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const CALLBACK = "https://noyau.example/api/plugins/noyau-budget/return/banking/callback";

function json(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, async text() { return JSON.stringify(payload); } };
}

// Enable Banking as seen through ctx.fetch: one bank, one account, one booked operation.
function bankApi(calls = []) {
  return async (url, init = {}) => {
    calls.push(url);
    assert.match(init.headers?.Authorization || "", /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    if (url.endsWith("/application")) return json({ name: "App", environment: "sandbox", active: true, redirect_urls: [CALLBACK] });
    if (url.includes("/aspsps?")) return json({ aspsps: [{ name: "BNP Paribas", country: "FR", maximum_consent_validity: 90 }] });
    if (url.endsWith("/auth")) return json({ url: "https://tilisy.enablebanking.com/welcome?sessionid=x" });
    if (url.endsWith("/sessions")) return json({ session_id: "session-secret-1", access: { valid_until: "2027-01-01T00:00:00Z" }, accounts: [{ uid: "acc-1", identification_hash: "h1", name: "Compte courant", currency: "EUR", account_id: { iban: "FR7600000000001234" } }] });
    if (url.endsWith("/balances")) return json({ balances: [{ balance_type: "CLAV", balance_amount: { amount: "1500.00", currency: "EUR" } }] });
    if (url.includes("/transactions?")) return json({ transactions: [{ entry_reference: "e1", status: "BOOK", credit_debit_indicator: "DBIT", booking_date: "2026-11-02", transaction_amount: { amount: "42.00", currency: "EUR" }, creditor: { name: "SUPERMARCHE EXEMPLE" } }] });
    throw new Error(`Unexpected ${url}`);
  };
}

const ai = async ({ json: wantsJson, prompt }) => (wantsJson ? (prompt.startsWith("Groupes") ? { items: [] } : { headline: "Ok", insights: [{ title: "T", detail: "D", impact: "haut", action: "A", amount: 12.345 }] }) : "Réponse de l'IA");
const harness = (options = {}) => testPlugin(plugin, { permissions: PERMISSIONS, returns: manifest.contributes.returns, fetch: bankApi(), ai, profileId: "lea", ...options });

async function connect(budget, as = "lea") {
  const saved = await budget.route("PATCH", "/banking/config", { as, body: { appId: "app-12345678", privateKey: PEM, redirectUrl: CALLBACK } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const begun = await budget.route("POST", "/banking/connect", { as, body: { bankId: "bnp-paribas" } });
  assert.match(begun.body.url, /^https:\/\/tilisy\.enablebanking\.com\//);
  const state = Object.keys(budget.storage(as).banking).find((key) => key.startsWith("pending-")).slice(8);
  return budget.route("GET", "/banking/callback", { as, query: { code: "code-1", state } });
}

test("manifest is a valid official manifest with the permissions Budget uses", () => {
  const { errors } = validateManifest(manifest, { official: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(manifest.contributes.offline.views, ["finances"]);
  for (const route of manifest.contributes.offline.routes) assert.ok(plugin.routes[`GET ${route}`], route);
});

test("the Enable Banking key is sealed in account secrets: never in storage, never in a reply", async () => {
  const budget = harness();
  const saved = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", privateKey: PEM, redirectUrl: CALLBACK } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.status.keyStored, true);
  assert.equal(saved.body.application.active, true);
  const stored = JSON.stringify(budget.storage("lea"));
  assert.ok(!stored.includes("PRIVATE KEY"), "key in storage");
  assert.ok(!stored.includes(PEM.split("\n")[1]), "key body in storage");
  for (const path of ["/", "/overview", "/banking/status"]) assert.ok(!JSON.stringify((await budget.route("GET", path)).body).includes("PRIVATE KEY"), path);
  // Saving again without a key keeps the sealed one.
  const again = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", redirectUrl: CALLBACK } });
  assert.equal(again.body.status.keyStored, true);
  // Another account has neither the key nor the configuration.
  const other = await budget.route("GET", "/banking/status", { as: "sam" });
  assert.equal(other.body.keyStored, false);
  assert.equal(other.body.configured, false);
});

test("a bad key or a foreign redirect address is refused", async () => {
  const budget = harness();
  const bad = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", privateKey: "not a key", redirectUrl: CALLBACK } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Clé privée/);
  const foreign = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", privateKey: PEM, redirectUrl: "https://noyau.example/elsewhere" } });
  assert.equal(foreign.status, 400);
  const legacy = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", privateKey: PEM, redirectUrl: "https://noyau.example/api/finance/banking/callback" } });
  assert.equal(legacy.status, 200);
});

test("bank sign-in: the callback sends the browser back to the budget view and leaves its outcome once", async () => {
  const budget = harness();
  const back = await connect(budget);
  assert.deepEqual(back, { status: 303, body: null, redirect: { view: "finances" } });
  const outcome = (await budget.route("POST", "/banking/last-connect")).body.outcome;
  assert.equal(outcome.ok, true);
  assert.equal(outcome.bankName, "BNP Paribas");
  assert.equal((await budget.route("POST", "/banking/last-connect")).body.outcome, null);
  const status = (await budget.route("GET", "/banking/status")).body;
  assert.equal(status.connections.length, 1);
  assert.equal(JSON.stringify(status).includes("session-secret-1"), false);

  // Unknown or already used state: Noyau refuses before the plugin runs, nothing is written.
  const expired = await budget.route("GET", "/banking/callback", { query: { code: "x", state: "unknown" } });
  assert.equal(expired.status, 403);
  assert.equal(expired.body.code, "return-state");
  assert.equal((await budget.route("POST", "/banking/last-connect")).body.outcome, null);
});

test("bank return: no state, or another account's, links nothing", async () => {
  const budget = harness();
  for (const as of ["lea", "sam"]) assert.equal((await budget.route("PATCH", "/banking/config", { as, body: { appId: "app-12345678", privateKey: PEM, redirectUrl: CALLBACK } })).status, 200);
  assert.equal((await budget.route("POST", "/banking/connect", { as: "sam", body: { bankId: "bnp-paribas" } })).status, 200);
  const samState = Object.keys(budget.storage("sam").banking).find((key) => key.startsWith("pending-")).slice(8);
  const before = JSON.stringify(budget.storage("lea"));
  for (const query of [{ code: "code-1" }, { code: "code-1", state: samState }]) {
    const refused = await budget.route("GET", "/banking/callback", { as: "lea", query });
    assert.equal(refused.status, 403);
  }
  assert.equal(JSON.stringify(budget.storage("lea")), before);
  assert.equal((await budget.route("GET", "/banking/status", { as: "lea" })).body.connections.length, 0);
});

test("sync imports the account's operations; accounts never see each other's budget", async () => {
  const budget = harness();
  await connect(budget);
  const synced = await budget.route("POST", "/banking/sync", { body: { month: "2026-11" } });
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  assert.equal(synced.body.result.imported, 1);
  assert.equal(synced.body.finance.summary.currentCash, 1500);
  const lea = (await budget.route("GET", "/overview", { query: { month: "2026-11" } })).body;
  assert.equal(lea.transactions.length, 1);
  assert.ok(lea.banks.some(({ id }) => id === "bnp-paribas"));
  const sam = (await budget.route("GET", "/overview", { as: "sam", query: { month: "2026-11" } })).body;
  assert.equal(sam.transactions.length, 0);
  assert.equal(sam.banking.status.connections.length, 0);
});

test("morning sync: once a day, after 6 a.m. Paris time, only with a linked bank", async (t) => {
  const calls = [];
  const budget = harness({ fetch: bankApi(calls) });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-03T04:30:00Z") }); // 05:30 in Paris
  assert.equal((await budget.route("POST", "/banking/morning")).body.ran, false, "no bank yet");
  await connect(budget);
  assert.equal((await budget.route("POST", "/banking/morning")).body.ran, false, "before 6");
  t.mock.timers.setTime(Date.parse("2026-11-03T05:10:00Z"));
  const first = (await budget.route("POST", "/banking/morning")).body;
  assert.equal(first.ran, true);
  assert.equal(first.autoSync.date, "2026-11-03");
  assert.equal(first.autoSync.error, null);
  const reads = calls.filter((url) => url.includes("/transactions?")).length;
  assert.equal((await budget.route("POST", "/banking/morning")).body.ran, false, "once a day");
  assert.equal(calls.filter((url) => url.includes("/transactions?")).length, reads);
  t.mock.timers.setTime(Date.parse("2026-11-04T06:00:00Z"));
  assert.equal((await budget.route("POST", "/banking/morning")).body.ran, true, "next day");
});

test("modules, operations and recurring charges keep the former replies", async () => {
  const budget = harness();
  const created = await budget.route("POST", "/modules", { body: { moduleType: "recurring", name: "Loyer", amount: 800, category: "housing", dayOfMonth: 5 } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.module.id;
  assert.equal((await budget.route("PATCH", `/modules/${id}`, { body: { ...created.body.module, amount: 850 } })).body.module.amount, 850);
  assert.equal((await budget.route("DELETE", `/modules/${id}`)).status, 204);
  const added = await budget.route("POST", "/transactions", { body: { kind: "expense", amount: 12.5, description: "Café", category: "food", date: "2026-11-02" } });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal((await budget.route("DELETE", `/transactions/${added.body.transaction.id}`)).status, 204);
  assert.equal((await budget.route("DELETE", "/transactions/unknown")).status, 400);
});

test("advice and agent go through ai:complete; the agent's reply is notified", async () => {
  const notified = [];
  const budget = harness({ noyau: { notify: (args) => { notified.push(args); return null; } } });
  const advice = await budget.route("POST", "/insights", { body: { month: "2026-11" } });
  assert.equal(advice.status, 200, JSON.stringify(advice.body));
  assert.equal(advice.body.insights[0].amount, 12.35);
  assert.equal(advice.body.provider, "IA");
  assert.equal((await budget.route("GET", "/insights", { query: { month: "2026-11" } })).body.headline, "Ok");
  assert.equal((await budget.route("GET", "/insights", { query: { month: "2026-10" } })).body.headline, "");
  const answer = await budget.route("POST", "/agent/message", { body: { message: "Où part mon argent ?", month: "2026-11" } });
  assert.equal(answer.body.reply, "Réponse de l'IA");
  assert.equal(notified[0].title, "Budget · Réponse prête");
  const denied = testPlugin(plugin, { permissions: PERMISSIONS.filter((item) => item !== "ai:complete"), profileId: "lea" });
  assert.match((await denied.route("POST", "/insights", { body: {} })).body.error, /ai:complete/);
});

test("the advisor's snapshot fits Noyau's limit whatever the history", () => {
  const transactions = Array.from({ length: 6000 }, (_, index) => ({ id: `t${index}`, date: `2026-${String(1 + (index % 11)).padStart(2, "0")}-10`, amount: -10 - index, description: `COMMERCE ${index} `.repeat(3), category: "food", externalId: `x${index}`, sourceAccount: "secret-hash" }));
  const snapshot = compactPayload({ month: "2026-11", summary: {}, settings: {}, categories: [{ id: "food", label: "Courses" }], modules: [], transactions });
  assert.ok(JSON.stringify(snapshot).length <= SNAPSHOT_MAX);
  assert.ok(snapshot.transactions.length > 0);
  assert.equal(snapshot.transactions[0].date, "2026-11-10", "newest first");
  assert.ok(!JSON.stringify(snapshot).includes("secret-hash"));
  const small = compactPayload({ month: "2026-11", categories: [], transactions: transactions.slice(0, 5) });
  assert.equal(small.transactions.length, 0, "only the last six months");
});

test("the key secret has a fixed name the core import writes to", () => {
  assert.equal(KEY_SECRET, "enable-banking.key");
});

test("a rate limit reaches the page with its wait, and a refused key is not kept", async () => {
  const limited = async () => ({ ok: false, status: 429, headers: { get: (name) => (name === "retry-after" ? "0.001" : null) }, async text() { return "{}"; } });
  const budget = harness({ fetch: limited });
  const reply = await budget.route("PATCH", "/banking/config", { body: { appId: "app-12345678", privateKey: PEM, redirectUrl: CALLBACK } });
  assert.equal(reply.status, 429);
  assert.equal(reply.body.retryAfter, 15);
  const status = (await budget.route("GET", "/banking/status")).body;
  assert.equal(status.keyStored, false);
  assert.equal(status.configured, false);
  assert.equal(JSON.stringify(budget.storage("lea")).includes("app-12345678"), false);
});
