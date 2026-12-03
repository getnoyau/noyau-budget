import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyContext, noyau, onContext } from "./bridge.js";
import { setLanguage, t } from "./i18n.js";
import { bankSyncLabel, cooldownOf, currentMonth, isRateLimited, monthLabel, shiftMonth, timeOf, useCountdown } from "./format.js";
import { Icon, Loading, MonthSwitch, Notice } from "./ui.jsx";
import { OverviewSection } from "./overview.jsx";
import { OperationsSection } from "./operations.jsx";
import { AgentDock, AgentSection } from "./agent.jsx";
import { ModulesSection } from "./modules.jsx";
import { BanksSection } from "./banks.jsx";
import "./styles.css";

const TABS = [
  ["overview", "Vue d'ensemble"],
  ["operations", "Opérations"],
  ["agent", "Agent"],
  ["modules", "Modules"],
  ["banks", "Banques"],
];
const MONTHLY_TABS = new Set(["overview", "operations"]);

function BudgetApp({ context }) {
  const online = context.online !== false;
  const [tab, setTab] = useState("overview");
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notices, setNotices] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [syncedAt, setSyncedAt] = useState(null);
  const [cooldown, setCooldown] = useCountdown();
  const monthRef = useRef(month);
  const requestRef = useRef(0);
  const startedRef = useRef(false);
  monthRef.current = month;

  const notify = useCallback((tone, text) => setNotices((list) => [...list, { id: `${Date.now()}-${list.length}`, tone, text }]), []);
  const dismiss = (id) => setNotices((list) => list.filter((item) => item.id !== id));

  const load = useCallback(async (target) => {
    const ticket = ++requestRef.current;
    setLoading(true);
    try {
      const payload = await noyau.request(`/overview?month=${encodeURIComponent(target)}`);
      if (ticket !== requestRef.current) return;
      setData(payload);
      setLoadError("");
    } catch (reason) {
      if (ticket !== requestRef.current) return;
      if (isRateLimited(reason)) setCooldown(cooldownOf(reason));
      setLoadError(reason.message);
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  }, []);

  const reload = useCallback(() => load(monthRef.current), [load]);
  // Replies of mutating routes carry the month they were asked for; a late one must not replace another month.
  const setFinance = useCallback((finance) => {
    if (!finance || (finance.month && finance.month !== monthRef.current)) return;
    setData((current) => ({ ...finance, banks: finance.banks || current?.banks }));
  }, []);

  useEffect(() => { void load(month); }, [month, load]);

  // Once the first read has settled and Noyau is online: last bank sign-in outcome, then the morning sync.
  const settled = Boolean(data) || Boolean(loadError);
  useEffect(() => {
    if (!online || !settled || startedRef.current) return;
    startedRef.current = true;
    (async () => {
      try {
        const { outcome } = await noyau.request("/banking/last-connect", { method: "POST", body: {} });
        if (outcome) notify(outcome.ok ? "success" : "error", outcome.ok ? t("Banque connectée : {0}.", outcome.bankName || t("compte bancaire")) : t("Connexion bancaire impossible : {0}", outcome.error || ""));
      } catch { /* the notice is a courtesy */ }
      try {
        const morning = await noyau.request("/banking/morning", { method: "POST", body: { month: monthRef.current } });
        if (!morning?.ran) return;
        setFinance(morning.finance);
        const auto = morning.autoSync || {};
        notify(auto.error ? "error" : "info", auto.error
          ? t("Synchro du matin en échec : {0}", auto.error)
          : t("Synchro du matin : {0} importées, {1} mises à jour.", auto.imported || 0, auto.updated || 0));
      } catch (reason) {
        notify("error", t("Synchro du matin en échec : {0}", reason.message));
      }
    })();
  }, [online, settled, notify, setFinance]);

  const connections = data?.banking?.status?.connections || [];
  async function syncBanks() {
    if (!connections.length) { void reload(); return; }
    setSyncing(true);
    try {
      const result = await noyau.request("/banking/sync", { method: "POST", body: { month } });
      setFinance(result.finance);
      setSyncedAt(new Date());
      if (result.categorization?.error) notify("error", t("Classement IA impossible : {0}", result.categorization.error));
    } catch (reason) {
      if (isRateLimited(reason)) setCooldown(cooldownOf(reason));
      notify("error", reason.message);
    } finally {
      setSyncing(false);
    }
  }

  const sectionProps = { data, month, online, reload, setFinance };
  const showDock = online && data && MONTHLY_TABS.has(tab);
  const refreshLabel = cooldown > 0 ? t("Réessayer dans {0} s", cooldown) : connections.length ? t("Mettre à jour depuis les banques") : t("Actualiser");
  return <div className="bd-app">
    <header className="bd-top">
      <div className="bd-title">
        <h1>{t("Budget")}</h1>
        <p>{data ? bankSyncLabel(data.banking) : t("Dépenses et épargne")}{syncedAt ? ` · ${t("à jour à {0}", timeOf(syncedAt))}` : ""}</p>
      </div>
      <div className="bd-top-actions">
        {MONTHLY_TABS.has(tab) && <MonthSwitch month={month} label={monthLabel(month)} onShift={(offset) => setMonth((value) => shiftMonth(value, offset))} />}
        <button type="button" className={`bd-icon-button bordered ${syncing ? "spin" : ""}`} onClick={syncBanks} disabled={!online || syncing || cooldown > 0} aria-label={refreshLabel} title={refreshLabel}>
          <Icon name="refresh" />{cooldown > 0 && <small>{cooldown}</small>}
        </button>
      </div>
    </header>

    <nav className="bd-tabs" role="tablist" aria-label={t("Sections du budget")}>
      {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{t(label)}</button>)}
    </nav>

    <div className="bd-notices">
      {!online && <Notice tone="offline">{t("Hors ligne : données enregistrées affichées en lecture seule. Les modifications reviendront avec la connexion.")}</Notice>}
      {loadError && <Notice tone="error" onClose={() => setLoadError("")}>{data ? t("Actualisation impossible : {0}", loadError) : loadError}</Notice>}
      {notices.map((item) => <Notice key={item.id} tone={item.tone} onClose={() => dismiss(item.id)}>{item.text}</Notice>)}
    </div>

    <main className={`bd-main ${loading && data ? "is-refreshing" : ""}`} role="tabpanel">
      {!data && loading && <Loading>{t("Chargement du budget…")}</Loading>}
      {!data && !loading && <section className="bd-card"><p className="bd-empty">{online ? t("Le budget n'a pas pu être chargé.") : t("Aucune donnée enregistrée pour ce mois hors ligne.")}</p>
        {online && <div className="bd-form-actions"><button type="button" className="bd-button primary" onClick={reload}>{t("Réessayer")}</button></div>}</section>}
      {data && tab === "overview" && <OverviewSection {...sectionProps} onTab={setTab} />}
      {data && tab === "operations" && <OperationsSection {...sectionProps} />}
      {data && tab === "agent" && <AgentSection {...sectionProps} />}
      {data && tab === "modules" && <ModulesSection {...sectionProps} />}
      {data && tab === "banks" && <BanksSection banks={data.banks || data.banking?.banks || []} month={month} online={online} onFinance={setFinance} />}
      {showDock && <AgentDock month={month} online={online} onExpand={() => setTab("agent")} onAnswered={reload} />}
    </main>
  </div>;
}

function App() {
  const [context, setContext] = useState(null);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const take = (next) => { setLanguage(next.language); applyContext(next); setContext(next); };
    const stop = onContext(take);
    noyau.context().then(take, () => {});
    // Without an answer (page opened outside Noyau), show French rather than nothing.
    const timer = setTimeout(() => setWaited(true), 1500);
    return () => { stop(); clearTimeout(timer); };
  }, []);
  if (!context && !waited) return null;
  return <BudgetApp context={context || { online: false }} />;
}

createRoot(document.getElementById("root")).render(<App />);
