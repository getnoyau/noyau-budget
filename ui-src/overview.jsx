import React, { useEffect, useState } from "react";
import { noyau } from "./bridge.js";
import { t, tCount } from "./i18n.js";
import { categoryLabel, dateTime, exclusionLabel, money, operationDate, shortDate, signedMoney } from "./format.js";
import { CardHead, Empty, Field, Fold, Loading, Notice } from "./ui.jsx";

function settingsForm(settings) {
  if (!settings) return null;
  return {
    ...settings,
    savingsGoal: String(settings.savingsGoal || ""),
    safetyBuffer: String(settings.safetyBuffer || ""),
    budgets: Object.fromEntries(Object.entries(settings.budgets || {}).map(([id, value]) => [id, String(value || "")])),
  };
}

const EMPTY_INSIGHTS = { insights: [], headline: "", generatedAt: null, provider: null };
const IMPACT = { haut: "high", moyen: "medium", bas: "low" };

function AdvicePanel({ month, online }) {
  const [state, setState] = useState(EMPTY_INSIGHTS);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    setLoaded(false);
    noyau.request(`/insights?month=${encodeURIComponent(month)}`)
      .then((next) => { if (!stopped) setState(next || EMPTY_INSIGHTS); })
      .catch(() => { if (!stopped) setState(EMPTY_INSIGHTS); })
      .finally(() => { if (!stopped) setLoaded(true); });
    return () => { stopped = true; };
  }, [month]);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      setState(await noyau.request("/insights", { method: "POST", body: { month } }));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="bd-card">
    <CardHead title={t("Conseils IA")} subtitle={state.generatedAt ? t("Analyse du {0}", dateTime(state.generatedAt)) : t("Analyse à la demande du mois complet")}>
      <button type="button" className="bd-button ghost" onClick={refresh} disabled={busy || !online}>{busy ? t("Analyse…") : state.generatedAt ? t("Actualiser") : t("Analyser")}</button>
    </CardHead>
    <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
    {state.headline && <p className="bd-headline">{state.headline}</p>}
    <div className="bd-list">
      {state.insights.map((item) => <article className={`bd-advice ${IMPACT[item.impact] || "medium"}`} key={item.title}>
        <header><strong>{item.title}</strong>{Number.isFinite(item.amount) && <b className="bd-amount">{money(item.amount)}</b>}</header>
        <p>{item.detail}</p>
        {item.action && <small>→ {item.action}</small>}
      </article>)}
      {busy && <Loading>{t("L'IA lit le mois complet, comptez 30 à 60 secondes.")}</Loading>}
      {!busy && !loaded && <Loading />}
      {!busy && loaded && !state.insights.length && <Empty>{t("Aucune analyse pour l'instant. Lancez-la quand vous voulez un avis chiffré.")}</Empty>}
    </div>
  </section>;
}

function Metric({ label, value, detail, tone = "", onClick, expanded }) {
  const body = <><small>{label}</small><strong>{value}</strong><span>{detail}</span></>;
  return onClick
    ? <button type="button" className={`bd-metric ${tone}`} onClick={onClick} aria-expanded={expanded}>{body}</button>
    : <article className={`bd-metric ${tone}`}>{body}</article>;
}

const Line = ({ title, detail, amount, tone = "" }) => <article className="bd-row">
  <span className="bd-row-text"><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
  <b className={`bd-amount ${tone}`}>{amount}</b>
</article>;

export function OverviewSection({ data, month, online, setFinance, onTab }) {
  const [settings, setSettings] = useState(() => settingsForm(data?.settings));
  const [saving, setSaving] = useState(false);
  const [showPlanned, setShowPlanned] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => { if (data?.settings) setSettings(settingsForm(data.settings)); }, [data?.settings]);

  if (!data || !settings) return <Loading>{t("Chargement du budget…")}</Loading>;
  const { summary } = data;
  const categories = data.categories || [];
  const plan = summary.monthlyPlan;

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSaved("");
    try {
      const payload = await noyau.request("/settings", {
        method: "PATCH",
        body: {
          month,
          savingsGoal: Number(settings.savingsGoal || 0),
          safetyBuffer: Number(settings.safetyBuffer || 0),
          emergencyMonths: Number(settings.emergencyMonths),
          budgets: Object.fromEntries(Object.entries(settings.budgets).map(([id, value]) => [id, Number(value || 0)])),
        },
      });
      setFinance(payload);
      setSaved(t("Plan enregistré."));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSaving(false);
    }
  }

  function realisticBudgets() {
    setSettings((current) => ({
      ...current,
      budgets: Object.fromEntries(categories.map((category) => [category.id, String(plan.categoryLimits[category.id] || current.budgets[category.id] || "")])),
    }));
    setSaved(t("Limites réalistes proposées : enregistrez le plan pour les garder."));
  }

  const confidence = { low: t("provisoire"), medium: t("correcte"), high: t("solide") }[summary.dataConfidence] || t("provisoire");
  const planned = categories.map((category) => ({ ...category, ...summary.categoryPlans[category.id] })).filter(({ remaining }) => remaining > 0).sort((a, b) => b.remaining - a.remaining);
  const expenses = data.transactions.filter((item) => !item.excluded && item.amount < 0);
  const spent = categories.map((category) => ({
    category,
    spent: summary.spentByCategory[category.id] || 0,
    items: expenses.filter((item) => item.category === category.id).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)),
  })).filter(({ spent: total, items }) => total > 0 || items.length).sort((a, b) => b.spent - a.spent);
  const excluded = data.transactions.filter(({ excluded: out }) => out);
  const plannedDetail = (category) => category.budget
    ? t("budget {0}", money(category.budget))
    : category.recurringExpected > category.spent ? t("charge connue {0}", money(category.recurringExpected))
      : category.essential ? t("historique {0} + rythme réel", money(category.historicalAverage)) : t("rythme réel du mois");
  const basisLabel = (basis) => (basis === "budget" ? t("budget configuré") : basis === "configured" ? t("charge configurée") : t("médiane sur 3 mois"));

  return <div className="bd-stack">
    <section className="bd-metrics">
      <Metric label={t("Solde des comptes courants")} value={money(summary.currentCash)} tone={summary.currentCash >= 0 ? "positive" : "negative"} detail={tCount(summary.currentAccounts.length, "{0} compte bancaire", "{0} comptes bancaires")} />
      <Metric label={t("Encore prévu")} value={money(summary.remainingPlannedExpenses)} detail={showPlanned ? t("Masquer le détail") : t("Détail par catégorie")} onClick={() => setShowPlanned((value) => !value)} expanded={showPlanned} />
      <Metric label={t("Budget du mois")} value={money(summary.expenses)} detail={t("payés · {0} prévus", money(summary.projectedExpenses))} onClick={() => { setAccountsOpen(true); requestAnimationFrame(() => document.getElementById("bd-accounts")?.scrollIntoView({ behavior: "smooth", block: "start" })); }} expanded={accountsOpen} />
      <Metric label={t("Encore dépensable")} value={money(summary.safeToSpend)} tone={summary.safeToSpend > 0 ? "positive accent" : "negative"} detail={t("{0} / jour sans toucher aux réserves", money(summary.dailyAllowance))} />
    </section>

    {showPlanned && <section className="bd-card">
      <CardHead title={t("Dépenses encore prévues")} subtitle={t("Projection restante, hors dépenses déjà faites")}><b className="bd-amount">{money(summary.remainingPlannedExpenses)}</b></CardHead>
      <div className="bd-list">
        {planned.map((category) => <Line key={category.id} title={t(category.label)} detail={`${t("{0} déjà dépensés", money(category.spent))} · ${plannedDetail(category)}`} amount={`+ ${money(category.remaining)}`} />)}
        {!planned.length && <Empty>{t("Aucune dépense supplémentaire projetée.")}</Empty>}
      </div>
      <p className="bd-foot">{t("Total probable du mois : {0} = réel {1} + encore prévu {2}.", money(summary.projectedExpenses), money(summary.expenses), money(summary.remainingPlannedExpenses))}</p>
    </section>}

    <Fold id="bd-accounts" title={t("Comptes courants et budget du mois")} subtitle={t("Soldes bancaires réels, placements exclus")} aside={<b className="bd-amount">{money(summary.currentCash)}</b>} open={accountsOpen} onToggle={setAccountsOpen}>
      <div className="bd-list">
        {summary.currentAccounts.map((account) => <Line key={`${account.bank}-${account.name}`} title={account.bank} detail={`${account.name} · ${account.balanceAt ? t("actualisé le {0}", shortDate(account.balanceAt)) : t("date inconnue")}`} amount={money(account.balance)} tone={account.balance >= 0 ? "income" : "expense"} />)}
        {!summary.currentAccounts.length && <Empty>{t("Aucun solde bancaire disponible.")}</Empty>}
      </div>
      <div className="bd-subhead">
        <span className="bd-head-text"><strong>{t("Budget du mois")}</strong><small>{tCount(expenses.length, "{0} paiement", "{0} paiements")} · {t("transferts exclus")} · {t("{0} payés", money(summary.expenses))}</small></span>
        <button type="button" className="bd-button ghost" onClick={realisticBudgets} disabled={!online}>{t("Limites réalistes")}</button>
      </div>
      <div className="bd-list">
        {spent.map(({ category, spent: total, items }) => {
          const budget = Number(settings.budgets[category.id] || 0);
          const categoryPlan = summary.categoryPlans[category.id] || {};
          const limit = budget || plan.categoryLimits[category.id];
          const ratio = limit ? Math.round((total / limit) * 100) : 0;
          return <details className="bd-budget" key={category.id}>
            <summary>
              <span className="bd-row-text">
                <strong>{t(category.label)}{categoryPlan.essential && <em className="bd-tag">{t("essentiel")}</em>}</strong>
                <small>{t("{0} payé · {1} prévu", money(total), money(categoryPlan.projected))} · {limit ? t("limite {0}", money(limit)) : t("sans limite")}</small>
                <span className="bd-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, ratio)}%` }} className={ratio >= 100 ? "over" : ratio >= 80 ? "near" : ""} /></span>
              </span>
              <b className="bd-count">{items.length}</b>
            </summary>
            <div className="bd-budget-body">{items.map((item) => <Line key={item.id} title={item.description} detail={`${operationDate(item)}${item.account ? ` · ${item.account}` : ""}`} amount={signedMoney(item.amount)} tone="expense" />)}
              {!items.length && <Empty>{t("Aucun paiement dans cette catégorie.")}</Empty>}</div>
          </details>;
        })}
        {!spent.length && <Empty>{t("Aucune dépense payée ce mois-ci.")}</Empty>}
      </div>
    </Fold>

    <Fold title={t("Plan mensuel conseillé")} subtitle={t("Répartition du salaire de {0}", money(plan.income))} aside={<span className="bd-pill ok">{t("Épargner {0}", money(plan.recommendedSavings))}</span>}>
      <p className="bd-lead">{t("{0} de charges + {1} de dépenses courantes + {2} d'épargne + {3} libres = {4} de salaire. Le coussin de {5} est un stock déjà en banque, il ne se prélève pas chaque mois.", money(plan.fixedCosts), money(plan.flexibleLimit), money(plan.recommendedSavings), money(plan.unallocated), money(plan.income), money(plan.safetyBuffer))}</p>
      <div className="bd-tiles">
        <Metric label={t("Charges fixes")} value={money(plan.fixedCosts)} detail={t("Logement, contrats, taxes")} />
        <Metric label={t("Virement {0}", plan.flexibleAccount || "")} value={money(plan.flexibleLimit)} detail={t("Plafond des dépenses courantes")} />
        <Metric label={t("Épargne automatique")} value={money(plan.recommendedSavings)} tone="positive" detail={t("Objectif soutenable calculé")} />
        <Metric label={t("Non alloué")} value={money(plan.unallocated)} detail={t("Marge restante du salaire")} />
      </div>
      <details className="bd-sub"><summary>{t("Charges fixes retenues · {0}", money(plan.fixedCosts))}</summary><div className="bd-list">
        {plan.fixedChargeBreakdown.map((item) => <Line key={item.category} title={categoryLabel(categories, item.category)} detail={`${basisLabel(item.basis)} · ${t("ce mois {0}", money(item.current))}${item.contracts.length ? ` · ${item.contracts.map(({ name }) => name).join(", ")}` : ""}`} amount={money(item.amount)} />)}
      </div></details>
      <details className="bd-sub"><summary>{t("Limites fixes et enveloppe")}</summary><div className="bd-list">
        {categories.filter(({ id }) => plan.categoryLimits[id] > 0).map((category) => <Line key={category.id} title={t(category.label)} amount={money(plan.categoryLimits[category.id])} />)}
      </div></details>
      <details className="bd-sub"><summary>{t("Récurrents détectés · {0}", summary.detectedRecurring.length)}</summary><div className="bd-list">
        {summary.detectedRecurring.map((item) => <Line key={item.id} title={item.name} detail={`${categoryLabel(categories, item.category)} · ${tCount(item.months, "{0} mois", "{0} mois")}`} amount={t("{0} / mois", money(item.monthlyNet))} />)}
        {!summary.detectedRecurring.length && <Empty>{t("Aucune dépense récurrente détectée.")}</Empty>}
      </div></details>
      {summary.spendingEnvelopes[0] && <p className="bd-foot">{t("{0} : médiane historique {1} · plafond conseillé −10 % {2}. Toutes les dépenses variables passent ici ; un achat ailleurs s'ajoute au plafond.", summary.spendingEnvelopes[0].name, money(summary.spendingEnvelopes[0].historicalMedian), money(summary.spendingEnvelopes[0].recommendedFunding))}</p>}
    </Fold>

    <Fold title={t("Calcul réaliste")} subtitle={t("Chaque euro protégé avant les dépenses libres")} aside={<span className={`bd-pill ${summary.dataConfidence === "high" ? "ok" : summary.dataConfidence === "medium" ? "" : "wait"}`}>{t("Fiabilité {0}", confidence)}</span>}>
      <div className="bd-columns">
        <div className="bd-equation">
          <Line title={summary.incomeSource === "history" ? t("Salaire estimé · {0} mois", summary.incomeHistoryMonths) : t("Revenus reçus")} amount={money(summary.income)} />
          <Line title={t("Déjà dépensé")} amount={`− ${money(summary.expenses)}`} />
          <Line title={t("Charges essentielles restantes")} amount={`− ${money(summary.futureEssentialExpenses)}`} />
          <Line title={summary.safetyBufferAutomatic ? t("Réserve imprévus (auto)") : t("Réserve imprévus (fixe)")} amount={`− ${money(summary.safetyBuffer)}`} />
          <Line title={t("Épargne soutenable protégée")} amount={`− ${money(summary.protectedSavings)}`} />
          {summary.spendingEnvelopes.map((envelope) => <Line key={envelope.id} title={t("{0} restante", envelope.name)} amount={signedMoney(envelope.remaining)} tone={envelope.remaining < 0 ? "expense" : "income"} />)}
          {summary.flexibleBudgetApplied && <Line title={t("Plafond des budgets libres")} amount={money(summary.flexibleBudgetRemaining)} />}
        </div>
        <div className="bd-forecast">
          <small>{t("Projection fin de mois")}</small>
          <strong>{money(summary.projectedExpenses)}</strong>
          <span>{t("dépenses probables")}</span>
          <b className={`bd-amount ${summary.projectedSavings >= 0 ? "income" : "expense"}`}>{signedMoney(summary.projectedSavings)}</b>
          <span>{summary.projectedSavings >= 0 ? t("marge avant imprévus") : t("déficit projeté")}</span>
          <p>{t("{0} mois d'historique · {1} opérations utiles · {2} transferts ignorés", summary.historyMonths, summary.transactionCount, summary.excludedTransactionCount)}</p>
        </div>
      </div>
    </Fold>

    <Fold title={t("Actifs suivis")} subtitle={`${summary.assets.source === "banque" ? t("Soldes réels des livrets et placements") : t("Épargne disponible et placements, hors comptes courants")}${summary.savedThisMonth > 0 ? ` · ${t("{0} placés ce mois-ci", money(summary.savedThisMonth))}` : ""}`} aside={<span className="bd-split"><b className="bd-amount">{t("{0} dispo", money(summary.assets.liquid))}</b><small className="bd-amount">{t("{0} investi", money(summary.assets.invested))}</small></span>}>
      <div className="bd-list">
        {summary.assets.entries.map((asset) => <Line key={asset.id} title={asset.name} detail={[asset.bucket === "liquid" ? t("Disponible") : t("Investi · non mobilisable"), asset.institution, asset.source === "banque" ? t("solde bancaire") : "", asset.contributions ? t("{0} depuis la saisie", signedMoney(asset.contributions)) : ""].filter(Boolean).join(" · ")} amount={money(asset.amount)} />)}
        {!summary.assets.entries.length && <Empty>{t("Aucun actif configuré.")}</Empty>}
      </div>
      <div className="bd-form-actions"><button type="button" className="bd-button ghost" onClick={() => onTab("modules")}>{t("Gérer les modules")}</button></div>
    </Fold>

    <div className="bd-columns">
      <AdvicePanel month={month} online={online} />
      <Fold title={t("Alertes et leviers")} subtitle={t("Repères automatiques, pas un conseil financier")} aside={<b className="bd-count">{summary.warnings.length + summary.recommendations.length}</b>}>
        <div className="bd-list">
          {summary.warnings.map((warning) => <article className={`bd-alert ${warning.tone || ""}`} key={warning.id}><span className="bd-row-text"><strong>{warning.title}</strong><small>{warning.detail}</small></span></article>)}
          {summary.recommendations.map((recommendation, index) => <article className="bd-alert tip" key={recommendation}><span className="bd-row-text"><strong>{t("Optimisation {0}", index + 1)}</strong><small>{recommendation}</small></span></article>)}
          {!summary.warnings.length && !summary.recommendations.length && <Empty>{t("Importez des opérations pour générer l'analyse.")}</Empty>}
        </div>
      </Fold>
    </div>

    <Fold title={t("Virements et mouvements exclus")} subtitle={t("{0} ce mois-ci · ni revenu ni dépense", summary.excludedTransactionCount)}>
      <div className="bd-list">
        {excluded.map((item) => <Line key={item.id} title={item.description} detail={`${operationDate(item)}${item.account ? ` · ${item.account}` : ""} · ${exclusionLabel(item.exclusionReason)}`} amount={signedMoney(item.amount)} tone={item.amount >= 0 ? "income" : "expense"} />)}
        {!excluded.length && <Empty>{t("Aucun mouvement exclu.")}</Empty>}
      </div>
    </Fold>

    <Fold title={t("Réglages du plan mensuel")} subtitle={t("Base du calcul de l'épargne et limites par catégorie")}>
      <form onSubmit={saveSettings}>
        <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
        <Notice tone="success" onClose={() => setSaved("")}>{saved}</Notice>
        <fieldset disabled={!online || saving}>
          <div className="bd-grid">
            <Field label={t("Objectif d'épargne par mois")}><input className="bd-input" type="number" min="0" step="0.01" inputMode="decimal" value={settings.savingsGoal} onChange={(event) => setSettings({ ...settings, savingsGoal: event.target.value })} placeholder="0" /></Field>
            <Field label={t("Réserve imprévus (0 = auto)")}><input className="bd-input" type="number" min="0" step="0.01" inputMode="decimal" value={settings.safetyBuffer} onChange={(event) => setSettings({ ...settings, safetyBuffer: event.target.value })} placeholder={t("Auto")} /></Field>
            <Field label={t("Fonds de sécurité")}>
              <select className="bd-select" value={settings.emergencyMonths} onChange={(event) => setSettings({ ...settings, emergencyMonths: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 9, 12].map((value) => <option key={value} value={value}>{tCount(value, "{0} mois", "{0} mois")}</option>)}
              </select>
            </Field>
          </div>
          <div className="bd-grid compact">
            {categories.map((category) => <Field key={category.id} label={t(category.label)}><input className="bd-input" type="number" min="0" step="0.01" inputMode="decimal" value={settings.budgets[category.id] ?? ""} onChange={(event) => setSettings({ ...settings, budgets: { ...settings.budgets, [category.id]: event.target.value } })} placeholder={t("Budget")} /></Field>)}
          </div>
          <div className="bd-form-actions"><button type="submit" className="bd-button primary">{saving ? t("Enregistrement…") : t("Enregistrer le plan")}</button></div>
        </fieldset>
      </form>
    </Fold>
  </div>;
}
