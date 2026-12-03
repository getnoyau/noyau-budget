import React, { useState } from "react";
import { noyau } from "./bridge.js";
import { t } from "./i18n.js";
import { localIsoDate, money } from "./format.js";
import { ConfirmButton, Empty, Field, Fold, Icon, Loading, Notice } from "./ui.jsx";

function moduleDraft(module = {}) {
  return {
    moduleType: module.moduleType || "asset",
    name: module.name || "",
    enabled: module.enabled !== false,
    amount: module.amount === undefined ? "" : String(module.amount),
    bucket: module.bucket || "liquid",
    institution: module.institution || "",
    accountMatch: module.accountMatch || "",
    transactionMatch: module.transactionMatch || "",
    category: module.category || "housing",
    startDate: module.startDate || localIsoDate(),
    endDate: module.endDate || "",
    dayOfMonth: module.dayOfMonth || 1,
  };
}

const moduleBody = (draft) => ({ ...draft, amount: Number(draft.amount || 0), dayOfMonth: Number(draft.dayOfMonth), endDate: draft.endDate || null });

function ModuleFields({ draft, onChange, categories, lockType = false }) {
  const field = (key, value) => onChange({ ...draft, [key]: value });
  const input = (key, props = {}) => <input className="bd-input" value={draft[key]} onChange={(event) => field(key, event.target.value)} {...props} />;
  return <div className="bd-grid">
    <Field label={t("Type")}>
      <select className="bd-select" value={draft.moduleType} disabled={lockType} onChange={(event) => field("moduleType", event.target.value)}>
        <option value="asset">{t("Actif")}</option>
        <option value="recurring">{t("Charge récurrente")}</option>
        <option value="envelope">{t("Enveloppe dépenses")}</option>
        <option value="transfer">{t("Règle transfert interne")}</option>
      </select>
    </Field>
    <Field label={t("Nom")}>{input("name", { maxLength: 120, required: true, placeholder: t("Nom libre") })}</Field>
    {draft.moduleType === "asset" && <>
      <Field label={t("Valeur actuelle")}>{input("amount", { type: "number", min: "0", step: "0.01", required: true, inputMode: "decimal", placeholder: "0,00" })}</Field>
      <Field label={t("Classe")}>
        <select className="bd-select" value={draft.bucket} onChange={(event) => field("bucket", event.target.value)}>
          <option value="liquid">{t("Liquide")}</option>
          <option value="invested">{t("Investi")}</option>
        </select>
      </Field>
      <Field label={t("Établissement")}>{input("institution", { maxLength: 80, placeholder: t("Optionnel") })}</Field>
      <Field label={t("Motifs transferts à exclure")}>{input("transactionMatch", { maxLength: 240, placeholder: t("Séparés par des virgules") })}</Field>
    </>}
    {draft.moduleType === "recurring" && <>
      <Field label={t("Montant mensuel")}>{input("amount", { type: "number", min: "0.01", step: "0.01", required: true, inputMode: "decimal" })}</Field>
      <Field label={t("Catégorie")}>
        <select className="bd-select" value={draft.category} onChange={(event) => field("category", event.target.value)}>
          {categories.map((category) => <option value={category.id} key={category.id}>{t(category.label)}</option>)}
        </select>
      </Field>
      <Field label={t("Jour du mois")}>{input("dayOfMonth", { type: "number", min: "1", max: "31", required: true })}</Field>
      <Field label={t("Début")}>{input("startDate", { type: "date", required: true })}</Field>
      <Field label={t("Fin")}>{input("endDate", { type: "date" })}</Field>
      <Field label={t("Motifs bancaires pour la catégorie")}>{input("transactionMatch", { maxLength: 240, placeholder: t("Nom du créancier, séparés par des virgules") })}</Field>
    </>}
    {draft.moduleType === "envelope" && <Field label={t("Nom du compte à suivre")} wide>{input("accountMatch", { maxLength: 120, required: true, placeholder: t("Correspondance partielle") })}</Field>}
    {draft.moduleType === "transfer" && <Field label={t("Motifs des opérations à exclure")} wide>{input("transactionMatch", { maxLength: 240, required: true, placeholder: t("Séparés par des virgules") })}</Field>}
    <label className="bd-check wide"><input type="checkbox" checked={draft.enabled} onChange={(event) => field("enabled", event.target.checked)} /><span>{t("Module actif")}</span></label>
  </div>;
}

const TYPE_LABELS = { asset: "Actif", recurring: "Charge", envelope: "Enveloppe", transfer: "Transfert" };

function moduleDetail(module) {
  if (module.enabled === false) return t("désactivé");
  if (module.moduleType === "asset") return `${money(module.amount)} · ${module.institution || (module.bucket === "liquid" ? t("liquide") : t("investi"))}`;
  if (module.moduleType === "recurring") return `${t("{0} / mois", money(module.amount))} · ${t("le {0}", module.dayOfMonth)}`;
  if (module.moduleType === "envelope") return module.accountMatch;
  return t("Mouvements exclus du budget");
}

function ModuleEditor({ module, categories, online, onChanged }) {
  const [draft, setDraft] = useState(() => moduleDraft(module));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await noyau.request(`/modules/${encodeURIComponent(module.id)}`, { method: "PATCH", body: moduleBody(draft) });
      await onChanged();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await noyau.request(`/modules/${encodeURIComponent(module.id)}`, { method: "DELETE" });
      await onChanged();
    } catch (reason) {
      setError(reason.message);
      setBusy(false);
    }
  }
  return <Fold title={module.name} subtitle={moduleDetail(module)} aside={<span className={`bd-pill ${module.enabled === false ? "" : "ok"}`}>{t(TYPE_LABELS[module.moduleType] || "Module")}</span>}>
    <form onSubmit={save}>
      <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
      <fieldset disabled={!online || busy}>
        <ModuleFields draft={draft} onChange={setDraft} categories={categories} lockType />
        <div className="bd-form-actions">
          <ConfirmButton label={t("Supprimer")} onConfirm={remove} disabled={!online || busy} />
          <button type="submit" className="bd-button primary">{busy ? t("Enregistrement…") : t("Enregistrer")}</button>
        </div>
      </fieldset>
    </form>
  </Fold>;
}

export function ModulesSection({ data, online, reload }) {
  const [draft, setDraft] = useState(() => moduleDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function add(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await noyau.request("/modules", { method: "POST", body: moduleBody(draft) });
      setDraft(moduleDraft());
      await reload();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  if (!data) return <Loading />;
  const modules = data.modules || [];
  return <div className="bd-stack">
    <p className="bd-lead">{t("Actifs, charges récurrentes, enveloppes et règles de transfert : des données configurables, rien n'est codé en dur dans le moteur.")}</p>
    <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
    {modules.map((module) => <ModuleEditor key={`${module.id}-${module.updatedAt || ""}`} module={module} categories={data.categories} online={online} onChanged={reload} />)}
    {!modules.length && <section className="bd-card"><Empty>{t("Aucun module pour l'instant.")}</Empty></section>}
    <Fold className="bd-new" title={t("Ajouter un module")} subtitle={t("Actif, charge, enveloppe ou règle de transfert")} aside={<Icon name="plus" size={16} />}>
      <form onSubmit={add}>
        <fieldset disabled={!online || busy}>
          <ModuleFields draft={draft} onChange={setDraft} categories={data.categories || []} />
          <div className="bd-form-actions">
            <button type="submit" className="bd-button primary">{busy ? t("Ajout…") : t("Ajouter le module")}</button>
          </div>
        </fieldset>
      </form>
    </Fold>
  </div>;
}
