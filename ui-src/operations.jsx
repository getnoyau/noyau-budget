import React, { useMemo, useState } from "react";
import { noyau } from "./bridge.js";
import { t, tCount } from "./i18n.js";
import { categoryLabel, dateTime, exclusionLabel, localIsoDate, merchantKey, money, operationDate, shortDate, signedMoney } from "./format.js";
import { CardHead, ConfirmButton, Empty, Field, Loading, Notice } from "./ui.jsx";

const blankOperation = () => ({ kind: "expense", amount: "", description: "", category: "food", date: localIsoDate(), account: "" });

export function OperationsSection({ data, month, online, reload, setFinance }) {
  const [operation, setOperation] = useState(blankOperation);
  const [adding, setAdding] = useState(false);
  const [categorizing, setCategorizing] = useState(false);
  const [sortOrder, setSortOrder] = useState("date-desc");
  const [grouped, setGrouped] = useState(true);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const assetModules = (data?.modules || []).filter(({ moduleType, enabled }) => moduleType === "asset" && enabled !== false);

  async function addOperation(event) {
    event.preventDefault();
    setAdding(true);
    setError("");
    try {
      await noyau.request("/transactions", { method: "POST", body: { ...operation, amount: Number(operation.amount) } });
      setOperation((current) => ({ ...current, amount: "", description: "" }));
      await reload();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setAdding(false);
    }
  }

  async function assignAsset(id, assetId) {
    try {
      const result = await noyau.request(`/transactions/${encodeURIComponent(id)}`, { method: "PATCH", body: { assetId: assetId || null, month } });
      setFinance(result.finance);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function remove(id) {
    try {
      await noyau.request(`/transactions/${encodeURIComponent(id)}`, { method: "DELETE" });
      await reload();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function categorize() {
    setCategorizing(true);
    setError("");
    setInfo("");
    try {
      const response = await noyau.request("/transactions/categorize", { method: "POST", body: { month, force: true } });
      setFinance(response.finance);
      setInfo(tCount(response.result?.categorized || 0, "{0} opération classée par l'IA.", "{0} opérations classées par l'IA."));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setCategorizing(false);
    }
  }

  const transactions = data?.transactions || [];
  const sorted = useMemo(() => [...transactions].sort((a, b) => {
    if (sortOrder === "amount-desc") return Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date);
    if (sortOrder === "amount-asc") return Math.abs(a.amount) - Math.abs(b.amount) || b.date.localeCompare(a.date);
    return b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  }), [transactions, sortOrder]);
  const groups = useMemo(() => {
    if (!grouped) return sorted.map((item) => ({ key: item.id, items: [item] }));
    const buckets = new Map();
    for (const item of sorted) {
      const key = `${item.kind}:${merchantKey(item.description)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    }
    return [...buckets.entries()].map(([key, items]) => ({ key, items }));
  }, [sorted, grouped]);

  if (!data) return <Loading />;

  const row = (item) => <article className={`bd-op ${item.excluded ? "excluded" : ""}`} key={item.id}>
    <span className={`bd-op-kind ${item.excluded ? "move" : item.kind}`} aria-hidden="true">{item.excluded ? "↔" : item.kind === "income" ? "+" : "−"}</span>
    <span className="bd-row-text">
      <strong>{item.description}</strong>
      <small title={item.categoryReason || ""}>
        {operationDate(item)}{item.account ? ` · ${item.account}` : ""} · {item.excluded ? exclusionLabel(item.exclusionReason) : item.kind === "income" ? t("Revenu") : categoryLabel(data.categories, item.category)}
        {item.categorySource === "codex" && item.categoryReason ? ` · ${t("IA : {0}", item.categoryReason)}` : ""}
      </small>
    </span>
    <b className={`bd-amount ${item.amount >= 0 ? "income" : "expense"}`}>{signedMoney(item.amount)}</b>
    <ConfirmButton compact ariaLabel={t("Supprimer {0}", item.description)} label={t("Supprimer")} confirmLabel={t("Confirmer")} onConfirm={() => remove(item.id)} disabled={!online} />
    {(item.excluded || item.assetId || item.assetAuto) && assetModules.length > 0 && <label className="bd-op-asset">
      <span>{item.assetAuto && !item.assetId ? t("Épargne détectée") : t("Versé sur")}</span>
      <select className="bd-select" value={item.assetId || item.assetAuto || ""} disabled={!online} onChange={(event) => assignAsset(item.id, event.target.value)} aria-label={t("Rattacher à un actif")}>
        <option value="">{t("Aucun actif")}</option>
        {assetModules.map((module) => <option value={module.id} key={module.id}>{module.name}</option>)}
      </select>
    </label>}
  </article>;

  const group = ({ key, items }) => {
    if (items.length === 1) return row(items[0]);
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    const dates = items.map((item) => item.date).sort();
    return <details className="bd-op-group" key={key}>
      <summary className="bd-op">
        <span className={`bd-op-kind ${items[0].kind} count`}>{items.length}×</span>
        <span className="bd-row-text"><strong>{items[0].description}</strong><small>{t("{0} opérations · du {1} au {2}", items.length, shortDate(dates[0]), shortDate(dates.at(-1)))}</small></span>
        <b className={`bd-amount ${total >= 0 ? "income" : "expense"}`}>{signedMoney(total)}</b>
      </summary>
      <div className="bd-op-group-body">{items.map(row)}</div>
    </details>;
  };

  const lastSync = data.banking?.lastSyncAt;
  const field = (key) => (event) => setOperation({ ...operation, [key]: event.target.value });
  return <div className="bd-columns ops">
    <form className="bd-card" onSubmit={addOperation}>
      <CardHead title={t("Ajouter une opération")} subtitle={t("Dépense ou revenu saisi à la main")} />
      <fieldset disabled={!online || adding} className="bd-grid">
        <Field label={t("Type")}>
          <select className="bd-select" value={operation.kind} onChange={field("kind")}><option value="expense">{t("Dépense")}</option><option value="income">{t("Revenu")}</option></select>
        </Field>
        <Field label={t("Montant")}><input className="bd-input" type="number" min="0.01" step="0.01" inputMode="decimal" value={operation.amount} onChange={field("amount")} required placeholder="0,00" /></Field>
        <Field label={t("Description")} wide><input className="bd-input" value={operation.description} onChange={field("description")} required maxLength="120" placeholder={t("Courses, loyer, salaire…")} /></Field>
        {operation.kind === "expense" && <Field label={t("Catégorie")}>
          <select className="bd-select" value={operation.category} onChange={field("category")}>{(data.categories || []).map((category) => <option key={category.id} value={category.id}>{t(category.label)}</option>)}</select>
        </Field>}
        <Field label={t("Date")}><input className="bd-input" type="date" value={operation.date} onChange={field("date")} required /></Field>
        <Field label={t("Compte")} wide><input className="bd-input" value={operation.account} onChange={field("account")} maxLength="60" placeholder={t("Optionnel")} /></Field>
        <div className="bd-form-actions wide"><button type="submit" className="bd-button primary">{adding ? t("Ajout…") : t("Ajouter")}</button></div>
      </fieldset>
    </form>

    <section className="bd-card">
      <CardHead title={t("Historique")} subtitle={`${tCount(transactions.length, "{0} opération", "{0} opérations")} · ${t("{0}/{1} classées par l'IA", data.classification?.categorizedByCodex || 0, data.classification?.bankTransactions || 0)}${lastSync ? ` · ${t("synchro {0}", dateTime(lastSync))}` : ""}`} />
      <div className="bd-toolbar wrap">
        <div className="bd-segment" role="group" aria-label={t("Affichage")}>
          <button type="button" className={grouped ? "active" : ""} aria-pressed={grouped} onClick={() => setGrouped(true)}>{t("Groupées")}</button>
          <button type="button" className={grouped ? "" : "active"} aria-pressed={!grouped} onClick={() => setGrouped(false)}>{t("Détaillées")}</button>
        </div>
        <select className="bd-select" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} aria-label={t("Trier")}>
          <option value="date-desc">{t("Date récente")}</option>
          <option value="amount-desc">{t("Montant décroissant")}</option>
          <option value="amount-asc">{t("Montant croissant")}</option>
        </select>
        <button type="button" className="bd-button ghost" onClick={categorize} disabled={!online || categorizing}>{categorizing ? t("L'IA classe…") : t("Reclasser avec l'IA")}</button>
      </div>
      <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
      <Notice tone="success" onClose={() => setInfo("")}>{info}</Notice>
      <div className="bd-list">
        {groups.map(group)}
        {!transactions.length && <Empty>{t("Aucune opération ce mois-ci.")}</Empty>}
      </div>
    </section>
  </div>;
}
