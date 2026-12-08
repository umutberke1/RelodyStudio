// Stem ayırma bölümü: model ve mod seçimi, ilerleme, iptal, oluşan stem'lerin listesi.
import { t, formatDuration, formatBytes } from "./i18n.js";
import { $, escapeHtml, ICONS, toast } from "./ui.js";

const api = window.studio;
const MODEL_RATE = 44100;
const MAX_SECONDS = 20 * 60;
const SOURCES = ["vocals", "drums", "bass", "other"];
const MODEL_IDS = ["htdemucs", "spleeter-4", "spleeter-2"];

let host = null;               // { getProject(id), onProjectUpdated(project), settings(), saveSettings(patch), rerenderLibrary() }
let job = null;                // etkin iş: { projectId, jobId?, phase, fraction, device, startedAt, received, total, stem, cancelled }
let modelStatus = {};
let formOpenFor = null;        // stem'i olan projede "Yeniden ayır" açık mı
let lastError = null;          // { projectId, code }
let timer = 0;
const preview = { audio: null, key: null };

export function init(h) {
    host = h;
    api.stems.onEvent(onEngineEvent);
    refreshModelStatus();
}

export const jobFor = projectId => (job && job.projectId === projectId ? job : null);
export const isBusy = () => Boolean(job);

export async function refreshModelStatus() {
    try { modelStatus = await api.models.status(); } catch (err) { console.error(err); }
    const p = currentProject();
    if (p && !job) render(p);
}

/* ---------------- Görünüm ---------------- */

const section = () => $("#stem-section");
const currentProject = () => {
    const id = section()?.dataset.projectId;
    return id ? host.getProject(id) : null;
};

export function stemLabel(key) {
    return t(`stem.${key}`);
}

function stemsForMode(modelId, mode, custom) {
    if (mode === "2") return ["vocals", "accompaniment"];
    if (mode === "3") return ["vocals", "drums", "instruments"];
    if (mode === "4") return [...SOURCES];
    const picked = SOURCES.filter(k => custom.includes(k));
    return picked.length < 4 ? [...picked, "remaining"] : picked;
}

function chip(key) {
    return `<span class="stem-chip" data-stem="${key}"><i></i>${escapeHtml(stemLabel(key))}</span>`;
}

/** Proje görünümüne bölümü yerleştirir (app.js çağırır). */
export function mount(container, project) {
    stopPreview();
    container.innerHTML = `<section id="stem-section" class="panel" data-project-id="${project.id}" aria-labelledby="stem-heading"></section>`;
    render(project);
}

export function unmount() {
    stopPreview();
    clearInterval(timer);
    timer = 0;
}

function render(project) {
    const el = section();
    if (!el || el.dataset.projectId !== project.id) return;
    const running = jobFor(project.id);
    if (running) el.innerHTML = progressView();
    else if (project.stems && formOpenFor !== project.id) el.innerHTML = resultView(project);
    else el.innerHTML = formView(project);
    if (running) { updateProgress(); startTimer(); }
}

function formView(project) {
    const s = host.settings();
    const model = s.stemModel;
    const mode = model === "spleeter-2" ? "2" : s.stemMode;
    const otherBusy = job && job.projectId !== project.id;
    const tooLong = project.durationSec != null && project.durationSec > MAX_SECONDS;
    const err = lastError?.projectId === project.id ? lastError : null;
    const status = modelStatus[model];

    const modelCards = MODEL_IDS.map(id => {
        const st = modelStatus[id];
        const size = st ? formatBytes(st.bytes) : "";
        const note = st?.downloaded ? t("stems.model.ready") : t("stems.model.download", { size });
        return `
            <label class="choice${id === model ? " is-checked" : ""}">
                <input type="radio" name="stem-model" value="${id}"${id === model ? " checked" : ""}>
                <span class="choice-title">${escapeHtml(t(`model.${id}`))}</span>
                <span class="choice-body">${escapeHtml(t(`model.${id}.body`))}</span>
                <span class="choice-note${st?.downloaded ? " is-ready" : ""}">${st?.downloaded ? ICONS.check : ""}${escapeHtml(note)}</span>
            </label>`;
    }).join("");

    const modes = ["2", "3", "4", "custom"].map(m => {
        const disabled = model === "spleeter-2" && m !== "2";
        return `<label class="seg${m === mode ? " is-checked" : ""}${disabled ? " is-disabled" : ""}">
            <input type="radio" name="stem-mode" value="${m}"${m === mode ? " checked" : ""}${disabled ? " disabled" : ""}>
            <span>${escapeHtml(t(`mode.${m}`))}</span></label>`;
    }).join("");

    const custom = mode === "custom" ? `
        <div class="custom-picks" role="group" aria-label="${escapeHtml(t("stems.custom.label"))}">
            ${SOURCES.map(k => `<label class="pick"><input type="checkbox" name="custom-stem" value="${k}"${s.customStems.includes(k) ? " checked" : ""}>${chip(k)}</label>`).join("")}
            <span class="field-hint">${escapeHtml(t("stems.custom.hint"))}</span>
        </div>` : "";

    const result = stemsForMode(model, mode, s.customStems);
    let blocker = "";
    if (otherBusy) blocker = t("stems.blocked.other", { name: host.getProject(job.projectId)?.name ?? "" });
    else if (tooLong) blocker = t("error.TOO_LONG");

    return `
        <div class="panel-head">
            <div>
                <h2 id="stem-heading" class="panel-title">${escapeHtml(t(project.stems ? "stems.redo.title" : "stems.title"))}</h2>
                <p class="panel-sub">${escapeHtml(t("stems.subtitle"))}</p>
            </div>
            ${project.stems ? `<button class="btn btn-ghost" type="button" data-stem-action="close-form">${escapeHtml(t("common.cancel"))}</button>` : ""}
        </div>
        ${err ? `<div class="alert" role="alert">${escapeHtml(t(`error.${err.code}`) || err.code)}</div>` : ""}
        <fieldset class="field-block">
            <legend>${escapeHtml(t("stems.model"))}</legend>
            <div class="choices">${modelCards}</div>
        </fieldset>
        <fieldset class="field-block">
            <legend>${escapeHtml(t("stems.mode"))}</legend>
            <div class="segmented">${modes}</div>
            ${custom}
            <div class="result-row"><span class="result-label">${escapeHtml(t("stems.result"))}</span>${result.map(chip).join("")}</div>
        </fieldset>
        <div class="panel-foot">
            <p class="panel-note">${escapeHtml(t(s.device === "cpu" ? "stems.device.cpu" : "stems.device.auto"))}${status && !status.downloaded ? " · " + escapeHtml(t("stems.firstRun", { size: formatBytes(status.bytes) })) : ""}${project.stems ? " · " + escapeHtml(t("stems.replaces")) : ""}</p>
            ${blocker ? `<p class="panel-note is-warn">${escapeHtml(blocker)}</p>` : ""}
            <button class="btn btn-primary btn-large" type="button" data-stem-action="start"${blocker ? " disabled" : ""}>${ICONS.split}<span>${escapeHtml(t("stems.start"))}</span></button>
        </div>`;
}

function progressView() {
    return `
        <div class="panel-head">
            <div>
                <h2 id="stem-heading" class="panel-title">${escapeHtml(t("stems.running"))}</h2>
                <p class="panel-sub" data-progress="meta"></p>
            </div>
            <button class="btn" type="button" data-stem-action="cancel">${escapeHtml(t("stems.cancel"))}</button>
        </div>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-labelledby="stem-heading">
            <div class="progress-fill" data-progress="fill"></div>
        </div>
        <div class="progress-row">
            <span data-progress="text" aria-live="polite"></span>
            <span class="progress-time" data-progress="time"></span>
        </div>`;
}

function resultView(project) {
    const st = project.stems;
    const seconds = Math.round(st.seconds);
    const meta = [
        t(`model.${st.model}`),
        t(st.device === "dml" ? "device.dml" : "device.cpu"),
        t("stems.took", { time: formatDuration(seconds) })
    ].join(" · ");
    const rows = st.order.map(key => {
        const part = st.parts[key];
        const playing = preview.key === key;
        const label = escapeHtml(t(playing ? "player.pause" : "stems.preview", { stem: stemLabel(key) }));
        return `
            <li class="stem-row" data-stem="${key}">
                <i class="stem-swatch"></i>
                <span class="stem-name">${escapeHtml(stemLabel(key))}</span>
                <span class="stem-meta">${formatDuration(part.length / st.sampleRate)} · FLAC 24 bit</span>
                <button class="btn btn-ghost btn-icon" type="button" data-stem-action="preview" data-key="${key}"
                    aria-pressed="${playing}" title="${label}" aria-label="${label}">${playing ? ICONS.pause : ICONS.play}</button>
            </li>`;
    }).join("");
    return `
        <div class="panel-head">
            <div>
                <h2 id="stem-heading" class="panel-title">${escapeHtml(t("stems.done.title", { n: st.order.length }))}</h2>
                <p class="panel-sub">${escapeHtml(meta)}</p>
            </div>
            <div class="panel-actions">
                <button class="btn" type="button" data-stem-action="redo">${ICONS.redo}<span>${escapeHtml(t("stems.redo"))}</span></button>
            </div>
        </div>
        <ul class="stem-list">${rows}</ul>
        <p class="panel-note">${escapeHtml(t("stems.mixerSoon"))}</p>`;
}

/* ---------------- İlerleme ---------------- */

function progressText() {
    switch (job.phase) {
        case "decode": return t("progress.decode");
        case "download": return t("progress.download", { done: formatBytes(job.received || 0), total: formatBytes(job.total || 0) });
        case "load": return t("progress.load");
        case "separate": return t("progress.separate", { pct: Math.round(((job.fraction - 0.2) / 0.68) * 100) });
        case "write": return t("progress.write", { stem: stemLabel(job.stem) });
        default: return t("progress.start");
    }
}

function updateProgress() {
    const el = section();
    if (!el || !job || el.dataset.projectId !== job.projectId) return;
    const pct = Math.max(0, Math.min(100, Math.round((job.fraction || 0) * 100)));
    const fill = el.querySelector('[data-progress="fill"]');
    if (!fill) return;
    fill.style.width = `${pct}%`;
    el.querySelector(".progress").setAttribute("aria-valuenow", String(pct));
    el.querySelector('[data-progress="text"]').textContent = progressText();
    el.querySelector('[data-progress="time"]').textContent = formatDuration((Date.now() - job.startedAt) / 1000);
    const meta = [t(`model.${job.options.modelId}`), t(`mode.${typeof job.options.mode === "string" ? job.options.mode : "custom"}`)];
    if (job.device) meta.push(t(job.device === "dml" ? "device.dml" : "device.cpu"));
    el.querySelector('[data-progress="meta"]').textContent = meta.join(" · ");
}

function startTimer() {
    if (timer) return;
    timer = setInterval(() => { if (job) updateProgress(); else { clearInterval(timer); timer = 0; } }, 1000);
}

function onEngineEvent(e) {
    if (!job || e.jobId !== job.jobId) {
        // İş henüz kimliğini almadan gelen ilk olaylar
        if (!(job && !job.jobId && e.projectId === job.projectId)) return;
        job.jobId = e.jobId;
    }
    if (e.type === "progress") {
        if (e.phase === "device") job.device = e.device;
        else {
            job.phase = e.phase;
            job.fraction = Math.max(job.phase === "download" ? 0 : job.fraction, e.fraction ?? job.fraction);
            if (e.received != null) { job.received = e.received; job.total = e.total; }
            if (e.stem) job.stem = e.stem;
        }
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
        host.onProjectUpdated(e.project);
        toast(t("toast.stems.done", { name: e.project.name }));
        refreshModelStatus();
    } else if (e.type === "cancelled") {
        toast(t("toast.stems.cancelled"));
        rerender(finished.projectId);
    } else {
        console.error("Stem separation failed:", e.code, e.message);
        lastError = { projectId: finished.projectId, code: t(`error.${e.code}`) !== `error.${e.code}` ? e.code : "FAILED" };
        toast(t(`error.${lastError.code}`), { error: true });
        rerender(finished.projectId);
        refreshModelStatus();
    }
    host.rerenderLibrary();
}

function rerender(projectId) {
    const p = host.getProject(projectId);
    if (p) render(p);
}

/* ---------------- Başlatma ---------------- */

async function decodeForModel(project) {
    const res = await fetch(`media://lib/${project.id}/${encodeURIComponent(project.source.file)}`);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: "DECODE_FAILED" });
    let buffer;
    try {
        // Chromium'un sinc yeniden örnekleyicisi doğrudan model hızına (44,1 kHz) çevirir.
        buffer = await new OfflineAudioContext(2, 1, MODEL_RATE).decodeAudioData(await res.arrayBuffer());
    } catch (err) {
        throw Object.assign(err, { code: "DECODE_FAILED" });
    }
    if (buffer.duration > MAX_SECONDS) throw Object.assign(new Error("too long"), { code: "TOO_LONG" });
    const channels = [buffer.getChannelData(0)];
    if (buffer.numberOfChannels > 1) channels.push(buffer.getChannelData(1));
    return channels;
}

async function start(project) {
    if (job) return;
    const s = host.settings();
    const modelId = s.stemModel;
    const mode = modelId === "spleeter-2" ? "2" : s.stemMode === "custom" ? { type: "custom", stems: s.customStems } : s.stemMode;
    const options = { modelId, mode, device: s.device };
    lastError = null;
    stopPreview();
    job = { projectId: project.id, jobId: null, phase: "decode", fraction: 0, device: null, startedAt: Date.now(), options, cancelled: false };
    render(project);
    host.rerenderLibrary();
    try {
        const channels = await decodeForModel(project);
        if (job?.cancelled) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
        job.phase = "start";
        updateProgress();
        const res = await api.stems.start(project.id, options, channels);
        if (res.error) throw Object.assign(new Error(res.message), { code: res.error });
        if (job) {
            job.jobId = res.jobId;
            if (job.cancelled) await api.stems.cancel(res.jobId);
        }
    } catch (err) {
        const cancelled = err.code === "CANCELLED";
        job = null;
        if (!cancelled) {
            console.error(err);
            lastError = { projectId: project.id, code: err.code && t(`error.${err.code}`) !== `error.${err.code}` ? err.code : "FAILED" };
            toast(t(`error.${lastError.code}`), { error: true });
        } else toast(t("toast.stems.cancelled"));
        rerender(project.id);
        host.rerenderLibrary();
    }
}

async function cancel() {
    if (!job) return;
    job.cancelled = true;
    if (job.jobId) await api.stems.cancel(job.jobId);
}

/* ---------------- Önizleme ---------------- */

function stopPreview() {
    if (preview.audio) {
        preview.audio.pause();
        preview.audio.removeAttribute("src");
        preview.audio.load();
    }
    preview.audio = null;
    preview.key = null;
}

function togglePreview(project, key) {
    const wasKey = preview.key;
    stopPreview();
    if (wasKey !== key) {
        const audio = new Audio(`media://lib/${project.id}/${project.stems.dir}/${encodeURIComponent(project.stems.parts[key].file)}`);
        audio.addEventListener("ended", () => { stopPreview(); render(project); });
        audio.play().catch(err => { console.error(err); toast(t("error.FAILED"), { error: true }); });
        preview.audio = audio;
        preview.key = key;
    }
    render(project);
}

/* ---------------- Olaylar ---------------- */

export function handleClick(e) {
    const btn = e.target.closest("[data-stem-action]");
    const project = currentProject();
    if (!btn || !project) return false;
    const action = btn.dataset.stemAction;
    if (action === "start") start(project);
    else if (action === "cancel") cancel();
    else if (action === "redo") { formOpenFor = project.id; stopPreview(); render(project); }
    else if (action === "close-form") { formOpenFor = null; lastError = null; render(project); }
    else if (action === "preview") togglePreview(project, btn.dataset.key);
    return true;
}

export async function handleChange(e) {
    const project = currentProject();
    if (!project || !e.target.closest("#stem-section")) return false;
    if (e.target.name === "stem-model") await host.saveSettings({ stemModel: e.target.value });
    else if (e.target.name === "stem-mode") await host.saveSettings({ stemMode: e.target.value });
    else if (e.target.name === "custom-stem") {
        const picked = [...section().querySelectorAll('input[name="custom-stem"]:checked')].map(i => i.value);
        // Özel modda 2 ya da 3 stem; 4'ü zaten "4 stem" modu, 1 tanesi "2 stem" ile aynı değil ama anlamsız.
        if (picked.length < 2 || picked.length > 3) {
            e.target.checked = !e.target.checked;
            toast(t("stems.custom.hint"), { error: true });
            return true;
        }
        await host.saveSettings({ customStems: picked });
    } else return false;
    render(project);
    return true;
}

/** Ayarlar diyaloğundaki model listesi. */
export function renderModelList(container) {
    container.innerHTML = MODEL_IDS.map(id => {
        const st = modelStatus[id] || {};
        return `
            <li class="model-row">
                <span class="model-name">${escapeHtml(t(`model.${id}`))}</span>
                <span class="model-meta">${escapeHtml(st.downloaded ? t("settings.models.stored", { size: formatBytes(st.bytes) }) : t("settings.models.missing"))}</span>
                ${st.downloaded ? `<button class="btn btn-ghost" type="button" data-model-remove="${id}"${job ? " disabled" : ""}>${escapeHtml(t("settings.models.remove"))}</button>` : ""}
            </li>`;
    }).join("");
}

export async function removeModel(id, container) {
    try {
        modelStatus = await api.models.remove(id);
    } catch (err) {
        console.error(err);
        toast(t("error.BUSY"), { error: true });
    }
    renderModelList(container);
    const p = currentProject();
    if (p && !job) render(p);
}
