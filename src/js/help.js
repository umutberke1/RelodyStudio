// Kısayollar ve yardım penceresi; ilk açılışta bir kez gösterilen "başlamadan önce" penceresi.
import { t } from "./i18n.js";
import { escapeHtml } from "./ui.js";
import { combos, pretty } from "./shortcuts.js";

let host = null;

const keys = combo => combo.split(" / ").map(alt =>
    alt.split(/(?<=.)\+/).map(k => `<kbd>${escapeHtml(pretty(k))}</kbd>`).join('<span class="kbd-plus">+</span>')
).join('<span class="kbd-or"> / </span>');

// Tuş adları iki dilde aynı; yalnızca açıklamalar çevrilir.
// "@eylem" yazımı kullanıcının atadığı kısayola çözülür.
const resolve = combo => {
    const map = combos(host?.settings().shortcuts);
    return combo.replace(/@(\w+)/g, (_, id) => map[id] ?? id);
};

const label = combo => {
    const c = resolve(combo);
    return t(`help.key.${c}`) === `help.key.${c}` ? c : t(`help.key.${c}`);
};

const GROUPS = [
    ["help.group.general", [
        ["@add", "help.add"], ["@search", "help.search"], ["@undo", "help.undo"], ["@redo", "help.redo"],
        ["@rename", "help.rename"], ["@remove", "help.remove"], ["@settings", "help.settings"], ["@help", "help.help"], ["@reveal", "shortcuts.reveal"]
    ]],
    ["help.group.library", [["↑ / ↓", "help.libraryMove"], ["Enter", "help.libraryOpen"], ["Ctrl+F ↓", "help.libraryFromSearch"], ["@prevProject / @nextProject", "shortcuts.nextProject"], ["@goSource / @goStems / @goMidi", "shortcuts.goStems"]]],
    ["help.group.playback", [
        ["@play", "help.play"], ["@playRegion", "shortcuts.playRegion"], ["← / →", "help.seek"], ["@seekBack / @seekForward", "help.seek"], ["@seekStart", "shortcuts.seekStart"], ["Shift+← / Shift+→", "help.seekFar"], ["Home / End", "help.startEnd"]
    ]],
    ["help.group.region", [
        ["@regionStart / @regionEnd", "help.regionEdges"], ["Esc", "help.regionClear"], ["Alt", "help.snapBypass"],
        ["↑ / ↓", "help.fieldNudge"], ["Shift+↑ / Shift+↓", "help.fieldBeat"], ["Alt+↑ / Alt+↓", "help.fieldFine"]
    ]],
    ["help.group.view", [["Ctrl+Wheel", "help.zoomWheel"], ["Shift+Wheel", "help.scrollWheel"], ["@zoomIn / @zoomOut", "help.zoomKeys"], ["@zoomFit", "help.zoomFit"]]],
    ["help.group.mixer", [["Alt+Click", "help.soloOnly"], ["Double-click", "help.faderReset"]]]
];

function renderHelp() {
    const dlg = document.getElementById("help-dialog");
    const group = ([title, rows]) => `
        <section class="help-group">
            <h3>${escapeHtml(t(title))}</h3>
            <dl>${rows.map(([combo, key]) => `<div class="help-row"><dt>${keys(label(combo))}</dt><dd>${escapeHtml(t(key))}</dd></div>`).join("")}</dl>
        </section>`;
    dlg.innerHTML = `
        <form method="dialog" class="help">
            <header class="help-head">
                <h2 id="help-title" class="dialog-title">${escapeHtml(t("help.title"))}</h2>
                <button class="btn btn-ghost btn-icon" value="close" title="${escapeHtml(t("common.close"))}" aria-label="${escapeHtml(t("common.close"))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
            </header>
            <div class="help-body">
                <div class="help-columns">
                    <div>${GROUPS.slice(0, 3).map(group).join("")}</div>
                    <div>${GROUPS.slice(3).map(group).join("")}</div>
                </div>
                <section class="help-notes">
                    <h3>${escapeHtml(t("help.notes"))}</h3>
                    <ul>
                        <li>${escapeHtml(t("help.note.local"))}</li>
                        <li>${escapeHtml(t("help.note.region"))}</li>
                        <li>${escapeHtml(t("help.note.undo"))}</li>
                        <li>${escapeHtml(t("help.note.midiFile"))}</li>
                        <li>${escapeHtml(t("help.note.stemFiles"))}</li>
                    </ul>
                </section>
            </div>
            <footer class="help-foot">
                <button class="btn btn-ghost" type="button" data-help="onboard">${escapeHtml(t("help.showOnboarding"))}</button>
                <button class="btn" type="button" data-help="diagnostics">${escapeHtml(t("help.diagnostics"))}</button>
            </footer>
        </form>`;
}

export function openHelp() {
    const dlg = document.getElementById("help-dialog");
    if (dlg.open) return;
    document.querySelector("dialog[open]")?.close();
    renderHelp();
    dlg.showModal();
}

/* ---------------- İlk açılış ---------------- */

function renderOnboard() {
    const s = host.settings();
    const dlg = document.getElementById("onboard-dialog");
    const radio = (name, value, label, checked, hint = "") => `
        <label class="choice">
            <input type="radio" name="${name}" value="${value}"${checked ? " checked" : ""}>
            <span class="choice-title">${escapeHtml(label)}</span>
            <span class="choice-body">${escapeHtml(hint)}</span>
        </label>`;
    dlg.innerHTML = `
        <form method="dialog" class="onboard">
            <h2 id="onboard-title" class="dialog-title">${escapeHtml(t("onboard.title"))}</h2>
            <p class="dialog-body">${escapeHtml(t("onboard.body"))}</p>
            <fieldset class="field">
                <legend>${escapeHtml(t("settings.language"))}</legend>
                <div class="segmented">
                    ${[["", t("settings.language.system")], ["tr", "Türkçe"], ["en", "English"]].map(([v, l]) =>
                        `<label class="seg"><input type="radio" name="ob-language" value="${v}"${(s.language ?? "") === v ? " checked" : ""}><span>${escapeHtml(l)}</span></label>`).join("")}
                </div>
            </fieldset>
            <fieldset class="field">
                <legend>${escapeHtml(t("settings.import"))}</legend>
                <div class="onboard-choices">
                    ${radio("ob-import", "link", t("settings.import.link"), s.importMode === "link", t("onboard.link"))}
                    ${radio("ob-import", "copy", t("settings.import.copy"), s.importMode === "copy", t("onboard.copy"))}
                </div>
            </fieldset>
            <div class="field onboard-facts">
                <p><strong>${escapeHtml(t("onboard.library"))}</strong> <span class="library-root" id="onboard-root"></span></p>
                <p>${escapeHtml(t("onboard.private"))}</p>
            </div>
            <div class="dialog-actions">
                <button class="btn btn-ghost" type="button" data-onboard="help">${escapeHtml(t("onboard.shortcuts"))}</button>
                <button class="btn btn-primary" value="done" autofocus>${escapeHtml(t("onboard.start"))}</button>
            </div>
        </form>`;
    host.libraryRoot().then(root => {
        const el = dlg.querySelector("#onboard-root");
        if (el) { el.textContent = `‎${root}‎`; el.title = root; }
    }).catch(() => {});
}

export function openOnboarding() {
    const dlg = document.getElementById("onboard-dialog");
    document.querySelector("dialog[open]")?.close();
    renderOnboard();
    dlg.showModal();
}

export function init(hooks) {
    host = hooks;
    const help = document.getElementById("help-dialog");
    help.addEventListener("click", e => {
        const act = e.target.closest("[data-help]")?.dataset.help;
        if (act === "onboard") openOnboarding();
        else if (act === "diagnostics") { help.close(); host.openDiagnostics(); }
    });
    const onboard = document.getElementById("onboard-dialog");
    onboard.addEventListener("change", async e => {
        if (e.target.name === "ob-language") {
            await host.changeLanguage(e.target.value);
            renderOnboard();
            onboard.querySelector(`input[name="ob-language"][value="${e.target.value}"]`)?.focus();
        } else if (e.target.name === "ob-import") host.saveSettings({ importMode: e.target.value });
    });
    onboard.addEventListener("click", e => {
        if (e.target.closest('[data-onboard="help"]')) openHelp();
    });
    // Kapanış nasıl olursa olsun (Başla, Esc) bir daha kendiliğinden açılmaz.
    onboard.addEventListener("close", () => { if (!host.settings().onboarded) host.saveSettings({ onboarded: true }); });
}

/** İlk açılışta bir kez. */
export function maybeOnboard() {
    if (!host.settings().onboarded) openOnboarding();
}
