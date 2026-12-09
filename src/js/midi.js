// Ses → MIDI bölümü: kaynak ve algılama ayarları, ilerleme, piyano rulosu, önizleme, .mid dışa aktarma.
import { t, formatDuration, formatClock } from "./i18n.js";
import { $, escapeHtml, ICONS, toast } from "./ui.js";
import { stemLabel } from "./stems.js";
import { createPianoRoll, noteName } from "./pianoRoll.js";
import { createPreview, INSTRUMENT_KEYS } from "./midiPreview.js";
import { regionOf, processedSeconds, sliceSamples, sliceBuffer, regionText } from "./region.js";
import * as history from "./history.js";

const api = window.studio;
const RATE = 22050;
const MAX_SECONDS = 20 * 60;
const QUANTIZE_KEYS = ["off", "8", "16", "32"];

let host = null;      // { getProject, onProjectUpdated, settings, saveSettings, rerenderLibrary, onPreviewPlay }
let job = null;       // { projectId, jobId, phase, fraction, source, startedAt, cancelled }
let lastError = null; // { projectId, code }
let formOpenFor = null;
let picks = new Map();   // proje id → seçili kaynak anahtarları
let res = null;          // sonuç görünümü: { projectId, createdAt, data, roll, preview, enabled:Set, original, raf, ... }
let timer = 0;

export function init(h) {
    host = h;
    api.midi.onEvent(onEngineEvent);
}

export const jobFor = projectId => (job && job.projectId === projectId ? job : null);
export const isBusy = () => Boolean(job);
/** Kitaplık menüsünden hızlı başlatma: kaydedilmiş kaynak seçimi ve ayarlarla dönüştürür. */
export const startFor = project => { formOpenFor = null; return start(project); };

const section = () => $("#midi-section");
const currentProject = () => {
    const id = section()?.dataset.projectId;
    return id ? host.getProject(id) : null;
};

export const sourceLabel = key => (key === "mix" ? t("midi.source.mix") : stemLabel(key));

function trackColor(key) {
    const probe = document.createElement("span");
    probe.dataset.stem = key === "mix" ? "mix" : key;
    document.body.append(probe);
    const c = getComputedStyle(probe).getPropertyValue("--c").trim();
    probe.remove();
    return c || getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
}

/** Diskte bulunan stem'ler (elle silinenler kaynak olarak sunulmaz). */
const presentStems = project => project.stems ? project.stems.order.filter(k => !project.stems.missing?.includes(k)) : [];

function availableSources(project) {
    return ["mix", ...presentStems(project)];
}

function pickedSources(project) {
    const avail = availableSources(project);
    const saved = picks.get(project.id)?.filter(k => avail.includes(k));
    if (saved?.length) return saved;
    // Stem varsa davul dışındaki stem'ler (perde algılama davulda anlamsız), yoksa tam şarkı.
    const melodic = presentStems(project).filter(k => k !== "drums");
    return melodic.length ? melodic : ["mix"];
}

/* ---------------- Bağlama ---------------- */

export function mount(container, project) {
    const same = res && res.projectId === project.id && res.createdAt === project.midi?.createdAt
        && section()?.dataset.view === "result" && formOpenFor !== project.id;
    if (same && container.contains(section())) return;   // çalan önizleme kesilmesin
    unmount();
    container.innerHTML = `<section id="midi-section" class="panel" data-project-id="${project.id}" aria-labelledby="midi-heading"></section>`;
    render(project);
}

export function refresh(project) {
    const el = section();
    if (el?.dataset.projectId === project.id && el.dataset.view === "form") el.innerHTML = formView(project);
}

export function unmount() {
    closeResult();
    clearInterval(timer);
    timer = 0;
}

function render(project) {
    const el = section();
    if (!el || el.dataset.projectId !== project.id) return;
    const running = jobFor(project.id);
    const idle = !running && project.midi && formOpenFor !== project.id;
    const lost = idle && project.midi.available === false;   // notes.json elle silinmiş/taşınmış
    const showResult = idle && !lost;
    if (el.dataset.view === "result" && !showResult) closeResult();
    el.dataset.view = showResult ? "result" : lost ? "missing" : running ? "progress" : "form";
    if (showResult) mountResult(el, project);
    else if (lost) el.innerHTML = missingView(project);
    else if (running) { el.innerHTML = progressView(); updateProgress(); startTimer(); }
    else el.innerHTML = formView(project);
}

function rerender(projectId) {
    const p = host.getProject(projectId);
    if (p) render(p);
}

/* ---------------- Kayıp notalar ---------------- */

/** notes.json silinmiş ya da bozulmuşsa: ne olduğunu ve kullanıcının seçeneklerini adım adım gösterir. */
function missingView(project, damaged = false) {
    const backup = project.midi?.backup === true;
    const step = (text, buttons) => `<li><p>${escapeHtml(text)}</p><div class="recover-actions">${buttons}</div></li>`;
    const btn = (action, label, primary = false) =>
        `<button class="btn${primary ? " btn-primary" : ""}" type="button" data-midi-action="${action}">${escapeHtml(t(label))}</button>`;
    const steps = [
        backup && step(t("midi.missing.step.backup"), btn("restore", "midi.missing.restore", true)),
        step(t("midi.missing.step.recycle"), btn("reveal-project", "midi.missing.openFolder") + btn("retry", "midi.missing.retry")),
        step(t("midi.missing.step.redo"), btn("redo", "midi.redo", !backup)),
        step(t("midi.missing.step.forget"), btn("forget", "midi.missing.forget"))
    ].filter(Boolean).join("");
    return `
        <div class="panel-head"><div>
            <h2 id="midi-heading" class="panel-title">${escapeHtml(t(damaged ? "midi.missing.damagedTitle" : "midi.missing.title"))}</h2>
            <p class="panel-sub">${escapeHtml(t("midi.missing.body", { file: "MIDI\\notes.json" }))}</p>
        </div></div>
        <div class="alert" role="alert">${escapeHtml(t(backup ? "midi.missing.hasBackup" : "midi.missing.noBackup"))}</div>
        <ol class="recover">${steps}</ol>`;
}

function showMissing(el, project, damaged) {
    if (section() !== el) return;
    el.dataset.view = "missing";
    el.innerHTML = missingView(project, damaged);
}

async function recover(project, action) {
    if (action === "retry") {
        const fresh = await api.library.get(project.id);
        if (fresh.midi?.available === false) toast(t("midi.missing.still"), { error: true });
        host.onProjectUpdated(fresh);
        return;
    }
    if (action === "forget") {
        const ok = await host.confirm({ title: t("midi.missing.forgetTitle"), body: t("midi.missing.forgetBody"), ok: t("midi.missing.forget") });
        if (!ok) return;
    }
    const r = await (action === "restore" ? api.midi.restore(project.id) : api.midi.forget(project.id));
    if (r.error) { toast(t(`midi.error.${r.error}`) === `midi.error.${r.error}` ? t("midi.error.MIDI_FAILED") : t(`midi.error.${r.error}`), { error: true }); return; }
    if (action === "restore") toast(project.name, { title: t("midi.missing.restored"), kind: "info" });
    host.onProjectUpdated(r.project);
    host.rerenderLibrary();
}

/* ---------------- Form ---------------- */

function formView(project) {
    const s = host.settings().midi;
    const picked = pickedSources(project);
    const err = lastError?.projectId === project.id ? lastError : null;
    const otherBusy = job && job.projectId !== project.id;
    const region = midiRegion(project, picked);
    const seconds = processedSeconds(project, region);
    const tooLong = seconds != null && seconds > MAX_SECONDS;
    let blocker = "";
    if (otherBusy) blocker = t("midi.blocked.other", { name: host.getProject(job.projectId)?.name ?? "" });
    else if (tooLong) blocker = t("midi.error.TOO_LONG");

    const chips = availableSources(project).map(k => `
        <label class="pick"><input type="checkbox" name="midi-source" value="${k}"${picked.includes(k) ? " checked" : ""}>
        <span class="stem-chip" data-stem="${k}"><i></i>${escapeHtml(sourceLabel(k))}</span></label>`).join("");
    const drumsNote = project.stems?.order.includes("drums") ? `<span class="field-hint">${escapeHtml(t("midi.source.drumsHint"))}</span>` : "";
    const stemsNote = project.stems ? "" : `<p class="field-hint">${escapeHtml(t("midi.source.noStems"))}</p>`;

    return `
        <div class="panel-head">
            <div>
                <h2 id="midi-heading" class="panel-title">${escapeHtml(t(project.midi ? "midi.redo.title" : "midi.title"))}</h2>
                <p class="panel-sub">${escapeHtml(t("midi.subtitle"))}</p>
            </div>
            ${project.midi ? `<button class="btn btn-ghost" type="button" data-midi-action="close-form">${escapeHtml(t("common.cancel"))}</button>` : ""}
        </div>
        ${err ? `<div class="alert" role="alert">${escapeHtml(t(`midi.error.${err.code}`))}</div>` : ""}
        <fieldset class="field-block">
            <legend>${escapeHtml(t("midi.sources"))}</legend>
            <div class="custom-picks" role="group">${chips}${drumsNote}</div>
            ${stemsNote}
        </fieldset>
        <fieldset class="field-block">
            <legend>${escapeHtml(t("midi.detection"))}</legend>
            <div class="slider-grid">
                <label class="slider-field">
                    <span class="field-label">${escapeHtml(t("midi.sensitivity"))}</span>
                    <input type="range" name="midi-sensitivity" min="0" max="100" step="5" value="${s.sensitivity}"
                        aria-valuetext="${s.sensitivity}%">
                    <span class="slider-ends"><span>${escapeHtml(t("midi.sensitivity.low"))}</span><output>${s.sensitivity}%</output><span>${escapeHtml(t("midi.sensitivity.high"))}</span></span>
                </label>
                <label class="slider-field">
                    <span class="field-label">${escapeHtml(t("midi.minNote"))}</span>
                    <input type="range" name="midi-min-note" min="30" max="300" step="10" value="${s.minNoteMs}"
                        aria-valuetext="${s.minNoteMs} ms">
                    <span class="slider-ends"><span>30 ms</span><output>${s.minNoteMs} ms</output><span>300 ms</span></span>
                </label>
            </div>
            <label class="check"><input type="checkbox" name="midi-mono"${s.mono ? " checked" : ""}>
                <span>${escapeHtml(t("midi.mono"))} <span class="field-hint">${escapeHtml(t("midi.mono.hint"))}</span></span></label>
            <label class="check"><input type="checkbox" name="midi-clean"${s.cleanHarmonics ? " checked" : ""}>
                <span>${escapeHtml(t("midi.clean"))} <span class="field-hint">${escapeHtml(t("midi.clean.hint"))}</span></span></label>
            <label class="check"><input type="checkbox" name="midi-velocity"${s.velocityFromLevel !== false ? " checked" : ""}>
                <span>${escapeHtml(t("midi.velocity"))} <span class="field-hint">${escapeHtml(t("midi.velocity.hint"))}</span></span></label>
        </fieldset>
        <p class="region-note${region ? " is-set" : ""}">${escapeHtml(region ? t(region === regionOf(project) ? "region.process" : "region.stems", { range: regionText(region) }) : t("region.whole"))}</p>
        <div class="panel-foot">
            <p class="panel-note">${escapeHtml(t("midi.note"))}${project.midi ? " · " + escapeHtml(t("midi.replaces")) : ""}</p>
            ${blocker ? `<p class="panel-note is-warn">${escapeHtml(blocker)}</p>` : ""}
            <button class="btn btn-primary btn-large" type="button" data-midi-action="start"${blocker || !picked.length ? " disabled" : ""}>${ICONS.midi}<span>${escapeHtml(t("midi.start"))}</span></button>
        </div>`;
}

/* ---------------- İlerleme ---------------- */

function progressView() {
    return `
        <div class="panel-head">
            <div>
                <h2 id="midi-heading" class="panel-title">${escapeHtml(t("midi.running"))}</h2>
                <p class="panel-sub" data-progress="meta"></p>
            </div>
            <button class="btn" type="button" data-midi-action="cancel">${escapeHtml(t("midi.cancel"))}</button>
        </div>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-labelledby="midi-heading">
            <div class="progress-fill" data-progress="fill"></div>
        </div>
        <div class="progress-row">
            <span data-progress="text" aria-live="polite"></span>
            <span class="progress-time" data-progress="time"></span>
        </div>`;
}

function progressText() {
    switch (job.phase) {
        case "decode": return t("midi.progress.decode");
        case "load": return t("midi.progress.load");
        case "transcribe": return t("midi.progress.transcribe", { source: sourceLabel(job.source || "mix") });
        case "tempo": return t("midi.progress.tempo");
        default: return t("progress.start");
    }
}

function updateProgress() {
    const el = section();
    if (!el || !job || el.dataset.projectId !== job.projectId) return;
    const fill = el.querySelector('[data-progress="fill"]');
    if (!fill) return;
    const pct = Math.max(0, Math.min(100, Math.round((job.fraction || 0) * 100)));
    fill.style.width = `${pct}%`;
    el.querySelector(".progress").setAttribute("aria-valuenow", String(pct));
    el.querySelector('[data-progress="text"]').textContent = progressText();
    el.querySelector('[data-progress="time"]').textContent = formatDuration((Date.now() - job.startedAt) / 1000);
    el.querySelector('[data-progress="meta"]').textContent = job.sources.map(sourceLabel).join(" · ");
}

function startTimer() {
    if (timer) return;
    timer = setInterval(() => { if (job) updateProgress(); else { clearInterval(timer); timer = 0; } }, 1000);
}

function onEngineEvent(e) {
    if (!job || e.jobId !== job.jobId) {
        if (!(job && !job.jobId && e.projectId === job.projectId)) return;
        job.jobId = e.jobId;
    }
    if (e.type === "progress") {
        job.phase = e.phase;
        job.fraction = Math.max(job.fraction, e.fraction ?? 0);
        if (e.source) job.source = e.source;
        updateProgress();
        const pct = Math.round(job.fraction * 100);
        if (pct !== job.listedPct) { job.listedPct = pct; host.rerenderLibrary(); }
        return;
    }
    if (e.type === "started") return;
    const finished = job;
    job = null;
    clearInterval(timer);
    timer = 0;
    if (e.type === "done") {
        lastError = null;
        if (formOpenFor === finished.projectId) formOpenFor = null;
        const n = e.project.midi.tracks.reduce((s, tr) => s + tr.count, 0);
        toast(e.project.name, { title: t("toast.midi.title", { n }), go: { projectId: e.project.id, section: "midi" }, goLabel: t("toast.go.notes") });
        host.onProjectUpdated(e.project);
    } else if (e.type === "cancelled") {
        toast(host.getProject(finished.projectId)?.name ?? "", { title: t("toast.midi.cancelled"), kind: "info" });
        rerender(finished.projectId);
    } else {
        console.error("MIDI conversion failed:", e.code, e.message);
        setError(finished.projectId, e.code);
        rerender(finished.projectId);
    }
    host.rerenderLibrary();
}

function setError(projectId, code) {
    const known = code && t(`midi.error.${code}`) !== `midi.error.${code}`;
    lastError = { projectId, code: known ? code : "MIDI_FAILED" };
    toast(host.getProject(projectId)?.name ?? "", {
        title: t(`midi.error.${lastError.code}`), error: true, go: { projectId, section: "midi" }, goLabel: t("toast.go.details")
    });
}

/* ---------------- Başlatma ---------------- */

const mono = buffer => {
    const out = new Float32Array(buffer.length);
    const n = buffer.numberOfChannels;
    for (let c = 0; c < n; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < d.length; i++) out[i] += d[i] / n;
    }
    return out;
};

async function decodeMono(url) {
    const r = await fetch(url);
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "DECODE_FAILED" });
    try {
        // Chromium çözücüsü doğrudan modelin hızına (22 050 Hz) yeniden örnekler.
        return mono(await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await r.arrayBuffer()));
    } catch (err) {
        throw Object.assign(err, { code: "DECODE_FAILED" });
    }
}

/**
 * MIDI'nin işleyeceği bölge. Stem'ler zaten ayrıldıkları bölgeyi içerir; bir stem seçiliyse tam şarkı da
 * aynı bölgeye kırpılır ki izler hizalı kalsın. Yalnızca tam şarkı seçiliyse kullanıcının güncel bölgesi.
 */
function midiRegion(project, keys) {
    if (project.stems && keys.some(k => k !== "mix")) return project.stems.region || null;
    return regionOf(project);
}

const sourceUrl = (project, key) => key === "mix"
    ? `media://lib/${project.id}/source`
    : `media://lib/${project.id}/${project.stems.dir}/${encodeURIComponent(project.stems.parts[key].file)}`;

async function start(project) {
    if (job) return;
    const keys = pickedSources(project);
    if (!keys.length) return;
    lastError = null;
    closeResult();
    job = { projectId: project.id, jobId: null, phase: "decode", fraction: 0, source: null, sources: keys, startedAt: Date.now(), cancelled: false };
    render(project);
    host.rerenderLibrary();
    try {
        // Tempo her zaman tam şarkıdan (bölge içinde) ölçülür; davul ve bas dahil.
        const region = midiRegion(project, keys);
        const mix = sliceSamples(await decodeMono(sourceUrl(project, "mix")), RATE, region);
        if (mix.length / RATE > MAX_SECONDS) throw Object.assign(new Error("too long"), { code: "TOO_LONG" });
        const sources = [];
        for (const key of keys) {
            if (job?.cancelled) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
            sources.push({ key, samples: key === "mix" ? mix : await decodeMono(sourceUrl(project, key)) });
        }
        if (job?.cancelled) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
        job.phase = "load";
        updateProgress();
        const r = await api.midi.start(project.id, { sources, tempoSamples: mix, settings: host.settings().midi, region });
        if (r.error) throw Object.assign(new Error(r.message), { code: r.error });
        if (job) {
            job.jobId = r.jobId;
            if (job.cancelled) await api.midi.cancel(r.jobId);
        }
    } catch (err) {
        job = null;
        if (err.code === "CANCELLED") toast(project.name, { title: t("toast.midi.cancelled"), kind: "info" });
        else { console.error(err); setError(project.id, err.code); }
        rerender(project.id);
        host.rerenderLibrary();
    }
}

async function cancel() {
    if (!job) return;
    job.cancelled = true;
    if (job.jobId) await api.midi.cancel(job.jobId);
}

/* ---------------- Sonuç: piyano rulosu ---------------- */

// Yakalama ızgarası (vuruş cinsinden): kapalı, 1/4, 1/8, 1/16, 1/32, 1/64, 1/128.
const SNAP_KEYS = ["off", "4", "8", "16", "32", "64", "128"];
const SNAP_BEATS = { off: 0, 4: 1, 8: 0.5, 16: 0.25, 32: 0.125, 64: 0.0625, 128: 0.03125 };
const TRANSPOSE_STEPS = [-12, -1, 1, 12];

const pref = (key, fallback) => localStorage.getItem(`midi.${key}`) ?? fallback;
const setPref = (key, value) => localStorage.setItem(`midi.${key}`, String(value));
const snapPref = () => (SNAP_KEYS.includes(pref("snap", "16")) ? pref("snap", "16") : "16");
const levelPref = (key, def) => { const v = Number(pref(key, def)); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : def; };

/** Orijinal seste çalınacak kanallar: tam şarkı ya da stem'ler (yalnızca var olanlar). */
function originalChoices(project) {
    return ["mix", ...presentStems(project)];
}
function originalPicks(project) {
    const avail = originalChoices(project);
    let saved = [];
    try { saved = JSON.parse(pref("origSources", "[]")); } catch { /* bozuk kayıt */ }
    const picked = Array.isArray(saved) ? saved.filter(k => avail.includes(k)) : [];
    return new Set(picked.length ? picked : ["mix"]);
}

const trackInstrument = tr => (INSTRUMENT_KEYS.includes(tr.instrument) ? tr.instrument
    : INSTRUMENT_KEYS.includes(pref("instrument", "")) ? pref("instrument", "") : "auto");

function resultView(project, data) {
    const total = data.tracks.reduce((s, tr) => s + tr.notes.length, 0);
    const tracks = data.tracks.map(tr => `
        <div class="midi-track" data-stem="${tr.key}">
            <label class="pick" title="${escapeHtml(t("midi.track.toggle"))}">
                <input type="checkbox" name="midi-track" value="${tr.key}" checked>
                <span class="stem-chip" data-stem="${tr.key}"><i></i>${escapeHtml(sourceLabel(tr.key))}<span class="chip-count" data-count="${tr.key}">${tr.notes.length}</span></span>
            </label>
            <button class="inst-btn" type="button" data-midi-action="inst-menu" data-key="${tr.key}" aria-haspopup="menu" aria-expanded="false"
                aria-label="${escapeHtml(t("midi.instrument.for", { track: sourceLabel(tr.key) }))}" title="${escapeHtml(t("midi.instrument"))}">
                <span data-inst-label="${tr.key}">${escapeHtml(t(`midi.instrument.${trackInstrument(tr)}`))}</span>
                <svg class="inst-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
            </button>
        </div>`).join("");
    const tempoHint = data.detectedBpm
        ? t("midi.tempo.detected", { bpm: data.detectedBpm })
        : t("midi.tempo.none");
    const origPicked = originalPicks(project);
    const origChips = originalChoices(project).map(k => `
        <label class="pick"><input type="checkbox" name="midi-orig-src" value="${k}"${origPicked.has(k) ? " checked" : ""}>
        <span class="stem-chip" data-stem="${k}"><i></i>${escapeHtml(sourceLabel(k))}</span></label>`).join("");
    const midiLevel = levelPref("midiLevel", 100), origLevel = levelPref("origLevel", 55);
    const snap = snapPref();
    const follow = pref("follow", "0") === "1";
    return `
        <div class="panel-head">
            <div>
                <h2 id="midi-heading" class="panel-title">${escapeHtml(t("midi.result.title"))}</h2>
                <p class="panel-sub">${escapeHtml(t("midi.result.sub", { tracks: data.tracks.length, notes: total, sec: data.seconds.toFixed(1) }))}${data.region ? " · " + escapeHtml(regionText(data.region)) : ""}</p>
            </div>
            <div class="panel-actions">
                <button class="btn" type="button" data-midi-action="redo">${ICONS.redo}<span>${escapeHtml(t("midi.redo"))}</span></button>
                <button class="btn btn-primary" type="button" data-midi-action="export"${total ? "" : " disabled"}>${ICONS.download}<span>${escapeHtml(t("midi.export"))}</span></button>
            </div>
        </div>
        <div class="transport midi-transport">
            <button class="play-btn" type="button" data-midi-action="toggle-play" aria-label="${escapeHtml(t("midi.preview.play"))}" title="${escapeHtml(t("midi.preview.play"))}">${ICONS.play}</button>
            <span class="transport-time"><span class="now" data-midi="now">${formatClock(0)}</span></span>
            <input class="seek-slider" type="range" name="midi-seek" min="0" max="${data.duration.toFixed(2)}" step="0.01" value="0"
                aria-label="${escapeHtml(t("player.seek"))}">
            <span class="transport-time"><span>${formatDuration(data.duration)}</span></span>
            <label class="check midi-orig"><input type="checkbox" name="midi-original">
                <span>${escapeHtml(t("midi.preview.original"))}</span></label>
            <label class="bpm-field" title="${escapeHtml(tempoHint)}">
                <span class="field-label">BPM</span>
                <input type="number" name="midi-bpm" min="40" max="240" step="0.01" value="${data.bpm ?? ""}" placeholder="120"
                    aria-describedby="midi-tempo-hint">
            </label>
        </div>
        <div class="midi-mix" data-midi="mix" hidden>
            <label class="mini-slider"><span class="field-label">${escapeHtml(t("midi.mix.midi"))}</span>
                <input type="range" name="midi-level" min="0" max="100" step="1" value="${midiLevel}" aria-valuetext="${midiLevel}%"><output>${midiLevel}%</output></label>
            <label class="mini-slider"><span class="field-label">${escapeHtml(t("midi.mix.original"))}</span>
                <input type="range" name="midi-orig-level" min="0" max="100" step="1" value="${origLevel}" aria-valuetext="${origLevel}%"><output>${origLevel}%</output></label>
            <fieldset class="midi-mix-src">
                <legend class="field-label">${escapeHtml(t("midi.mix.channels"))}</legend>
                <div class="custom-picks">${origChips}</div>
            </fieldset>
        </div>
        <div class="result-row midi-tracks">${tracks}</div>
        <div class="midi-toolbar" role="toolbar" aria-label="${escapeHtml(t("midi.edit.toolbar"))}">
            <div class="toolbar-row">
                <div class="tool-seg" role="group" aria-label="${escapeHtml(t("midi.tool"))}">
                    <button class="seg-btn" type="button" data-midi-action="tool" data-tool="select" aria-pressed="true" title="${escapeHtml(t("midi.tool.select"))} (V)">${ICONS.cursor}<span>${escapeHtml(t("midi.tool.selectShort"))}</span></button>
                    <button class="seg-btn" type="button" data-midi-action="tool" data-tool="zoom" aria-pressed="false" title="${escapeHtml(t("midi.tool.zoom"))} (Z)">${ICONS.zoomRect}<span>${escapeHtml(t("midi.tool.zoomShort"))}</span></button>
                </div>
                <span class="tool-sep" aria-hidden="true"></span>
                <label class="bpm-field" title="${escapeHtml(t("midi.snap.hint"))}">
                    <span class="field-label">${escapeHtml(t("midi.snap"))}</span>
                    <select name="midi-snap">${SNAP_KEYS.map(k => `<option value="${k}"${k === snap ? " selected" : ""}>${escapeHtml(t(`midi.snap.${k}`))}</option>`).join("")}</select>
                </label>
                <button class="btn btn-ghost btn-small" type="button" data-midi-action="quantize" title="${escapeHtml(t("midi.quantize.hint"))}">${ICONS.grid}<span>${escapeHtml(t("midi.quantize"))}</span></button>
                <div class="toolbar-end">
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="follow" aria-pressed="${follow}" title="${escapeHtml(t("midi.follow.hint"))}">${ICONS.follow}<span>${escapeHtml(t("midi.follow"))}</span></button>
                    <div class="zoom-group" role="group" aria-label="${escapeHtml(t("midi.zoom"))}">
                        <button class="btn btn-ghost btn-icon" type="button" data-midi-action="zoom-out" title="${escapeHtml(t("midi.zoom.out"))}" aria-label="${escapeHtml(t("midi.zoom.out"))}">${ICONS.minus}</button>
                        <button class="btn btn-ghost btn-icon" type="button" data-midi-action="zoom-fit" title="${escapeHtml(t("midi.zoom.fit"))}" aria-label="${escapeHtml(t("midi.zoom.fit"))}">${ICONS.fit}</button>
                        <button class="btn btn-ghost btn-icon" type="button" data-midi-action="zoom-in" title="${escapeHtml(t("midi.zoom.in"))}" aria-label="${escapeHtml(t("midi.zoom.in"))}">${ICONS.plus}</button>
                    </div>
                </div>
            </div>
            <div class="toolbar-row">
                <div class="tool-group" role="group" aria-label="${escapeHtml(t("midi.transpose"))}">
                    <span class="field-label">${escapeHtml(t("midi.transpose"))}</span>
                    ${TRANSPOSE_STEPS.map(n => `<button class="btn btn-ghost btn-small" type="button" data-midi-action="transpose" data-semi="${n}" title="${escapeHtml(t(Math.abs(n) === 12 ? "midi.transpose.octave" : "midi.transpose.semi", { n: n > 0 ? `+${n}` : `${n}` }))}">${n > 0 ? "+" : "−"}${Math.abs(n)}</button>`).join("")}
                </div>
                <span class="tool-sep" aria-hidden="true"></span>
                <div class="tool-group" role="group" aria-label="${escapeHtml(t("midi.vel"))}" title="${escapeHtml(t("midi.vel.hint"))}">
                    <span class="field-label">${escapeHtml(t("midi.vel"))}</span>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="vel-adjust" data-delta="-10" aria-label="${escapeHtml(t("midi.vel.down"))}">−10</button>
                    <input class="vel-slider" type="range" name="midi-vel-set" min="1" max="127" step="1" value="100" aria-label="${escapeHtml(t("midi.vel"))}" aria-valuetext="100">
                    <output data-midi="vel-out">100</output>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="vel-adjust" data-delta="10" aria-label="${escapeHtml(t("midi.vel.up"))}">+10</button>
                </div>
                <span class="tool-sep" aria-hidden="true"></span>
                <button class="btn btn-ghost btn-small" type="button" data-midi-action="delete-notes" disabled title="${escapeHtml(t("midi.delete.hint"))}">${ICONS.trash}<span>${escapeHtml(t("midi.delete"))}</span></button>
                <span class="midi-selinfo" data-midi="selinfo">${escapeHtml(t("midi.selection.none"))}</span>
            </div>
        </div>
        <div class="roll-wrap">
            <canvas class="roll" tabindex="0" role="img" aria-label="${escapeHtml(t("midi.roll.label", { n: total }))}"></canvas>
            ${total ? "" : `<div class="roll-empty">${escapeHtml(t("midi.empty"))}</div>`}
            <div class="roll-scroll"><div></div></div>
        </div>
        <div class="midi-foot">
            <span class="midi-readout" data-midi="readout" aria-live="off"></span>
            <span id="midi-tempo-hint" class="field-hint midi-tempo-hint">${escapeHtml(tempoHint)}</span>
        </div>
        <p class="field-hint">${escapeHtml(t("midi.roll.hint"))}</p>`;
}

async function mountResult(el, project) {
    const createdAt = project.midi.createdAt;
    el.innerHTML = `<div class="panel-head"><div><h2 id="midi-heading" class="panel-title">${escapeHtml(t("midi.result.title"))}</h2>
        <p class="panel-sub">${escapeHtml(t("midi.loading"))}</p></div></div>`;
    let data;
    try {
        data = await api.midi.get(project.id);
    } catch (err) {
        console.error(err);
        // Dosya uygulama açıkken silinmiş ya da bozulmuş olabilir: kurtarma seçeneklerini göster.
        const fresh = await api.library.get(project.id).catch(() => project);
        showMissing(el, fresh, /damaged/i.test(err.message));
        return;
    }
    if (section() !== el || el.dataset.view !== "result") return;
    const region = data.region || null;
    const duration = Math.max(region ? region.end - region.start : project.durationSec || 0, ...data.tracks.flatMap(tr => tr.notes.length ? [tr.notes[tr.notes.length - 1][2]] : [0]), 1);
    data.duration = duration;
    el.innerHTML = resultView(project, data);

    const canvas = el.querySelector(".roll");
    const now = el.querySelector('[data-midi="now"]');
    const slider = el.querySelector('input[name="midi-seek"]');
    const readout = el.querySelector('[data-midi="readout"]');
    const preview = createPreview({ onEnded: () => { setPlayingUi(false); seek(0); } });
    const r = res = {
        projectId: project.id, createdAt, data, el, preview, position: 0, raf: 0,
        enabled: new Set(data.tracks.map(tr => tr.key)), originalWanted: false,
        origPicked: originalPicks(project), originals: new Map(), scrubbing: false,
        dirty: new Set(), saveTimer: 0
    };
    const showPosition = sec => {
        now.textContent = formatClock(sec);
        if (!r.scrubbing) slider.value = String(sec);
        slider.style.setProperty("--p", `${(sec / duration) * 100}%`);
    };
    const seek = sec => {
        r.position = Math.max(0, Math.min(duration, sec));
        showPosition(r.position);
        r.roll.setPlayhead(r.position, false);
        if (preview.playing) startPreview();
    };
    r.roll = createPianoRoll(canvas, el.querySelector(".roll-scroll"), {
        onSeek: seek,
        onHover: h => {
            readout.textContent = h
                ? `${sourceLabel(h.track.key)} · ${noteName(h.note[0])} · ${formatClock(h.note[1])} · ${Math.round((h.note[2] - h.note[1]) * 1000)} ms · vel ${h.note[3]}`
                : "";
        },
        snap: () => snapSeconds(r),
        onEdit: e => onNotesEdited(r, e),
        onSelection: n => updateSelectionUi(r, n),
        onTool: tool => updateToolUi(r, tool)
    });
    r.roll.setData({
        duration, bpm: data.bpm, firstBeat: data.firstBeat,
        tracks: data.tracks.map(tr => ({ key: tr.key, notes: tr.notes, color: trackColor(tr.key), visible: true }))
    });
    r.seek = seek;
    r.showPosition = showPosition;
    r.roll.setFollow(pref("follow", "0") === "1");
    syncVelocityUi(r);
}

/** Yakalama ızgarası saniye cinsinden (kapalıysa 0). */
function snapSeconds(r) {
    const beats = SNAP_BEATS[snapPref()] || 0;
    return beats ? beats * 60 / (r.data.bpm || 120) : 0;
}

/** Şiddet kaydırıcısını düzenlenecek notaların (seçim ya da görünen izler) ortalamasına getirir. */
function syncVelocityUi(r) {
    const v = r.roll?.averageVelocity();
    const slider = r.el.querySelector('input[name="midi-vel-set"]');
    if (!slider) return;
    slider.disabled = v == null;
    if (v == null) return;
    slider.value = String(v);
    slider.setAttribute("aria-valuetext", String(v));
    const out = r.el.querySelector('[data-midi="vel-out"]');
    if (out) out.textContent = String(v);
}

function updateSelectionUi(r, n) {
    syncVelocityUi(r);
    const info = r.el.querySelector('[data-midi="selinfo"]');
    if (info) info.textContent = n ? t("midi.selection.count", { n }) : t("midi.selection.none");
    const del = r.el.querySelector('[data-midi-action="delete-notes"]');
    if (del) del.disabled = !n;
}

function updateToolUi(r, tool) {
    for (const b of r.el.querySelectorAll('[data-midi-action="tool"]')) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
}

function updateCounts(r) {
    for (const tr of r.data.tracks) {
        const c = r.el.querySelector(`[data-count="${tr.key}"]`);
        if (c) c.textContent = String(tr.notes.length);
    }
}

/** Piyano rulosunda yapılan düzenleme: geçmişe yaz, kısa gecikmeyle diske kaydet, çalıyorsa yeniden zamanla. */
function onNotesEdited(r, { before, label }) {
    const projectId = r.projectId;
    const after = new Map([...before.keys()].map(k => [k, r.data.tracks.find(tr => tr.key === k).notes.map(n => n.slice())]));
    history.record({
        projectId, label: t(`midi.edit.${label}`),
        undo: () => applyNotes(projectId, before), redo: () => applyNotes(projectId, after)
    });
    for (const k of before.keys()) r.dirty.add(k);
    scheduleSave(r);
    updateCounts(r);
    syncVelocityUi(r);
    if (r.preview.playing) startPreview();
}

function scheduleSave(r) {
    clearTimeout(r.saveTimer);
    r.saveTimer = setTimeout(() => flushSave(r), 500);
}

async function flushSave(r) {
    clearTimeout(r.saveTimer);
    if (!r.dirty.size) return;
    const tracks = {};
    for (const k of r.dirty) tracks[k] = { notes: r.data.tracks.find(tr => tr.key === k).notes };
    r.dirty.clear();
    try {
        host.onProjectUpdated(await api.midi.update(r.projectId, { tracks }));
    } catch (err) {
        console.error(err);
        toast(t("midi.error.SAVE_FAILED"), { error: true });
    }
}

/** Geri al / yinele: notaları hem açık görünüme hem diske yazar. */
async function applyNotes(projectId, map) {
    const r = res?.projectId === projectId ? res : null;
    if (r) {
        for (const [k, notes] of map) { r.roll.setNotes(k, notes); r.dirty.delete(k); }
        updateCounts(r);
        syncVelocityUi(r);
        if (r.preview.playing) startPreview();
    }
    const tracks = Object.fromEntries([...map].map(([k, notes]) => [k, { notes }]));
    host.onProjectUpdated(await api.midi.update(projectId, { tracks }));
}

function setPlayingUi(playing) {
    const btn = res?.el.querySelector('[data-midi-action="toggle-play"]');
    if (!btn) return;
    const key = playing ? "midi.preview.pause" : "midi.preview.play";
    btn.innerHTML = playing ? ICONS.pause : ICONS.play;
    btn.title = t(key);
    btn.setAttribute("aria-label", t(key));
}

function startPreview() {
    const r = res;
    if (!r) return;
    host.onPreviewPlay?.();
    const originals = r.originalWanted
        ? [...r.originals].filter(([, o]) => o.buffer).map(([key, o]) => ({ key, buffer: o.buffer, at: o.at, enabled: r.origPicked.has(key) }))
        : [];
    r.preview.play({
        tracks: r.data.tracks.map(tr => ({ key: tr.key, notes: tr.notes, enabled: r.enabled.has(tr.key), instrument: trackInstrument(tr) })),
        offset: r.position,
        originals,
        originalLevel: levelPref("origLevel", 55) / 100,
        midiLevel: levelPref("midiLevel", 100) / 100,
        duration: r.data.duration
    });
    setPlayingUi(true);
    cancelAnimationFrame(r.raf);
    const tick = () => {
        if (res !== r || !r.preview.playing) return;
        r.position = r.preview.time();
        r.showPosition(r.position);
        r.roll.setPlayhead(r.position, true);
        r.raf = requestAnimationFrame(tick);
    };
    tick();
}

/** Dışarıdan (oynatıcı veya mikser çalınca) önizlemeyi durdurur. */
export function pause() {
    if (!res?.preview.playing) return;
    res.preview.stop();
    cancelAnimationFrame(res.raf);
    setPlayingUi(false);
}

export const isPlaying = () => Boolean(res?.preview.playing);
export const hasPreview = () => Boolean(res);

export function togglePreview() {
    if (!res) return;
    if (res.preview.playing) pause();
    else startPreview();
}

function closeResult() {
    if (!res) return;
    const r = res;
    flushSave(r);
    cancelAnimationFrame(r.raf);
    r.preview.close();
    r.roll?.destroy();
    res = null;
}

/**
 * Seçili orijinal kanalları çözer. Tam şarkı MIDI bölgesine kırpılır; stem'ler ayrıldıkları bölgeyi içerdiği
 * için kırpılmaz, MIDI zaman çizelgesindeki başlangıçları (at) hesaplanır.
 */
async function loadOriginals(project) {
    const r = res;
    const region = r.data.region || null;
    const wanted = [...r.origPicked].filter(k => !r.originals.has(k));
    if (!wanted.length) { if (r.preview.playing) startPreview(); return; }
    for (const key of wanted) r.originals.set(key, { buffer: null, at: 0 });
    try {
        await Promise.all(wanted.map(async key => {
            const resp = await fetch(sourceUrl(project, key));
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const decoded = await r.preview.decode(await resp.arrayBuffer());
            const entry = key === "mix"
                ? { buffer: sliceBuffer(decoded, region), at: 0 }
                : { buffer: decoded, at: (project.stems?.region?.start ?? 0) - (region?.start ?? 0) };
            if (res === r) r.originals.set(key, entry);
        }));
    } catch (err) {
        console.error(err);
        for (const key of wanted) if (!r.originals.get(key)?.buffer) r.originals.delete(key);
        toast(t("midi.preview.originalFailed"), { error: true });
    }
    if (res === r && r.originalWanted && r.preview.playing) startPreview();
}

/* ---------------- Dışa aktarma ---------------- */

function openExport(project) {
    const r = res;
    if (!r) return;
    const dlg = $("#midi-export-dialog");
    const saved = Number(localStorage.getItem("midi.quantize") || 0);
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-export-title" class="dialog-title">${escapeHtml(t("midi.export.title"))}</h2>
            <fieldset class="field">
                <legend>${escapeHtml(t("midi.export.tracks"))}</legend>
                ${r.data.tracks.map(tr => `
                    <label class="check"><input type="checkbox" name="track" value="${tr.key}"${r.enabled.has(tr.key) && tr.notes.length ? " checked" : ""}${tr.notes.length ? "" : " disabled"}>
                    <span>${escapeHtml(sourceLabel(tr.key))} <span class="field-hint">${escapeHtml(t("midi.export.count", { n: tr.notes.length }))}</span></span></label>`).join("")}
            </fieldset>
            <label class="select-field">
                <span class="field-label">${escapeHtml(t("midi.export.quantize"))}</span>
                <select name="quantize">
                    ${QUANTIZE_KEYS.map((k, i) => `<option value="${i}"${i === saved ? " selected" : ""}>${escapeHtml(t(`midi.quantize.${k}`))}</option>`).join("")}
                </select>
                <span class="field-hint">${escapeHtml(t(r.data.bpm ? "midi.export.quantizeHint" : "midi.export.noTempo"))}</span>
            </label>
            <p class="field-hint">${escapeHtml(t("midi.export.format", { bpm: r.data.bpm ?? 120 }))}</p>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${ICONS.download}<span>${escapeHtml(t("midi.export.save"))}</span></button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "midi-export-title");
    const form = dlg.querySelector("form");
    const okBtn = dlg.querySelector('button[value="ok"]');
    const sync = () => { okBtn.disabled = !form.querySelector('input[name="track"]:checked'); };
    form.addEventListener("change", sync);
    sync();
    dlg.returnValue = "";
    dlg.showModal();
    dlg.addEventListener("close", async () => {
        if (dlg.returnValue !== "ok") return;
        await flushSave(r);
        const keys = [...form.querySelectorAll('input[name="track"]:checked')].map(i => i.value);
        const quantize = Number(form.quantize.value);
        localStorage.setItem("midi.quantize", String(quantize));
        const labels = Object.fromEntries(r.data.tracks.map(tr => [tr.key, sourceLabel(tr.key)]));
        try {
            const out = await api.midi.exportFile(project.id, { keys, quantize, labels });
            if (!out) return;
            if (out.error) { toast(t(`midi.error.${out.error}`) || out.error, { error: true }); return; }
            toast(out.file.split(/[\\/]/).pop(), { title: t("toast.midi.savedTitle"), go: () => api.midi.reveal(out.file), goLabel: t("project.reveal") });
        } catch (err) {
            console.error(err);
            toast(t("midi.error.MIDI_EXPORT_FAILED"), { error: true });
        }
    }, { once: true });
}

/* ---------------- Olaylar ---------------- */

/* Enstrüman menüsü: düğmeye tıklayınca açılan, tek tıkla seçilen liste. */
let instMenu = null;

function closeInstMenu() {
    if (!instMenu) return;
    instMenu.btn.setAttribute("aria-expanded", "false");
    instMenu.el.remove();
    document.removeEventListener("pointerdown", instMenu.onDown, true);
    window.removeEventListener("resize", closeInstMenu);
    instMenu = null;
}

function openInstMenu(btn) {
    const same = instMenu?.btn === btn;
    closeInstMenu();
    const key = btn.dataset.key, tr = res?.data.tracks.find(x => x.key === key);
    if (same || !tr) return;
    const cur = trackInstrument(tr);
    const el = document.createElement("div");
    el.className = "ctx-menu inst-menu";
    el.setAttribute("role", "menu");
    el.innerHTML = INSTRUMENT_KEYS.map(k => `<button type="button" role="menuitemradio" aria-checked="${k === cur}" data-inst="${k}"><span class="inst-check" aria-hidden="true">✓</span>${escapeHtml(t(`midi.instrument.${k}`))}</button>`).join("");
    document.body.appendChild(el);
    const rect = btn.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - w - 8))}px`;
    el.style.top = `${rect.bottom + 6 + h > innerHeight ? Math.max(8, rect.top - h - 6) : rect.bottom + 6}px`;
    btn.setAttribute("aria-expanded", "true");
    const items = [...el.querySelectorAll("[data-inst]")];
    el.addEventListener("click", ev => {
        const pick = ev.target.closest("[data-inst]");
        if (!pick) return;
        closeInstMenu();
        btn.focus();
        setInstrument(key, pick.dataset.inst);
    });
    el.addEventListener("keydown", ev => {
        const i = items.indexOf(document.activeElement);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[ev.key];
        if (to !== undefined) { ev.preventDefault(); items[(to + items.length) % items.length].focus(); }
        else if (ev.key === "Escape" || ev.key === "Tab") { ev.preventDefault(); ev.stopPropagation(); closeInstMenu(); btn.focus(); }
    });
    const onDown = ev => { if (!el.contains(ev.target) && !btn.contains(ev.target)) closeInstMenu(); };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", closeInstMenu);
    instMenu = { el, btn, onDown };
    (items.find(b => b.dataset.inst === cur) || items[0]).focus();
}

async function setInstrument(key, value) {
    const r = res, project = currentProject();
    const tr = r?.data.tracks.find(x => x.key === key);
    if (!tr || !project || !INSTRUMENT_KEYS.includes(value)) return;
    tr.instrument = value;
    const label = r.el.querySelector(`[data-inst-label="${key}"]`);
    if (label) label.textContent = t(`midi.instrument.${value}`);
    if (r.preview.playing) startPreview();
    try { host.onProjectUpdated(await api.midi.update(project.id, { tracks: { [key]: { instrument: value } } })); }
    catch (err) { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); }
}

export function handleClick(e) {
    const btn = e.target.closest("[data-midi-action]");
    const project = currentProject();
    if (!btn || !project) return false;
    const action = btn.dataset.midiAction;
    if (action === "inst-menu") openInstMenu(btn);
    else if (action === "start") start(project);
    else if (action === "cancel") cancel();
    else if (action === "redo") { formOpenFor = project.id; render(project); }
    else if (action === "close-form") { formOpenFor = null; lastError = null; render(project); }
    else if (action === "restore" || action === "retry" || action === "forget") {
        btn.disabled = true;
        recover(project, action).catch(err => { console.error(err); toast(t("midi.error.MIDI_FAILED"), { error: true }); })
            .finally(() => { btn.disabled = false; });
    }
    else if (action === "reveal-project") api.library.reveal(project.id);
    else if (action === "toggle-play") togglePreview();
    else if (action === "export") openExport(project);
    else if (action === "zoom-in") res?.roll.zoom(1.6);
    else if (action === "zoom-out") res?.roll.zoom(1 / 1.6);
    else if (action === "zoom-fit") res?.roll.fit();
    else if (action === "tool" && res) { res.roll.setTool(btn.dataset.tool); updateToolUi(res, res.roll.tool); }
    else if (action === "transpose" && res) res.roll.transpose(Number(btn.dataset.semi));
    else if (action === "quantize" && res) res.roll.quantize(snapSeconds(res) || 60 / (res.data.bpm || 120) / 4);
    else if (action === "follow" && res) {
        const on = btn.getAttribute("aria-pressed") !== "true";
        btn.setAttribute("aria-pressed", String(on));
        setPref("follow", on ? "1" : "0");
        res.roll.setFollow(on);
    }
    else if (action === "vel-adjust" && res) res.roll.adjustVelocity(Number(btn.dataset.delta));
    else if (action === "delete-notes" && res) res.roll.removeSelected();
    return true;
}

export async function handleChange(e) {
    const project = currentProject();
    if (!project || !e.target.closest("#midi-section")) return false;
    const name = e.target.name;
    const midiSettings = () => ({ ...host.settings().midi });
    if (name === "midi-source") {
        const keys = [...section().querySelectorAll('input[name="midi-source"]:checked')].map(i => i.value);
        picks.set(project.id, keys);
        section().querySelector('[data-midi-action="start"]').disabled = !keys.length || Boolean(job);
    } else if (name === "midi-sensitivity" || name === "midi-min-note") {
        const s = midiSettings();
        if (name === "midi-sensitivity") s.sensitivity = Number(e.target.value);
        else s.minNoteMs = Number(e.target.value);
        await host.saveSettings({ midi: s });
    } else if (name === "midi-mono" || name === "midi-clean" || name === "midi-velocity") {
        const s = midiSettings();
        s[{ "midi-mono": "mono", "midi-clean": "cleanHarmonics", "midi-velocity": "velocityFromLevel" }[name]] = e.target.checked;
        await host.saveSettings({ midi: s });
    } else if (name === "midi-track" && res) {
        const key = e.target.value;
        if (e.target.checked) res.enabled.add(key); else res.enabled.delete(key);
        res.roll.setVisible(key, e.target.checked);
        res.preview.setTrackEnabled(key, e.target.checked);
        syncVelocityUi(res);
    } else if (name === "midi-original" && res) {
        res.originalWanted = e.target.checked;
        res.el.querySelector('[data-midi="mix"]').hidden = !e.target.checked;
        if (e.target.checked) loadOriginals(project);
        else if (res.preview.playing) startPreview();
    } else if (name === "midi-orig-src" && res) {
        const r = res;
        const keys = [...r.el.querySelectorAll('input[name="midi-orig-src"]:checked')].map(i => i.value);
        r.origPicked = new Set(keys);
        setPref("origSources", JSON.stringify(keys));
        if (r.originals.has(e.target.value)) r.preview.setOriginalEnabled(e.target.value, e.target.checked);
        else if (e.target.checked && r.originalWanted) loadOriginals(project);
    } else if (name === "midi-snap" && res) {
        if (SNAP_KEYS.includes(e.target.value)) setPref("snap", e.target.value);
        res.roll.redraw();
    } else if (name === "midi-seek" && res) {
        res.scrubbing = false;
        res.seek(Number(e.target.value));
    } else if (name === "midi-vel-set" && res) {
        res.roll.setVelocity(Number(e.target.value));
    } else if ((name === "midi-level" || name === "midi-orig-level") && res) {
        setPref(name === "midi-level" ? "midiLevel" : "origLevel", e.target.value);
    } else if (name === "midi-bpm" && res) {
        const bpm = Number(e.target.value);
        if (!(bpm >= 40 && bpm <= 240)) { e.target.value = res.data.bpm ?? ""; toast(t("midi.tempo.range"), { error: true }); return true; }
        try {
            const before = res.data.bpm;
            await applyBpm(project.id, bpm);
            if (before !== res.data.bpm) {
                const after = res.data.bpm;
                history.record({
                    projectId: project.id, label: t("history.tempo"),
                    undo: () => applyBpm(project.id, before ?? res?.data.detectedBpm ?? 120), redo: () => applyBpm(project.id, after)
                });
            }
        } catch (err) {
            console.error(err);
            toast(t("midi.error.SAVE_FAILED"), { error: true });
        }
    } else return false;
    return true;
}

/** Tempoyu kaydeder; sonuç görünümü bu projede açıksa piyano rulosunu ve alanı da günceller. */
async function applyBpm(projectId, bpm) {
    const updated = await api.midi.update(projectId, { bpm });
    if (res?.projectId === projectId) {
        res.data.bpm = Math.round(bpm * 100) / 100;
        res.createdAt = updated.midi.createdAt;
        res.roll.setTempo(res.data.bpm);
        const input = res.el.querySelector('input[name="midi-bpm"]');
        if (input) input.value = String(res.data.bpm);
    }
    host.onProjectUpdated(updated);
}

/** Kaydırıcı sürüklenirken değeri canlı göster (kaydetme "change" olayında). */
export function handleInput(e) {
    const input = e.target;
    if (!input.closest?.("#midi-section") || input.type !== "range") return;
    if (input.name === "midi-seek") {
        if (!res) return;
        res.scrubbing = true;
        res.seek(Number(input.value));
        return;
    }
    if (input.name === "midi-level") res?.preview.setMidiLevel(input.value / 100);
    else if (input.name === "midi-orig-level") res?.preview.setOriginalLevel(input.value / 100);
    const out = input.parentElement.querySelector("output");
    const text = input.name === "midi-min-note" ? `${input.value} ms` : input.name === "midi-vel-set" ? input.value : `${input.value}%`;
    if (out) out.textContent = text;
    input.setAttribute("aria-valuetext", text);
}
