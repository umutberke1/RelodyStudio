import tr from "../locales/tr.js";
import en from "../locales/en.js";

const CATALOGS = { tr, en };
let lang = "en";

export const languages = Object.keys(CATALOGS);

/** Ayardaki dil yoksa sistem diline bakar; Türkçe değilse İngilizce. */
export function resolveLanguage(setting, systemLocale) {
    if (CATALOGS[setting]) return setting;
    return String(systemLocale || "").toLowerCase().startsWith("tr") ? "tr" : "en";
}

export function setLanguage(next) {
    lang = CATALOGS[next] ? next : "en";
    document.documentElement.lang = lang;
    for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
    for (const el of document.querySelectorAll("[data-i18n-title]")) {
        el.title = t(el.dataset.i18nTitle);
        el.setAttribute("aria-label", el.title);
    }
    for (const el of document.querySelectorAll("[data-i18n-placeholder]")) el.placeholder = t(el.dataset.i18nPlaceholder);
    for (const el of document.querySelectorAll("[data-i18n-label]")) el.setAttribute("aria-label", t(el.dataset.i18nLabel));
}

export const getLanguage = () => lang;

export function t(key, vars) {
    const s = CATALOGS[lang][key] ?? CATALOGS.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

const locale = () => (lang === "tr" ? "tr-TR" : "en-US");

export function formatDuration(sec) {
    if (!Number.isFinite(sec)) return "–:––";
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export function formatClock(sec) {
    if (!Number.isFinite(sec)) return "0:00.0";
    const tenths = Math.floor(Math.max(0, sec) * 10) % 10;
    return `${formatDuration(sec)}.${tenths}`;
}

export function formatBytes(n) {
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: i ? 1 : 0 }).format(n)} ${units[i]}`;
}

export const formatDate = iso => new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

export function compare(a, b) {
    return a.localeCompare(b, locale(), { sensitivity: "base" });
}

/** Türkçe "İ/ı" dahil, büyük-küçük harf duyarsız arama için. */
export const fold = s => s.toLocaleLowerCase(locale()).normalize("NFD").replace(/\p{M}/gu, "");
