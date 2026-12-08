import { t, setLanguage, resolveLanguage, formatDuration, formatClock, formatBytes, formatDate, fold } from "./i18n.js";
import { computePeaks, drawWaveform } from "./waveform.js";
import { $, escapeHtml, ICONS, toast } from "./ui.js";
import * as stems from "./stems.js";
import * as mixer from "./mixer.js";
import * as exportDialog from "./exportDialog.js";
import * as midi from "./midi.js";

const api = window.studio;

const state = {
    projects: [],
    selectedId: null,
    activeIndex: -1,      // klavye odağındaki liste öğesi
    query: "",
    settings: null,
    appInfo: null,
    systemLocale: "en"
};

const peaksCache = new Map();     // proje id → Float32Array
let view = null;                  // açık projenin oynatıcı durumu

const mediaUrl = p => `media://lib/${p.id}/${encodeURIComponent(p.source.file)}`;
const selected = () => state.projects.find(p => p.id === state.selectedId) || null;

function reportError(err) {
    console.error(err);
    toast(t("toast.error", { message: err?.message || String(err) }), { error: true });
}

/* ---------------- Kitaplık listesi ---------------- */

function visibleProjects() {
    const q = fold(state.query.trim());
    return q ? state.projects.filter(p => fold(p.name).includes(q)) : state.projects;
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
    return `<span class="item-badges">
        <i class="item-dot${p.stems ? " is-on" : ""}" data-kind="stems" title="${escapeHtml(t(p.stems ? "library.stems" : "library.noStems"))}"></i>
        <i class="item-dot${p.midi ? " is-on" : ""}" data-kind="midi" title="${escapeHtml(t(p.midi ? "library.midi" : "library.noMidi"))}"></i>
    </span>`;
}

function renderLibrary() {
    const list = $("#library-list");
    const items = visibleProjects();
    $("#library-count").textContent = state.projects.length ? t("library.count", { n: state.projects.length }) : "";

    const empty = $("#library-empty");
    empty.hidden = items.length > 0;
    empty.textContent = state.projects.length ? t("library.noMatch", { query: state.query.trim() }) : t("library.empty");

    if (state.activeIndex >= items.length) state.activeIndex = items.length - 1;
    list.innerHTML = items.map((p, i) => `
        <li class="library-item${i === state.activeIndex ? " is-active" : ""}" role="option" id="item-${p.id}" data-id="${p.id}"
            aria-selected="${p.id === state.selectedId}">
            <span class="item-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
            <span class="item-meta">${escapeHtml(projectMeta(p))}</span>
            ${itemBadges(p)}
        </li>`).join("");
    list.tabIndex = items.length ? 0 : -1;
    const active = items[state.activeIndex];
    if (active) list.setAttribute("aria-activedescendant", `item-${active.id}`);
    else list.removeAttribute("aria-activedescendant");
}

function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    state.activeIndex = visibleProjects().findIndex(p => p.id === id);
    renderLibrary();
    renderMain();
    document.getElementById(`item-${id}`)?.scrollIntoView({ block: "nearest" });
}

async function refreshLibrary() {
    state.projects = await api.library.list();
    if (state.selectedId && !selected()) state.selectedId = null;
    renderLibrary();
}

/* ---------------- İçe aktarma ---------------- */

async function handleImport(result) {
    const { added, rejected } = await result;
    for (const r of rejected) toast(t("toast.rejected", { name: r.name, reason: t("reason." + r.reason) }), { error: true });
    if (!added.length) return;
    await refreshLibrary();
    toast(added.length === 1 ? t("toast.added.one", { name: added[0].name }) : t("toast.added.many", { n: added.length }));
    state.selectedId = null;
    select(added[0].id);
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
        const files = e.dataTransfer?.files;
        if (files?.length) handleImport(api.library.importFiles(files)).catch(reportError);
    });
}

/* ---------------- Ana alan ---------------- */

function renderMain() {
    teardownView();
    const main = $("#main");
    const p = selected();
    if (!p) {
        main.innerHTML = state.projects.length ? `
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
                    ${iconButton("rename", "project.rename", ICONS.rename)}
                    ${iconButton("reveal", "project.reveal", ICONS.folder)}
                    ${iconButton("delete", "project.delete", ICONS.trash)}
                </div>
            </header>

            <section class="player" aria-label="${escapeHtml(p.name)}">
                <button class="play-btn" type="button" data-action="toggle-play" disabled
                    aria-label="${escapeHtml(t("player.play"))}" title="${escapeHtml(t("player.play"))}">${ICONS.play}</button>
                <div class="wave-wrap">
                    <canvas class="wave" role="slider" tabindex="0" aria-label="${escapeHtml(t("player.seek"))}"
                        aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></canvas>
                    <div class="wave-status">${escapeHtml(t("project.decoding"))}</div>
                </div>
                <div class="player-time"><span class="now">${formatClock(0)}</span><span class="total">${formatDuration(p.durationSec)}</span></div>
            </section>

            <div id="stem-mount"></div>
            <div id="midi-mount"></div>
        </div>`;
    setupView(p);
    stems.mount($("#stem-mount"), p);
    midi.mount($("#midi-mount"), p);
}

/** Ayırma bitince ya da meta değişince projeyi günceller; oynatıcıyı bozmadan yalnızca ilgili bölümleri çizer. */
function onProjectUpdated(project) {
    const i = state.projects.findIndex(p => p.id === project.id);
    if (i < 0) return;
    state.projects[i] = project;
    renderLibrary();
    if (state.selectedId === project.id) {
        refreshProjectMeta(project);
        const mount = $("#stem-mount");
        if (mount) stems.mount(mount, project);
        const midiMount = $("#midi-mount");
        if (midiMount) midi.mount(midiMount, project);
    }
}

function iconButton(action, key, icon) {
    const label = escapeHtml(t(key));
    return `<button class="btn btn-ghost btn-icon" type="button" data-action="${action}" title="${label}" aria-label="${label}">${icon}</button>`;
}

/* ---------------- Oynatıcı ---------------- */

function waveColors() {
    const css = getComputedStyle(document.documentElement);
    const v = name => css.getPropertyValue(name).trim();
    return { wave: v("--line-strong"), played: v("--accent"), head: v("--text-1"), axis: v("--line") };
}

function setupView(project) {
    const root = $("#main");
    const audio = new Audio();
    audio.preload = "metadata";
    audio.src = mediaUrl(project);
    const canvas = root.querySelector(".wave");
    const playBtn = root.querySelector(".play-btn");
    const status = root.querySelector(".wave-status");
    const now = root.querySelector(".player-time .now");
    const total = root.querySelector(".player-time .total");
    const colors = waveColors();

    view = { id: project.id, audio, canvas, raf: 0, resize: null, alive: true };

    const progress = () => (audio.duration > 0 ? audio.currentTime / audio.duration : 0);
    const draw = () => drawWaveform(canvas, peaksCache.get(project.id) || null, progress(), colors);
    const updateTime = () => {
        now.textContent = formatClock(audio.currentTime);
        canvas.setAttribute("aria-valuenow", audio.currentTime.toFixed(1));
        canvas.setAttribute("aria-valuetext", `${formatDuration(audio.currentTime)} / ${formatDuration(audio.duration)}`);
        draw();
    };
    const tick = () => { updateTime(); if (!audio.paused) view.raf = requestAnimationFrame(tick); };
    const setPlayingUi = playing => {
        const key = playing ? "player.pause" : "player.play";
        playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
        playBtn.title = t(key);
        playBtn.setAttribute("aria-label", t(key));
    };

    audio.addEventListener("loadedmetadata", () => {
        if (!view?.alive) return;
        playBtn.disabled = false;
        total.textContent = formatDuration(Number.isFinite(audio.duration) ? audio.duration : project.durationSec);
        canvas.setAttribute("aria-valuemax", audio.duration.toFixed(1));
        if (project.durationSec == null && Number.isFinite(audio.duration)) saveMeta(project.id, { durationSec: audio.duration });
        updateTime();
    });
    audio.addEventListener("play", () => { mixer.pause(); midi.pause(); setPlayingUi(true); cancelAnimationFrame(view.raf); tick(); });
    audio.addEventListener("pause", () => { setPlayingUi(false); updateTime(); });
    audio.addEventListener("ended", () => { audio.currentTime = 0; updateTime(); });

    const seekTo = sec => {
        if (!(audio.duration > 0)) return;
        audio.currentTime = Math.min(audio.duration, Math.max(0, sec));
        updateTime();
    };
    canvas.addEventListener("pointerdown", e => {
        const seekFromEvent = ev => {
            const r = canvas.getBoundingClientRect();
            seekTo(((ev.clientX - r.left) / r.width) * audio.duration);
        };
        canvas.setPointerCapture(e.pointerId);
        seekFromEvent(e);
        canvas.onpointermove = seekFromEvent;
        canvas.onpointerup = () => { canvas.onpointermove = null; canvas.onpointerup = null; };
    });
    canvas.addEventListener("keydown", e => {
        const step = e.shiftKey ? 10 : 5;
        if (e.key === "ArrowLeft") seekTo(audio.currentTime - step);
        else if (e.key === "ArrowRight") seekTo(audio.currentTime + step);
        else if (e.key === "Home") seekTo(0);
        else if (e.key === "End") seekTo(audio.duration - 0.05);
        else return;
        e.preventDefault();
    });

    view.resize = new ResizeObserver(draw);
    view.resize.observe(canvas);
    draw();

    if (peaksCache.has(project.id)) status.hidden = true;
    else loadPeaks(project, status, draw);
}

async function loadPeaks(project, status, draw) {
    try {
        const res = await fetch(mediaUrl(project));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        // Örnekleme hızı yalnızca çözüm için; dalga formu ve süre ölçeğe duyarsız.
        const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(data);
        peaksCache.set(project.id, computePeaks(buffer));
        const patch = { channels: buffer.numberOfChannels };
        if (project.durationSec == null) patch.durationSec = buffer.duration;
        if (project.channels !== buffer.numberOfChannels || patch.durationSec != null) saveMeta(project.id, patch);
        if (view?.id !== project.id) return;
        status.hidden = true;
        draw();
    } catch (err) {
        console.error(err);
        if (view?.id !== project.id) return;
        status.textContent = t("project.decodeFailed");
        status.classList.add("is-error");
    }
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

function refreshProjectMeta(p) {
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
    if (!view) return;
    view.alive = false;
    cancelAnimationFrame(view.raf);
    view.resize?.disconnect();
    view.audio.pause();
    view.audio.removeAttribute("src");
    view.audio.load();
    view = null;
}

/** Boşluk: çalan orijinali durdurur; stem'ler varsa mikseri, yoksa orijinali çalar/durdurur. */
function togglePlay(target) {
    if (view && !view.audio.paused) { view.audio.pause(); return; }
    if (midi.isPlaying() || (midi.hasPreview() && target?.closest?.("#midi-section"))) { midi.togglePreview(); return; }
    if (mixer.isMounted()) { mixer.toggle(); return; }
    toggleSourcePlay();
}

function toggleSourcePlay() {
    if (!view || !(view.audio.duration > 0)) return;
    if (view.audio.paused) view.audio.play().catch(reportError);
    else view.audio.pause();
}

/* ---------------- Proje işlemleri ---------------- */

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
            try {
                const updated = await api.library.rename(p.id, name);
                state.projects = state.projects.map(x => (x.id === p.id ? updated : x));
            } catch (err) { reportError(err); }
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
    const p = selected();
    if (!p) return;
    if (stems.jobFor(p.id)) { toast(t("error.BUSY_DELETE"), { error: true }); return; }
    if (midi.jobFor(p.id)) { toast(t("midi.error.BUSY_DELETE"), { error: true }); return; }
    const ok = await confirmDialog({
        title: t("confirm.delete.title", { name: p.name }),
        body: t("confirm.delete.body"),
        ok: t("confirm.delete.ok")
    });
    if (!ok) return;
    try {
        teardownView();
        await api.library.remove(p.id);
        peaksCache.delete(p.id);
        const items = visibleProjects();
        const idx = items.findIndex(x => x.id === p.id);
        const next = items[idx + 1] || items[idx - 1] || null;
        state.selectedId = null;
        await refreshLibrary();
        toast(t("toast.removed", { name: p.name }));
        if (next) select(next.id); else renderMain();
    } catch (err) {
        reportError(err);
        renderMain();
    }
}

/* ---------------- Ayarlar ---------------- */

function openSettings() {
    const dlg = $("#settings-dialog");
    for (const r of dlg.querySelectorAll('input[name="language"]')) r.checked = r.value === (state.settings.language ?? "");
    for (const r of dlg.querySelectorAll('input[name="device"]')) r.checked = r.value === state.settings.device;
    $("#settings-about").textContent = t("settings.about", { version: state.appInfo.version });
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
        $("#settings-about").textContent = t("settings.about", { version: state.appInfo.version });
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
    const apply = w => shell.style.setProperty("--sidebar-w", `${clamp(w)}px`);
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
        else return;
        e.preventDefault();
        persist();
    });
}

/* ---------------- Olaylar ---------------- */

function bindEvents() {
    $("#add-btn").addEventListener("click", pickFiles);
    $("#settings-btn").addEventListener("click", openSettings);
    $("#settings-dialog").addEventListener("change", e => {
        if (e.target.name === "language") changeLanguage(e.target.value);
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
    list.addEventListener("click", e => {
        const li = e.target.closest(".library-item");
        if (li) select(li.dataset.id);
    });
    list.addEventListener("keydown", e => {
        const n = visibleProjects().length;
        if (!n) return;
        if (e.key === "ArrowDown") moveActive(Math.min(n - 1, state.activeIndex + 1));
        else if (e.key === "ArrowUp") moveActive(Math.max(0, state.activeIndex - 1));
        else if (e.key === "Home") moveActive(0);
        else if (e.key === "End") moveActive(n - 1);
        else if (e.key === "Enter" || e.key === " ") { const p = visibleProjects()[state.activeIndex]; if (p) select(p.id); }
        else return;
        e.preventDefault();
    });
    list.addEventListener("focus", () => {
        if (state.activeIndex < 0 && visibleProjects().length) { state.activeIndex = 0; renderLibrary(); }
    });

    $("#main").addEventListener("change", e => {
        midi.handleChange(e).then(done => done || stems.handleChange(e)).catch(reportError);
    });
    $("#main").addEventListener("input", e => midi.handleInput(e));
    $("#main").addEventListener("click", e => {
        if (stems.handleClick(e) || midi.handleClick(e)) return;
        const action = e.target.closest("[data-action]")?.dataset.action;
        if (action === "pick") pickFiles();
        else if (action === "toggle-play") toggleSourcePlay();
        else if (action === "rename") startRename();
        else if (action === "reveal") api.library.reveal(state.selectedId).catch(reportError);
        else if (action === "delete") removeSelected();
    });

    document.addEventListener("keydown", e => {
        if (document.querySelector("dialog[open]")) return;
        const typing = e.target.closest?.("input, textarea, [contenteditable]");
        if (e.ctrlKey && e.key.toLowerCase() === "o") { e.preventDefault(); pickFiles(); return; }
        if (e.ctrlKey && e.key.toLowerCase() === "f") { e.preventDefault(); $("#search").focus(); return; }
        if (typing) return;
        if (e.key === " " && !e.target.closest("button, [role=listbox]")) { e.preventDefault(); togglePlay(e.target); }
        else if (!e.target.closest("[role=listbox], [role=slider], button") && mixer.handleKey(e)) e.preventDefault();
        else if (e.key === "F2") { e.preventDefault(); startRename(); }
        else if (e.key === "Delete" && selected()) { e.preventDefault(); removeSelected(); }
    });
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
        mixerHooks: {
            onPlay: () => { view?.audio.pause(); midi.pause(); },
            // Mikser kaydı yalnızca durumu günceller; görünümü yeniden çizmek çalan sesi keserdi.
            onSaved: project => {
                const i = state.projects.findIndex(p => p.id === project.id);
                if (i >= 0) state.projects[i] = project;
            }
        }
    });
    midi.init({
        getProject: id => state.projects.find(p => p.id === id) || null,
        onProjectUpdated,
        settings: () => state.settings,
        saveSettings,
        rerenderLibrary: renderLibrary,
        onPreviewPlay: () => { view?.audio.pause(); mixer.pause(); }
    });
    exportDialog.init();
    bindEvents();
    setupDragAndDrop();
    await refreshLibrary();
    renderMain();
}

start().catch(reportError);
