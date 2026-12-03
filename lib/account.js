// One account's budget, loaded from the plugin storage for one request and written back if it changed.
// Calls of one account run one after the other, so two tabs cannot overwrite each other's writes.
import { EnableBankingService } from "./enable-banking.js";
import { FinanceService, setCategoryTerms } from "./finance-service.js";
import { setBanks } from "./bank-catalog.js";

export const KEY_SECRET = "enable-banking.key";

// The store interface the services were written against (get/set/setMany/remove/all), over a plain object.
export function memoryStore(initial = {}) {
  const data = { ...(initial && typeof initial === "object" ? initial : {}) };
  const store = {
    dirty: false,
    get: (id) => data[id] ?? null,
    all: () => ({ ...data }),
    async set(id, value) { data[id] = value; store.dirty = true; },
    async setMany(entries) { for (const [id, value] of entries) data[id] = value; store.dirty = true; },
    async remove(id) { delete data[id]; store.dirty = true; },
    toJSON: () => data,
  };
  return store;
}

const queues = new Map();
function serial(profileId, work) {
  const run = (queues.get(profileId) || Promise.resolve()).catch(() => {}).then(work);
  const tail = run.catch(() => {});
  queues.set(profileId, tail);
  tail.then(() => { if (queues.get(profileId) === tail) queues.delete(profileId); });
  return run;
}

// Admin overrides shared by every account: merchants per category, and the bank list.
async function loadOverrides(ctx) {
  const [categories, banks] = await Promise.all([ctx.sharedStorage.get("categories"), ctx.sharedStorage.get("banks")]);
  setCategoryTerms(categories || {});
  setBanks(Array.isArray(banks) ? banks : []);
}

export function withAccount(ctx, work, { advisor = null } = {}) {
  const profileId = ctx.profile?.id;
  if (!profileId) throw Object.assign(new Error("Compte inconnu."), { status: 401 });
  return serial(profileId, async () => {
    await loadOverrides(ctx);
    const [financeData, bankingData, key] = await Promise.all([ctx.storage.get("finance"), ctx.storage.get("banking"), ctx.accountSecrets.get(KEY_SECRET)]);
    const financeStore = memoryStore(financeData);
    const bankingStore = memoryStore(bankingData);
    const finance = new FinanceService({ store: financeStore });
    await finance.migrateLegacyModules();
    const banking = new EnableBankingService({
      store: bankingStore,
      finance,
      key,
      saveKey: (pem) => ctx.accountSecrets.set(KEY_SECRET, pem),
      newState: () => ctx.returns.state(),
      fetchImpl: (url, init) => ctx.fetch(url, init),
    });
    finance.setAggregatorConfigured(banking.configured());
    const account = { profileId, finance, banking, financeStore, bankingStore };
    if (advisor) advisor(account);
    try {
      return await work(account);
    } finally {
      if (financeStore.dirty) await ctx.storage.set("finance", financeStore.toJSON());
      if (bankingStore.dirty) await ctx.storage.set("banking", bankingStore.toJSON());
    }
  });
}
