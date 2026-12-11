// Dışa aktarma diyaloğu: stem seçimi, biçim, ayrı dosyalar ya da tek miks, normalize.
// Ses arayüzde çözülür ve miksi canlı mikserle aynı formüllerle hesaplanır; kodlama ayrı süreçte yapılır.
import { t, formatBytes } from "./i18n.js";
import { $, escapeHtml, ICONS, toast } from "./ui.js";
import { stemLabel } from "./stems.js";
import { mixInto, normalize, peak } from "./mixMath.js";
import { dbToGain, isAudible } from "./mixer.js";
import { regionText } from "./region.js";

const api = window.studio;
const FORMATS = ["wav24", "wav32f", "wav16", "flac24", "mp3"];

let state = null;   // { project, mix, form: {...}, phase, jobId, cancelled, results, error }
let listening = false;

const dialog = () => $("#export-dialog");

/** opts: { keys: yalnızca bu stem'ler (sağ tık menüsünden), region: stem kırpma bölgesiyle başla } */
export function open(project, mix, opts = {}) {
    if (!listening) { api.exporter.onEvent(onEvent); listening = true; }
    if (state?.phase === "working") { dialog().showModal(); return; }
    const saved = JSON.parse(localStorage.getItem("export.form") || "{}");
    const audible = project.stems.order.filter(k => isAudible(mix, k));
    state = {
        project, mix,
        form: {
            mode: opts.keys?.length ? "files" : saved.mode === "mix" ? "mix" : "files",
            format: FORMATS.includes(saved.format) ? saved.format : "wav24",
            applyMix: saved.applyMix === true,
            normalize: saved.normalize === true,
            keys: opts.keys?.length ? opts.keys.filter(k => project.stems.order.includes(k))
                : saved.mode === "mix" && audible.length ? audible : [...project.stems.order],
            cropOnly: Boolean(opts.region && project.stems.crop)
        },
        phase: "form", jobId: null, cancelled: false, results: null, error: null, fraction: 0
    };
    render();
    dialog().showModal();
}

function persistForm() {
    const { mode, format, applyMix, normalize: norm } = state.form;
    localStorage.setItem("export.form", JSON.stringify({ mode, format, applyMix, normalize: norm }));
}

/* ---------------- Görünüm ---------------- */

function render() {
    const d = dialog();
    const f = state.form;
    const p = state.project;
    if (state.phase === "form") {
        const chips = p.stems.order.map(k => `
            <label class="pick" data-stem="${k}"><input type="checkbox" name="export-stem" value="${k}"${f.keys.includes(k) ? " checked" : ""}>
                <span class="stem-chip"><i></i>${escapeHtml(stemLabel(k))}</span></label>`).join("");
        const formats = FORMATS.map(x => `<option value="${x}"${x === f.format ? " selected" : ""}>${escapeHtml(t(`format.${x}`))}</option>`).join("");
        d.innerHTML = `
            <form method="dialog" class="export-form">
                <h2 class="dialog-title" id="export-title">${escapeHtml(t("export.title"))}</h2>
                <fieldset class="field">
                    <legend>${escapeHtml(t("export.what"))}</legend>
                    <label class="radio"><input type="radio" name="export-mode" value="files"${f.mode === "files" ? " checked" : ""}><span>${escapeHtml(t("export.files"))}</span></label>
                    <label class="radio"><input type="radio" name="export-mode" value="mix"${f.mode === "mix" ? " checked" : ""}><span>${escapeHtml(t("export.mix"))}</span></label>
                </fieldset>
                <fieldset class="field">
                    <legend>${escapeHtml(t("export.stems"))}</legend>
                    <div class="custom-picks">${chips}</div>
                </fieldset>
                <label class="field select-field">
                    <span class="field-label">${escapeHtml(t("export.format"))}</span>
                    <select name="export-format">${formats}</select>
                </label>
                ${p.stems.crop ? `<fieldset class="field">
                    <legend>${escapeHtml(t("export.range"))}</legend>
                    <label class="radio"><input type="radio" name="export-range" value="all"${f.cropOnly ? "" : " checked"}><span>${escapeHtml(t("export.range.all"))}</span></label>
                    <label class="radio"><input type="radio" name="export-range" value="crop"${f.cropOnly ? " checked" : ""}><span>${escapeHtml(t("export.range.crop", { range: regionText(p.stems.crop) }))}</span></label>
                </fieldset>` : ""}
                <div class="field">
                    ${f.mode === "files" ? `<label class="check"><input type="checkbox" name="export-apply"${f.applyMix ? " checked" : ""}><span>${escapeHtml(t("export.applyMix"))}</span></label>` : `<p class="dialog-note">${escapeHtml(t("export.mixNote"))}</p>`}
                    <label class="check"><input type="checkbox" name="export-normalize"${f.normalize ? " checked" : ""}><span>${escapeHtml(t("export.normalize"))}</span></label>
                </div>
                <p class="dialog-note">${escapeHtml(t("export.estimate", { size: formatBytes(estimateBytes()) }))}</p>
                <div class="dialog-actions">
                    <button class="btn" value="cancel">${escapeHtml(t("common.cancel"))}</button>
                    <button class="btn btn-primary" type="button" data-export="go"${f.keys.length ? "" : " disabled"}>${ICONS.download}<span>${escapeHtml(t(f.mode === "mix" ? "export.goMix" : "export.goFiles"))}</span></button>
                </div>
            </form>`;
    } else if (state.phase === "working") {
        const pct = Math.round(state.fraction * 100);
        d.innerHTML = `
            <div class="export-form">
                <h2 class="dialog-title" id="export-title">${escapeHtml(t("export.working"))}</h2>
                <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="progress-fill"></div></div>
                <p class="dialog-note" aria-live="polite">${escapeHtml(state.stage)}</p>
                <div class="dialog-actions"><button class="btn" type="button" data-export="cancel">${escapeHtml(t("common.cancel"))}</button></div>
            </div>`;
        d.querySelector(".progress-fill").style.width = `${pct}%`;
    } else {
        const ok = state.phase === "done";
        const clipped = (state.results || []).some(r => r.clipped);
        const files = (state.results || []).map(r => `<li title="${escapeHtml(r.file)}">${escapeHtml(r.file.split(/[\\/]/).pop())}</li>`).join("");
        d.innerHTML = `
            <div class="export-form">
                <h2 class="dialog-title" id="export-title">${escapeHtml(t(ok ? "export.done" : "export.failed"))}</h2>
                ${ok ? `<ul class="file-list">${files}</ul>` : `<div class="alert" role="alert">${escapeHtml(t(`error.${state.error}`) !== `error.${state.error}` ? t(`error.${state.error}`) : t("error.EXPORT_FAILED"))}</div>`}
                ${ok && clipped ? `<div class="alert" role="alert">${escapeHtml(t("export.clipped"))}</div>` : ""}
                <div class="dialog-actions">
                    ${ok ? `<button class="btn" type="button" data-export="reveal">${ICONS.folder}<span>${escapeHtml(t("project.reveal"))}</span></button>` : ""}
                    <button class="btn btn-primary" type="button" data-export="close">${escapeHtml(t("common.close"))}</button>
                </div>
            </div>`;
    }
}

/** Kabaca çıktı boyutu: 44,1 kHz stereo. */
function estimateBytes() {
    const f = state.form, st = state.project.stems;
    const seconds = f.cropOnly && st.crop ? st.crop.end - st.crop.start : st.parts[st.order[0]].length / st.sampleRate;
    const perSecond = { wav24: 44100 * 2 * 3, wav32f: 44100 * 2 * 4, wav16: 44100 * 2 * 2, flac24: 44100 * 2 * 3 * 0.6, mp3: 40000 }[f.format];
    const files = f.mode === "mix" ? Math.min(1, f.keys.length) : f.keys.length;
    return seconds * perSecond * files;
}

/* ---------------- Çalıştırma ---------------- */

/** Stem kırpma bölgesi seçiliyse kanalları o aralığa indirir. */
function cropChannels(channels, project) {
    const c = state.form.cropOnly ? project.stems.crop : null;
    if (!c) return channels;
    const rate = project.stems.sampleRate;
    const a = Math.max(0, Math.floor(c.start * rate)), b = Math.min(channels[0].length, Math.ceil(c.end * rate));
    return channels.map(ch => ch.slice(a, Math.max(a, b)));
}

async function decodeStem(project, key) {
    const st = project.stems;
    const res = await fetch(`media://lib/${project.id}/${st.dir}/${encodeURIComponent(st.parts[key].file)}`);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: "DECODE_FAILED" });
    const buf = await new OfflineAudioContext(2, 1, st.sampleRate).decodeAudioData(await res.arrayBuffer());
    const scale = st.parts[key].scale || 1;
    const channels = [];
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
        const d = buf.getChannelData(c);
        if (scale !== 1) for (let i = 0; i < d.length; i++) d[i] *= scale;
        channels.push(d);
    }
    return channels;
}

function setStage(text, fraction) {
    state.stage = text;
    state.fraction = fraction;
    if (state.phase !== "working") return;
    const d = dialog();
    const fill = d.querySelector(".progress-fill");
    if (!fill) return render();
    // Odağı (İptal düğmesi) korumak için yalnızca değişen parçaları güncelle.
    const pct = Math.round(fraction * 100);
    fill.style.width = `${pct}%`;
    d.querySelector(".progress").setAttribute("aria-valuenow", String(pct));
    d.querySelector(".dialog-note").textContent = text;
}

async function go() {
    const f = state.form;
    const p = state.project;
    persistForm();
    const target = await api.exporter.pick({ projectId: p.id, mode: f.mode, suggestedName: p.name, format: f.format });
    if (!target) return;
    state.phase = "working";
    state.cancelled = false;
    setStage(t("export.decoding"), 0);
    try {
        const st = p.stems;
        const items = [];
        const keys = st.order.filter(k => f.keys.includes(k));
        if (f.mode === "mix") {
            let out = null;
            for (const [i, key] of keys.entries()) {
                setStage(t("export.decodingStem", { stem: stemLabel(key) }), (0.4 * i) / keys.length);
                const ch = cropChannels(await decodeStem(p, key), p);
                out ??= [new Float32Array(ch[0].length), new Float32Array(ch[0].length)];
                if (state.cancelled) return finishCancelled();
                const s = state.mix[key];
                mixInto(out, ch, dbToGain(s.gain), s.pan);
            }
            if (f.normalize) normalize(out, -1);
            items.push({ label: t("export.mixLabel"), channels: out });
        } else {
            for (const [i, key] of keys.entries()) {
                setStage(t("export.decodingStem", { stem: stemLabel(key) }), (0.4 * i) / keys.length);
                let ch = cropChannels(await decodeStem(p, key), p);
                if (state.cancelled) return finishCancelled();
                if (f.applyMix) {
                    const s = state.mix[key];
                    const out = [new Float32Array(ch[0].length), new Float32Array(ch[0].length)];
                    mixInto(out, ch, dbToGain(s.gain), s.pan);
                    ch = out;
                }
                if (f.normalize && peak(ch) > 0) normalize(ch, -1);
                items.push({ label: stemLabel(key), channels: ch });
            }
        }
        setStage(t("export.encoding"), 0.4);
        const res = await api.exporter.start({ token: target.token, format: f.format, baseName: p.name, sampleRate: st.sampleRate, items });
        if (res.error) throw Object.assign(new Error(res.message), { code: res.error });
        state.jobId = res.jobId;
        if (state.cancelled) api.exporter.cancel(res.jobId);
    } catch (err) {
        console.error(err);
        state.phase = "error";
        state.error = err.code || "EXPORT_FAILED";
        render();
    }
}

function finishCancelled() {
    state.phase = "form";
    render();
    toast(t("export.cancelled"));
}

function onEvent(e) {
    if (!state || e.jobId !== state.jobId) return;
    if (e.type === "progress") { setStage(t("export.encoding"), 0.4 + 0.6 * e.fraction); return; }
    state.results = e.results || [];
    if (e.type === "done") {
        state.phase = "done";
        const files = state.results.map(r => r.file);
        toast(files.length === 1 ? files[0].split(/[\\/]/).pop() : t("export.toast.body", { n: files.length }), {
            title: t("export.toast.title"), go: () => api.exporter.reveal(files[0]), goLabel: t("project.reveal")
        });
    } else if (e.type === "cancelled") {
        return finishCancelled();
    } else {
        state.phase = "error";
        state.error = e.code;
    }
    render();
    if (!dialog().open) dialog().showModal();
}

/* ---------------- Olaylar ---------------- */

export function init() {
    const d = dialog();
    d.addEventListener("click", e => {
        const action = e.target.closest("[data-export]")?.dataset.export;
        if (!action || !state) return;
        if (action === "go") go();
        else if (action === "cancel") {
            state.cancelled = true;
            if (state.jobId) api.exporter.cancel(state.jobId);
        } else if (action === "reveal") api.exporter.reveal(state.results[0].file);
        else if (action === "close") d.close();
    });
    d.addEventListener("change", e => {
        if (!state || state.phase !== "form") return;
        const f = state.form;
        const el = e.target;
        if (el.name === "export-mode") f.mode = el.value;
        else if (el.name === "export-format") f.format = el.value;
        else if (el.name === "export-apply") f.applyMix = el.checked;
        else if (el.name === "export-normalize") f.normalize = el.checked;
        else if (el.name === "export-range") f.cropOnly = el.value === "crop";
        else if (el.name === "export-stem") f.keys = [...d.querySelectorAll('input[name="export-stem"]:checked')].map(i => i.value);
        render();
    });
    // Çalışırken Esc diyaloğu kapatmasın; iş arka planda sürer, bitince diyalog yeniden açılır.
    d.addEventListener("cancel", e => { if (state?.phase === "working") e.preventDefault(); });
    // "close" olayı eşzamansız gelir; o arada diyalog yeniden açıldıysa yeni durumu silme.
    d.addEventListener("close", () => { if (!d.open && state && state.phase !== "working") state = null; });
}
