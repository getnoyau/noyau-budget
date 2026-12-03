// Budget: the month's spending and margins, bank accounts linked through Enable Banking, an agent and advice from
// Noyau's model. Each account has its own budget; the Enable Banking private key is one of its sealed secrets.
import { definePlugin } from "@noyau/plugin-sdk";
import { withAccount } from "./lib/account.js";
import { createAdvisor } from "./lib/advisor.js";
import { bankList } from "./lib/bank-catalog.js";
import { AUTO_SYNC_KEY, financePayload, monthOf, parisNow } from "./lib/payload.js";

const reply = (status, body) => ({ status, body });
const NO_CONTENT = reply(204, null);
// Service errors are the user's to read (French texts of the services); anything without a message is a 500.
const failed = (error) => {
  const status = Number.isInteger(error?.status) ? error.status : Number.isInteger(error?.statusCode) ? error.statusCode : 400;
  return reply(status, { error: String(error?.message || "Erreur.").slice(0, 300), ...(error?.retryAfter ? { retryAfter: error.retryAfter } : {}) });
};

function attachAdvisor(ctx) {
  const advisor = createAdvisor(ctx.ai);
  return (account) => {
    account.advisor = advisor;
    account.finance.setAdvisor(({ message, month, action }) => advisor.answer({ message, month, action, payload: financePayload(account, month), history: account.finance.agentHistory() }));
    account.finance.setClassifier((groups, categories) => advisor.classify(groups, categories));
  };
}

// One route: the account's budget loaded, work done, written back; errors become { error } replies.
const route = (work) => async (request, ctx) => {
  try {
    return await withAccount(ctx, (account) => work(request, ctx, account), { advisor: attachAdvisor(ctx) });
  } catch (error) {
    return failed(error);
  }
};

const overview = route(({ query }, _ctx, account) => ({ ...financePayload(account, monthOf(query?.month)), banks: bankList() }));

async function categorizeAfterSync(account, month) {
  try { return await account.finance.categorizeTransactions({ month }); } catch (error) { return { error: error.message }; }
}

export default definePlugin({
  routes: {
    "GET /": overview,
    "GET /overview": overview,
    "PATCH /settings": route(async ({ body }, _ctx, account) => {
      await account.finance.updateSettings(body || {});
      return financePayload(account, monthOf(body?.month));
    }),

    "POST /modules": route(async ({ body }, _ctx, account) => reply(201, { module: await account.finance.addModule(body || {}) })),
    "PATCH /modules/:id": route(async ({ params, body }, _ctx, account) => ({ module: await account.finance.updateModule(params.id, body || {}) })),
    "DELETE /modules/:id": route(async ({ params }, _ctx, account) => { await account.finance.removeModule(params.id); return NO_CONTENT; }),

    "POST /transactions": route(async ({ body }, _ctx, account) => reply(201, { transaction: await account.finance.addTransaction(body || {}) })),
    "PATCH /transactions/:id": route(async ({ params, body }, _ctx, account) => {
      await account.finance.assignTransactionAsset(params.id, body?.assetId || null);
      return { finance: financePayload(account, monthOf(body?.month)) };
    }),
    "DELETE /transactions/:id": route(async ({ params }, _ctx, account) => { await account.finance.removeTransaction(params.id); return NO_CONTENT; }),
    "POST /transactions/categorize": route(async ({ body }, _ctx, account) => {
      const month = monthOf(body?.month);
      const result = await account.finance.categorizeTransactions({ force: Boolean(body?.force), month: body?.all ? null : month });
      return { result, finance: financePayload(account, month) };
    }),

    "GET /banking/status": route((_request, _ctx, account) => ({ ...account.banking.status(), banks: bankList() })),
    "PATCH /banking/config": route(async ({ body }, _ctx, account) => {
      const status = await account.banking.saveConfig(body || {});
      account.finance.setAggregatorConfigured(true);
      const application = await account.banking.verify();
      return { status, application };
    }),
    "GET /banking/institutions": route(async (_request, _ctx, account) => ({ institutions: await account.banking.institutions() })),
    "POST /banking/connect": route(async ({ body }, _ctx, account) => account.banking.begin(body || {})),
    "POST /banking/sync": route(async ({ body }, _ctx, account) => {
      const month = monthOf(body?.month);
      const result = await account.banking.sync(body?.bankId || null);
      const categorization = await categorizeAfterSync(account, month);
      return { result, categorization, finance: financePayload(account, month), banking: account.banking.status() };
    }),
    // First open of the day after 6 a.m. (Paris): the linked accounts are read once, then sorted.
    "POST /banking/morning": route(async ({ body }, _ctx, account) => {
      const { date, hour } = parisNow();
      const state = account.bankingStore.get(AUTO_SYNC_KEY);
      if (hour < 6 || state?.date === date || !account.banking.status().connections.length) return { ran: false, autoSync: state || null };
      let next;
      try {
        const result = await account.banking.sync(null);
        const categorization = await categorizeAfterSync(account, monthOf(body?.month));
        next = { date, at: new Date().toISOString(), imported: result.imported || 0, updated: result.updated || 0, categorized: categorization?.categorized || 0, error: null };
      } catch (error) {
        next = { date, at: new Date().toISOString(), imported: 0, updated: 0, categorized: 0, error: String(error.message).slice(0, 300) };
      }
      await account.bankingStore.set(AUTO_SYNC_KEY, next);
      return { ran: true, autoSync: next, finance: financePayload(account, monthOf(body?.month)) };
    }),
    "DELETE /banking/connections/:bankId": route(async ({ params }, _ctx, account) => { await account.banking.disconnect(params.bankId); return NO_CONTENT; }),
    // The bank sends the browser back here; Noyau then opens the budget view (it builds that address itself).
    "GET /banking/callback": async ({ query }, ctx) => {
      let outcome;
      try {
        outcome = await withAccount(ctx, async (account) => {
          const connection = await account.banking.complete({ code: query?.code, state: query?.state, error: query?.error, errorDescription: query?.error_description });
          return { ok: true, bankName: connection.bankName, at: new Date().toISOString() };
        });
      } catch (error) {
        outcome = { ok: false, error: String(error?.message || "Connexion bancaire impossible.").slice(0, 300), at: new Date().toISOString() };
      }
      if (ctx.profile?.id) await ctx.storage.set("lastConnect", outcome);
      return { status: 303, body: null, redirect: { view: "finances" } };
    },
    // The outcome of the last bank sign-in, shown once by the page.
    "POST /banking/last-connect": async (_request, ctx) => {
      const outcome = await ctx.storage.get("lastConnect");
      if (outcome) await ctx.storage.delete("lastConnect");
      return { outcome: outcome || null };
    },

    "GET /insights": async ({ query }, ctx) => {
      const month = monthOf(query?.month);
      const cached = await ctx.storage.get("insights");
      return cached?.month === month ? cached : { month, insights: [], headline: "", generatedAt: null, provider: null };
    },
    "POST /insights": route(async ({ body }, ctx, account) => {
      const month = monthOf(body?.month);
      const result = await account.advisor.insights({ month, payload: financePayload(account, month) });
      const payload = { ...result, month, provider: "IA", generatedAt: new Date().toISOString() };
      await ctx.storage.set("insights", payload);
      return payload;
    }),
    "POST /agent/message": route(async ({ body }, ctx, account) => {
      const result = await account.finance.financeAgent(body?.message, monthOf(body?.month));
      ctx.noyau.notify({ title: "Budget · Réponse prête", body: result.reply.slice(0, 180) }).catch(() => {});
      return result;
    }),
    "DELETE /recurring/:id": route(async ({ params }, _ctx, account) => { await account.finance.removeRecurring(params.id); return NO_CONTENT; }),
  },
});
