// Stem ayırma bölümü: model ve mod seçimi, ilerleme, iptal, oluşan stem'lerin listesi.
import { t, formatDuration, formatBytes } from "./i18n.js";
import { $, escapeHtml, ICONS, toast } from "./ui.js";
import * as mixer from "./mixer.js";
import { regionOf, processedSeconds, sliceSamples, regionText } from "./region.js";

const api = window.studio;
const MODEL_RATE = 44100;
const MAX_SECONDS = 20 * 60;
const SOURCES = ["vocals", "drums", "bass", "other"];
const MODEL_IDS = ["htdemucs", "spleeter-4", "spleeter-2"];

let host = null;               // { getProject(id), onProjectUpdated(project), settings(), saveSettings(patch), rerenderLibrary(), paintProgress(id, pct) }
let job = null;                // etkin iş: { projectId, jobId?, phase, fraction, device, startedAt, received, total, stem, cancelled }
let modelStatus = {};
let formOpenFor = null;        // stem'i olan projede "Yeniden ayır" açık mı
let lastError = null;          // { projectId, code }
let timer = 0;

export function init(h) {
    host = h;
    api.stems.onEvent(onEngineEvent);
    refreshModelStatus();
}

export const jobFor = projectId => (job && job.projectId === projectId ? job : null);
export const isBusy = () => Boolean(job);
/**
 * Sağ tık menüsünden hızlı başlatma: geçerli ayarlarla ayırır.
 * scope: "crop" | "all" doğrudan başlatır; verilmezse kırpma varsa sorulur.
 */
export const startFor = (project, scope) => scope ? start(project, scope === "crop" ? regionOf(project) : null) : requestStart(project);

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
    mixer.unmount();
    container.innerHTML = `<section id="stem-section" class="panel" data-project-id="${project.id}" aria-labelledby="stem-heading"></section>`;
    render(project);
}

/** Bölge değişince yalnızca form açıksa yeniden çizer (mikser ve süren iş etkilenmez). */
export function refresh(project) {
    const el = section();
    if (el?.dataset.projectId === project.id && el.dataset.view === "form") el.innerHTML = formView(project);
}

export function unmount() {
    mixer.unmount();
    clearInterval(timer);
    timer = 0;
}

function render(project) {
    const el = section();
    if (!el || el.dataset.projectId !== project.id) return;
    const running = jobFor(project.id);
    const idle = !running && project.stems && formOpenFor !== project.id;
    const lost = idle && project.stems.missing?.length > 0;   // stem dosyaları elle silinmiş/taşınmış
    const showMixer = idle && !lost;
    // Mikser zaten bu projede açıksa yeniden kurma: çalan ses ve göstergeler kesilmesin.
    if (showMixer && el.dataset.view === "mixer") return;
    if (el.dataset.view === "mixer") mixer.unmount();
    el.dataset.view = showMixer ? "mixer" : lost ? "missing" : running ? "progress" : "form";
    if (showMixer) mixer.mount(el, project, host.mixerHooks);
    else if (lost) el.innerHTML = missingView(project);
    else if (running) el.innerHTML = progressView();
    else el.innerHTML = formView(project);
    if (running) { updateProgress(); startTimer(); }
}

/* ---------------- Kayıp stem'ler ---------------- */

/** Stem dosyaları silinmişse: hangilerinin eksik olduğunu ve kullanıcının seçeneklerini adım adım gösterir. */
function missingView(project) {
    const st = project.stems, missing = st.missing;
    const all = missing.length === st.order.length;
    const step = (text, buttons) => `<li><p>${escapeHtml(text)}</p><div class="recover-actions">${buttons}</div></li>`;
    const btn = (action, label, primary = false) =>
        `<button class="btn${primary ? " btn-primary" : ""}" type="button" data-stem-action="${action}">${escapeHtml(t(label))}</button>`;
    const files = missing.map(k => st.parts?.[k]?.file || k).join(", ");
    const steps = [
        step(t("stems.missing.step.recycle", { files }), btn("reveal-project", "stems.missing.openFolder") + btn("retry", "stems.missing.retry")),
        !all && step(t("stems.missing.step.drop", { n: st.order.length - missing.length }), btn("drop-missing", "stems.missing.drop")),
        step(t("stems.missing.step.redo"), btn("redo", "stems.redo", true)),
        step(t("stems.missing.step.forget"), btn("forget", "stems.missing.forget"))
    ].filter(Boolean).join("");
    return `
        <div class="panel-head"><div>
            <h2 id="stem-heading" class="panel-title">${escapeHtml(t(all ? "stems.missing.titleAll" : "stems.missing.title", { n: missing.length }))}</h2>
            <p class="panel-sub">${escapeHtml(t("stems.missing.body", { names: missing.map(stemLabel).join(", ") }))}</p>
        </div></div>
        <div class="alert" role="alert">${escapeHtml(t("stems.missing.noBackup"))}</div>
        <ol class="recover">${steps}</ol>`;
}

async function recover(project, action) {
    if (action === "retry") {
        const fresh = await api.library.get(project.id);
        if (fresh.stems?.missing?.length) toast(t("stems.missing.still"), { error: true });
        host.onProjectUpdated(fresh);
        return;
    }
    if (action === "forget") {
        const ok = await host.confirm({ title: t("stems.missing.forgetTitle"), body: t("stems.missing.forgetBody"), ok: t("stems.missing.forget") });
        if (!ok) return;
    }
    const r = await (action === "drop-missing" ? api.stems.dropMissing(project.id) : api.stems.forget(project.id));
    if (r.error) { toast(t("stems.missing.failed"), { error: true }); return; }
    host.onProjectUpdated(r.project);
    host.rerenderLibrary();
}

function formView(project) {
    const s = host.settings();
    const model = s.stemModel;
    const mode = model === "spleeter-2" ? "2" : s.stemMode;
    const otherBusy = job && job.projectId !== project.id;
    const region = regionOf(project);
    const seconds = processedSeconds(project, region);
    const tooLong = seconds != null && seconds > MAX_SECONDS;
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
        <p class="region-note${region ? " is-set" : ""}">${escapeHtml(region ? t("region.process", { range: regionText(region) }) + " · " + t("stems.scope.willAsk") : t("region.whole"))}</p>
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
        if (pct !== job.listedPct) { job.listedPct = pct; host.paintProgress(job.projectId, pct); }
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
        toast(e.project.name, { title: t("toast.stems.title"), go: { projectId: e.project.id, section: "stems" }, goLabel: t("toast.go.mixer") });
        refreshModelStatus();
    } else if (e.type === "cancelled") {
        toast(host.getProject(finished.projectId)?.name ?? "", { title: t("toast.stems.cancelled"), kind: "info" });
        rerender(finished.projectId);
    } else {
        console.error("Stem separation failed:", e.code, e.message);
        lastError = { projectId: finished.projectId, code: t(`error.${e.code}`) !== `error.${e.code}` ? e.code : "FAILED" };
        toast(host.getProject(finished.projectId)?.name ?? "", {
            title: t(`error.${lastError.code}`), error: true, go: { projectId: finished.projectId, section: "stems" }, goLabel: t("toast.go.details")
        });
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

async function decodeForModel(project, region) {
    const res = await fetch(`media://lib/${project.id}/source`);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: "DECODE_FAILED" });
    let buffer;
    try {
        // Chromium'un sinc yeniden örnekleyicisi doğrudan model hızına (44,1 kHz) çevirir.
        buffer = await new OfflineAudioContext(2, 1, MODEL_RATE).decodeAudioData(await res.arrayBuffer());
    } catch (err) {
        throw Object.assign(err, { code: "DECODE_FAILED" });
    }
    const channels = [buffer.getChannelData(0)];
    if (buffer.numberOfChannels > 1) channels.push(buffer.getChannelData(1));
    const out = channels.map(c => sliceSamples(c, MODEL_RATE, region));
    if (out[0].length / MODEL_RATE > MAX_SECONDS) throw Object.assign(new Error("too long"), { code: "TOO_LONG" });
    return out;
}

/**
 * Kaynak oynatıcıda kırpılmış bir bölge varsa kırpılan kısmın mı tüm şarkının mı ayrılacağını sorar.
 * Bölge yoksa null (tamamı), iptalde undefined döner. Son seçim hatırlanır.
 */
function askScope(project) {
    const region = regionOf(project);
    if (!region) return Promise.resolve(null);
    const wholeTooLong = project.durationSec != null && project.durationSec > MAX_SECONDS;
    const choices = [
        { id: "crop", region, label: t("stems.scope.crop"), note: regionText(region) },
        { id: "all", region: null, label: t("stems.scope.all"), disabled: wholeTooLong,
          note: wholeTooLong ? t("error.TOO_LONG") : project.durationSec != null ? `0:00 – ${formatDuration(project.durationSec)}` : "" }
    ];
    const saved = localStorage.getItem("stems.scope");
    const pick = choices.find(c => c.id === saved && !c.disabled) || choices[0];
    const dlg = $("#stems-scope-dialog");
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="stems-scope-title" class="dialog-title">${escapeHtml(t("stems.scope.title"))}</h2>
            <fieldset class="field scope-choices">
                ${choices.map(c => `
                    <label class="choice scope-choice${c === pick ? " is-checked" : ""}${c.disabled ? " is-disabled" : ""}">
                        <input type="radio" name="scope" value="${c.id}"${c === pick ? " checked" : ""}${c.disabled ? " disabled" : ""}>
                        <span class="choice-title">${escapeHtml(c.label)}</span>
                        <span class="choice-body">${escapeHtml(c.note)}</span>
                    </label>`).join("")}
            </fieldset>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${ICONS.split}<span>${escapeHtml(t("stems.start"))}</span></button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "stems-scope-title");
    const form = dlg.querySelector("form");
    form.addEventListener("change", () => {
        for (const l of form.querySelectorAll(".scope-choice")) l.classList.toggle("is-checked", l.querySelector("input").checked);
    });
    dlg.returnValue = "";
    dlg.showModal();
    dlg.querySelector('button[value="ok"]').focus();
    return new Promise(resolve => dlg.addEventListener("close", () => {
        if (dlg.returnValue !== "ok") return resolve(undefined);
        const id = form.querySelector('input[name="scope"]:checked')?.value || "crop";
        localStorage.setItem("stems.scope", id);
        resolve(choices.find(c => c.id === id)?.region ?? null);
    }, { once: true }));
}

async function requestStart(project) {
    if (job) return;
    const region = await askScope(project);
    if (region === undefined || job) return;
    return start(host.getProject(project.id) || project, region);
}

/** region: işlenecek şarkı bölgesi (null = tamamı). */
async function start(project, region) {
    if (job) return;
    const s = host.settings();
    const modelId = s.stemModel;
    const mode = modelId === "spleeter-2" ? "2" : s.stemMode === "custom" ? { type: "custom", stems: s.customStems } : s.stemMode;
    const options = { modelId, mode, device: s.device, region };
    lastError = null;
    mixer.unmount();
    job = { projectId: project.id, jobId: null, phase: "decode", fraction: 0, device: null, startedAt: Date.now(), options, cancelled: false };
    render(project);
    host.rerenderLibrary();
    try {
        const channels = await decodeForModel(project, region);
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
            toast(project.name, { title: t(`error.${lastError.code}`), error: true, go: { projectId: project.id, section: "stems" }, goLabel: t("toast.go.details") });
        } else toast(project.name, { title: t("toast.stems.cancelled"), kind: "info" });
        rerender(project.id);
        host.rerenderLibrary();
    }
}

async function cancel() {
    if (!job) return;
    job.cancelled = true;
    if (job.jobId) await api.stems.cancel(job.jobId);
}

/* ---------------- Olaylar ---------------- */

export function handleClick(e) {
    const btn = e.target.closest("[data-stem-action]");
    const project = currentProject();
    if (!btn || !project) return false;
    const action = btn.dataset.stemAction;
    if (action === "start") requestStart(project);
    else if (action === "cancel") cancel();
    else if (action === "redo") { formOpenFor = project.id; render(project); }
    else if (action === "close-form") { formOpenFor = null; lastError = null; render(project); }
    else if (action === "retry" || action === "drop-missing" || action === "forget") {
        btn.disabled = true;
        recover(project, action).catch(err => { console.error(err); toast(t("stems.missing.failed"), { error: true }); })
            .finally(() => { btn.disabled = false; });
    }
    else if (action === "reveal-project") api.library.reveal(project.id);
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
