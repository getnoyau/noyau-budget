import React, { useEffect, useRef, useState } from "react";
import { noyau } from "./bridge.js";
import { t, tCount } from "./i18n.js";
import { money, shortDate } from "./format.js";
import { CardHead, ConfirmButton, Empty, Icon, Loading, Notice } from "./ui.jsx";

const PROMPTS = [
  ["Ajouter le loyer", "Chaque mois je paye 950 euros de loyer"],
  ["Reste dépensable", "Combien je peux encore dépenser ce mois ?"],
  ["Lister les charges", "Liste mes charges mensuelles"],
];

// Compact entry point shown under the overview and operations; the full discussion lives in the Agent tab.
export function AgentDock({ month, online, onExpand, onAnswered }) {
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  async function send(event) {
    event.preventDefault();
    const content = message.trim();
    if (!content || sending || !online) return;
    setSending(true);
    setError("");
    setReply("");
    try {
      const response = await noyau.request("/agent/message", { method: "POST", body: { message: content, month } });
      setReply(response.reply);
      setMessage("");
      await onAnswered?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSending(false);
    }
  }
  return <section className="bd-card bd-dock">
    <CardHead title={t("Agent budget · IA")}>
      <button type="button" className="bd-button ghost" onClick={onExpand}>{t("Ouvrir la discussion")}</button>
    </CardHead>
    {sending && <p className="bd-loading"><span className="bd-spinner" aria-hidden="true" />{t("L'IA analyse le budget et l'historique…")}</p>}
    {reply && <p className="bd-reply">{reply}</p>}
    <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
    <form className="bd-chat-input" onSubmit={send}>
      <input className="bd-input" value={message} onChange={(event) => setMessage(event.target.value)} placeholder={online ? t("Budget, charges, prévisions…") : t("Indisponible hors ligne")} maxLength="1000" enterKeyHint="send" disabled={!online} />
      <button type="submit" className="bd-button primary icon-only" disabled={!online || sending || !message.trim()} aria-label={t("Envoyer")}><Icon name="send" /></button>
    </form>
  </section>;
}

export function AgentSection({ data, month, online, reload }) {
  const [messages, setMessages] = useState(() => data?.agent?.history || []);
  const [recurring, setRecurring] = useState(() => data?.recurring || []);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const end = useRef(null);

  useEffect(() => {
    if (!data || sending) return;
    setMessages(data.agent?.history || []);
    setRecurring(data.recurring || []);
  }, [data]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length, sending]);

  async function send(event, suggested = "") {
    event?.preventDefault();
    const content = (suggested || message).trim();
    if (!content || sending || !online) return;
    setSending(true);
    setError("");
    setMessages((current) => [...current, { id: `local-${Date.now()}`, role: "user", content }]);
    setMessage("");
    try {
      const response = await noyau.request("/agent/message", { method: "POST", body: { message: content, month } });
      setMessages(response.history || []);
      setRecurring(response.recurring || []);
      void reload();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSending(false);
    }
  }

  async function removeRule(id) {
    try {
      await noyau.request(`/recurring/${encodeURIComponent(id)}`, { method: "DELETE" });
      setRecurring((current) => current.filter((rule) => rule.id !== id));
      await reload();
    } catch (reason) {
      setError(reason.message);
    }
  }

  if (!data) return <Loading />;
  const active = recurring.filter(({ endDate }) => !endDate).length;
  return <div className="bd-columns agent">
    <section className="bd-card bd-chat">
      <CardHead title={t("Discussion")} subtitle={t("L'agent connaît vos comptes, opérations, catégories, modules et les calculs du budget.")}>
        <span className="bd-pill ok">{t("IA")}</span>
      </CardHead>
      <div className="bd-messages" aria-live="polite">
        {!messages.length && <article className="bd-message assistant"><strong>{t("Agent budget")}</strong><p>{t("Demandez une explication, une analyse, une prévision ou l'ajout d'une charge mensuelle.")}</p></article>}
        {messages.map((item) => <article className={`bd-message ${item.role}`} key={item.id}><strong>{item.role === "user" ? t("Vous") : t("Agent budget")}</strong><p>{item.content}</p></article>)}
        {sending && <article className="bd-message assistant"><strong>{t("Agent budget")}</strong><p className="bd-loading"><span className="bd-spinner" aria-hidden="true" />{t("Analyse en cours…")}</p></article>}
        <span ref={end} />
      </div>
      <Notice tone="error" onClose={() => setError("")}>{error}</Notice>
      <div className="bd-chips">{PROMPTS.map(([label, prompt]) => <button type="button" key={label} className="bd-chip" disabled={!online || sending} onClick={(event) => send(event, t(prompt))}>{t(label)}</button>)}</div>
      <form className="bd-chat-input" onSubmit={send}>
        <input className="bd-input" value={message} onChange={(event) => setMessage(event.target.value)} placeholder={online ? t("Pourquoi cette prévision ? Où réduire ?…") : t("Indisponible hors ligne")} maxLength="1000" enterKeyHint="send" disabled={!online} />
        <button type="submit" className="bd-button primary" disabled={!online || sending || !message.trim()}>{sending ? t("Analyse…") : t("Envoyer")}</button>
      </form>
    </section>

    <section className="bd-card">
      <CardHead title={t("Charges prévues")} subtitle={tCount(active, "{0} active", "{0} actives")} />
      <div className="bd-list">
        {recurring.map((rule) => <article className={`bd-row ${rule.endDate ? "ended" : ""}`} key={rule.id}>
          <span className="bd-row-text">
            <strong>{rule.description}</strong>
            <small>{t("Le {0} · depuis le {1}", rule.dayOfMonth, shortDate(rule.startDate))}{rule.endDate ? ` · ${t("fin le {0}", shortDate(rule.endDate))}` : ""}</small>
          </span>
          <b className="bd-amount">{money(rule.amount)}</b>
          {!rule.endDate && <ConfirmButton compact ariaLabel={t("Supprimer {0}", rule.description)} label={t("Supprimer")} confirmLabel={t("Confirmer")} onConfirm={() => removeRule(rule.id)} disabled={!online} />}
        </article>)}
        {!recurring.length && <Empty>{t("Aucune charge. Décrivez la première dans la discussion.")}</Empty>}
      </div>
    </section>
  </div>;
}
