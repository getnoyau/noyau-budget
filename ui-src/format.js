import { useEffect, useState } from "react";
import { locale, t } from "./i18n.js";

export const money = (value) => (Number(value) || 0).toLocaleString(locale(), { style: "currency", currency: "EUR" });
// Signed amount with a real minus sign, for operation lists.
export const signedMoney = (value) => `${Number(value) >= 0 ? "+" : "−"} ${money(Math.abs(Number(value) || 0))}`;

export function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export const currentMonth = () => localIsoDate().slice(0, 7);

export function shiftMonth(month, offset) {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

export const monthLabel = (month) => new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

export function shortDate(iso) {
  if (!iso) return "";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale(), { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function dateTime(iso) {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export const timeOf = (date) => date.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

export function operationDate(item) {
  const actual = shortDate(item.date);
  return item.bookingDate && item.bookingDate !== item.date ? t("{0} · comptabilisé {1}", actual, shortDate(item.bookingDate)) : actual;
}

// Repeated purchases (coffee, groceries…) share a merchant key so they can be stacked under one row.
export function merchantKey(value) {
  const cleaned = String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(cb|carte|paiement|paiment|par|achat|achats|virement|vir|prlv|prelevement|facture|du|le|la|les|des)\b/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 3)
    .join(" ")
    .trim();
  return cleaned || String(value || "").toLowerCase().trim();
}

export function bankSyncLabel(banking) {
  if (!banking?.status?.connections?.length) return t("Aucune banque liée.");
  const last = banking.lastSyncAt ? new Date(banking.lastSyncAt) : null;
  const when = last && !Number.isNaN(last.getTime()) ? `${shortDate(banking.lastSyncAt)} ${timeOf(last)}` : t("jamais");
  const auto = banking.autoSync?.error ? t(" · dernier passage auto en échec : {0}", banking.autoSync.error) : "";
  return t("Dernière synchro bancaire {0} · automatique chaque matin à 6 h{1}", when, auto);
}

export function exclusionLabel(reason) {
  if (reason === "placement") return t("Placement exclu");
  if (reason === "doublon-carte") return t("Doublon carte exclu");
  if (reason === "professionnel") return t("Dépense professionnelle exclue");
  return t("Transfert interne exclu");
}

// Category labels come from the service in French; they are fixed, so they are translated here.
export const categoryLabel = (categories, id) => {
  const found = (categories || []).find((category) => category.id === id);
  return found ? t(found.label) : t("Autres");
};

export function useCountdown() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setTimeout(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds];
}

export const isRateLimited = (error) => error?.status === 429;
// Seconds to wait after a rate limit: the reply's retryAfter, a minute when the host does not pass it on.
export const cooldownOf = (error) => Math.min(3600, Math.max(1, Math.ceil(Number(error?.retryAfter) || 60)));
