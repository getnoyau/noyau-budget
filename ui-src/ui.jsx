import React, { useEffect, useState } from "react";
import { t } from "./i18n.js";

const PATHS = {
  refresh: "M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4m-4 5a8 8 0 0 0 14.9 3.5M20 20v-4h-4",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3",
  send: "M5 12h14m-6-6 6 6-6 6",
  bank: "M3 10h18L12 4 3 10Zm2 0v8m4-8v8m6-8v8m4-8v8M3 20h18",
  spark: "M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M6 18l2.5-2.5m7-7L18 6",
  offline: "M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.8m4 0a10 10 0 0 1 5 2.8M2 9.5a15 15 0 0 1 4.4-2.8m4.3-.9A15 15 0 0 1 22 9.5M12 20h.01",
  check: "m5 12 4 4L19 6",
  alert: "M12 8v5m0 3h.01M10.3 4l-8 14a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3l-8-14a2 2 0 0 0-3.4 0Z",
  close: "m6 6 12 12M18 6 6 18",
  open: "M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.4a7.5 7.5 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.6l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a7.5 7.5 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3Z",
};

export function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name] || PATHS.plus} /></svg>;
}

export function Notice({ tone = "info", children, onClose }) {
  if (!children) return null;
  return <div className={`bd-notice ${tone}`} role={tone === "error" ? "alert" : "status"}>
    <Icon name={tone === "error" ? "alert" : tone === "success" ? "check" : tone === "offline" ? "offline" : "spark"} size={16} />
    <span>{children}</span>
    {onClose && <button type="button" className="bd-icon-button small" onClick={onClose} aria-label={t("Fermer")}><Icon name="close" size={14} /></button>}
  </div>;
}

export const Empty = ({ children }) => <p className="bd-empty">{children}</p>;

export const Loading = ({ children }) => <p className="bd-loading"><span className="bd-spinner" aria-hidden="true" />{children || t("Chargement…")}</p>;

// confirm() is blocked in the frame: the first click arms the button, the second one acts.
export function ConfirmButton({ label, confirmLabel, onConfirm, disabled, compact = false, ariaLabel }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(timer);
  }, [armed]);
  useEffect(() => { if (disabled) setArmed(false); }, [disabled]);
  const click = () => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); };
  return <button type="button" className={`bd-button danger ${compact && !armed ? "icon-only" : ""} ${armed ? "armed" : ""}`} disabled={disabled} onClick={click} aria-label={armed ? undefined : ariaLabel || label}>
    {armed ? confirmLabel || t("Confirmer la suppression") : compact ? <Icon name="trash" size={16} /> : label}
  </button>;
}

export function Fold({ id, title, subtitle, aside, open, onToggle, className = "", children }) {
  const controlled = open !== undefined;
  return <details id={id} className={`bd-card bd-fold ${className}`} {...(controlled ? { open } : {})} onToggle={controlled ? (event) => { if (event.currentTarget.open !== open) onToggle?.(event.currentTarget.open); } : undefined}>
    <summary>
      <span className="bd-head-text"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
      {aside !== undefined && <span className="bd-head-aside">{aside}</span>}
      <span className="bd-chevron"><Icon name="down" size={16} /></span>
    </summary>
    <div className="bd-fold-body">{children}</div>
  </details>;
}

export function CardHead({ title, subtitle, children }) {
  return <header className="bd-card-head">
    <span className="bd-head-text"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    {children && <span className="bd-head-actions">{children}</span>}
  </header>;
}

export function MonthSwitch({ month, label, onShift }) {
  return <div className="bd-month">
    <button type="button" className="bd-icon-button" onClick={() => onShift(-1)} aria-label={t("Mois précédent")}><Icon name="left" /></button>
    <strong>{label}</strong>
    <button type="button" className="bd-icon-button" onClick={() => onShift(1)} aria-label={t("Mois suivant")}><Icon name="right" /></button>
  </div>;
}

export const Field = ({ label, wide = false, children }) => <label className={`bd-field ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>;
