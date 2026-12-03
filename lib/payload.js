// The budget page's payload: the finance service's month plus what the linked bank accounts say right now.
export const AUTO_SYNC_KEY = "auto-sync";

export function parisNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), month: `${parts.year}-${parts.month}` };
}

export const currentMonthParis = (date = new Date()) => parisNow(date).month;
export const monthOf = (value, date = new Date()) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || "")) ? String(value) : currentMonthParis(date));

const SAVINGS_ACCOUNT = /livret|\blep\b|\bldds?\b|\bpel\b|\bcel\b|epargne|épargne/i;
const INVESTED_ACCOUNT = /\bpea\b|assurance vie|compte titres|\btitres\b|bourse|\bper\b/i;
const round = (value) => Math.round(value * 100) / 100;
const sum = (items, pick) => round(items.reduce((total, item) => total + pick(item), 0));

export function financePayload({ finance, banking }, month = currentMonthParis()) {
  const payload = finance.payload(month);
  const status = banking.status();
  const thisMonth = month === currentMonthParis();
  const currentAccounts = status.connections.flatMap((connection) => connection.accounts
    .filter((account) => Number.isFinite(account.balance) && account.balanceType !== "OTHR" && !/carte|livret|\blep\b|\bpea\b|epargne|assurance vie|compte titres/i.test(account.name))
    .map((account) => ({ bank: connection.bankName, name: account.name, balance: account.balance, currency: account.currency, balanceAt: account.balanceAt })));
  const currentCash = sum(currentAccounts, (account) => account.balance);
  // Savings and investments follow the real balances: a transfer to a savings book shows without typing it.
  const savingsAccounts = status.connections.flatMap((connection) => connection.accounts
    .filter((account) => Number.isFinite(account.balance) && account.balanceType !== "OTHR" && (SAVINGS_ACCOUNT.test(account.name) || INVESTED_ACCOUNT.test(account.name)))
    .map((account) => ({
      id: `bank-${connection.bankName}-${account.name}`.replace(/\s+/g, "-").toLowerCase(),
      name: account.name,
      institution: connection.bankName,
      amount: account.balance,
      bucket: INVESTED_ACCOUNT.test(account.name) ? "invested" : "liquid",
      balanceAt: account.balanceAt,
      source: "banque",
    })));
  const manualAssets = payload.summary.assets.entries.filter((asset) => !savingsAccounts.some((account) => account.name.toLowerCase() === asset.name.toLowerCase()));
  const assetEntries = [...savingsAccounts, ...manualAssets];
  const bucket = (name) => sum(assetEntries.filter((item) => item.bucket === name), (item) => item.amount);
  const assets = savingsAccounts.length
    ? { liquid: bucket("liquid"), invested: bucket("invested"), total: sum(assetEntries, (item) => item.amount), entries: assetEntries, source: "banque" }
    : { ...payload.summary.assets, source: "modules" };
  // What went to savings this month, internal transfers included.
  const savedThisMonth = sum(payload.transactions.filter((item) => item.date.startsWith(month) && item.excluded && item.exclusionReason === "placement" && item.amount < 0), (item) => Math.abs(item.amount));
  const expectedIncomeRemaining = thisMonth ? Math.max(0, round(payload.summary.inferredIncome - payload.summary.recordedSalary)) : 0;
  const forecastBalance = round(currentCash + expectedIncomeRemaining - payload.summary.remainingPlannedExpenses);
  const cashSafeToSpend = Math.max(0, round(forecastBalance - payload.summary.safetyBuffer - payload.summary.protectedSavings));
  const safeToSpend = currentAccounts.length && thisMonth ? Math.max(0, Math.min(cashSafeToSpend, payload.summary.safeToSpend)) : payload.summary.safeToSpend;
  const dailyAllowance = payload.summary.daysRemaining ? round(safeToSpend / payload.summary.daysRemaining) : 0;
  const warnings = payload.summary.warnings.filter(({ id }) => id !== "safe-spend");
  if (payload.summary.income > 0 && safeToSpend === 0) warnings.push({ id: "safe-spend", tone: "danger", title: "Pause dépenses libres", detail: "Solde prévu réservé aux charges, imprévus et épargne soutenable." });
  const lastSyncAt = status.connections.map((connection) => connection.lastSyncAt).filter(Boolean).sort().at(-1) || null;
  return {
    ...payload,
    month,
    summary: { ...payload.summary, currentCash, currentAccounts, savingsAccounts, assets, savedThisMonth, expectedIncomeRemaining, forecastBalance, safeToSpend, dailyAllowance, warnings },
    banking: { ...payload.banking, status, lastSyncAt, autoSync: banking.store.get(AUTO_SYNC_KEY) || null },
  };
}
