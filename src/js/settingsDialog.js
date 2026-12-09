// Ayarlar penceresinin bölüm gezinmesi, güncelleme durumu ve tanılama düğmeleri.
// Dil, kitaplık, donanım ve model alanları app.js'te bağlanır.
import { t, formatDate } from "./i18n.js";
import { $, toast } from "./ui.js";

const api = window.studio;
let update = { status: "idle" };

/* ---------------- Bölümler (dikey sekmeler) ---------------- */

function selectTab(tab, focus = false) {
    const tabs = [...document.querySelectorAll("#settings-dialog [role=tab]")];
    for (const t of tabs) {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        $(`#${t.getAttribute("aria-controls")}`).hidden = !on;
    }
    if (focus) tab.focus();
}

export function showTab(id) {
    const tab = $(`#tab-${id}`);
    if (tab) selectTab(tab);
}

/* ---------------- Güncellemeler ---------------- */

function renderUpdate() {
    const status = $("#update-status"), action = $("#update-action");
    if (!status) return;
    const u = update;
    const when = u.checkedAt ? formatDate(new Date(u.checkedAt).toISOString()) : "";
    const text = {
        disabled: t("update.disabled"),
        idle: t("update.idle"),
        checking: t("update.checking"),
        downloading: t("update.downloading", { version: u.version ?? "", percent: u.percent ?? 0 }),
        ready: t("update.ready", { version: u.version ?? "" }),
        latest: t("update.latest", { when }),
        error: t("update.error")
    }[u.status] ?? "";
    status.textContent = text;
    status.dataset.status = u.status;
    action.hidden = u.status === "disabled";
    action.disabled = u.status === "checking" || u.status === "downloading";
    action.classList.toggle("btn-primary", u.status === "ready");
    action.textContent = t(u.status === "ready" ? "update.install" : u.status === "error" ? "update.retry" : "update.check");

    const pill = $("#update-pill");
    pill.hidden = u.status !== "ready";
    pill.title = t("update.ready", { version: u.version ?? "" });
}

export async function installUpdate() {
    const res = await api.updates.install();
    if (res?.error === "BUSY") toast(t("update.busy"), { error: true });
}

/* ---------------- Kurulum ---------------- */

export function init({ reportError }) {
    const tablist = $("#settings-dialog [role=tablist]");
    tablist.addEventListener("click", e => {
        const tab = e.target.closest("[role=tab]");
        if (tab) selectTab(tab);
    });
    tablist.addEventListener("keydown", e => {
        const tabs = [...tablist.querySelectorAll("[role=tab]")];
        const i = tabs.indexOf(document.activeElement);
        if (i < 0) return;
        const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        selectTab(tabs[(next + tabs.length) % tabs.length], true);
    });

    $("#update-action").addEventListener("click", () => {
        if (update.status === "ready") installUpdate().catch(reportError);
        else api.updates.check().then(st => { update = st; renderUpdate(); }).catch(reportError);
    });
    $("#update-pill").addEventListener("click", () => installUpdate().catch(reportError));
    api.updates.onEvent(st => { update = st; renderUpdate(); });
    api.updates.state().then(st => { update = st; renderUpdate(); }).catch(() => {});

    $("#diag-copy").addEventListener("click", () =>
        api.diagnostics.copy().then(() => toast(t("diagnostics.copied"))).catch(reportError));
    $("#diag-logs").addEventListener("click", () => api.diagnostics.openLogs().catch(reportError));
}

/** Dil değişince metinleri yeniden kurar. */
export const refresh = renderUpdate;
