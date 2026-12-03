// The budget agent, the month's advice and the sorting of bank operations, through Noyau's model (ai:complete).
// Noyau takes at most 60 000 characters per call: the snapshot keeps the recent months and shrinks until it fits.
export const SNAPSHOT_MAX = 42_000;
const IMPACTS = ["haut", "moyen", "bas"];

const shiftMonth = (month, delta) => {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
};

// Recent operations only, without ids or bank references; fewer months, then the oldest operations, until it fits.
export function compactPayload(payload, max = SNAPSHOT_MAX) {
  const labels = Object.fromEntries((payload.categories || []).map(({ id, label }) => [id, label]));
  const month = payload.month || new Date().toISOString().slice(0, 7);
  const operations = (payload.transactions || [])
    .map(({ id: _id, createdAt: _created, updatedAt: _updated, externalId: _external, sourceAccount: _source, ...transaction }) => ({ ...transaction, categoryLabel: labels[transaction.category] || transaction.category }))
    .sort((left, right) => String(right.date).localeCompare(String(left.date)));
  const base = {
    summary: payload.summary,
    settings: payload.settings,
    categories: payload.categories,
    modules: (payload.modules || []).map(({ id: _id, createdAt: _created, updatedAt: _updated, ...module }) => module),
  };
  for (const months of [6, 4, 3, 2, 1]) {
    const from = shiftMonth(month, -(months - 1));
    const kept = operations.filter((item) => String(item.date).slice(0, 7) >= from);
    const snapshot = { ...base, transactions: kept, transactionsFrom: from };
    if (JSON.stringify(snapshot).length <= max) return snapshot;
  }
  const snapshot = { ...base, transactions: [], transactionsFrom: month, transactionsCut: true };
  let size = JSON.stringify(snapshot).length;
  for (const item of operations) {
    const cost = JSON.stringify(item).length + 1;
    if (size + cost > max) break;
    snapshot.transactions.push(item);
    size += cost;
  }
  return snapshot;
}

const RULES = [
  "Dates carte déjà corrigées vers la date d'achat. Doublons carte, transferts internes, placements et cartes professionnelles sont exclus du budget personnel.",
  "Trésorerie disponible = comptes courants + actifs liquides. Les actifs investis (PEA, assurance vie, compte titres) restent bloqués : jamais comptés comme argent disponible.",
];

export function createAdvisor(ai) {
  const complete = (options) => ai.complete(options);

  async function answer({ message, month, payload, history = [], action = null }) {
    const recent = history.filter(({ content }) => !String(content).startsWith("Commande non comprise.")).slice(-12).map(({ role, content }) => ({ role, content: String(content).slice(0, 800) }));
    const reply = await complete({
      system: [
        "Tu es l'agent Budget de Noyau.",
        "Réponds dans la langue de l'utilisateur, directement, en texte brut sans Markdown, avec des montants exacts. Distingue dépenses réelles, dépenses prévues, solde bancaire actuel et estimation.",
        "Explique les calculs avec les catégories responsables. Ne donne pas de conseil financier certain. Réponds uniquement depuis le snapshot fourni.",
        ...RULES,
      ].join("\n"),
      prompt: [
        action ? `Action locale déjà exécutée : ${action}` : "Aucune action locale exécutée pour ce message.",
        `Mois demandé : ${month}`,
        `Conversation récente : ${JSON.stringify(recent)}`,
        `Snapshot financier : ${JSON.stringify(compactPayload(payload))}`,
        `Message : ${String(message).slice(0, 2000)}`,
      ].join("\n\n"),
      maxTokens: 1200,
    });
    return String(reply.text || "").trim().slice(0, 5000) || "Pas de réponse.";
  }

  async function insights({ month, payload }) {
    const reply = await complete({
      system: [
        "Tu es analyste budget personnel. Tu produis des conseils concrets, chiffrés et actionnables depuis un snapshot réel.",
        "Interdits : généralités, conseils d'investissement, promesses de rendement, jugements moraux.",
        "Chaque conseil cite un montant réel du snapshot, la catégorie ou le contrat concerné, et une action précise réalisable ce mois.",
        "Compare le mois à l'historique fourni : dérives, contrats redondants, charges en hausse, marges de manœuvre.",
        ...RULES,
        "3 à 6 conseils par impact décroissant, en français, texte brut. amount = euros concernés.",
        'Réponds uniquement en JSON : {"headline": string, "insights": [{"title": string, "detail": string, "impact": "haut"|"moyen"|"bas", "action": string, "amount": number}]}',
      ].join("\n"),
      prompt: `Mois analysé : ${month}\n\nSnapshot financier : ${JSON.stringify(compactPayload(payload))}`,
      json: true,
      maxTokens: 2000,
    });
    const parsed = reply.json && typeof reply.json === "object" ? reply.json : {};
    return {
      headline: String(parsed.headline || "").slice(0, 300),
      insights: (Array.isArray(parsed.insights) ? parsed.insights : []).slice(0, 6).map((item) => ({
        title: String(item?.title || "").slice(0, 120),
        detail: String(item?.detail || "").slice(0, 600),
        impact: IMPACTS.includes(item?.impact) ? item.impact : "moyen",
        action: String(item?.action || "").slice(0, 300),
        amount: Number.isFinite(Number(item?.amount)) ? Math.round(Number(item.amount) * 100) / 100 : null,
      })),
    };
  }

  // The finance service hands groups of at most 20 operations.
  async function classify(groups, categories) {
    const allowed = ["income", ...categories.map(({ id }) => id)];
    const reply = await complete({
      system: [
        "Tu classes des opérations bancaires françaises. Exactement une sortie par id.",
        `Catégories : ${JSON.stringify(categories.map(({ id, label }) => ({ id, label })))}. income = salaire, vrai revenu, don reçu. Un crédit AVOIR/REM/remboursement reprend la catégorie de l'achat, jamais income.`,
        "Abonnements : offres bancaires et cartes, télécom, logiciels, salles de sport, services mensuels. Frais bancaires : commissions et agios ponctuels. Virement externe : argent envoyé à un tiers. Autres seulement si impossible.",
        "recurring=true si répétition mensuelle observée ou prélèvement vraisemblablement récurrent (mois, count et net mensuel fournis).",
        `Réponds uniquement en JSON : {"items": [{"id": string, "category": ${allowed.map((id) => `"${id}"`).join("|")}, "recurring": boolean, "reason": string}]}`,
      ].join("\n"),
      prompt: `Groupes : ${JSON.stringify(groups)}`,
      json: true,
      maxTokens: 2500,
    });
    const items = Array.isArray(reply.json?.items) ? reply.json.items : [];
    return items.filter((item) => item && typeof item.id === "string");
  }

  return { answer, insights, classify };
}
