import { t, setLanguage, resolveLanguage, formatDuration, formatBytes, formatDate, fold } from "./i18n.js";
import { $, escapeHtml, ICONS, toast, setToastNavigator, openMenu } from "./ui.js";
import { regionText } from "./region.js";
import * as stems from "./stems.js";
import * as mixer from "./mixer.js";
import * as exportDialog from "./exportDialog.js";
import * as midi from "./midi.js";
import * as studio from "./studio.js";
import { createSourcePlayer, playerMarkup } from "./sourcePlayer.js";
import * as settingsDialog from "./settingsDialog.js";
import * as history from "./history.js";
import * as help from "./help.js";
import * as shortcuts from "./shortcuts.js";
import { computePeaks } from "./waveform.js";

const api = window.studio;

const state = {
    projects: [],
    selectedId: null,
    activeIndex: -1,      // klavye odağındaki liste öğesi
    multi: new Set(),     // kitaplıkta çoklu seçim
    anchorId: null,       // Shift ile aralık seçiminin başlangıcı
    query: "",
    studio: false,        // MIDI Stüdyo sayfası açık (giriş ekranı ya da bir çalışma)
    settings: null,
    appInfo: null,
    systemLocale: "en"
};

const peaksCache = new Map();     // proje id → Float32Array
let view = null;                  // açık projenin oynatıcı durumu

const mediaUrl = p => `media://lib/${p.id}/source?v=${encodeURIComponent(p.source.mtimeMs || 0)}`;
const selected = () => state.projects.find(p => p.id === state.selectedId) || null;
const isComposition = p => p?.kind === "composition";
/** Kitaplık listesinde yalnızca şarkılar; stüdyo çalışmaları stüdyo sayfasında listelenir. */
const songs = () => state.projects.filter(p => !isComposition(p));

function reportError(err) {
    console.error(err);
    api.log("error", err?.stack || err?.message || String(err));
    toast(t("toast.error", { message: err?.message || String(err) }), { error: true });
}

/* ---------------- Kitaplık listesi ---------------- */
// Şarkılar orijinal klasörlerine göre bir ağaçta gruplanır (tek çocuklu ara klasörler tek satırda birleşir).
// Fareyle basılı tutup sürükleyerek, Ctrl ile tek tek, Shift ile aralık olarak çoklu seçim yapılır.

const UNKNOWN_FOLDER = "\u0000library";
const lsSet = key => { try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch { return new Set(); } };
const collapsed = lsSet("library.collapsed");
const saveCollapsed = () => localStorage.setItem("library.collapsed", JSON.stringify([...collapsed]));

const SORTS = ["name", "nameDesc", "new", "old"];
const sortMode = () => { const m = localStorage.getItem("library.sort"); return SORTS.includes(m) ? m : "name"; };
const byNameAsc = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
const sortCmp = () => ({
    name: byNameAsc,
    nameDesc: (a, b) => byNameAsc(b, a),
    new: (a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""),
    old: (a, b) => (a.createdAt || "").localeCompare(b.createdAt || "")
}[sortMode()]);

function matchingProjects() {
    const q = fold(state.query.trim());
    const list = q ? songs().filter(p => fold(p.name).includes(q) || fold(p.source.folder || "").includes(q)) : songs();
    return [...list].sort(sortCmp());
}

/** Klasör ağacı: { label, path, children: [], items: [] } */
function buildTree(projects) {
    const root = { label: "", path: "", children: new Map(), items: [] };
    const unknown = [];
    for (const p of projects) {
        const dir = p.source.folder;
        if (!dir) { unknown.push(p); continue; }
        let node = root;
        let acc = "";
        for (const seg of dir.split(/[\\/]+/).filter(Boolean)) {
            acc = acc ? `${acc}\\${seg}` : seg;
            const key = seg.toLowerCase();
            if (!node.children.has(key)) node.children.set(key, { label: seg, path: acc, children: new Map(), items: [] });
            node = node.children.get(key);
        }
        node.items.push(p);
    }
    const byName = sortCmp();
    const finish = node => {
        let kids = [...node.children.values()];
        kids = kids.map(k => {
            while (!k.items.length && k.children.size === 1) {
                const only = [...k.children.values()][0];
                k = { ...only, label: `${k.label}\\${only.label}` };
            }
            return k;
        });
        return {
            label: node.label, path: node.path, items: node.items.sort(byName),
            children: kids.map(finish).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
        };
    };
    const tree = finish(root);
    if (unknown.length) tree.children.push({ label: t("library.folder.copied"), path: UNKNOWN_FOLDER, children: [], items: unknown.sort(byName), unknown: true });
    return tree;
}

const grouped = () => localStorage.getItem("library.view") !== "flat";
const folderOpen = path => Boolean(state.query.trim()) || !collapsed.has(path);
const countIn = node => node.items.length + node.children.reduce((s, c) => s + countIn(c), 0);

/** Klavye ve aralık seçimi için görünen sıra (kapalı klasörlerin içi hariç). */
function visibleProjects() {
    const projects = matchingProjects();
    if (!grouped()) return projects;
    const out = [];
    const walk = node => {
        for (const c of node.children) if (folderOpen(c.path)) walk(c);
        out.push(...node.items);
    };
    walk(buildTree(projects));
    return out;
}

function projectMeta(p) {
    const parts = [];
    if (p.durationSec != null) parts.push(formatDuration(p.durationSec));
    parts.push(p.source.format.toUpperCase());
    parts.push(formatBytes(p.source.size));
    return parts.join(" · ");
}

function itemBadges(p) {
    const job = stems.jobFor(p.id) || midi.jobFor(p.id);
    if (job) {
        const pct = Math.round((job.fraction || 0) * 100);
        const label = stems.jobFor(p.id) ? "stems.running" : "midi.running";
        return `<span class="item-progress" title="${escapeHtml(t(label))}">${pct}%</span>`;
    }
    if (p.source.available === false) {
        return `<span class="item-missing" title="${escapeHtml(t("library.missing"))}">!</span>`;
    }
    if (!p.stems && !p.midi) return "";
    return `<span class="item-badges">
        ${p.stems ? `<span class="item-tag" data-kind="stems"${p.stems.missing?.length ? ` data-missing title="${escapeHtml(t("library.stemsMissing"))}"` : ` title="${escapeHtml(t("library.stems"))}"`}>${escapeHtml(t("tag.stems"))}</span>` : ""}
        ${p.midi ? `<span class="item-tag" data-kind="midi"${p.midi.available === false ? ` data-missing title="${escapeHtml(t("library.midiMissing"))}"` : ` title="${escapeHtml(t("library.midi"))}"`}>MIDI</span>` : ""}
    </span>`;
}

/** İş ilerlerken yalnızca yüzde yazısını günceller: liste yeniden çizilirse farenin altındaki satır titrer. */
function paintProgress(id, pct) {
    const el = document.querySelector(`#item-${CSS.escape(id)} .item-progress`);
    if (el) el.textContent = `${pct}%`;
}

function itemHtml(p, depth, active) {
    const multi = state.multi.has(p.id);
    return `
        <li class="library-item${active ? " is-active" : ""}${multi ? " is-multi" : ""}" role="option" id="item-${p.id}" data-id="${p.id}"
            aria-selected="${p.id === state.selectedId || multi}" data-depth="${depth}">
            <span class="item-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
            <span class="item-meta">${escapeHtml(projectMeta(p))}</span>
            ${itemBadges(p)}
            <span class="item-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg></span>
        </li>`;
}

function folderHtml(node, depth, activeId) {
    const open = folderOpen(node.path);
    const full = node.unknown ? t("library.folder.copiedHint") : node.path;
    return `
        <li class="lib-folder${open ? " is-open" : ""}" role="group" aria-label="${escapeHtml(node.label)}" data-depth="${depth}">
            <div class="lib-folder-head" data-folder="${escapeHtml(node.path)}" title="${escapeHtml(full)}" aria-expanded="${open}">
                <span class="lib-chevron">${ICONS.chevron}</span>
                <span class="lib-folder-icon">${ICONS.folder}</span>
                <span class="lib-folder-name">${escapeHtml(node.label)}</span>
                <span class="lib-folder-count">${countIn(node)}</span>
            </div>
            ${open ? `<ul class="lib-folder-body" role="presentation">
                ${node.children.map(c => folderHtml(c, depth + 1, activeId)).join("")}
                ${node.items.map(p => itemHtml(p, depth + 1, p.id === activeId)).join("")}
            </ul>` : ""}
        </li>`;
}

function renderLibrary() {
    const list = $("#library-list");
    const items = visibleProjects();
    const matching = matchingProjects();
    $("#studio-btn").setAttribute("aria-pressed", String(state.studio));
    $("#library-count").textContent = songs().length ? t("library.count", { n: songs().length }) : "";
    for (const id of state.multi) if (!state.projects.some(p => p.id === id)) state.multi.delete(id);

    const empty = $("#library-empty");
    empty.hidden = matching.length > 0;
    empty.textContent = songs().length ? t("library.noMatch", { query: state.query.trim() }) : t("library.empty");

    if (state.activeIndex >= items.length) state.activeIndex = items.length - 1;
    const activeId = items[state.activeIndex]?.id;
    list.setAttribute("aria-multiselectable", "true");
    list.classList.toggle("is-grouped", grouped());
    if (grouped()) {
        const tree = buildTree(matching);
        list.innerHTML = tree.children.map(c => folderHtml(c, 0, activeId)).join("")
            + tree.items.map(p => itemHtml(p, 0, p.id === activeId)).join("");
    } else {
        list.innerHTML = items.map((p, i) => itemHtml(p, 0, i === state.activeIndex)).join("");
    }
    // CSP satır içi style niteliğine izin vermez; girinti CSSOM ile verilir.
    for (const el of list.querySelectorAll("[data-depth]")) el.style.setProperty("--depth", el.dataset.depth);
    list.tabIndex = items.length ? 0 : -1;
    if (activeId) list.setAttribute("aria-activedescendant", `item-${activeId}`);
    else list.removeAttribute("aria-activedescendant");
    renderSelectionBar();
}

function renderSelectionBar() {
    const bar = $("#library-selbar");
    if (!bar) return;
    const n = state.multi.size;
    bar.hidden = !songs().length;
    bar.classList.toggle("has-selection", n > 0);
    $("#library-list").classList.toggle("is-selecting", n > 0);
    const mode = sortMode();
    $("#library-sort-label").textContent = t(`library.sort.${mode}`);
    $("#library-sort").title = t("library.sort.hint", { mode: t(`library.sort.${mode}`) });
    $("#library-selcount").textContent = n ? t("library.selected", { n }) : "";
    $("#library-select-all").hidden = !n;
    $("#library-sort").hidden = n > 0;
    $("#library-delete-sel").hidden = !n;
    $("#library-clear-sel").hidden = !n;
    const viewBtn = $("#library-view");
    viewBtn.setAttribute("aria-pressed", String(grouped()));
    viewBtn.title = t(grouped() ? "library.view.flat" : "library.view.folders");
}

/** Çoklu seçim değişince listeyi yeniden çizmeden sınıfları güncelle (fare basılıyken öğe kaybolmasın). */
function paintMulti() {
    for (const li of document.querySelectorAll("#library-list .library-item")) {
        const on = state.multi.has(li.dataset.id);
        li.classList.toggle("is-multi", on);
        li.setAttribute("aria-selected", String(on || li.dataset.id === state.selectedId));
    }
    renderSelectionBar();
}

function rangeIds(fromId, toId) {
    const ids = visibleProjects().map(p => p.id);
    let a = ids.indexOf(fromId), b = ids.indexOf(toId);
    if (a < 0) a = b;
    if (a > b) [a, b] = [b, a];
    return ids.slice(a, b + 1);
}

function toggleFolder(path) {
    if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
    saveCollapsed();
    renderLibrary();
}

function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    state.studio = isComposition(selected());
    state.activeIndex = visibleProjects().findIndex(p => p.id === id);
    if (state.activeIndex < 0 && grouped() && !state.studio) {
        // Kapalı bir klasördeyse aç.
        const p = state.projects.find(x => x.id === id);
        const dir = p?.source.folder;
        if (dir) for (const path of [...collapsed]) if (dir.toLowerCase().startsWith(path.toLowerCase())) collapsed.delete(path);
        if (p && !dir) collapsed.delete(UNKNOWN_FOLDER);
        saveCollapsed();
        state.activeIndex = visibleProjects().findIndex(x => x.id === id);
    }
    renderLibrary();
    renderMain();
    document.getElementById(`item-${id}`)?.scrollIntoView({ block: "nearest" });
}

async function refreshLibrary() {
    state.projects = await api.library.list();
    if (state.selectedId && !selected()) state.selectedId = null;
    renderLibrary();
}

/* ---------------- Sağ tık menüsü ---------------- */

function closeContextMenu() {
    const menu = $("#ctx-menu");
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    menu.innerHTML = "";
}

function openContextMenu(p, x, y) {
    const menu = $("#ctx-menu");
    const many = state.multi.size > 1 && state.multi.has(p.id);
    const missing = p.source.available === false;
    const item = (action, label, { icon = "", disabled = false, danger = false } = {}) =>
        `<button type="button" role="menuitem" class="ctx-item${danger ? " is-danger" : ""}" data-ctx="${action}"${disabled ? " disabled" : ""}>${icon}<span>${escapeHtml(label)}</span></button>`;
    menu.innerHTML = many
        ? `<div class="ctx-label">${escapeHtml(t("library.selected", { n: state.multi.size }))}</div>
           ${item("delete-many", t("ctx.deleteMany", { n: state.multi.size }), { icon: ICONS.trash, danger: true })}`
        : `<div class="ctx-label" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
           ${item("stems", t(p.stems ? "ctx.stems.redo" : "ctx.stems"), { icon: ICONS.split, disabled: missing || stems.isBusy() })}
           ${item("midi", t(p.midi ? "ctx.midi.redo" : "ctx.midi"), { icon: ICONS.midi, disabled: missing || Boolean(midi.jobFor(p.id)) || midi.isBusy() })}
           <hr>
           ${item("reveal-source", t("ctx.revealSource"), { icon: ICONS.reveal, disabled: missing })}
           ${item("reveal", t("ctx.revealProject"), { icon: ICONS.folder })}
           ${item("rename", t("ctx.rename"), { icon: ICONS.rename })}
           <hr>
           ${item("delete", t("ctx.delete"), { icon: ICONS.trash, danger: true })}`;
    menu.dataset.id = p.id;
    menu.dataset.kind = "ctx";
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
    menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
    menu.querySelector(".ctx-item:not(:disabled)")?.focus();
}

async function runContextAction(action, id) {
    closeContextMenu();
    const p = state.projects.find(x => x.id === id);
    if (!p) return;
    if (action === "delete-many") return removeMany([...state.multi]);
    if (action === "delete") return removeMany([id]);
    if (action === "reveal-source") return api.library.revealSource(id).catch(reportError);
    if (action === "reveal") return api.library.reveal(id).catch(reportError);
    state.multi.clear();
    select(id);
    if (action === "rename") { requestAnimationFrame(startRename); return; }
    if (action === "stems" || action === "midi") await startProcess(action, id);
}

/** Seçili şarkıda ayırma ya da MIDI başlatır; eski sonuç varsa önce onay ister. */
async function startProcess(action, id, scope) {
    const p = selected();
    if (!p || p.id !== id) return;
    if (p[action]) {
        const ok = await confirmDialog({
            title: t(`ctx.${action}.replaceTitle`), body: t(`ctx.${action}.replaceBody`), ok: t(`ctx.${action}.replaceOk`)
        });
        if (!ok) return;
    }
    const current = selected();
    if (!current || current.id !== id) return;
    if (action === "stems") stems.startFor(current, scope); else midi.startFor(current, scope);
    requestAnimationFrame(() => goToSection(action));
}

/** Kaynak dalga formunun sağ tık menüsü; kırpma varsa kırpılan kısım ve tüm şarkı ayrı seçeneklerdir. */
function openWaveMenu(x, y) {
    const p = selected();
    if (!p || view?.id !== p.id) return;
    const missing = p.source.available === false;
    const region = view.region;
    const item = (action, key, scope) => ({
        label: t(key), icon: action === "stems" ? ICONS.split : ICONS.midi,
        disabled: missing || (action === "stems" ? stems.isBusy() : midi.isBusy()),
        run: () => startProcess(action, p.id, scope)
    });
    openMenu({
        x, y,
        title: region ? regionText(region) : p.name,
        items: region ? [
            item("stems", "wave.menu.stemsCrop", "crop"),
            item("midi", "wave.menu.midiCrop", "song"),
            "-",
            item("stems", "wave.menu.stemsAll", "all"),
            item("midi", "wave.menu.midiAll", "all"),
            "-",
            { label: t("wave.menu.playRegion"), icon: ICONS.play, run: view.playRegion },
            { label: t("zoom.region"), icon: ICONS.zoomRegion, run: view.zoomRegion },
            { label: t("wave.menu.clearRegion"), icon: ICONS.close, run: view.clearRegion }
        ] : [
            item("stems", p.stems ? "ctx.stems.redo" : "ctx.stems"),
            item("midi", p.midi ? "ctx.midi.redo" : "ctx.midi")
        ]
    });
}

function setupLibraryInteractions() {
    const list = $("#library-list");
    let press = null;   // { id, x, y, dragging, long, base }
    let holdTimer = 0;
    list.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;
        const head = e.target.closest(".lib-folder-head");
        if (head) { toggleFolder(head.dataset.folder); return; }
        const li = e.target.closest(".library-item");
        if (!li) return;
        press = { id: li.dataset.id, x: e.clientX, y: e.clientY, dragging: false, long: false, base: e.ctrlKey || state.multi.size ? new Set(state.multi) : new Set() };
        const pr = press;
        // Basılı tutma: seçim moduna gir ve bu şarkıyı seç; basılı tutarak sürükleyince çoklu seçim olur.
        clearTimeout(holdTimer);
        holdTimer = setTimeout(() => {
            if (press !== pr || pr.dragging) return;
            pr.long = true;
            state.multi.add(pr.id);
            pr.base = new Set(state.multi);
            state.anchorId = pr.id;
            paintMulti();
        }, 450);
        try { list.setPointerCapture(e.pointerId); } catch { /* sentetik olay */ }
    });
    list.addEventListener("pointermove", e => {
        if (!press) return;
        if (!press.dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
        clearTimeout(holdTimer);
        const over = document.elementFromPoint(Math.min(Math.max(e.clientX, list.getBoundingClientRect().left + 4), list.getBoundingClientRect().right - 4), e.clientY)?.closest(".library-item");
        press.dragging = true;
        // Kenara yaklaşınca listeyi kaydır.
        const r = list.getBoundingClientRect();
        if (e.clientY < r.top + 24) list.scrollTop -= 12; else if (e.clientY > r.bottom - 24) list.scrollTop += 12;
        if (!over) return;
        state.multi = new Set([...press.base, ...rangeIds(press.id, over.dataset.id)]);
        paintMulti();
    });
    const release = e => {
        const pr = press;
        press = null;
        clearTimeout(holdTimer);
        if (!pr) return;
        if (pr.dragging) { state.anchorId = pr.id; return; }
        if (pr.long) return;
        if (e.type === "pointercancel") return;
        const id = pr.id;
        if (e.ctrlKey || (state.multi.size && !e.shiftKey)) {
            if (!state.multi.size && state.selectedId && state.selectedId !== id) state.multi.add(state.selectedId);
            if (state.multi.has(id)) state.multi.delete(id); else state.multi.add(id);
            state.anchorId = id;
            paintMulti();
        } else if (e.shiftKey) {
            state.multi = new Set(rangeIds(state.anchorId || state.selectedId || id, id));
            paintMulti();
        } else {
            state.anchorId = id;
            if (state.multi.size) { state.multi.clear(); paintMulti(); }
            select(id);
        }
    };
    list.addEventListener("pointerup", release);
    list.addEventListener("pointercancel", release);
    list.addEventListener("contextmenu", e => {
        const li = e.target.closest(".library-item");
        if (!li) return;
        e.preventDefault();
        const p = state.projects.find(x => x.id === li.dataset.id);
        if (!p) return;
        if (!state.multi.has(p.id) && state.multi.size) { state.multi.clear(); paintMulti(); }
        openContextMenu(p, e.clientX, e.clientY);
    });

    const menu = $("#ctx-menu");
    menu.addEventListener("click", e => {
        const btn = e.target.closest("[data-ctx]");
        if (!btn || btn.disabled) return;
        if (btn.dataset.ctx.startsWith("sort:")) {
            localStorage.setItem("library.sort", btn.dataset.ctx.slice(5));
            closeContextMenu();
            state.activeIndex = visibleProjects().findIndex(p => p.id === state.selectedId);
            renderLibrary();
            return;
        }
        runContextAction(btn.dataset.ctx, menu.dataset.id);
    });
    menu.addEventListener("keydown", e => {
        const items = [...menu.querySelectorAll(".ctx-item:not(:disabled)")];
        const i = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
        else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
        else if (e.key === "Escape" || e.key === "Tab") { closeContextMenu(); list.focus(); }
        else return;
        e.preventDefault();
        e.stopPropagation();
    });
    document.addEventListener("pointerdown", e => { if (!e.target.closest("#ctx-menu, #library-sort")) closeContextMenu(); }, true);
    window.addEventListener("blur", closeContextMenu);
    window.addEventListener("resize", closeContextMenu);
    $(".sidebar .library-list").addEventListener("scroll", closeContextMenu, { passive: true });

    $("#library-select-all").addEventListener("click", () => { state.multi = new Set(visibleProjects().map(p => p.id)); paintMulti(); });
    $("#library-sort").addEventListener("click", e => {
        if (!menu.hidden && menu.dataset.kind === "sort") { closeContextMenu(); return; }
        const cur = sortMode();
        menu.innerHTML = SORTS.map(m => `<button type="button" role="menuitemradio" aria-checked="${m === cur}" class="ctx-item${m === cur ? " is-current" : ""}" data-ctx="sort:${m}"><span>${escapeHtml(t(`library.sort.${m}`))}</span></button>`).join("");
        menu.dataset.kind = "sort";
        menu.hidden = false;
        const b = e.currentTarget.getBoundingClientRect(), r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(8, Math.min(b.left, innerWidth - r.width - 8))}px`;
        menu.style.top = `${b.bottom + 4}px`;
        menu.querySelector(".is-current")?.focus();
    });
    $("#library-clear-sel").addEventListener("click", () => { state.multi.clear(); paintMulti(); });
    $("#library-delete-sel").addEventListener("click", () => removeMany([...state.multi]));
    $("#library-view").addEventListener("click", () => {
        localStorage.setItem("library.view", grouped() ? "flat" : "folders");
        state.activeIndex = visibleProjects().findIndex(p => p.id === state.selectedId);
        renderLibrary();
    });
}

/** Birden çok şarkıyı kaldırır (çalışan işi olanlar atlanır). */
async function removeMany(ids) {
    ids = ids.filter(id => state.projects.some(p => p.id === id));
    if (!ids.length) return;
    const busy = ids.filter(id => stems.jobFor(id) || midi.jobFor(id));
    const targets = ids.filter(id => !busy.includes(id));
    if (busy.length) toast(t("library.busySkipped", { n: busy.length }), { error: true });
    if (!targets.length) return;
    const one = targets.length === 1 ? state.projects.find(p => p.id === targets[0]) : null;
    const ok = await confirmDialog({
        title: one ? t(isComposition(one) ? "studio.delete.title" : "confirm.delete.title", { name: one.name }) : t("confirm.deleteMany.title", { n: targets.length }),
        body: t(isComposition(one) ? "studio.delete.body" : "confirm.delete.body"),
        ok: t(isComposition(one) ? "studio.delete" : "confirm.delete.ok")
    });
    if (!ok) return;
    const order = visibleProjects();
    const idx = order.findIndex(x => x.id === state.selectedId);
    const next = order.slice(idx + 1).concat(order.slice(0, Math.max(0, idx)).reverse()).find(x => !targets.includes(x.id)) || null;
    const removedSelected = targets.includes(state.selectedId);
    if (removedSelected) teardownView();
    let failed = 0;
    for (const id of targets) {
        try {
            await api.library.remove(id);
            peaksCache.delete(id);
            history.forget(id);
            state.multi.delete(id);
        } catch (err) { failed++; console.error(err); }
    }
    if (removedSelected) state.selectedId = null;
    await refreshLibrary();
    const removed = targets.length - failed;
    if (removed) toast(one ? one.name : t("toast.removedMany", { n: removed }), { title: t("toast.removed.title"), kind: "info" });
    if (failed) toast(t("library.removeFailed", { n: failed }), { error: true });
    if (removedSelected) { if (next) select(next.id); else renderMain(); }
    else if (state.studio && !state.selectedId) renderMain();   // stüdyo ana ekranındaki kartlar da güncellensin
}

/* ---------------- İçe aktarma ---------------- */

async function handleImport(result) {
    const { added, rejected } = await result;
    for (const r of rejected) toast(t("toast.rejected", { name: r.name, reason: t("reason." + r.reason) }), { error: true });
    if (!added.length) return;
    await refreshLibrary();
    state.selectedId = null;
    select(added[0].id);
    toast(added.length === 1 ? added[0].name : t("toast.added.manyBody", { name: added[0].name, n: added.length - 1 }),
        { title: added.length === 1 ? t("toast.added.title") : t("toast.added.manyTitle", { n: added.length }), key: "import" });
}

const pickFiles = () => handleImport(api.library.pick()).catch(reportError);

function setupDragAndDrop() {
    const overlay = $("#drop-overlay");
    let depth = 0;
    const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes("Files");

    window.addEventListener("dragenter", e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        if (depth++ === 0) overlay.hidden = false;
    });
    window.addEventListener("dragleave", e => {
        if (!hasFiles(e)) return;
        if (--depth <= 0) { depth = 0; overlay.hidden = true; }
    });
    window.addEventListener("dragover", e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
    });
    window.addEventListener("drop", e => {
        e.preventDefault();
        depth = 0;
        overlay.hidden = true;
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) handleImport(api.library.importFiles(files)).catch(reportError);
    });
}

/* ---------------- Ana alan ---------------- */

let shownKey = null;

function renderMain() {
    teardownView();
    const main = $("#main");
    const p = selected();
    // Yalnızca proje değişince yumuşak giriş; aynı projenin yeniden çizimi titremesin.
    const key = p ? p.id : state.studio ? "studio" : songs().length ? "select" : "empty";
    if (key !== shownKey) {
        shownKey = key;
        main.classList.remove("enter");
        void main.offsetWidth;
        main.classList.add("enter");
    }
    if (!p && state.studio) {
        main.innerHTML = studio.homeMarkup();
        studio.bindHome(main);
        return;
    }
    if (isComposition(p)) {
        renderComposition(main, p);
        return;
    }
    if (!p) {
        main.innerHTML = songs().length ? `
            <div class="welcome"><p class="hint">${escapeHtml(t("welcome.select"))}</p></div>` : `
            <div class="welcome">
                <div class="welcome-card">
                    <section class="dropzone">
                        ${ICONS.upload}
                        <h1>${escapeHtml(t("welcome.title"))}</h1>
                        <p>${escapeHtml(t("welcome.body"))}</p>
                        <p class="formats">${escapeHtml(t("welcome.formats"))}</p>
                        <button class="btn btn-primary btn-large" type="button" data-action="pick">${ICONS.plus}<span>${escapeHtml(t("library.add"))}</span></button>
                    </section>
                    <ol class="steps">
                        <li><h3>${escapeHtml(t("welcome.step1"))}</h3><p>${escapeHtml(t("welcome.step1.body"))}</p></li>
                        <li><h3>${escapeHtml(t("welcome.step2"))}</h3><p>${escapeHtml(t("welcome.step2.body"))}</p></li>
                        <li><h3>${escapeHtml(t("welcome.step3"))}</h3><p>${escapeHtml(t("welcome.step3.body"))}</p></li>
                    </ol>
                </div>
            </div>`;
        return;
    }

    const meta = [];
    if (p.durationSec != null) meta.push(formatDuration(p.durationSec));
    meta.push(p.source.format.toUpperCase());
    if (p.channels) meta.push(p.channels <= 2 ? t(`project.channels.${p.channels}`) : t("project.channels.n", { n: p.channels }));
    meta.push(formatBytes(p.source.size));
    meta.push(t("project.added", { date: formatDate(p.createdAt) }));

    main.innerHTML = `
        <div class="main-inner">
            <header class="project-head">
                <div class="project-title-wrap">
                    <h1 class="project-title" id="project-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h1>
                    <div class="project-meta">${meta.map(m => `<span>${escapeHtml(m)}</span>`).join("")}</div>
                </div>
                <div class="project-actions">
                    <div class="history-actions" role="group" aria-label="${escapeHtml(t("history.group"))}">
                        ${iconButton("undo", "history.undo", ICONS.undo)}
                        ${iconButton("redo", "history.redo", ICONS.redo)}
                    </div>
                    ${iconButton("rename", "project.rename", ICONS.rename, "project.rename.short")}
                    ${iconButton("reveal", "project.reveal", ICONS.folder, "project.reveal.short")}
                    ${iconButton("delete", "project.delete", ICONS.trash, "project.delete.short")}
                </div>
                <nav class="section-nav" aria-label="${escapeHtml(t("sections.label"))}">${sectionNav(p)}</nav>
            </header>

            ${p.source.available === false ? `
            <div class="missing-banner" role="alert">
                <div><strong>${escapeHtml(t("missing.title"))}</strong><p>${escapeHtml(t("missing.body", { path: p.source.location }))}</p></div>
                <button class="btn btn-primary" type="button" data-action="relink">${escapeHtml(t("missing.relink"))}</button>
            </div>` : ""}
            ${playerMarkup(p)}

            <div id="stem-mount"></div>
            <div id="midi-mount"></div>
        </div>`;
    setupView(p);
    renderHistoryButtons();
    stems.mount($("#stem-mount"), p);
    midi.mount($("#midi-mount"), p);
    setupSectionNav();
}

/** MIDI Stüdyo çalışması: düzenleme ızgarası ve altında ortak nota düzenleyicisi. */
function renderComposition(main, p) {
    main.innerHTML = `
        <div class="main-inner studio-work">
            <div id="studio-mount"></div>
            <div id="midi-mount"></div>
        </div>`;
    studio.mount($("#studio-mount"), p);
    renderHistoryButtons();
    midi.mount($("#midi-mount"), p);
}

function openStudio() {
    state.studio = true;
    state.selectedId = null;
    renderLibrary();
    renderMain();
    $("#main").scrollTop = 0;
}

/** Ayırma bitince ya da meta değişince projeyi günceller; oynatıcıyı bozmadan yalnızca ilgili bölümleri çizer. */
function onProjectUpdated(project) {
    const i = state.projects.findIndex(p => p.id === project.id);
    if (i < 0) return;
    state.projects[i] = project;
    renderLibrary();
    if (state.selectedId === project.id && isComposition(project)) {
        studio.refresh(project);
        const midiMount = $("#midi-mount");
        if (midiMount) midi.mount(midiMount, project);
    } else if (state.selectedId === project.id) {
        refreshProjectMeta(project);
        const mount = $("#stem-mount");
        if (mount) stems.mount(mount, project);
        const midiMount = $("#midi-mount");
        if (midiMount) midi.mount(midiMount, project);
    }
}

function iconButton(action, key, icon, textKey) {
    const label = escapeHtml(t(key));
    return `<button class="btn btn-ghost${textKey ? "" : " btn-icon"}" type="button" data-action="${action}" title="${label}" aria-label="${label}">${icon}${textKey ? `<span>${escapeHtml(t(textKey))}</span>` : ""}</button>`;
}

/* ---------------- Oynatıcı ---------------- */

function waveColors() {
    const css = getComputedStyle(document.documentElement);
    const v = name => css.getPropertyValue(name).trim();
    return { wave: v("--line-strong"), played: v("--accent"), head: v("--text-1"), axis: v("--line"), grid: v("--grid-beat"), gridBar: v("--grid-bar") };
}

function setupView(project) {
    view = createSourcePlayer($("#main .player"), project, {
        peaks: peaksCache,
        mediaUrl,
        colors: waveColors,
        settings: () => state.settings,
        saveSettings,
        saveMeta,
        replaceProject: updated => {
            const i = state.projects.findIndex(p => p.id === updated.id);
            if (i >= 0) state.projects[i] = updated;
        },
        reportError,
        onPlay: () => { mixer.pause(); midi.pause(); },
        commitRegion: (id, before, after) => {
            saveRegion(id, after);
            history.record({
                projectId: id, label: t(after ? "history.region" : "history.regionClear"),
                undo: () => applyRegion(id, before), redo: () => applyRegion(id, after)
            });
        }
    });
    $("#main .wave-wrap").addEventListener("contextmenu", e => {
        e.preventDefault();
        openWaveMenu(e.clientX, e.clientY);
    });
}

/** Geri al / yinele: bölgeyi açık görünüme ve diske uygular. */
function applyRegion(id, region) {
    if (view?.id === id) view.applyRegion(region);
    saveRegion(id, region);
}

let regionTimer = 0;
/** Bölgeyi kısa bir gecikmeyle kaydeder; açık formlar (ayırma, MIDI) yeni bölgeyi gösterir. */
function saveRegion(id, region) {
    const i = state.projects.findIndex(p => p.id === id);
    if (i >= 0) {
        state.projects[i] = { ...state.projects[i], region };
        stems.refresh(state.projects[i]);
        midi.refresh(state.projects[i]);
    }
    clearTimeout(regionTimer);
    regionTimer = setTimeout(() => {
        api.library.updateRegion(id, region).then(updated => {
            const j = state.projects.findIndex(p => p.id === id);
            if (j >= 0) state.projects[j] = updated;
        }).catch(reportError);
    }, 250);
}

async function saveMeta(id, meta) {
    try {
        const updated = await api.library.updateMeta(id, meta);
        const i = state.projects.findIndex(p => p.id === id);
        if (i < 0) return;
        state.projects[i] = updated;
        renderLibrary();
        // Başlıktaki meta satırını yeniden çizmek için oynatıcıyı bozmadan yalnızca metni güncelle.
        if (state.selectedId === id) refreshProjectMeta(updated);
    } catch (err) {
        console.error(err);
    }
}

/* ---------------- Bölüm gezintisi ---------------- */

const SECTIONS = [
    { id: "source", key: "sections.source", target: () => $("#main .player") },
    { id: "stems", key: "sections.stems", target: () => $("#stem-section") },
    { id: "midi", key: "sections.midi", target: () => $("#midi-section") || $("#midi-placeholder") }
];

function sectionNav(p) {
    const done = { source: false, stems: Boolean(p.stems), midi: Boolean(p.midi) };
    return SECTIONS.map(s => `
        <button class="section-link" type="button" data-section="${s.id}">
            <span>${escapeHtml(t(s.key))}</span>
            ${done[s.id] ? `<span class="section-done" title="${escapeHtml(t(`library.${s.id}`))}">${ICONS.check}<span class="visually-hidden">${escapeHtml(t(`library.${s.id}`))}</span></span>` : ""}
        </button>`).join("");
}

let sectionObserver = null;
/** Başlık yapışkan; kaydırınca küçülür ve görünen bölümü işaretler. */
function setupSectionNav() {
    sectionObserver?.disconnect();
    const main = $("#main"), head = $("#main .project-head");
    if (!head) return;
    // Histerezis: başlık küçülünce sayfa yüksekliği değişir; tek eşik olsaydı sınıf açılıp kapanarak titrerdi.
    const onScroll = () => {
        const y = main.scrollTop, stuck = head.classList.contains("is-stuck");
        if (!stuck && y > 80) head.classList.add("is-stuck");
        else if (stuck && y < 8) head.classList.remove("is-stuck");
    };
    main.onscroll = onScroll;
    onScroll();
    const visible = new Map();
    sectionObserver = new IntersectionObserver(entries => {
        for (const e of entries) visible.set(e.target, e.intersectionRatio);
        // En çok görünen bölüm etkin sayılır.
        let best = null, ratio = 0;
        for (const s of SECTIONS) { const el = s.target(); const r = el ? visible.get(el) || 0 : 0; if (r > ratio) { ratio = r; best = s.id; } }
        for (const b of head.querySelectorAll(".section-link")) b.classList.toggle("is-current", b.dataset.section === best);
    }, { root: main, threshold: [0, 0.25, 0.5, 0.75, 1], rootMargin: `-${head.offsetHeight}px 0px 0px 0px` });
    for (const s of SECTIONS) { const el = s.target(); if (el) sectionObserver.observe(el); }
}

/** keyboard: düğme klavyeyle etkinleştirildiyse odak da bölüme taşınır. */
function goToSection(id, keyboard) {
    if (id === "midi" && midi.isDetached()) midi.focusWindow();
    const el = SECTIONS.find(s => s.id === id)?.target();
    if (!el) return;
    const head = $("#main .project-head"), main = $("#main");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = id === "source" ? 0
        : main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top - head.offsetHeight - 12;
    main.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
    if (keyboard) el.querySelector("button, input, [tabindex]")?.focus({ preventScroll: true });
}

function refreshProjectMeta(p) {
    const nav = $("#main .section-nav");
    if (nav) { nav.innerHTML = sectionNav(p); setupSectionNav(); }
    const metaEl = $("#main .project-meta");
    if (!metaEl) return;
    const meta = [];
    if (p.durationSec != null) meta.push(formatDuration(p.durationSec));
    meta.push(p.source.format.toUpperCase());
    if (p.channels) meta.push(p.channels <= 2 ? t(`project.channels.${p.channels}`) : t("project.channels.n", { n: p.channels }));
    meta.push(formatBytes(p.source.size));
    meta.push(t("project.added", { date: formatDate(p.createdAt) }));
    metaEl.innerHTML = meta.map(m => `<span>${escapeHtml(m)}</span>`).join("");
}

function teardownView() {
    stems.unmount();
    midi.unmount();
    studio.unmount();
    view?.destroy();
    view = null;
}

/** Boşluk: çalan orijinali durdurur; stem'ler varsa mikseri, yoksa orijinali çalar/durdurur. */
function togglePlay(target) {
    if (view && !view.audio.paused) { view.audio.pause(); return; }
    if (midi.isPlaying() || (midi.hasPreview() && target?.closest?.("#midi-section"))) { midi.togglePreview(); return; }
    if (mixer.isMounted()) { mixer.toggle(); return; }
    if (!view && midi.hasPreview()) { midi.togglePreview(); return; }
    toggleSourcePlay();
}

const toggleSourcePlay = () => view?.toggle();

/* ---------------- Proje işlemleri ---------------- */

async function applyName(id, name) {
    const updated = await api.library.rename(id, name);
    state.projects = state.projects.map(x => (x.id === id ? updated : x));
    const title = $("#project-title");
    if (state.selectedId === id && title) { title.textContent = updated.name; title.title = updated.name; }
    const card = $(`#main [data-studio-open="${id}"] .studio-item-name`);
    if (card) card.textContent = updated.name;
    renderLibrary();
}

/** Adı değiştirir ve geri alınabilir adım olarak kaydeder. */
async function renameProject(id, before, name) {
    if (isComposition(state.projects.find(p => p.id === id)) && studio.nameTaken(name, id)) {
        toast(t("studio.nameTaken", { name }), { error: true });
        return;
    }
    await applyName(id, name);
    history.record({ projectId: id, label: t("history.rename"), undo: () => applyName(id, before), redo: () => applyName(id, name) });
}

function startRename() {
    const p = selected();
    const title = $("#project-title");
    if (!p || !title) return;
    const input = document.createElement("input");
    input.className = "project-title-input";
    input.value = p.name;
    input.maxLength = 200;
    input.setAttribute("aria-label", t("project.rename"));
    title.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const finish = async commit => {
        if (done) return;
        done = true;
        const name = input.value.trim();
        if (commit && name && name !== p.name) {
            try { await renameProject(p.id, p.name, name); }
            catch (err) { reportError(err); }
        }
        input.replaceWith(title);
        title.textContent = selected()?.name ?? p.name;
        title.title = title.textContent;
        renderLibrary();
    };
    input.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false); }
        e.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
}

function confirmDialog({ title, body, ok }) {
    const dlg = $("#confirm-dialog");
    $("#confirm-title").textContent = title;
    $("#confirm-body").textContent = body;
    $("#confirm-ok").textContent = ok;
    dlg.returnValue = "";
    dlg.showModal();
    // Yıkıcı işlemde varsayılan odak "Vazgeç" düğmesinde.
    dlg.querySelector('button[value="cancel"]').focus();
    return new Promise(resolve => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

async function removeSelected() {
    if (state.multi.size > 1) return removeMany([...state.multi]);
    const p = selected();
    if (!p) return;
    if (stems.jobFor(p.id)) { toast(t("error.BUSY_DELETE"), { error: true, go: { projectId: p.id, section: "stems" }, goLabel: t("toast.go.progress") }); return; }
    if (midi.jobFor(p.id)) { toast(t("midi.error.BUSY_DELETE"), { error: true, go: { projectId: p.id, section: "midi" }, goLabel: t("toast.go.progress") }); return; }
    const ok = await confirmDialog({
        title: t(isComposition(p) ? "studio.delete.title" : "confirm.delete.title", { name: p.name }),
        body: t(isComposition(p) ? "studio.delete.body" : "confirm.delete.body"),
        ok: t(isComposition(p) ? "studio.delete" : "confirm.delete.ok")
    });
    if (!ok) return;
    try {
        teardownView();
        await api.library.remove(p.id);
        peaksCache.delete(p.id);
        history.forget(p.id);
        const items = visibleProjects();
        const idx = items.findIndex(x => x.id === p.id);
        const next = items[idx + 1] || items[idx - 1] || null;
        state.selectedId = null;
        await refreshLibrary();
        toast(p.name, { title: t("toast.removed.title"), kind: "info" });
        if (isComposition(p)) openStudio(); else if (next) select(next.id); else renderMain();
    } catch (err) {
        reportError(err);
        renderMain();
    }
}

/** Geri al / yinele: adımın projesi açık değilse önce onu açar, sonra uygular. */
async function runHistory(which) {
    const entry = which === "undo" ? history.peekUndo() : history.peekRedo();
    if (!entry || history.isApplying()) return;
    if (entry.projectId !== state.selectedId && state.projects.some(p => p.id === entry.projectId)) select(entry.projectId);
    try {
        await history[which]();
        const back = which === "undo" ? "redo" : "undo";
        toast(t(which === "undo" ? "history.undone" : "history.redone", { action: entry.label }), {
            kind: "undo", key: "history",
            action: { label: t(back === "redo" ? "toast.redo" : "toast.undo"), run: () => runHistory(back) }
        });
    } catch (err) { reportError(err); }
}

/** Başlıktaki düğmeler: etkinlik ve hangi adımın geri alınacağını gösteren ipucu. */
function renderHistoryButtons() {
    for (const [action, peek, key] of [["undo", history.peekUndo, "history.undo"], ["redo", history.peekRedo, "history.redo"]]) {
        const btn = document.querySelector(`.project-actions [data-action="${action}"], .ws-bar [data-action="${action}"]`);
        if (!btn) continue;
        const entry = peek();
        btn.disabled = !entry;
        const label = entry ? t(`${key}.named`, { action: entry.label }) : t(key);
        btn.title = label;
        btn.setAttribute("aria-label", label);
    }
}

async function relocateLibrary() {
    try {
        const res = await api.library.relocate();
        if (!res) return;
        $("#library-root").textContent = res.root;
        $("#library-root").title = res.root;
        state.selectedId = null;
        peaksCache.clear();
        await refreshLibrary();
        renderMain();
        toast(t(res.mode === "moved" ? "toast.libraryMoved" : "toast.libraryOpened", { n: res.moved }), {
            kind: "success", go: () => api.library.openRoot(), goLabel: t("toast.go.folder")
        });
    } catch (err) {
        reportError(err?.message?.includes("BUSY") || err?.code === "BUSY" ? new Error(t("library.busy")) : err);
    }
}

async function relinkSelected() {
    try {
        const project = await api.library.relink(state.selectedId);
        if (!project) return;
        peaksCache.delete(project.id);
        await refreshLibrary();
        renderMain();
        toast(project.name, { title: t("toast.relinked.title") });
    } catch (err) { reportError(err); }
}

/* ---------------- Ayarlar ---------------- */

function openSettings() {
    const dlg = $("#settings-dialog");
    for (const r of dlg.querySelectorAll('input[name="language"]')) r.checked = r.value === (state.settings.language ?? "");
    for (const r of dlg.querySelectorAll('input[name="device"]')) r.checked = r.value === state.settings.device;
    for (const r of dlg.querySelectorAll('input[name="importMode"]')) r.checked = r.value === state.settings.importMode;
    for (const r of dlg.querySelectorAll('input[name="theme"]')) r.checked = r.value === state.settings.theme;
    dlg.querySelector('input[name="autoUpdate"]').checked = state.settings.autoUpdate;
    $("#settings-version").textContent = t("settings.version", { version: state.appInfo.version });
    shortcuts.render();
    settingsDialog.showTab("general");
    api.library.info().then(info => { $("#library-root").textContent = `‎${info.root}‎`; $("#library-root").title = info.root; }).catch(reportError);
    $("#settings-about").textContent = t("settings.about");
    stems.renderModelList($("#model-list"));
    dlg.showModal();
    stems.refreshModelStatus().then(() => stems.renderModelList($("#model-list")));
}

async function saveSettings(patch) {
    try {
        state.settings = await api.settings.set(patch);
    } catch (err) { reportError(err); }
    return state.settings;
}

async function changeLanguage(value) {
    try {
        state.settings = await api.settings.set({ language: value || null });
        applyLanguage();
        $("#settings-about").textContent = t("settings.about");
        $("#settings-version").textContent = t("settings.version", { version: state.appInfo.version });
        settingsDialog.refresh();
    } catch (err) { reportError(err); }
}

function applyLanguage() {
    setLanguage(resolveLanguage(state.settings.language, state.systemLocale));
    renderLibrary();
    renderMain();
}

/* ---------------- Kenar çubuğu genişliği ---------------- */

function setupResizer() {
    const shell = $(".shell");
    const handle = $(".sidebar-resizer");
    const clamp = w => Math.min(480, Math.max(220, Math.round(w)));
    const apply = w => {
        shell.style.setProperty("--sidebar-w", `${clamp(w)}px`);
        handle.setAttribute("aria-valuenow", String(clamp(w)));
    };
    const persist = () => api.settings.set({ sidebarWidth: clamp(parseFloat(shell.style.getPropertyValue("--sidebar-w"))) })
        .then(s => { state.settings = s; }).catch(reportError);

    apply(state.settings.sidebarWidth);
    handle.setAttribute("aria-valuemin", "220");
    handle.setAttribute("aria-valuemax", "480");
    handle.addEventListener("pointerdown", e => {
        handle.setPointerCapture(e.pointerId);
        handle.classList.add("is-dragging");
        const move = ev => apply(ev.clientX);
        const up = () => {
            handle.classList.remove("is-dragging");
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", up);
            persist();
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
    });
    handle.addEventListener("keydown", e => {
        const cur = parseFloat(shell.style.getPropertyValue("--sidebar-w"));
        if (e.key === "ArrowLeft") apply(cur - 16);
        else if (e.key === "ArrowRight") apply(cur + 16);
        else if (e.key === "Home") apply(220);
        else if (e.key === "End") apply(480);
        else return;
        e.preventDefault();
        persist();
    });
}

/* ---------------- Olaylar ---------------- */

function bindEvents() {
    $("#add-btn").addEventListener("click", pickFiles);
    $("#settings-btn").addEventListener("click", openSettings);
    $("#help-btn").addEventListener("click", help.openHelp);
    // Tema değişince (ayar ya da Windows) yalnızca tuvaller yeniden boyanır. Sayfa baştan kurulmaz:
    // arayüz donmaz, çalan ses kesilmez, ayrı penceredeki MIDI düzenleyicisi de güncellenir.
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        view?.recolor();
        mixer.redraw();
        midi.recolor();
    });
    // Bildirime tıklanınca: projeyi aç, ilgili bölüme kaydır.
    setToastNavigator(({ projectId, section }) => {
        if (!state.projects.some(p => p.id === projectId)) return;
        document.querySelector("dialog[open]")?.close();
        if (state.query && !visibleProjects().some(p => p.id === projectId)) { state.query = ""; $("#search").value = ""; renderLibrary(); }
        select(projectId);
        if (section) requestAnimationFrame(() => goToSection(section));
    });
    help.init({
        settings: () => state.settings,
        saveSettings,
        changeLanguage,
        libraryRoot: () => api.library.info().then(info => info.root),
        openDiagnostics: () => { openSettings(); settingsDialog.showTab("about"); }
    });
    settingsDialog.init({ reportError });
    shortcuts.init({ settings: () => state.settings, saveSettings });
    history.onChange(renderHistoryButtons);
    window.addEventListener("error", e => api.log("error", e.error?.stack || e.message));
    window.addEventListener("unhandledrejection", e => api.log("error", e.reason?.stack || String(e.reason)));
    $("#library-open").addEventListener("click", () => api.library.openRoot().catch(reportError));
    $("#library-move").addEventListener("click", relocateLibrary);
    $("#licenses-btn").addEventListener("click", () => api.openLicenses().then(err => { if (err) reportError(new Error(err)); }));
    $("#settings-dialog").addEventListener("change", e => {
        if (e.target.name === "language") changeLanguage(e.target.value);
        else if (e.target.name === "importMode") saveSettings({ importMode: e.target.value });
        else if (e.target.name === "theme") saveSettings({ theme: e.target.value });
        else if (e.target.name === "autoUpdate") saveSettings({ autoUpdate: e.target.checked });
        else if (e.target.name === "device") saveSettings({ device: e.target.value }).then(() => {
            const p = selected();
            if (p && !stems.isBusy()) stems.mount($("#stem-mount"), p);
        });
    });
    $("#model-list").addEventListener("click", e => {
        const id = e.target.closest("[data-model-remove]")?.dataset.modelRemove;
        if (id) stems.removeModel(id, $("#model-list"));
    });

    $("#search").addEventListener("input", e => {
        state.query = e.target.value;
        state.activeIndex = visibleProjects().findIndex(p => p.id === state.selectedId);
        renderLibrary();
    });
    $("#search").addEventListener("keydown", e => {
        if (e.key === "ArrowDown" && visibleProjects().length) { e.preventDefault(); $("#library-list").focus(); moveActive(0, true); }
        else if (e.key === "Escape" && e.target.value) { e.target.value = ""; state.query = ""; renderLibrary(); }
    });

    const list = $("#library-list");
    setupLibraryInteractions();
    list.addEventListener("keydown", e => {
        const n = visibleProjects().length;
        if (!n) return;
        if (e.key === "ArrowDown") moveActive(Math.min(n - 1, state.activeIndex + 1));
        else if (e.key === "ArrowUp") moveActive(Math.max(0, state.activeIndex - 1));
        else if (e.key === "Home") moveActive(0);
        else if (e.key === "End") moveActive(n - 1);
        else if (e.key === "Enter" || e.key === " ") { const p = visibleProjects()[state.activeIndex]; if (p) select(p.id); }
        else if (e.ctrlKey && e.key.toLowerCase() === "a") { state.multi = new Set(visibleProjects().map(p => p.id)); paintMulti(); }
        else if (e.key === "Escape" && state.multi.size) { state.multi.clear(); paintMulti(); }
        else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            const p = visibleProjects()[state.activeIndex];
            const li = p && document.getElementById(`item-${p.id}`);
            if (li) { const r = li.getBoundingClientRect(); openContextMenu(p, r.left + 24, r.bottom); }
        }
        else return;
        e.preventDefault();
    });
    list.addEventListener("focus", () => {
        // Öğeleri yeniden çizme: fare basışı ile bırakışı arasında <li> değişirse ilk tıklama kaybolur.
        const items = visibleProjects();
        if (state.activeIndex < 0 && items.length) {
            state.activeIndex = 0;
            list.querySelector(".library-item")?.classList.add("is-active");
            list.setAttribute("aria-activedescendant", `item-${items[0].id}`);
        }
    });

    $("#studio-btn").addEventListener("click", openStudio);
    $("#main").addEventListener("change", e => {
        studio.handleChange(e).then(mine => mine || midi.handleChange(e)).then(done => done || stems.handleChange(e)).catch(reportError);
    });
    $("#main").addEventListener("input", e => midi.handleInput(e));
    $("#main").addEventListener("click", e => {
        if (studio.handleClick(e) || stems.handleClick(e) || midi.handleClick(e)) return;
        const action = e.target.closest("[data-action]")?.dataset.action;
        if (action === "pick") pickFiles();
        else if (action === "toggle-play") toggleSourcePlay();
        else if (action === "rename") startRename();
        else if (action === "reveal") api.library.reveal(state.selectedId).catch(reportError);
        else if (action === "delete") removeSelected();
        else if (action === "relink") relinkSelected();
        else if (action === "studio-home") openStudio();
        else if (action === "undo") runHistory("undo");
        else if (e.target.closest("[data-section]")) goToSection(e.target.closest("[data-section]").dataset.section, e.detail === 0);
        else if (action === "redo") runHistory("redo");
    });

    document.addEventListener("keydown", onGlobalKey);
}

/** Genel kısayollar. Ayrılmış MIDI penceresindeki tuşlar da buraya iletilir (fromMidiWindow). */
function onGlobalKey(e, fromMidiWindow = false) {
    if (e.defaultPrevented) return;   // yerel işleyici (ör. dalga formu) tuşu zaten işledi
    // Ctrl+A yalnızca metin alanında metin seçer; başka yerde sayfadaki seçilebilir yazıları (başlık, uyarı, dosya listesi) boyamasın.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a"
        && !e.target.closest?.("input:not([type=range], [type=checkbox], [type=radio]), textarea, [contenteditable]")) e.preventDefault();
    const custom = state.settings.shortcuts;
    const act = shortcuts.actionFor(e, custom);
    if (act === "help") { e.preventDefault(); help.openHelp(); return; }
    if (document.querySelector("dialog[open]")) return;
    // MIDI panelinde boşluk, odak düğmede / onay kutusunda / kaydırıcıda olsa da MIDI'yi çalar (düğmeler Enter ile basılır).
    if (act === "play" && midi.hasPreview() && (fromMidiWindow || e.target.closest?.("#midi-section"))
        && !e.target.closest("textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range])")) {
        e.preventDefault();
        if (e.repeat) return;
        if (fromMidiWindow) midi.togglePreview(); else togglePlay(e.target);
        return;
    }
    const typing = e.target.closest?.("input, textarea, [contenteditable]");   // metin alanlarında Ctrl+Z tarayıcının kendi geri almasıdır
    if (act && typing && !shortcuts.worksWhileTyping(act, custom)) return;
    if (fromMidiWindow) {
        // Ayrı pencerede: boşluk MIDI önizlemesini çalar; şarkı silme/adlandırma gibi kitaplık işlemleri yapılmaz.
        if (act === "play" && !e.target.closest("button")) { e.preventDefault(); midi.togglePreview(); return; }
        if (!["undo", "redo", "settings", "goSource", "goStems", "goMidi"].includes(act)) return;
    }
    // Eylem işlendiyse true döner; false ise tuş olduğu gibi (düğme, mikser vb.) kalır.
    const handled = {
        settings: () => { openSettings(); return true; },
        add: () => { pickFiles(); return true; },
        search: () => { $("#search").focus(); return true; },
        undo: () => { runHistory("undo"); return true; },
        redo: () => { runHistory("redo"); return true; },
        play: () => !e.target.closest("button, [role=listbox]") && (togglePlay(e.target), true),
        rename: () => { startRename(); return true; },
        remove: () => (selected() || state.multi.size) && (removeSelected(), true),
        regionStart: () => !!view && (view.setRegionEdge("start"), true),
        regionEnd: () => !!view && (view.setRegionEdge("end"), true),
        playRegion: () => !!view?.region && (view.playRegion(), true),
        seekBack: () => seekBy(-5),
        seekForward: () => seekBy(5),
        seekStart: () => seekBy(-1e9),
        zoomIn: () => !!view && (view.zoomIn(), true),
        zoomOut: () => !!view && (view.zoomOut(), true),
        zoomFit: () => !!view && (view.zoomFit(), true),
        prevProject: () => stepProject(-1),
        nextProject: () => stepProject(1),
        goSource: () => goSection("source"),
        goStems: () => goSection("stems"),
        goMidi: () => goSection("midi"),
        reveal: () => !!selected() && (api.library.reveal(state.selectedId).catch(reportError), true)
    }[act]?.();
    if (handled) { e.preventDefault(); return; }
    if (typing) return;
    if (!e.target.closest("[role=listbox], [role=slider], button") && mixer.handleKey(e)) e.preventDefault();
    else if (e.key === "?") { e.preventDefault(); help.openHelp(); }
}

/** Çalan kaynağa (orijinal ya da mikser) göre ileri/geri sarar. */
function seekBy(sec) {
    if (mixer.isMounted() && !(view && !view.audio.paused)) mixer.seekBy(sec);
    else if (view) view.seekBy(sec);
    else return false;
    return true;
}

/** Kitaplıkta bir önceki/sonraki şarkıya geçer. */
function stepProject(dir) {
    const items = visibleProjects();
    if (!items.length) return false;
    const cur = items.findIndex(p => p.id === state.selectedId);
    const next = cur < 0 ? (dir > 0 ? 0 : items.length - 1) : cur + dir;
    if (next < 0 || next >= items.length) return true;
    moveActive(next, true);
    return true;
}

function goSection(id) {
    if (!selected()) return false;
    goToSection(id, false);
    return true;
}

function moveActive(index, selectToo = true) {
    state.activeIndex = index;
    const p = visibleProjects()[index];
    if (selectToo && p) { state.selectedId = null; select(p.id); }
    else renderLibrary();
}

/* ---------------- Başlangıç ---------------- */

async function start() {
    const [settings, appInfo] = await Promise.all([api.settings.get(), api.appInfo()]);
    state.settings = settings;
    state.appInfo = appInfo;
    state.systemLocale = appInfo.locale;
    setLanguage(resolveLanguage(settings.language, appInfo.locale));
    setupResizer();
    stems.init({
        getProject: id => state.projects.find(p => p.id === id) || null,
        onProjectUpdated,
        settings: () => state.settings,
        saveSettings,
        rerenderLibrary: renderLibrary,
        paintProgress,
        confirm: confirmDialog,
        mixerHooks: {
            onMissing: onProjectUpdated,
            onPlay: () => { view?.audio.pause(); midi.pause(); },
            // Mikser kaydı yalnızca durumu günceller; görünümü yeniden çizmek çalan sesi keserdi.
            onSaved: project => {
                const i = state.projects.findIndex(p => p.id === project.id);
                if (i >= 0) state.projects[i] = project;
            },
            // Stem kırpma bölgesi değişince açık MIDI formu yeni seçenekleri göstersin.
            onRegion: project => midi.refresh(project),
            // Sağ tık → "MIDI'ye dönüştür": yalnızca bu stem, kapsam sorulur.
            onConvertMidi: (project, key) => {
                if (midi.isBusy()) { toast(t("midi.blocked.busy"), { error: true }); return; }
                const current = state.projects.find(p => p.id === project.id) || project;
                const go = () => midi.startWith(current, [key]).then(() => requestAnimationFrame(() => goToSection("midi")));
                if (current.midi) {
                    confirmDialog({ title: t("ctx.midi.replaceTitle"), body: t("ctx.midi.replaceBody"), ok: t("ctx.midi.replaceOk") })
                        .then(ok => { if (ok) go(); });
                } else go();
            }
        }
    });
    midi.init({
        getProject: id => state.projects.find(p => p.id === id) || null,
        onProjectUpdated,
        settings: () => state.settings,
        saveSettings,
        rerenderLibrary: renderLibrary,
        paintProgress,
        confirm: confirmDialog,
        onPreviewPlay: () => { view?.audio.pause(); mixer.pause(); },
        onKey: onGlobalKey,
        // Şarkının MIDI'sindeki bir melodiyle MIDI Stüdyo'da yeni çalışma.
        sendToStudio: source => studio.createFromMelody(source)
    });
    studio.init({
        getProject: id => state.projects.find(p => p.id === id) || null,
        onProjectUpdated,
        compositions: () => state.projects.filter(isComposition),
        rename: startRename,
        renameTo: renameProject,
        reveal: (id = state.selectedId) => api.library.reveal(id).catch(reportError),
        remove: (id = null) => (Array.isArray(id) ? removeMany(id) : id ? removeMany([id]) : removeSelected()),
        // Yeni çalışma listede henüz yoksa kitaplık yeniden okunur.
        open: async project => {
            const id = typeof project === "string" ? project : project.id;
            if (!state.projects.some(p => p.id === id)) await refreshLibrary();
            select(id);
            $("#main").scrollTop = 0;
        }
    });
    exportDialog.init();
    bindEvents();
    setupDragAndDrop();
    await refreshLibrary();
    renderMain();
    help.maybeOnboard();
    api.ready();
    setTimeout(warmUp, 300);
}

/**
 * İlk şarkı açılışı soğuk başlangıç maliyeti öderdi (ses aygıtı, ses çözücü, media:// yolu).
 * Açılıştan hemen sonra, kullanıcı bir şey seçmeden bu yolları küçük bir işle bir kez çalıştırır.
 */
async function warmUp() {
    mixer.warmUp();
    try {
        // 1 sn'lik sessiz WAV'ı çözmek Chromium'un ses çözme hattını başlatır.
        const rate = 8000, n = rate, bytes = new DataView(new ArrayBuffer(44 + n * 2));
        const tag = (o, s) => [...s].forEach((c, i) => bytes.setUint8(o + i, c.charCodeAt(0)));
        tag(0, "RIFF"); bytes.setUint32(4, 36 + n * 2, true); tag(8, "WAVEfmt ");
        bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
        bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 2, true); bytes.setUint16(32, 2, true);
        bytes.setUint16(34, 16, true); tag(36, "data"); bytes.setUint32(40, n * 2, true);
        const wav = bytes.buffer.slice(0);
        const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.buffer);
        computePeaks(buffer, 64);
        // <audio> öğesinin ilk oluşturulması da medya hattını başlatır; oynatıcı bunu ilk şarkıda öderdi.
        const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
        const el = new Audio();
        el.preload = "metadata";
        await new Promise(done => {
            el.addEventListener("loadedmetadata", done, { once: true });
            el.addEventListener("error", done, { once: true });
            setTimeout(done, 2000);
            el.src = url;
        });
        el.removeAttribute("src");
        el.load();
        URL.revokeObjectURL(url);
        // media:// işleyicisi, proje okuma ve dosya erişimi: ilk projenin başından 1 bayt.
        const first = state.projects.find(p => p.source.available !== false);
        if (first) await fetch(mediaUrl(first), { headers: { Range: "bytes=0-0" } }).then(r => r.arrayBuffer());
    } catch { /* yalnızca ısınma; sonucu önemsiz */ }
}

start().catch(err => { reportError(err); api.ready(); });
