import React, { useCallback, useEffect, useState } from "react";
import { noyau } from "./bridge.js";
import { t, tCount } from "./i18n.js";
import { cooldownOf, isRateLimited, shortDate, useCountdown } from "./format.js";
import { CardHead, ConfirmButton, Empty, Field, Fold, Icon, Loading, Notice } from "./ui.jsx";

const CALLBACK_PATH = "/api/plugins/noyau-budget/return/banking/callback";

export function BanksSection({ banks, month, online, onFinance }) {
  const [status, setStatus] = useState(null);
  const [institutions, setInstitutions] = useState({});
  const [selected, setSelected] = useState({});
  const [config, setConfig] = useState({ appId: "", redirectUrl: "", privateKey: "" });
  const [busy, setBusy] = useState("");
  const [pending, setPending] = useState(null);
  const [cooldown, setCooldown] = useCountdown();
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const fail = (reason) => {
    if (isRateLimited(reason)) setCooldown(cooldownOf(reason));
    setError(reason.message);
  };

  const load = useCallback(async () => {
    try {
      const next = await noyau.request("/banking/status");
      setStatus(next);
      setConfig((current) => ({ ...current, appId: current.appId || next.appId || "", redirectUrl: current.redirectUrl || next.redirectUrl || "" }));
      if (next.configured && online) {
        const response = await noyau.request("/banking/institutions");
        setInstitutions(response.institutions || {});
        setSelected((current) => Object.fromEntries(Object.entries(response.institutions || {}).map(([id, options]) => [id, current[id] || options[0]?.name || ""])));
      }
    } catch (reason) {
      fail(reason);
    }
  }, [online]);

  useEffect(() => { void load(); }, [load]);

  async function saveConfig(event) {
    event.preventDefault();
    if (!online) return;
    setBusy("config");
    setError("");
    setInfo("");
    try {
      const body = { appId: config.appId.trim(), redirectUrl: config.redirectUrl.trim() };
      if (config.privateKey.trim()) body.privateKey = config.privateKey;
      const result = await noyau.request("/banking/config", { method: "PATCH", body });
      setConfig((current) => ({ ...current, privateKey: "" }));
      setStatus((current) => ({ ...current, ...result.status }));
      setInfo(result.application?.name ? t("Application vérifiée : {0}", result.application.name) : t("Réglages enregistrés et vérifiés."));
      await load();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy("");
    }
  }

  async function connect(bank) {
    setBusy(bank.id);
    setError("");
    setPending(null);
    try {
      const authorization = await noyau.request("/banking/connect", { method: "POST", body: { bankId: bank.id, institutionName: selected[bank.id] } });
      setPending({ bankId: bank.id, name: bank.name, url: authorization.url });
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy("");
    }
  }

  // noyau.open needs the click's user gesture: called synchronously, nothing awaited before it.
  function openBank() {
    const target = pending;
    setPending(null);
    noyau.open(target.url).catch((reason) => setError(reason.message));
  }

  async function sync(bankId = null) {
    setBusy(bankId || "sync");
    setError("");
    setInfo("");
    try {
      const result = await noyau.request("/banking/sync", { method: "POST", body: { bankId, month } });
      if (result.banking) setStatus((current) => ({ ...current, ...result.banking }));
      onFinance(result.finance);
      setInfo(t("Synchronisé : {0} importées, {1} mises à jour.", result.result?.imported || 0, result.result?.updated || 0));
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy("");
    }
  }

  async function disconnect(bankId) {
    setBusy(bankId);
    setError("");
    try {
      await noyau.request(`/banking/connections/${encodeURIComponent(bankId)}`, { method: "DELETE" });
      await load();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy("");
    }
  }

  const connections = status?.connections || [];
  const locked = !online || Boolean(busy);
  return <div className="bd-stack">
    <section className="bd-card">
      <CardHead title={t("Connexions bancaires")} subtitle={t("Enable Banking · la clé privée est chiffrée dans les secrets du compte")}>
        <span className={`bd-pill ${status?.configured ? "ok" : "wait"}`}>{status ? (status.configured ? t("Prêt") : t("À configurer")) : "…"}</span>
      </CardHead>
      <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
      <Notice tone="success" onClose={() => setInfo("")}>{info}</Notice>
      {pending && <div className="bd-callout">
        <span><strong>{t("Lien prêt pour {0}", pending.name)}</strong><small>{t("La banque s'ouvre dans une nouvelle fenêtre ; revenez ici une fois la connexion validée.")}</small></span>
        <span className="bd-row-actions">
          <button type="button" className="bd-button primary" onClick={openBank}><Icon name="open" size={16} />{t("Ouvrir la banque")}</button>
          <button type="button" className="bd-button ghost" onClick={() => setPending(null)}>{t("Annuler")}</button>
        </span>
      </div>}
      {!status ? <Loading>{t("Chargement des connexions…")}</Loading> : <>
        {status.configured && <div className="bd-toolbar">
          <small>{tCount(connections.length, "{0} banque liée", "{0} banques liées")}{cooldown > 0 ? ` · ${t("attente {0} s", cooldown)}` : ""}</small>
          {connections.length > 0 && <button type="button" className="bd-button ghost" onClick={() => sync()} disabled={locked || cooldown > 0}>
            <Icon name="refresh" size={16} />{busy === "sync" ? t("Synchronisation…") : cooldown > 0 ? t("Réessayer dans {0} s", cooldown) : t("Tout synchroniser")}
          </button>}
        </div>}
        <div className="bd-list">{(banks || []).map((bank) => {
          const connection = connections.find(({ bankId }) => bankId === bank.id);
          const options = institutions[bank.id] || [];
          return <article className="bd-bank" key={bank.id}>
            <i className="bd-avatar" aria-hidden="true">{bank.name[0]}</i>
            <span className="bd-row-text">
              <strong>{bank.name}</strong>
              <small>{connection
                ? `${tCount(connection.accountCount, "{0} compte", "{0} comptes")} · ${t("synchro {0}", connection.lastSyncAt ? shortDate(connection.lastSyncAt) : t("jamais"))}`
                : t(bank.access)}</small>
            </span>
            <span className="bd-row-actions">
              {!connection && options.length > 1 && <select className="bd-select" value={selected[bank.id] || ""} disabled={locked} onChange={(event) => setSelected({ ...selected, [bank.id]: event.target.value })} aria-label={t("Établissement")}>
                {options.map((option) => <option key={option.name}>{option.name}</option>)}
              </select>}
              {connection ? <>
                <button type="button" className="bd-button ghost" onClick={() => sync(bank.id)} disabled={locked || cooldown > 0}>{busy === bank.id ? t("Synchronisation…") : t("Synchroniser")}</button>
                <ConfirmButton label={t("Délier")} confirmLabel={t("Confirmer : délier")} onConfirm={() => disconnect(bank.id)} disabled={locked} />
              </> : <button type="button" className="bd-button" onClick={() => connect(bank)} disabled={locked || !options.length}>
                {busy === bank.id ? t("Préparation…") : !status.configured || !online ? t("Connecter") : options.length ? t("Connecter") : t("Indisponible")}
              </button>}
            </span>
          </article>;
        })}{!(banks || []).length && <Empty>{t("Aucune banque proposée.")}</Empty>}</div>
        {status.configured && connections.length > 0 && <p className="bd-hint">{t("Délier une banque garde les opérations déjà importées.")}</p>}
      </>}
    </section>

    <Fold className="bd-config" title={t("Réglages Enable Banking")} subtitle={status?.keyStored ? t("Clé enregistrée") : t("Clé privée requise")} aside={<Icon name="settings" size={16} />}>
      <form onSubmit={saveConfig}>
        <fieldset disabled={!online || busy === "config"} className="bd-grid">
          <p className="bd-hint wide">{t("Créez une application sur Enable Banking, enregistrez l'adresse de retour ci-dessous, puis collez la clé privée RSA (PEM) de l'application.")}</p>
          <Field label={t("ID de l'application")} wide>
            <input className="bd-input" value={config.appId} onChange={(event) => setConfig({ ...config, appId: event.target.value })} required autoComplete="off" spellCheck="false" placeholder="00000000-0000-0000-0000-000000000000" />
          </Field>
          <Field label={t("Adresse de retour")} wide>
            <input className="bd-input" value={config.redirectUrl} onChange={(event) => setConfig({ ...config, redirectUrl: event.target.value })} required inputMode="url" spellCheck="false" placeholder={`https://…${CALLBACK_PATH}`} />
            <small className="bd-hint">{t("Elle doit être https://<adresse de votre Noyau>{0} ; l'ancienne adresse /api/finance/banking/callback fonctionne aussi.", CALLBACK_PATH)}</small>
          </Field>
          <Field label={t("Clé privée RSA (PEM)")} wide>
            <textarea className="bd-input mono" rows="5" value={config.privateKey} onChange={(event) => setConfig({ ...config, privateKey: event.target.value })} required={!status?.keyStored} autoComplete="off" spellCheck="false" placeholder="-----BEGIN PRIVATE KEY-----" />
            <small className="bd-hint">{status?.keyStored ? t("Clé enregistrée. Laissez vide pour la conserver.") : t("Clé requise.")}</small>
          </Field>
          <div className="bd-form-actions wide">
            <button type="submit" className="bd-button primary">{busy === "config" ? t("Vérification…") : t("Enregistrer et vérifier")}</button>
          </div>
        </fieldset>
      </form>
    </Fold>
  </div>;
}
