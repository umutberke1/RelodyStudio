// Ses → MIDI bölümü: kaynak ve algılama ayarları, dönüştürülecek kısmın seçimi, ilerleme, piyano rulosu
// (araçlar, velocity şeridi, bilgi satırı), önizleme, .mid dışa aktarma. Düzenleyici ayrı bir pencereye
// alınabilir (ikinci monitör); o pencerenin belgesini bu modül doldurur ve yönetir.
import { t, formatDuration, formatClock } from "./i18n.js";
import { $, escapeHtml, ICONS, toast, openMenu, closeMenu } from "./ui.js";
import { stemLabel } from "./stems.js";
import { formatPrecise, parseTime } from "./timecode.js";
import { createPianoRoll, noteName } from "./pianoRoll.js";
import { createPreview, prepareSamples, samplesReady, INSTRUMENT_KEYS, DRUM_KIT_KEYS, INSTRUMENTS } from "./midiPreview.js";
import { isRealistic, setRealistic, onSampleError } from "./soundfont.js";
import { regionOf, processedSeconds, sliceSamples, sliceBuffer, regionText } from "./region.js";
import * as history from "./history.js";
import * as ops from "./midiOps.js";
import * as gen from "./midiGenerate.js";
import { attachChordMenu, insertChord } from "./chordPicker.js";
import { regenerate, contextKey } from "./midiRegen.js";
import * as groups from "./channelGroups.js";
import { channelsHtml, syncGroupChecks, renameGroup, wireChannelDrag } from "./channelList.js";
import { barSeconds, totalBars, retime, DRUM_KIT_FOR, sectionMarkers } from "./songBuilder.js";

const api = window.studio;
const RATE = 22050;
const MAX_SECONDS = 20 * 60;
// Dışa aktarma seçenekleri: [anahtar, electron/midi.js QUANTIZE dizini ya da "auto"].
const QUANTIZE_OPTIONS = [["off", "0"], ["auto", "auto"], ["1", "6"], ["2", "5"], ["4", "4"], ["8", "1"], ["16", "2"], ["32", "3"]];

let host = null;      // { getProject, onProjectUpdated, settings, saveSettings, rerenderLibrary, paintProgress, onPreviewPlay }
let job = null;       // { projectId, jobId, phase, fraction, source, startedAt, cancelled }
let lastError = null; // { projectId, code }
let formOpenFor = null;
let picks = new Map();   // proje id → seçili kaynak anahtarları
let res = null;          // sonuç görünümü: { projectId, createdAt, data, roll, preview, enabled:Set, original, raf, ... }
let timer = 0;
let mainMount = null;    // ana penceredeki bölüm yeri (#midi-mount)
let detached = null;     // ayrılmış pencere: { win, doc, main }

export function init(h) {
    host = h;
    api.midi.onEvent(onEngineEvent);
    watchFullscreen(document);
}

/* ---------------- Tam ekran ---------------- */

let fullscreen = false;
let fullscreenScroll = null;   // { el, top }: çıkınca sayfa aynı yere dönsün

/** Nota panelini (piyano rulosu) ekranı kaplayacak şekilde büyütür ve pencereyi tam ekrana alır (Esc ile çıkılır). */
function setFullscreen(on) {
    const s = section();
    const wrap = s?.querySelector(".roll-wrap");
    if (!wrap) { fullscreen = false; return; }
    const d = s.ownerDocument;
    const scroller = s.parentElement?.closest("#main, #midi-window-main");
    if (on && scroller) fullscreenScroll = { el: scroller, top: scroller.scrollTop };
    const restore = () => {
        const st = fullscreenScroll;
        fullscreenScroll = null;
        if (st && !fullscreen) d.defaultView.requestAnimationFrame(() => { st.el.scrollTop = st.top; });
    };
    fullscreen = on;
    wrap.classList.toggle("is-fullscreen", on);
    d.body.classList.toggle("has-midi-fullscreen", on);
    const btn = s.querySelector('.panel-actions [data-midi-action="fullscreen"]');
    if (btn) btn.outerHTML = fullscreenButton();
    if (on && !d.fullscreenElement) d.documentElement.requestFullscreen?.().catch(() => { /* pencere içinde büyütülmüş kalır */ });
    else if (!on && d.fullscreenElement) d.exitFullscreen().then(restore, restore);
    else if (!on) restore();
    s.querySelector("canvas.roll")?.focus({ preventScroll: true });
}

/** Esc ya da pencere düğmesiyle tam ekrandan çıkılınca düzenleyici de küçülür. */
function watchFullscreen(d) {
    d.addEventListener("fullscreenchange", () => {
        if (fullscreen && !d.fullscreenElement && section()?.ownerDocument === d) setFullscreen(false);
    });
}

/** F: tam ekranı aç/kapat. Esc: tarayıcı tam ekranı açılamadıysa pencere içi büyütmeden çık. */
function onSectionKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.target.isContentEditable) return;
    if (e.key === "f" || e.key === "F") {
        if (!res) return;
        e.preventDefault();
        setFullscreen(!fullscreen);
    } else if (e.key === "Escape" && fullscreen && !e.currentTarget.ownerDocument.fullscreenElement) setFullscreen(false);
}

const fullscreenButton = () => {
    const label = t(fullscreen ? "midi.fullscreen.exit" : "midi.fullscreen");
    return `<button class="btn btn-ghost btn-icon" type="button" data-midi-action="fullscreen" aria-pressed="${fullscreen}" title="${escapeHtml(label)} (F)" aria-label="${escapeHtml(label)}">${fullscreen ? ICONS.collapse : ICONS.expand}</button>`;
};

export const jobFor = projectId => (job && job.projectId === projectId ? job : null);
export const isBusy = () => Boolean(job);
/**
 * Sağ tık menüsünden hızlı başlatma: kaydedilmiş kaynak seçimi ve ayarlarla dönüştürür.
 * scope: "song" (kaynakta kırpılan kısım) | "all" doğrudan başlatır; verilmezse kırpma varsa sorulur.
 */
export const startFor = (project, scope) => {
    formOpenFor = null;
    const choice = scope && scopeChoices(project, pickedSources(project)).find(c => c.id === scope);
    // Kırpılan kısım stem'lerin dışındaysa pencere açılır; nedeni orada yazar.
    return choice && !choice.disabled ? start(project, choice.region) : requestStart(project);
};

const section = () => $("#midi-section") || detached?.doc.getElementById("midi-section") || null;
/** Diyalogların ve menülerin açılacağı belge: düzenleyici ayrıysa o pencere. */
const doc = () => (detached && !detached.win.closed ? detached.doc : document);
const currentProject = () => {
    const id = section()?.dataset.projectId;
    return id ? host.getProject(id) : null;
};

export const sourceLabel = key => (key === "mix" ? t("midi.source.mix") : stemLabel(key));

/** İz adı: içe aktarılan izlerde dosyadaki ad, dönüştürülenlerde kaynak adı. */
const trackLabel = tr => (/^t\d+$/.test(tr.key) ? tr.name || t("midi.import.track", { n: tr.key.slice(1) })
    : isGenerated(tr.key) ? tr.name || t("midi.gen.track", { n: tr.key.slice(1) }) : sourceLabel(tr.key));
const isGenerated = key => /^g\d+$/.test(key);
/** MIDI Stüdyo çalışması: kaynak sesi yok; ses → MIDI ve orijinal ses denetimleri gösterilmez. */
const isComposition = project => project?.kind === "composition";

/** MIDI Stüdyo'da iz rengi parçanın rengidir (davul/bas/akor/melodi); düzenleme alanıyla aynı kalır. */
const PART_STEM = { drums: "drums", bass: "bass", chords: "other", melody: "vocals" };
function colorStem(key) {
    const parts = currentProject()?.arrangement?.parts;
    const part = parts && Object.keys(parts).find(p => parts[p]?.track === key);
    // Ek kanallar (p5…p20) rolünün rengini taşır.
    return PART_STEM[parts?.[part]?.role || part] || key;
}

function trackColor(key) {
    const probe = document.createElement("span");
    probe.dataset.stem = key === "mix" ? "mix" : colorStem(key);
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
    // Stem varsa tüm stem'ler (davul ayrı bir vuruş algılayıcıyla davul notalarına çevrilir), yoksa tam şarkı.
    const stems = presentStems(project);
    return stems.length ? stems : ["mix"];
}

/* ---------------- Bağlama ---------------- */

export function mount(container, project) {
    mainMount = container;
    const target = detached ? detached.main : container;
    if (detached) {
        container.innerHTML = placeholderView(project);
        detached.doc.title = `${project.name} · MIDI — Relody Studio`;
        const title = detached.doc.getElementById("midi-window-title");
        if (title) title.textContent = `${project.name} · MIDI`;
    }
    const same = res && res.projectId === project.id && res.createdAt === project.midi?.createdAt
        && section()?.dataset.view === "result" && formOpenFor !== project.id;
    if (same && target.contains(section())) return;   // çalan önizleme kesilmesin
    unmount();
    target.innerHTML = `<section id="midi-section" class="panel" tabindex="-1" data-project-id="${project.id}" aria-labelledby="midi-heading"></section>`;
    section().addEventListener("keydown", onSectionKey);
    render(project);
}

/** Düzenleyici ayrıyken ana penceredeki yer tutucu. */
function placeholderView(project) {
    return `
        <section id="midi-placeholder" class="panel midi-placeholder" data-project-id="${project.id}" aria-labelledby="midi-ph-heading">
            <div class="panel-head">
                <div>
                    <h2 id="midi-ph-heading" class="panel-title">${escapeHtml(t("midi.window.placeholder"))}</h2>
                    <p class="panel-sub">${escapeHtml(t("midi.window.placeholderBody"))}</p>
                </div>
                <div class="panel-actions">
                    <button class="btn" type="button" data-midi-action="focus-window">${ICONS.detach}<span>${escapeHtml(t("midi.window.focus"))}</span></button>
                    <button class="btn btn-primary" type="button" data-midi-action="attach">${ICONS.attach}<span>${escapeHtml(t("midi.window.attach"))}</span></button>
                </div>
            </div>
        </section>`;
}

export const isDetached = () => Boolean(detached);
export function focusWindow() { detached?.win.focus(); }

/* ---------------- Ayrı pencere ---------------- */

/** Düzenleyiciyi ayrı bir pencereye taşır (başka monitöre sürüklenebilir). */
async function detach() {
    if (detached) { focusWindow(); return; }
    const project = currentProject();
    const win = window.open("midi-window.html", "relody-midi");
    if (!win) { toast(t("midi.window.failed"), { error: true }); return; }
    // Pencere önce about:blank açar; asıl belge yüklenene kadar bekle.
    const ready = await new Promise(resolve => {
        const started = Date.now();
        const check = () => {
            let ok = false;
            try { ok = win.document.readyState === "complete" && Boolean(win.document.getElementById("midi-window-main")); } catch { /* geçişte erişilemez */ }
            if (ok) resolve(true);
            else if (win.closed || Date.now() - started > 8000) resolve(false);
            else setTimeout(check, 30);
        };
        check();
    });
    if (!ready) { try { win.close(); } catch { /* zaten kapalı */ } toast(t("midi.window.failed"), { error: true }); return; }
    const d = win.document;
    const main = d.getElementById("midi-window-main");
    detached = { win, doc: d, main };
    d.documentElement.lang = document.documentElement.lang;
    main.addEventListener("click", e => { handleClick(e); });
    main.addEventListener("change", e => { handleChange(e).catch(err => console.error(err)); });
    main.addEventListener("input", e => handleInput(e));
    watchFullscreen(d);
    d.addEventListener("keydown", e => {
        if (e.defaultPrevented || d.querySelector("dialog[open]")) return;
        host.onKey?.(e, true);
    });
    // Pencere kapatılınca düzenleyici ana pencereye döner.
    win.addEventListener("pagehide", () => { if (detached?.win === win) reattach(false); });
    window.addEventListener("beforeunload", () => { try { win.close(); } catch { /* kapalı */ } }, { once: true });
    const p = project || (mainMount && host.getProject(mainMount.querySelector("[data-project-id]")?.dataset.projectId));
    unmount();
    if (p && mainMount) mount(mainMount, p);
    win.focus();
}

/** Ayrı pencereyi kapatır ve düzenleyiciyi ana pencereye geri getirir. */
function reattach(closeWindow = true) {
    if (!detached) return;
    const { win } = detached;
    const id = section()?.dataset.projectId || mainMount?.querySelector("[data-project-id]")?.dataset.projectId;
    unmount();
    detached = null;
    if (closeWindow) { try { win.close(); } catch { /* kapalı */ } }
    const p = id && host.getProject(id);
    if (p && mainMount?.isConnected) mount(mainMount, p);
    else if (mainMount?.isConnected) mainMount.innerHTML = "";
}

export function refresh(project) {
    const el = section();
    if (el?.dataset.projectId === project.id && el.dataset.view === "form") el.innerHTML = formView(project);
}

/** Mikserin sağ tık menüsünden: yalnızca bu stem'i seçip dönüştürmeyi başlatır (kapsam sorulur). */
export function startWith(project, keys) {
    picks.set(project.id, keys);
    formOpenFor = project.midi ? project.id : null;
    rerender(project.id);
    return requestStart(project);
}

let announced = null;   // "hazır" bildirimi çalışma başına bir kez (yeniden çizimde tekrarlanmaz)

export function unmount() {
    announced = null;
    closeSampleToast();
    if (fullscreen) setFullscreen(false);
    closeResult();
    clearInterval(timer);
    timer = 0;
    if (detached?.main) detached.main.innerHTML = "";
}

function render(project) {
    const el = section();
    if (!el || el.dataset.projectId !== project.id) return;
    const running = jobFor(project.id);
    const idle = !running && project.midi && formOpenFor !== project.id;
    const lost = idle && project.midi.available === false;   // notes.json elle silinmiş/taşınmış
    const showResult = idle && !lost;
    // Sonuç görünümü yeniden kurulurken (ör. iz eklenip silinince) eskisi kapatılır: yoksa eski önizleme
    // arkada çalmaya devam eder. İmleç aynı şarkıda kaldığı yerde kalır.
    const keep = showResult && res?.projectId === project.id ? res.position : 0;
    if (el.dataset.view === "result") closeResult();
    el.dataset.view = showResult ? "result" : lost ? "missing" : running ? "progress" : "form";
    if (showResult) mountResult(el, project).then(() => { if (keep && res?.el === el) res.seek(keep); });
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
        !isComposition(project) && step(t("midi.missing.step.redo"), btn("redo", "midi.redo", !backup)),
        !isComposition(project) && step(t("midi.missing.step.forget"), btn("forget", "midi.missing.forget"))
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

/* ---------------- İçe aktarma ---------------- */

async function importMidi(project) {
    if (project.midi) {
        const ok = await host.confirm({ title: t("midi.import.replaceTitle"), body: t("midi.import.replaceBody"), ok: t("midi.import.replaceOk") });
        if (!ok) return;
    }
    if (res?.projectId === project.id) await flushSave(res);   // bekleyen düzenleme yeni notaların üstüne yazmasın
    const r = await api.midi.importFile(project.id);
    if (!r) return;
    if (r.error) {
        const key = `midi.error.${r.error}`;
        toast(t(key) === key ? t("midi.error.MIDI_IMPORT_FAILED") : t(key), { error: true });
        return;
    }
    history.forget(project.id);   // eski geri alma adımları yeni izlere uygulanmasın
    lastError = null;
    formOpenFor = null;
    const n = r.project.midi.tracks.reduce((s, tr) => s + tr.count, 0);
    toast(r.project.name, { title: t("toast.midi.imported", { n }), kind: "info" });
    if (r.skipped) toast(t("midi.import.skipped", { n: r.skipped }), { kind: "info" });
    host.onProjectUpdated(r.project);
    rerender(project.id);
    host.rerenderLibrary();
}

/* ---------------- MIDI oluştur ---------------- */

const genPrefs = () => {
    try { return JSON.parse(localStorage.getItem("midi.gen") || "{}") || {}; } catch { return {}; }
};
const keyLabel = (k, mode) => `${gen.KEY_NAMES[k]} ${t(`midi.gen.${mode}`)}`;

/** Ne (melodi/akor), hangi tarz, hangi enstrüman, ton ve kaç ölçü oluşturulacağını sorar; notaları yeni iz olarak ekler. */
function openGenerate(project) {
    if (jobFor(project.id)) return;
    const dlg = doc().getElementById("midi-generate-dialog");
    if (!dlg) return;
    const saved = genPrefs();
    const style = gen.STYLE_KEYS.includes(saved.style) ? saved.style : "pop";
    const kind = ["melody", "chords"].includes(saved.kind) ? saved.kind : "band";
    const bars = gen.BAR_OPTIONS.includes(saved.bars) ? saved.bars : gen.DEFAULT_BARS;
    const key = Number.isInteger(saved.key) && saved.key >= 0 && saved.key < 12 ? saved.key : 0;
    const texture = saved.texture === "poly" ? "poly" : "mono";
    const expression = saved.expression === true;
    const stereo = saved.stereo !== false;
    const creativity = Number.isFinite(saved.creativity) ? Math.min(100, Math.max(0, saved.creativity)) : 60;
    const creativityText = v => `%${v} · ${t(Number(v) < 35 ? "studio.creativity.safe" : Number(v) < 70 ? "studio.creativity.balanced" : "studio.creativity.bold")}`;
    let chart = Array.isArray(saved.chords) && saved.chords.length && saved.chords.every(x => typeof x === "string" && gen.parseBar(x)) ? saved.chords : null;
    const parts = PARTS.filter(p => (Array.isArray(saved.parts) ? saved.parts.includes(p) : true));
    const melodic = kind !== "chords";
    /** "İnce ayar kullan" altındaki açıklama: seçili tarz ve enstrümana göre ne ekleneceği. */
    const exprHint = (st, inst) => gen.expressionTraits(st, inst).features.map(f => t(`midi.gen.expr.${f}`)).join(" · ");
    const kinds = ["band", "melody", "chords"].map(k => `
        <label class="choice scope-choice${k === kind ? " is-checked" : ""}">
            <input type="radio" name="kind" value="${k}"${k === kind ? " checked" : ""}>
            <span class="choice-title">${escapeHtml(t(`midi.gen.kind.${k}`))}</span>
            <span class="choice-body">${escapeHtml(t(`midi.gen.kind.${k}Hint`))}</span>
        </label>`).join("");
    const keyOptions = () => gen.KEY_NAMES.map((n, k) => `<option value="${k}"${k === key ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
    const modeOptions = (style, mode) => gen.modeGroups(style, mode).map(([g, list]) => `<optgroup label="${escapeHtml(t(`midi.gen.modeGroup.${g}`))}">${list.map(m =>
        `<option value="${m}"${m === mode ? " selected" : ""}>${escapeHtml(t(`midi.gen.${m}`))}</option>`).join("")}</optgroup>`).join("");
    const instOptions = (st, chosen) => gen.STYLES[st].instruments.map(k =>
        `<option value="${k}"${k === chosen ? " selected" : ""}>${escapeHtml(t(`midi.instrument.${k}`))}</option>`).join("");
    const comp = st => gen.STYLES[st].instruments.filter(k => INSTRUMENTS[k]?.family !== "bass");
    const compOptions = (st, chosen) => comp(st).map(k =>
        `<option value="${k}"${k === chosen ? " selected" : ""}>${escapeHtml(t(`midi.instrument.${k}`))}</option>`).join("");
    const chosenComp = comp(style).includes(saved.comp) ? saved.comp : comp(style)[1] ?? comp(style)[0];
    const chosenInst = gen.STYLES[style].instruments.includes(saved.instrument) ? saved.instrument : gen.STYLES[style].instruments[0];
    const mode = saved.style === style && gen.MODE_KEYS.includes(saved.mode) ? saved.mode : gen.STYLES[style].mode;
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-generate-title" class="dialog-title">${escapeHtml(t("midi.gen.title"))}</h2>
            <p class="dialog-note">${escapeHtml(t(project.midi ? "midi.gen.bodyAdd" : "midi.gen.bodyNew"))}</p>
            <fieldset class="field scope-choices gen-kinds">
                <legend class="field-label">${escapeHtml(t("midi.gen.kind"))}</legend>
                ${kinds}
            </fieldset>
            <div class="gen-grid">
                <label class="select-field">
                    <span class="field-label">${escapeHtml(t("midi.gen.style"))}</span>
                    <select name="style">${gen.STYLE_FAMILIES.map(f => `<optgroup label="${escapeHtml(t(`studio.family.${f}`))}">${gen.STYLE_KEYS.filter(k => gen.STYLES[k].family === f).map(k =>
                        `<option value="${k}"${k === style ? " selected" : ""}>${escapeHtml(t(`midi.gen.style.${k}`))}</option>`).join("")}</optgroup>`).join("")}</select>
                </label>
                <label class="select-field">
                    <span class="field-label">${escapeHtml(t("midi.instrument"))}</span>
                    <select name="instrument">${instOptions(style, chosenInst)}</select>
                </label>
                <label class="select-field" data-gen="texture"${melodic ? "" : " hidden"}>
                    <span class="field-label">${escapeHtml(t("midi.gen.texture"))}</span>
                    <select name="texture">${["mono", "poly"].map(k => `<option value="${k}"${k === texture ? " selected" : ""}>${escapeHtml(t(`midi.gen.texture.${k}`))}</option>`).join("")}</select>
                </label>
                <label class="select-field">
                    <span class="field-label">${escapeHtml(t("midi.gen.key"))}</span>
                    <select name="key">${keyOptions()}</select>
                </label>
                <label class="select-field">
                    <span class="field-label">${escapeHtml(t("midi.gen.mode"))}</span>
                    <select name="mode">${modeOptions(style, mode)}</select>
                </label>
                <div class="select-field gen-bars-field">
                    <span class="field-label">${escapeHtml(t("midi.gen.bars"))}</span>
                    <div class="gen-bars">
                        <select name="bars" aria-label="${escapeHtml(t("midi.gen.bars"))}">${gen.BAR_OPTIONS.map(n => `<option value="${n}"${n === bars ? " selected" : ""}>${escapeHtml(t("midi.gen.barsN", { n }))}</option>`).join("")}</select>
                        <button class="btn" type="button" data-gen="chart">${escapeHtml(t("midi.gen.chart"))}</button>
                    </div>
                </div>
            </div>
            <p class="field-hint gen-chart-summary" data-gen="chart-summary" hidden></p>
            <fieldset class="field gen-band" data-gen="band"${kind === "band" ? "" : " hidden"}>
                <legend class="field-label">${escapeHtml(t("midi.gen.parts"))}</legend>
                <div class="gen-parts">${[...PARTS].reverse().map(p => `
                    <label class="check"><input type="checkbox" name="part" value="${p}"${parts.includes(p) ? " checked" : ""}><span>${escapeHtml(t(`midi.gen.part.${p}`))}</span></label>`).join("")}
                </div>
                <label class="select-field">
                    <span class="field-label">${escapeHtml(t("midi.gen.comp"))}</span>
                    <select name="comp">${compOptions(style, chosenComp)}</select>
                </label>
            </fieldset>
            <label class="check gen-expr" data-gen="expression"${melodic ? "" : " hidden"}>
                <input type="checkbox" name="expression"${expression ? " checked" : ""}>
                <span>${escapeHtml(t("midi.gen.expr"))}<span class="field-hint" data-gen="expr-hint">${escapeHtml(exprHint(style, chosenInst))}</span></span>
            </label>
            <label class="select-field gen-stereo">
                <span class="field-label">${escapeHtml(t("studio.stereo"))}</span>
                <select name="stereo">${["stereo", "mono"].map(k => `<option value="${k}"${(k === "stereo") === stereo ? " selected" : ""}>${escapeHtml(t(`studio.stereo.${k}`))}</option>`).join("")}</select>
                <span class="field-hint">${escapeHtml(t("studio.stereoHint"))}</span>
            </label>
            <label class="select-field gen-creativity">
                <span class="field-label">${escapeHtml(t("studio.creativity"))} <output data-gen="creativity-out">${creativityText(creativity)}</output></span>
                <input type="range" name="creativity" min="0" max="100" step="5" value="${creativity}">
                <span class="field-hint">${escapeHtml(t("midi.gen.creativityHint"))}</span>
            </label>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${ICONS.midi}<span>${escapeHtml(t("midi.gen.ok"))}</span></button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "midi-generate-title");
    const form = dlg.querySelector("form");
    const barCount = () => Number(form.elements.bars.value);
    /** Ölçü sayısı değişirse şema döngüyle uzatılır ya da kısaltılır. */
    const fitChart = list => Array.from({ length: barCount() }, (_, i) => list[i % list.length]);
    const showChart = () => {
        const el = form.querySelector('[data-gen="chart-summary"]');
        el.hidden = !chart;
        el.textContent = chart ? `| ${chart.map(x => x || "%").join(" | ")} |` : "";
    };
    if (chart) chart = fitChart(chart);
    showChart();
    const home = () => ({ key: Number(form.elements.key.value), mode: form.elements.mode.value });
    const auto = () => gen.autoChart({ ...home(), style: form.elements.style.value, bars: barCount(), creativity: Number(form.elements.creativity.value) });
    form.addEventListener("input", e => {
        if (e.target.name === "creativity") form.querySelector('[data-gen="creativity-out"]').textContent = creativityText(e.target.value);
    });
    form.querySelector('[data-gen="chart"]').addEventListener("click", () => {
        const { key, mode } = home(), tonic = gen.KEY_NAMES[key] + (gen.isMinorMode(mode) ? "m" : "");
        openChordSheet({ owner: dlg.ownerDocument, bars: barCount(), key, mode, tonic, chart, auto, apply: next => { chart = next; showChart(); } });
    });
    form.addEventListener("change", e => {
        if (e.target.name === "bars" && chart) { chart = fitChart(chart); showChart(); }
        for (const l of form.querySelectorAll(".scope-choice")) l.classList.toggle("is-checked", l.querySelector("input").checked);
        // Doku ve ifade yalnızca ezgide, grup parçaları yalnızca grupta anlamlı.
        if (e.target.name === "kind") {
            for (const sel of ['[data-gen="texture"]', '[data-gen="expression"]']) form.querySelector(sel).hidden = e.target.value === "chords";
            form.querySelector('[data-gen="band"]').hidden = e.target.value !== "band";
        }
        if (e.target.name === "style") {
            // Tarz değişince enstrüman listeleri o tarza göre yenilenir; ton, tarzın doğal moduna (majör/minör) geçer.
            const st = e.target.value, inst = form.elements.instrument.value, chosen = form.elements.comp.value;
            form.elements.instrument.innerHTML = instOptions(st, gen.STYLES[st].instruments.includes(inst) ? inst : gen.STYLES[st].instruments[0]);
            form.elements.comp.innerHTML = compOptions(st, comp(st).includes(chosen) ? chosen : comp(st)[1] ?? comp(st)[0]);
            form.elements.mode.innerHTML = modeOptions(st, gen.STYLES[st].mode);
        }
        form.querySelector('[data-gen="expr-hint"]').textContent = exprHint(form.elements.style.value, form.elements.instrument.value);
    });
    dlg.returnValue = "";
    dlg.showModal();
    dlg.querySelector('button[value="ok"]').focus();
    dlg.addEventListener("close", () => {
        if (dlg.returnValue !== "ok") return;
        const kind = form.querySelector('input[name="kind"]:checked')?.value ?? "band";
        const picked = new Set([...form.querySelectorAll('input[name="part"]:checked')].map(i => i.value));
        const chosen = PARTS.filter(p => picked.has(p));   // üretim sırası sabit, gösterim sırası ayrı
        if (kind === "band" && !chosen.length) { toast(t("midi.gen.noParts"), { error: true }); return; }
        const choice = {
            kind, style: form.elements.style.value, instrument: form.elements.instrument.value,
            ...home(), bars: barCount(), parts: chosen, comp: form.elements.comp.value,
            texture: form.elements.texture.value === "poly" ? "poly" : "mono",
            expression: form.elements.expression.checked, creativity: Number(form.elements.creativity.value), stereo: form.elements.stereo.value === "stereo",
            chords: chart
        };
        localStorage.setItem("midi.gen", JSON.stringify(choice));
        generateInto(project, choice).catch(err => { console.error(err); toast(t("midi.error.MIDI_FAILED"), { error: true }); });
    }, { once: true });
}

const PARTS = ["drums", "bass", "chords", "melody"];

/**
 * Akor şeması (Band-in-a-Box gibi): her ölçü iki hücredir (1. ve 3. vuruş); akorlar klavyeyle art arda yazılır
 * (Enter: sonraki hücre, ok tuşları: gezinme, Ctrl+Enter: uygula) ya da tarza göre doldurulur.
 * apply(null): şema kaldırılır, tarzın kendi yürüyüşü kullanılır.
 */
function openChordSheet({ owner, bars, key, mode, tonic, chart, auto, apply }) {
    const dlg = owner.createElement("dialog");
    dlg.className = "dialog dialog-wide dialog-chart";
    dlg.setAttribute("aria-labelledby", "chord-chart-title");
    const cell = (bar, half) => `<input type="text" spellcheck="false" autocomplete="off" maxlength="24" aria-label="${escapeHtml(t(`midi.gen.chart.beat${half * 2 + 1}`, { n: bar + 1 }))}">`;
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="chord-chart-title" class="dialog-title">${escapeHtml(t("midi.gen.chart.title"))}</h2>
            <p class="dialog-note">${escapeHtml(t("midi.gen.chart.body"))}</p>
            <div class="chord-chart">${Array.from({ length: bars }, (_, i) => `
                <div class="chord-bar">
                    <span class="chord-num">${i + 1}</span>${cell(i, 0)}${cell(i, 1)}
                </div>`).join("")}
            </div>
            <p class="field-hint">${escapeHtml(t("midi.gen.chart.keys"))}</p>
            <button class="btn chord-auto" type="button" data-chart="auto">${escapeHtml(t("midi.gen.chart.auto"))}</button>
            <div class="dialog-actions">
                <button class="btn" value="clear" formnovalidate>${escapeHtml(t("midi.gen.chart.clear"))}</button>
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${escapeHtml(t("midi.gen.chart.ok"))}</button>
            </div>
        </form>`;
    const inputs = [...dlg.querySelectorAll("input")];
    const check = input => input.setCustomValidity(gen.validCell(input.value) ? "" : t("midi.gen.chart.invalid"));
    /** "cm7" → "Cm7": hücreden çıkarken yazım düzeltilir; tanınmayan olduğu gibi kalır. */
    const tidy = input => { input.value = gen.tidyCell(input.value); check(input); };
    const fill = list => list.flatMap(gen.barToHalves).forEach((x, i) => { inputs[i].value = x; check(inputs[i]); });
    if (chart) fill(chart);
    const go = i => inputs[i]?.focus();
    // Hücreye odaklanınca akor menüsü açılır: tıklanan akor hücreye yazılır ve imleç sonrakine geçer; Shift: ikinci akor olarak ekler.
    attachChordMenu({
        root: dlg, host: dlg, selector: "input", keyMode: () => ({ key, mode }),
        onPick: (cell, chord, append) => { insertChord(cell, chord, append); tidy(cell); if (append) cell.focus(); else go(inputs.indexOf(cell) + 1); }
    });
    dlg.addEventListener("input", e => check(e.target));
    dlg.addEventListener("change", e => tidy(e.target));
    // Hücreye gelince yazı seçilir: yeni akor eskisinin üstüne yazılır.
    dlg.addEventListener("focusin", e => { if (e.target.tagName === "INPUT") e.target.select(); });
    dlg.addEventListener("keydown", e => {
        const i = inputs.indexOf(e.target);
        if (i < 0) return;
        const { selectionStart: from, selectionEnd: to, value } = e.target;
        if (e.key === "Enter") {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) dlg.querySelector('button[value="ok"]').click();
            else go(i + 1);
            return;
        }
        // Sol/sağ yalnızca imleç uçtayken (ya da yazının tamamı seçiliyken) hücre değiştirir; yukarı/aşağı bir satır atlar.
        const step = e.key === "ArrowUp" ? -8 : e.key === "ArrowDown" ? 8
            : e.key === "ArrowLeft" && from === 0 ? -1 : e.key === "ArrowRight" && to === value.length ? 1 : 0;
        if (step) { e.preventDefault(); go(i + step); }
    });
    dlg.querySelector('[data-chart="auto"]').addEventListener("click", () => { fill(auto()); go(0); });
    dlg.addEventListener("close", () => {
        if (dlg.returnValue === "ok") {
            inputs.forEach(tidy);
            const halves = Array.from({ length: bars }, (_, i) => [inputs[i * 2].value, inputs[i * 2 + 1].value]);
            const values = gen.halvesToBars(halves, tonic);
            apply(values.some(Boolean) ? values : null);
        } else if (dlg.returnValue === "clear") apply(null);
        dlg.remove();
    }, { once: true });
    owner.body.append(dlg);
    dlg.showModal();
    inputs[0].focus();
}

/** Notaları üretir ve projeye yeni iz olarak ekler. Düzenleyici açıksa tam oynatma imlecinin (işaret çizgisi) olduğu yerden başlar. */
async function generateInto(project, choice) {
    const open = res?.projectId === project.id ? res : null;
    if (open) await flushSave(open);   // bekleyen düzenleme kaybolmasın
    const bpm = open?.data.bpm || project.midi?.bpm || project.tempo?.bpm || 120;
    const start = open ? Math.max(0, open.roll.playhead ?? open.position ?? 0) : 0;
    const styleName = t(`midi.gen.style.${choice.style}`);
    const poly = choice.texture === "poly" ? t("midi.gen.kind.melodyPoly") : null;
    let tracks;
    if (choice.kind === "band") {
        // Parçalar aynı şemayı çalmalı: şema yazılmadıysa önce tarza göre bir tane kurulur.
        const chords = choice.chords ?? gen.autoChart(choice);
        const base = { ...choice, bpm, start, chords };
        const part = {
            drums: { kind: "drums", instrument: DRUM_KIT_FOR[choice.style] ?? "standard", drum: true },
            bass: { kind: "chords", role: "bass", instrument: gen.STYLES[choice.style]?.bassInst ?? "bass" },
            chords: { kind: "chords", instrument: choice.comp },
            melody: { kind: "melody", instrument: choice.instrument === "bass" ? choice.comp : choice.instrument }
        };
        tracks = choice.parts.map(p => ({
            name: `${styleName} · ${p === "melody" && poly ? poly : t(`midi.gen.part.${p}`)}`,
            instrument: part[p].instrument, drum: part[p].drum, notes: gen.generate({ ...base, ...part[p] })
        }));
    } else {
        const kindLabel = choice.kind === "melody" && poly ? poly : t(`midi.gen.kind.${choice.kind}`);
        tracks = [{ name: `${styleName} · ${kindLabel}`, instrument: choice.instrument, notes: gen.generate({ ...choice, bpm, start }) }];
    }
    let updated = null, count = 0;
    let group = tracks.length > 1 ? { name: styleName } : undefined;   // birlikte üretilen kanallar tek grupta gelir
    for (const track of tracks) {
        const r = await api.midi.addTrack(project.id, track, { bpm, group });
        if (r.error) {
            const key = `midi.error.${r.error}`;
            toast(t(key) === key ? t("midi.error.MIDI_FAILED") : t(key), { error: true });
            break;
        }
        updated = r.project;
        if (r.group) group = { id: r.group };
        count += track.notes.length;
    }
    if (!updated) return;
    lastError = null;
    formOpenFor = null;
    toast(tracks.length > 1 ? styleName : tracks[0].name, { title: t("toast.midi.generated", { n: count, bars: choice.bars }), kind: "info" });
    host.onProjectUpdated(updated);
    rerender(project.id);
    host.rerenderLibrary();
}

/** "+" düğmesi: boş bir kanal ekler ve kalemi ona yöneltir. Düzenleyici yeniden kurulmaz (görünüm ve çalma korunur). */
async function addChannel(r) {
    await flushSave(r);   // bekleyen düzenleme kaybolmasın
    const n = 1 + Math.max(0, ...r.data.tracks.map(tr => (isGenerated(tr.key) ? Number(tr.key.slice(1)) : 0)));
    const name = t("midi.track.newName", { n });
    const out = await api.midi.addTrack(r.projectId, { name, notes: [], empty: true });
    if (out.error) {
        const key = `midi.error.${out.error}`;
        toast(t(key) === key ? t("midi.error.SAVE_FAILED") : t(key), { error: true });
        return;
    }
    host.onProjectUpdated(out.project);
    host.rerenderLibrary();
    if (res !== r) return;
    const tr = { key: out.key, name, notes: [] };
    r.data.tracks.push(tr);
    r.enabled.add(tr.key);
    drawChannels(r);
    r.roll.addTrack({ key: tr.key, notes: tr.notes, color: trackColor(tr.key), visible: true, drum: false });
    r.roll.setDrawTrack(tr.key);
    r.roll.setTool("draw");
    updateToolUi(r, r.roll.tool);
    r.roll.focus();
}

const addChannelSafe = r => addChannel(r).catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); });

/** Oluşturulan bir izi siler (onay ister). */
async function removeGenerated(project, tr) {
    const ok = await host.confirm({ title: t("midi.gen.removeTitle", { track: trackLabel(tr) }), body: t("midi.gen.removeBody"), ok: t("midi.gen.remove") });
    if (!ok) return;
    if (res?.projectId === project.id) await flushSave(res);
    host.onProjectUpdated(await api.midi.update(project.id, { removeTracks: [tr.key] }));
    history.forget(project.id);   // silinen ize ait geri alma adımları uygulanmasın
    dropTracks(project.id, [tr.key]);
}

/**
 * Silinen izleri açık düzenleyiciden yerinde çıkarır: düzenleyici yeniden kurulmaz, böylece çalan önizleme
 * durmaz ve imleç, yakınlaştırma, döngü yerinde kalır. Düzenleyici açık değilse bölüm yeniden çizilir.
 */
function dropTracks(projectId, keys) {
    const r = res?.projectId === projectId ? res : null;
    if (!r) { rerender(projectId); host.rerenderLibrary(); return; }
    closeInstMenu();
    r.data.tracks = r.data.tracks.filter(tr => !keys.includes(tr.key));
    for (const k of keys) {
        r.enabled.delete(k);
        r.dirty.delete(k);
        r.roll.removeTrack(k);
    }
    drawChannels(r);
    updateCounts(r);
    updateSelectionUi(r, 0);
    if (r.preview.playing) startPreview();   // kalan izlerle, aynı yerden çalmaya devam eder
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
        <p class="region-note${region ? " is-set" : ""}">${escapeHtml(region ? t(region === regionOf(project) ? "region.process" : "region.stems", { range: regionText(region) }) : t("region.whole"))}${scopeChoices(project, picked).length > 1 ? " · " + escapeHtml(t("midi.scope.willAsk")) : ""}</p>
        <div class="panel-foot">
            <p class="panel-note">${escapeHtml(t("midi.note"))}${project.midi ? " · " + escapeHtml(t("midi.replaces")) : ""}</p>
            ${blocker ? `<p class="panel-note is-warn">${escapeHtml(blocker)}</p>` : ""}
            <button class="btn btn-primary btn-large" type="button" data-midi-action="start"${blocker || !picked.length ? " disabled" : ""}>${ICONS.midi}<span>${escapeHtml(t("midi.start"))}</span></button>
            <button class="btn btn-large" type="button" data-midi-action="generate" title="${escapeHtml(t("midi.gen.hint"))}"${otherBusy ? " disabled" : ""}>${ICONS.plus}<span>${escapeHtml(t("midi.gen"))}</span></button>
            <button class="btn btn-large" type="button" data-midi-action="import" title="${escapeHtml(t("midi.import.hint"))}">${escapeHtml(t("midi.import"))}</button>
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

/* ---------------- Dönüştürülecek kısım ---------------- */

const stemsStart = project => project.stems?.region?.start ?? 0;
const stemsExtent = project => {
    const st = project.stems;
    if (!st) return null;
    const first = st.parts?.[st.order[0]];
    const len = first?.length && st.sampleRate ? first.length / st.sampleRate : Infinity;
    return { start: stemsStart(project), end: stemsStart(project) + len };
};
const intersect = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    const r = { start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) };
    return r.end - r.start >= 1 ? r : null;
};

/**
 * Seçilebilir kapsamlar (şarkı zamanında mutlak bölge): tüm şarkı, kırpılan şarkı (kaynak oynatıcıdaki
 * bölge), kırpılan stem (mikserdeki bölge). Stem seçiliyse bölge stem'lerin kapsadığı aralıkla sınırlanır.
 */
function scopeChoices(project, keys) {
    const stemsPicked = keys.some(k => k !== "mix");
    const extent = stemsPicked ? stemsExtent(project) : null;
    const out = [{
        id: "all",
        region: stemsPicked ? project.stems.region || null : null,
        label: stemsPicked && project.stems.region ? t("midi.scope.allStems") : t("midi.scope.all")
    }];
    const song = regionOf(project);
    if (song) {
        const r = stemsPicked ? intersect(song, extent) : song;
        out.push({ id: "song", region: r, label: t("midi.scope.song"), disabled: !r, note: r ? "" : t("midi.scope.outside") });
    }
    const crop = project.stems?.crop;
    if (crop) {
        const s0 = stemsStart(project);
        out.push({ id: "stem", region: { start: s0 + crop.start, end: s0 + crop.end }, label: t("midi.scope.stem") });
    }
    return out;
}

/** Kırpma varsa hangi kısmın dönüştürüleceğini sorar. İptal edilirse undefined, aksi hâlde bölge (ya da null). */
function askScope(project, keys) {
    const choices = scopeChoices(project, keys);
    if (choices.length === 1) return Promise.resolve(choices[0].region);
    const dlg = doc().getElementById("midi-scope-dialog");
    const saved = localStorage.getItem("midi.scope");
    const pick = choices.find(c => c.id === saved && !c.disabled) || choices.find(c => c.id !== "all" && !c.disabled) || choices[0];
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-scope-title" class="dialog-title">${escapeHtml(t("midi.scope.title"))}</h2>
            <p class="dialog-note">${escapeHtml(t("midi.scope.body", { sources: keys.map(sourceLabel).join(", ") }))}</p>
            <fieldset class="field scope-choices">
                ${choices.map(c => `
                    <label class="choice scope-choice${c === pick ? " is-checked" : ""}${c.disabled ? " is-disabled" : ""}">
                        <input type="radio" name="scope" value="${c.id}"${c === pick ? " checked" : ""}${c.disabled ? " disabled" : ""}>
                        <span class="choice-title">${escapeHtml(c.label)}</span>
                        <span class="choice-body">${escapeHtml(c.note || (c.region ? regionText(c.region) : t("midi.scope.whole")))}</span>
                    </label>`).join("")}
            </fieldset>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${ICONS.midi}<span>${escapeHtml(t("midi.start"))}</span></button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "midi-scope-title");
    const form = dlg.querySelector("form");
    form.addEventListener("change", () => {
        for (const l of form.querySelectorAll(".scope-choice")) l.classList.toggle("is-checked", l.querySelector("input").checked);
    });
    dlg.returnValue = "";
    dlg.showModal();
    dlg.querySelector('button[value="ok"]').focus();
    return new Promise(resolve => dlg.addEventListener("close", () => {
        if (dlg.returnValue !== "ok") return resolve(undefined);
        const id = form.querySelector('input[name="scope"]:checked')?.value || "all";
        localStorage.setItem("midi.scope", id);
        resolve(choices.find(c => c.id === id)?.region ?? null);
    }, { once: true }));
}

async function requestStart(project) {
    if (job) return;
    const keys = pickedSources(project);
    if (!keys.length) return;
    const region = await askScope(project, keys);
    if (region === undefined) return;
    const fresh = host.getProject(project.id) || project;
    return start(fresh, region);
}

const sourceUrl = (project, key) => key === "mix"
    ? `media://lib/${project.id}/source`
    : `media://lib/${project.id}/${project.stems.dir}/${encodeURIComponent(project.stems.parts[key].file)}`;

/** region: şarkı zamanında mutlak bölge (null = tamamı). Stem'ler kendi başlangıçlarına göre kesilir. */
async function start(project, region) {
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
        const mix = sliceSamples(await decodeMono(sourceUrl(project, "mix")), RATE, region);
        if (mix.length / RATE > MAX_SECONDS) throw Object.assign(new Error("too long"), { code: "TOO_LONG" });
        const s0 = stemsStart(project);
        const stemCut = region ? { start: Math.max(0, region.start - s0), end: region.end - s0 } : null;
        const sources = [];
        for (const key of keys) {
            if (job?.cancelled) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
            sources.push({ key, samples: key === "mix" ? mix : sliceSamples(await decodeMono(sourceUrl(project, key)), RATE, stemCut) });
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

// Yakalama ızgarası (vuruş cinsinden): kapalı, otomatik (tempoya göre), 1/1 … 1/128.
const SNAP_KEYS = ["off", "auto", "1", "2", "4", "8", "16", "32", "64", "128"];
const SNAP_BEATS = { off: 0, 1: 4, 2: 2, 4: 1, 8: 0.5, 16: 0.25, 32: 0.125, 64: 0.0625, 128: 0.03125 };
/** "Otomatik": bu tempoda en az 100 ms süren en ince değer (1/32, 1/16 ya da 1/8). */
const autoDivision = bpm => ["32", "16"].find(k => SNAP_BEATS[k] * 60 / (bpm || 120) >= 0.1) ?? "8";
const autoLabel = bpm => t("midi.auto", { value: `1/${autoDivision(bpm)}` });
const TRANSPOSE_STEPS = [-12, -1, 1, 12];

const pref = (key, fallback) => localStorage.getItem(`midi.${key}`) ?? fallback;
const setPref = (key, value) => localStorage.setItem(`midi.${key}`, String(value));
const snapPref = () => (SNAP_KEYS.includes(pref("snap", "16")) ? pref("snap", "16") : "16");
const levelPref = (key, def) => { const v = Number(pref(key, def)); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : def; };

// Kanal ses düzeyi (%, 0–150): yalnızca önizlemeyi etkiler, proje ve kanal başına hatırlanır.
const trackVolume = (projectId, key) => { const v = Number(pref(`vol.${projectId}.${key}`, 100)); return Number.isFinite(v) ? Math.min(150, Math.max(0, v)) : 100; };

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

const isDrumTrack = tr => tr.drum === true || tr.key === "drums";
const trackInstrument = tr => (isDrumTrack(tr) ? (DRUM_KIT_KEYS.includes(tr.instrument) ? tr.instrument : "standard")
    : INSTRUMENT_KEYS.includes(tr.instrument) ? tr.instrument
    : INSTRUMENT_KEYS.includes(pref("instrument", "")) ? pref("instrument", "") : "auto");

// General MIDI davul adları (davul izinde okumada nota adı yerine).
const DRUM_NAMES = { 35: "Kick 2", 36: "Kick", 37: "Side stick", 38: "Snare", 39: "Clap", 40: "Snare 2", 41: "Low tom", 42: "Hi-hat",
    43: "Low tom 2", 44: "Pedal hi-hat", 45: "Mid tom", 46: "Open hi-hat", 47: "Mid tom 2", 48: "High tom", 49: "Crash", 50: "High tom 2",
    51: "Ride", 52: "China", 53: "Ride bell", 55: "Splash", 57: "Crash 2", 59: "Ride 2" };
/** Davul izinde kit adı, diğerlerinde enstrüman adı. */
const instrumentLabel = (tr, k) => t(isDrumTrack(tr) ? `midi.kit.${k}` : `midi.instrument.${k}`);
const instrumentKeys = tr => (isDrumTrack(tr) ? DRUM_KIT_KEYS : INSTRUMENT_KEYS);
const pitchLabel = (tr, p) => (isDrumTrack(tr) && DRUM_NAMES[p] ? `${DRUM_NAMES[p]} (${noteName(p)})` : noteName(p));

const NOTE_RE = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/;
/** "C4", "F#3", "Bb2" ya da 0–127 sayı → MIDI perdesi (geçersizse NaN). */
function parsePitch(text) {
    const s = String(text).trim();
    if (/^\d{1,3}$/.test(s)) { const n = Number(s); return n <= 127 ? n : NaN; }
    const m = NOTE_RE.exec(s);
    if (!m) return NaN;
    const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
    const acc = m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? -1 : 0;
    const n = (Number(m[3]) + 1) * 12 + base + acc;
    return n >= 0 && n <= 127 ? n : NaN;
}

const trackRow = (tr, on = true) => `
        <div class="midi-track" data-stem="${tr.key}" draggable="true">
            <label class="pick" title="${escapeHtml(t("midi.track.toggle"))}">
                <input type="checkbox" name="midi-track" value="${tr.key}"${on ? " checked" : ""}>
                <span class="stem-chip" data-stem="${colorStem(tr.key)}"><i></i>${escapeHtml(trackLabel(tr))}<span class="chip-count" data-count="${tr.key}">${tr.notes.length}</span></span>
            </label>
            <button class="inst-btn" type="button" data-midi-action="inst-menu" data-key="${tr.key}" aria-haspopup="menu" aria-expanded="false"
                aria-label="${escapeHtml(t("midi.instrument.for", { track: trackLabel(tr) }))}" title="${escapeHtml(t(isDrumTrack(tr) ? "midi.instrument.drumsHint" : "midi.instrument"))}">
                <span data-inst-label="${tr.key}">${escapeHtml(instrumentLabel(tr, trackInstrument(tr)))}</span>
                <svg class="inst-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
            </button>
        </div>`;

function resultView(project, data) {
    const composing = isComposition(project);
    const total = data.tracks.reduce((s, tr) => s + tr.notes.length, 0);
    const tracks = channelsHtml(groups.toLayout(data.tracks, data.groups), key => trackRow(data.tracks.find(tr => tr.key === key)));
    const tempoHint = composing ? t("studio.tempoHint") : data.detectedBpm
        ? t(data.imported ? "midi.tempo.imported" : "midi.tempo.detected", { bpm: data.detectedBpm })
        : t("midi.tempo.none");
    const origPicked = originalPicks(project);
    const origChips = originalChoices(project).map(k => `
        <label class="pick"><input type="checkbox" name="midi-orig-src" value="${k}"${origPicked.has(k) ? " checked" : ""}>
        <span class="stem-chip" data-stem="${k}"><i></i>${escapeHtml(sourceLabel(k))}</span></label>`).join("");
    const midiLevel = levelPref("midiLevel", 100), origLevel = levelPref("origLevel", 55);
    const snap = snapPref();
    const gridType = gridTypePref();
    const scale = scalePref();
    const follow = pref("follow", "0") === "1";
    return `
        <div class="panel-head">
            <div>
                <h2 id="midi-heading" class="panel-title">${escapeHtml(t(composing ? "studio.editor" : "midi.result.title"))}</h2>
                <p class="panel-sub">${escapeHtml(t(data.imported ? "midi.result.imported" : data.generated ? "midi.result.generated" : "midi.result.sub", { tracks: data.tracks.length, notes: total, sec: data.seconds.toFixed(1), file: data.imported }))}${data.region ? " · " + escapeHtml(regionText(data.region)) : ""}</p>
            </div>
            <div class="panel-actions">
                ${fullscreenButton()}
                ${detached
                    ? `<button class="btn" type="button" data-midi-action="attach" title="${escapeHtml(t("midi.window.attachHint"))}">${ICONS.attach}<span>${escapeHtml(t("midi.window.attach"))}</span></button>`
                    : `<button class="btn" type="button" data-midi-action="detach" title="${escapeHtml(t("midi.window.detachHint"))}">${ICONS.detach}<span>${escapeHtml(t("midi.window.detach"))}</span></button>`}
                ${composing ? "" : `<button class="btn" type="button" data-midi-action="redo">${ICONS.redo}<span>${escapeHtml(t("midi.redo"))}</span></button>`}
                <button class="btn" type="button" data-midi-action="generate" title="${escapeHtml(t("midi.gen.hint"))}">${ICONS.plus}<span>${escapeHtml(t("midi.gen"))}</span></button>
                <button class="btn" type="button" data-midi-action="import" title="${escapeHtml(t("midi.import.hint"))}">${escapeHtml(t("midi.import"))}</button>
                <button class="btn btn-primary" type="button" data-midi-action="export"${total ? "" : " disabled"}>${ICONS.download}<span>${escapeHtml(t("midi.export"))}</span></button>
            </div>
        </div>
        <div class="transport midi-transport">
            <button class="play-btn" type="button" data-midi-action="toggle-play" aria-label="${escapeHtml(t("midi.preview.play"))}" title="${escapeHtml(t("midi.preview.play"))}">${ICONS.play}</button>
            <span class="transport-time"><span class="now" data-midi="now">${formatClock(0)}</span></span>
            <input class="seek-slider" type="range" name="midi-seek" min="0" max="${data.duration.toFixed(2)}" step="0.01" value="0"
                aria-label="${escapeHtml(t("player.seek"))}">
            <span class="transport-time"><span data-midi="total">${formatDuration(data.duration)}</span></span>
            <span class="midi-position" data-midi="bars" title="${escapeHtml(t("midi.position"))}">${ops.formatPosition(0, data.bpm, data.firstBeat)}</span>
            <button class="btn btn-ghost btn-icon midi-toggle" type="button" data-midi-action="loop" aria-pressed="false" title="${escapeHtml(t("midi.loop.hint"))}" aria-label="${escapeHtml(t("midi.loop"))}">${ICONS.loop}</button>
            <button class="btn btn-ghost btn-icon midi-toggle" type="button" data-midi-action="metronome" aria-pressed="${pref("metronome", "0") === "1"}" title="${escapeHtml(t("midi.metronome"))}" aria-label="${escapeHtml(t("midi.metronome"))}">${ICONS.metronome}</button>
            <button class="btn btn-ghost midi-toggle" type="button" data-midi-action="realistic" aria-pressed="${isRealistic()}" title="${escapeHtml(t("midi.realistic.hint"))}">${escapeHtml(t("midi.realistic"))}</button>
            <label class="check midi-orig"${composing ? " hidden" : ""}><input type="checkbox" name="midi-original">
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
        <div class="result-row midi-tracks">${tracks}
            <button class="btn btn-ghost btn-icon" type="button" data-midi-action="add-track" title="${escapeHtml(t("midi.track.add"))}" aria-label="${escapeHtml(t("midi.track.add"))}">${ICONS.plus}</button>
        </div>
        <p class="field-hint midi-tracks-hint">${escapeHtml(t("midi.track.arrangeHint"))}</p>
        <div class="midi-toolbar" role="toolbar" aria-label="${escapeHtml(t("midi.edit.toolbar"))}">
            <div class="toolbar-row">
                <div class="tool-seg" role="group" aria-label="${escapeHtml(t("midi.tool"))}">
                    ${[["select", ICONS.cursor, "V"], ["draw", ICONS.pencil, "D"], ["erase", ICONS.eraser, "E"], ["split", ICONS.scissors, "S"], ["glue", ICONS.glue, "G"], ["zoom", ICONS.zoomRect, "Z"]].map(([tool, icon, key]) =>
                        `<button class="seg-btn" type="button" data-midi-action="tool" data-tool="${tool}" aria-pressed="${tool === "select"}" title="${escapeHtml(t(`midi.tool.${tool}`))} (${key})">${icon}<span>${escapeHtml(t(`midi.tool.${tool}Short`))}</span></button>`).join("")}
                </div>
                <span class="tool-sep" aria-hidden="true"></span>
                <label class="bpm-field" title="${escapeHtml(t("midi.snap.hint"))}">
                    <span class="field-label">${escapeHtml(t("midi.snap"))}</span>
                    <select name="midi-snap">${SNAP_KEYS.map(k => `<option value="${k}"${k === snap ? " selected" : ""}>${escapeHtml(k === "auto" ? autoLabel(data.bpm) : t(`midi.snap.${k}`))}</option>`).join("")}</select>
                </label>
                <select name="midi-grid-type" aria-label="${escapeHtml(t("midi.gridType"))}" title="${escapeHtml(t("midi.gridType"))}">${Object.keys(GRID_TYPES).map(k => `<option value="${k}"${k === gridType ? " selected" : ""}>${escapeHtml(t(`midi.gridType.${k}`))}</option>`).join("")}</select>
                <div class="tool-group">
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="quantize" title="${escapeHtml(t("midi.quantize.hint"))} (Q)">${ICONS.grid}<span>${escapeHtml(t("midi.quantize"))}</span></button>
                    <button class="btn btn-ghost btn-small midi-caret" type="button" data-midi-action="quantize-settings" aria-haspopup="menu" title="${escapeHtml(t("midi.quantize.settings"))}" aria-label="${escapeHtml(t("midi.quantize.settings"))}">▾</button>
                </div>
                <button class="btn btn-ghost btn-small" type="button" data-midi-action="functions" aria-haspopup="menu" title="${escapeHtml(t("midi.fn.hint"))}">${escapeHtml(t("midi.fn"))} ▾</button>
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
                <div class="tool-group" role="group" aria-label="${escapeHtml(t("midi.edit.group"))}">
                    <button class="btn btn-ghost btn-small btn-icon" type="button" data-midi-action="copy" data-needs-sel disabled title="${escapeHtml(t("midi.copy"))} (Ctrl+C)" aria-label="${escapeHtml(t("midi.copy"))}">${ICONS.copy}</button>
                    <button class="btn btn-ghost btn-small btn-icon" type="button" data-midi-action="paste" disabled title="${escapeHtml(t("midi.paste"))} (Ctrl+V)" aria-label="${escapeHtml(t("midi.paste"))}">${ICONS.paste}</button>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="duplicate" data-needs-sel disabled title="${escapeHtml(t("midi.duplicate.hint"))} (Ctrl+D)">${escapeHtml(t("midi.duplicate"))}</button>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="legato" title="${escapeHtml(t("midi.legato.hint"))} (Ctrl+L)">${ICONS.legato}<span>${escapeHtml(t("midi.legato"))}</span></button>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="regen" data-needs-sel disabled title="${escapeHtml(t("midi.regen.hint"))}">${ICONS.redo}<span>${escapeHtml(t("midi.regen"))}</span></button>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="delete-notes" data-needs-sel disabled title="${escapeHtml(t("midi.delete.hint"))}">${ICONS.trash}<span>${escapeHtml(t("midi.delete"))}</span></button>
                </div>
                <div class="toolbar-end">
                    <div class="tool-group midi-scale" role="group" aria-label="${escapeHtml(t("midi.scale"))}" title="${escapeHtml(t("midi.scale.hint"))}">
                        <span class="field-label">${escapeHtml(t("midi.scale"))}</span>
                        <select name="midi-scale-root" aria-label="${escapeHtml(t("midi.scale.root"))}"${scale ? "" : " disabled"}>${SCALE_ROOTS.map((n, i) => `<option value="${i}"${i === scaleRootPref() ? " selected" : ""}>${n}</option>`).join("")}</select>
                        <select name="midi-scale-type" aria-label="${escapeHtml(t("midi.scale"))}">${["off", ...Object.keys(ops.SCALES)].map(k => `<option value="${k}"${k === (scale?.type ?? "off") ? " selected" : ""}>${escapeHtml(t(`midi.scale.${k}`))}</option>`).join("")}</select>
                    </div>
                    <button class="btn btn-ghost btn-small" type="button" data-midi-action="vel-lane" aria-pressed="${pref("velLane", "1") === "1"}" title="${escapeHtml(t("midi.velLane.hint"))}">${escapeHtml(t("midi.velLane"))}</button>
                </div>
            </div>
            <div class="toolbar-row midi-infoline" data-midi="info" aria-label="${escapeHtml(t("midi.info"))}">
                <span class="midi-selinfo" data-midi="selinfo">${escapeHtml(t("midi.selection.none"))}</span>
                ${[["start", "midi.info.start"], ["length", "midi.info.length"], ["pitch", "midi.info.pitch"], ["velocity", "midi.info.velocity"]].map(([f, key]) => `
                    <label class="info-field"><span class="field-label">${escapeHtml(t(key))}</span>
                        <input type="text" spellcheck="false" autocomplete="off" data-info="${f}" disabled title="${escapeHtml(t("midi.info.hint"))}"></label>`).join("")}
            </div>
        </div>
        <div class="roll-wrap${fullscreen ? " is-fullscreen" : ""}">
            <div class="roll-fs-bar">
                <span class="roll-fs-hint">${escapeHtml(t("midi.fullscreen.hint"))}</span>
                <button class="btn btn-small" type="button" data-midi-action="fullscreen">${ICONS.collapse}<span>${escapeHtml(t("midi.fullscreen.exit"))}</span></button>
            </div>
            <canvas class="roll" tabindex="0" role="img" aria-label="${escapeHtml(t("midi.roll.label", { n: total }))}"></canvas>
            <div class="roll-empty"${total ? " hidden" : ""}>${escapeHtml(t("midi.empty"))}</div>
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
    const songSeconds = isComposition(project) ? totalBars(project.arrangement.sections) * barSeconds(data.bpm) : project.durationSec || 0;
    const duration = Math.max(region ? region.end - region.start : songSeconds, ...data.tracks.flatMap(tr => tr.notes.length ? [tr.notes[tr.notes.length - 1][2]] : [0]), 1);
    data.duration = duration;
    el.innerHTML = resultView(project, data);

    const canvas = el.querySelector(".roll");
    const now = el.querySelector('[data-midi="now"]');
    const slider = el.querySelector('input[name="midi-seek"]');
    const readout = el.querySelector('[data-midi="readout"]');
    const preview = createPreview({ onEnded: () => { setPlayingUi(false); seek(0); } });
    const auditioner = createPreview();   // tek nota dinletme; çalan önizlemeyi kesmesin
    const bars = el.querySelector('[data-midi="bars"]');
    const r = res = {
        projectId: project.id, createdAt, data, el, preview, auditioner, position: 0, raf: 0, win: el.ownerDocument.defaultView || window,
        enabled: new Set(data.tracks.map(tr => tr.key)), originalWanted: false,
        origPicked: originalPicks(project), originals: new Map(), scrubbing: false,
        dirty: new Set(), saveTimer: 0
    };
    const showPosition = sec => {
        now.textContent = formatClock(sec);
        bars.textContent = ops.formatPosition(sec, data.bpm, data.firstBeat);
        if (!r.scrubbing) slider.value = String(sec);
        slider.style.setProperty("--p", `${Math.min(100, (sec / data.duration) * 100)}%`);
    };
    const seek = sec => {
        r.position = Math.max(0, Math.min(r.roll.end, sec));
        showPosition(r.position);
        r.roll.setPlayhead(r.position, false);
        if (preview.playing) startPreview();
    };
    r.roll = createPianoRoll(canvas, el.querySelector(".roll-scroll"), {
        onSeek: seek,
        onHover: h => {
            readout.textContent = h
                ? `${trackLabel(data.tracks.find(tr => tr.key === h.track.key))} · ${pitchLabel(h.track, h.note[0])} · ${formatClock(h.note[1])} · ${Math.round((h.note[2] - h.note[1]) * 1000)} ms · vel ${h.note[3]}`
                : "";
        },
        snap: () => snapSeconds(r),
        velocityLane: pref("velLane", "1") === "1",
        drawVelocity: () => Number(r.el.querySelector('input[name="midi-vel-set"]')?.value) || 100,
        onVelocityPreview: v => { readout.textContent = `vel ${v}`; },
        onEdit: e => onNotesEdited(r, e),
        onSelection: n => updateSelectionUi(r, n),
        onTool: tool => updateToolUi(r, tool),
        onContextMenu: info => openRollMenu(r, info),
        scale: scalePref,
        onLoop: () => syncLoop(r),
        onQuantize: () => quantizeNow(r),
        onCommand: name => runCommand(r, name),
        fxLabel: (k, v) => `${t(`midi.fx.${k}`)} ${fxText(k, v)}`,
        onAudition: (key, pitch, velocity, fx) => {
            const tr = data.tracks.find(x => x.key === key);
            if (tr) auditioner.audition({ key, volume: trackVolume(r.projectId, key) / 100, instrument: trackInstrument(tr), drum: isDrumTrack(tr) }, pitch, velocity, fx);
        }
    });
    r.roll.setData({
        duration, bpm: data.bpm, firstBeat: data.firstBeat,
        tracks: data.tracks.map(tr => ({ key: tr.key, notes: tr.notes, color: trackColor(tr.key), visible: true, drum: isDrumTrack(tr) }))
    });
    el.querySelector('[data-tool="draw"]').addEventListener("contextmenu", e => {
        e.preventDefault();
        openDrawTrackMenu(r, e.currentTarget, e);
    });
    const channels = el.querySelector(".midi-tracks");
    channels.addEventListener("contextmenu", e => {
        const row = e.target.closest(".midi-track"), group = e.target.closest(".midi-group");
        if ((!row && !group) || e.target.matches(".group-rename")) return;
        e.preventDefault();
        if (row) openTrackMenu(r, row, e);
        else openGroupMenu(r, group, e);
    });
    wireChannelDrag(channels, { getLayout: () => layoutOf(r), onChange: next => applyLayout(r, next), groupName });
    syncGroupChecks(channels, layoutOf(r), r.enabled);
    r.seek = seek;
    r.showPosition = showPosition;
    syncDuration(r);
    r.roll.setFollow(pref("follow", "0") === "1");
    syncVelocityUi(r);
    announceRealistic(r, announced !== project.id);
    announced = project.id;
}

/** Parça süresi: sesin süresi, notalar onu aşıyorsa son notanın sonu. */
function syncDuration(r) {
    r.data.duration = r.roll.contentEnd;
    const slider = r.el.querySelector('input[name="midi-seek"]');
    if (slider) slider.max = r.data.duration.toFixed(2);
    const total = r.el.querySelector('[data-midi="total"]');
    if (total) total.textContent = formatDuration(r.data.duration);
}

/** Yakalama ızgarası saniye cinsinden (kapalıysa 0). Üçleme 2/3, noktalı 3/2 uzunluktadır. */
function snapSeconds(r) {
    const key = snapPref();
    const beats = SNAP_BEATS[key === "auto" ? autoDivision(r.data.bpm) : key] || 0;
    return beats ? beats * GRID_TYPES[gridTypePref()] * 60 / (r.data.bpm || 120) : 0;
}

/* ---------------- Kuantize, MIDI fonksiyonları, gam, döngü ---------------- */

const GRID_TYPES = { straight: 1, triplet: 2 / 3, dotted: 1.5 };
const gridTypePref = () => (Object.hasOwn(GRID_TYPES, pref("gridType", "")) ? pref("gridType", "") : "straight");
const SCALE_ROOTS = Array.from({ length: 12 }, (_, i) => noteName(i).replace(/-?\d+$/, ""));
const scaleRootPref = () => { const v = Number(pref("scaleRoot", 0)); return v >= 0 && v < 12 ? Math.floor(v) : 0; };
/** Gam yardımcısı kapalıysa null. */
const scalePref = () => {
    const type = pref("scaleType", "off");
    return Object.hasOwn(ops.SCALES, type) ? { root: scaleRootPref(), type } : null;
};
const metronomeFor = r => (pref("metronome", "0") === "1" ? { bpm: r.data.bpm || 120, firstBeat: r.data.firstBeat || 0 } : null);
const gridOrSixteenth = r => snapSeconds(r) || 60 / (r.data.bpm || 120) / 4;

function quantizeNow(r) {
    const options = {
        grid: gridOrSixteenth(r), firstBeat: r.data.firstBeat || 0, duration: r.roll.end,
        strength: levelPref("qStrength", 100) / 100, swing: levelPref("qSwing", 0) / 100, ends: pref("qEnds", "0") === "1"
    };
    r.roll.transform("quantize", notes => ops.quantize(notes, options));
}

function openQuantizeMenu(r, btn) {
    const rect = btn.getBoundingClientRect();
    const percent = (key, def, label) => ({ label: t(label), slider: { value: levelPref(key, def), min: 0, max: 100, format: v => `${v}%`, onInput: v => setPref(key, v) } });
    const ends = pref("qEnds", "0") === "1";
    openMenu({
        x: rect.left, y: rect.bottom + 4, doc: btn.ownerDocument, restoreFocus: btn, title: t("midi.quantize.settings"),
        items: [
            percent("qStrength", 100, "midi.quantize.strength"),
            percent("qSwing", 0, "midi.quantize.swing"),
            { label: t("midi.quantize.ends"), current: ends, run: () => setPref("qEnds", ends ? "0" : "1") },
            "-",
            { label: t("midi.quantize"), icon: ICONS.grid, shortcut: "Q", run: () => { quantizeNow(r); r.roll.focus(); } }
        ]
    });
}

function openFunctionsMenu(r, btn) {
    const rect = btn.getBoundingClientRect();
    const duration = r.roll.end;
    const scale = scalePref();
    const item = (id, fn, extra = {}) => ({ label: t(`midi.fn.${id}`), run: () => { r.roll.transform(id, fn); r.roll.focus(); }, ...extra });
    openMenu({
        x: rect.left, y: rect.bottom + 4, doc: btn.ownerDocument, restoreFocus: btn,
        title: r.roll.selectionSize ? t("midi.selection.count", { n: r.roll.selectionSize }) : t("midi.fn.allVisible"),
        items: [
            item("humanize", notes => ops.humanize(notes, { duration })),
            item("fixedLength", notes => ops.fixedLength(notes, { length: gridOrSixteenth(r), duration })),
            item("overlaps", (notes, all) => ops.removeOverlaps(notes, all)),
            item("short", (notes, all) => ops.removeShort(notes, all, { min: 0.06 })),
            "-",
            item("compress", notes => ops.scaleDynamics(notes, 0.7)),
            item("expand", notes => ops.scaleDynamics(notes, 1.3)),
            item("crescendo", notes => ops.velocityRamp(notes, 50, 115)),
            item("decrescendo", notes => ops.velocityRamp(notes, 115, 50)),
            "-",
            item("reverse", notes => ops.reverse(notes)),
            item("double", notes => ops.stretch(notes, 2, { duration })),
            item("half", notes => ops.stretch(notes, 0.5, { duration })),
            item("scale", (notes, _all, tr) => { if (!tr.drum) ops.snapToScale(notes, scale); }, { disabled: !scale }),
            "-",
            ...harmonyItems(r),
            "-",
            { label: t("midi.toStudio.selection"), icon: ICONS.midi, disabled: !r.roll.selectionSize, run: () => sendToStudio(r, currentProject()) }
        ]
    });
}

/**
 * Notaları MIDI Stüdyo'da yeni bir çalışmaya taşır (melodi parçası olarak). key verilirse o kanal: kanalda seçim
 * varsa yalnız seçili notalar, yoksa bütünü. key yoksa davul dışı bütün seçili notalar.
 */
function sendToStudio(r, project, key = null) {
    if (!project || !host.sendToStudio) return;
    const drums = new Set(r.data.tracks.filter(isDrumTrack).map(x => x.key));
    const picked = r.roll.selectedNotes().filter(([, k]) => (key ? k === key : !drums.has(k)));
    const tr = r.data.tracks.find(x => x.key === (key ?? picked[0]?.[1]));
    const notes = picked.length ? picked.map(([n]) => n) : key ? tr.notes.map(n => n.slice()) : [];
    if (!tr || !notes.length) { toast(t("studio.fromMelody.empty"), { error: true }); return; }
    pause();
    if (detached) window.focus();   // çalışma ana pencerede açılır
    host.sendToStudio({
        name: `${project.name} · ${trackLabel(tr)}`, bpm: r.data.bpm, firstBeat: r.data.firstBeat || 0, notes,
        instrument: INSTRUMENT_KEYS.includes(tr.instrument) ? tr.instrument : undefined
    }).catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); });
}

/** "Ton değiştir" ve "Akoru değiştir" öğeleri. prepare: önce hedef notaları seçmek için (kanal menüsü). Davul atlanır. */
function harmonyItems(r, { prepare = () => {}, disabled = false } = {}) {
    return [
        { label: t("midi.regen"), disabled, run: () => { prepare(); openRegenDialog(r); } },
        { label: t("midi.key.change"), disabled, run: () => { prepare(); openKeyDialog(r); } },
        { label: t("midi.chord.change"), disabled, submenuTitle: t("midi.chord.change"),
            submenu: Object.keys(ops.CHORDS).map(type => ({
                label: t(`midi.chord.${type}`),
                run: () => { prepare(); r.roll.transform("chord", (notes, _all, tr) => { if (!tr.drum) ops.changeChord(notes, type); }); r.roll.focus(); }
            })) }
    ];
}

// Ton değiştirilen notaların bilinen tonu: tahmin majör/minörü karıştırabildiği için seçilen ton hatırlanır.
// shortcut: yalnızca oturum boyunca; kalıcı olması gerekirse projeye yazılır.
const knownKeys = new Map();
const keySignature = notes => notes.map(n => `${n[1]}:${n[0]}`).sort().join();

/** Seçili notaları (seçim yoksa görünen izleri) bir tondan diğerine aktarır; kaynak ton bilinmiyorsa o notalardan tahmin edilir. */
function openKeyDialog(r) {
    const dlg = doc().getElementById("midi-generate-dialog");
    if (!dlg) return;
    const current = r.roll.pitchedTargets();
    const from = knownKeys.get(keySignature(current)) || ops.detectKey(current);
    const select = (name, chosen) => `
        <label class="select-field">
            <span class="field-label">${escapeHtml(t(`midi.key.${name}`))}</span>
            <select name="${name}">${["major", "minor"].map(m => `<optgroup label="${escapeHtml(t(`midi.gen.${m}`))}">${gen.KEY_NAMES.map((_, k) =>
                `<option value="${k}:${m}"${k === chosen.root && m === chosen.type ? " selected" : ""}>${escapeHtml(keyLabel(k, m))}</option>`).join("")}</optgroup>`).join("")}</select>
        </label>`;
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-generate-title" class="dialog-title">${escapeHtml(t("midi.key.change").replace("…", ""))}</h2>
            <p class="dialog-note">${escapeHtml(r.roll.selectionSize ? t("midi.selection.count", { n: r.roll.selectionSize }) : t("midi.fn.allVisible"))} · ${escapeHtml(t("midi.key.note"))}</p>
            <div class="gen-grid">
                ${select("from", from)}
                ${select("to", { root: from.root, type: from.type === "major" ? "minor" : "major" })}
            </div>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${escapeHtml(t("midi.key.ok"))}</button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "midi-generate-title");
    dlg.returnValue = "";
    dlg.showModal();
    dlg.querySelector('select[name="to"]').focus();
    dlg.addEventListener("close", () => {
        if (dlg.returnValue === "ok") {
            const read = name => { const [root, type] = dlg.querySelector(`select[name="${name}"]`).value.split(":"); return { root: Number(root), type }; };
            const a = read("from"), b = read("to");
            knownKeys.set(keySignature(current), a);   // geri alınırsa eski ton yine bilinsin
            r.roll.transform("key", (notes, _all, tr) => { if (!tr.drum) ops.changeKey(notes, a, b); });
            knownKeys.set(keySignature(r.roll.pitchedTargets()), b);
        }
        r.roll.focus();
    }, { once: true });
}

/** Seçili notaları yeniden yazar: ton (algılanan ya da seçilen), tarz (diğer notalardan ya da listeden), ritim. */
function openRegenDialog(r) {
    const dlg = doc().getElementById("midi-generate-dialog");
    if (!dlg) return;
    if (!r.roll.selectionSize) { toast(t("midi.regen.noSelection"), { kind: "info" }); return; }
    const selected = new Set(r.roll.pitchedTargets());
    if (!selected.size) { toast(t("midi.regen.drums"), { kind: "info" }); return; }
    const others = () => r.data.tracks.filter(tr => !isDrumTrack(tr)).flatMap(tr => tr.notes).filter(n => !selected.has(n));
    const found = contextKey(others(), [...selected]);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("midi.regen") || "{}") || {}; } catch { /* bozuk tercih yok sayılır */ }
    const option = (value, label, chosen) => `<option value="${value}"${value === chosen ? " selected" : ""}>${escapeHtml(label)}</option>`;
    const field = (name, options) => `
        <label class="select-field">
            <span class="field-label">${escapeHtml(t(`midi.gen.${name}`))}</span>
            <select name="${name}">${options}</select>
        </label>`;
    const keys = option("auto", t("midi.regen.autoKey", { key: keyLabel(found.root, found.type) }), "auto")
        + ["major", "minor"].map(m => `<optgroup label="${escapeHtml(t(`midi.gen.${m}`))}">${gen.KEY_NAMES.map((_, k) => option(`${k}:${m}`, keyLabel(k, m))).join("")}</optgroup>`).join("");
    const styles = option("auto", t("midi.regen.autoStyle"), saved.style ?? "auto") + gen.STYLE_KEYS.map(k => option(k, t(`midi.gen.style.${k}`), saved.style)).join("");
    const rhythms = ["keep", "new"].map(k => option(k, t(`midi.regen.rhythm.${k}`), saved.rhythm ?? "keep")).join("");
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-generate-title" class="dialog-title">${escapeHtml(t("midi.regen").replace("…", ""))}</h2>
            <p class="dialog-note">${escapeHtml(t("midi.selection.count", { n: selected.size }))} · ${escapeHtml(t("midi.regen.note"))}</p>
            <div class="gen-grid">
                ${field("key", keys)}
                ${field("style", styles)}
                ${field("rhythm", rhythms)}
            </div>
            <div class="dialog-actions">
                <button class="btn" value="cancel" formnovalidate>${escapeHtml(t("common.cancel"))}</button>
                <button class="btn btn-primary" value="ok">${escapeHtml(t("midi.regen.ok"))}</button>
            </div>
        </form>`;
    dlg.setAttribute("aria-labelledby", "midi-generate-title");
    dlg.returnValue = "";
    dlg.showModal();
    dlg.querySelector('button[value="ok"]').focus();
    dlg.addEventListener("close", () => {
        if (dlg.returnValue === "ok") {
            const read = name => dlg.querySelector(`select[name="${name}"]`).value;
            const [root, type] = read("key").split(":");
            const choice = { style: read("style"), rhythm: read("rhythm") };
            localStorage.setItem("midi.regen", JSON.stringify(choice));
            const key = type ? { root: Number(root), type } : found;
            r.roll.transform("regen", (notes, all, tr) => {
                if (tr.drum) return {};
                const own = all.filter(n => !selected.has(n));
                const add = regenerate(notes, { ...choice, key, own, context: others(), bpm: r.data.bpm || 120, firstBeat: r.data.firstBeat || 0 });
                return { remove: notes, add };
            });
        }
        r.roll.focus();
    }, { once: true });
}

/** Piyano rulosundan gelen klavye komutları. */
function runCommand(r, name) {
    if (name === "follow" || name === "metronome") r.el.querySelector(`[data-midi-action="${name}"]`)?.click();
    else if (name === "loop") toggleLoop(r);
    else if (name === "seekBack" || name === "seekForward") r.seek(r.position + (name === "seekBack" ? -5 : 5));
    else if (name === "snap") {
        const current = snapPref();
        if (current !== "off") setPref("snapLast", current);
        const next = current === "off" ? pref("snapLast", "16") : "off";
        setPref("snap", next);
        const select = r.el.querySelector('select[name="midi-snap"]');
        if (select) select.value = snapPref();
        r.roll.redraw();
    }
}

function toggleLoop(r) {
    const loop = r.roll.loop;
    if (loop) r.roll.setLoop({ ...loop, on: !loop.on });
    else if (!r.roll.loopSelection()) {
        // Seçim yoksa oynatma konumundaki ölçüden başlayan dört ölçü.
        const bar = 240 / (r.data.bpm || 120), first = r.data.firstBeat || 0;
        const start = Math.max(0, first + Math.floor((r.position - first) / bar) * bar);
        r.roll.setLoop({ start, end: Math.min(r.roll.end, start + bar * 4), on: true });
    }
    syncLoop(r);
}

function syncLoop(r) {
    r.el.querySelector('[data-midi-action="loop"]')?.setAttribute("aria-pressed", String(Boolean(r.roll.loop?.on)));
    if (r.preview.playing) startPreview();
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
    for (const b of r.el.querySelectorAll("[data-needs-sel]")) b.disabled = !n;
    const paste = r.el.querySelector('[data-midi-action="paste"]');
    if (paste) paste.disabled = !r.roll?.hasClipboard;
    syncInfoLine(r);
}

/** Bilgi satırı (Cubase'deki gibi): seçili ilk notanın başlangıç, uzunluk, perde ve şiddeti; düzenlenebilir. */
function syncInfoLine(r) {
    const s = r.roll?.selectionInfo();
    const tr = s && r.data.tracks.find(x => x.key === s.track);
    const values = s ? {
        start: formatPrecise(s.start),
        length: `${Math.round(s.length * 1000)}`,
        pitch: tr && isDrumTrack(tr) ? String(s.pitch) : noteName(s.pitch),
        velocity: String(s.velocity)
    } : { start: "", length: "", pitch: "", velocity: "" };
    for (const input of r.el.querySelectorAll("[data-info]")) {
        input.disabled = !s;
        if (input.ownerDocument.activeElement !== input) input.value = values[input.dataset.info];
        input.placeholder = s ? "" : "—";
    }
}

/** Bilgi satırındaki bir alan: geçersiz değer eski hâline döner. */
function commitInfoField(r, input) {
    const f = input.dataset.info, raw = input.value.trim();
    const value = f === "start" ? parseTime(raw)
        : f === "length" ? Number(raw.replace(",", ".")) / 1000
        : f === "pitch" ? parsePitch(raw)
        : Number(raw);
    const ok = Number.isFinite(value) && (f !== "length" || value > 0) && (f !== "velocity" || (value >= 1 && value <= 127));
    if (!ok) {
        input.classList.add("is-invalid");
        r.win.setTimeout(() => input.classList.remove("is-invalid"), 900);
        syncInfoLine(r);
        return;
    }
    r.roll.editSelection({ [f]: value });
    syncInfoLine(r);
}

function updateToolUi(r, tool) {
    for (const b of r.el.querySelectorAll('[data-midi-action="tool"]')) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
}

function updateCounts(r) {
    for (const tr of r.data.tracks) {
        const c = r.el.querySelector(`[data-count="${tr.key}"]`);
        if (c) c.textContent = String(tr.notes.length);
    }
    // Boş açılan ruloya nota yazılınca (ya da hepsi silinince) dışa aktarma ve boş durum yazısı da güncellenir.
    const total = r.data.tracks.reduce((s, tr) => s + tr.notes.length, 0);
    const exp = r.el.querySelector('[data-midi-action="export"]');
    if (exp) exp.disabled = !total;
    const empty = r.el.querySelector(".roll-empty");
    if (empty) empty.hidden = total > 0;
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
    syncDuration(r);
    updateCounts(r);
    syncVelocityUi(r);
    syncInfoLine(r);
    if (r.preview.playing) startPreview();
    // Oluşturulan bir izin tüm notaları silinince iz de kaldırılır (son iz değilse).
    const emptied = [...before.keys()].filter(k => isGenerated(k) && !r.data.tracks.find(tr => tr.key === k)?.notes.length);
    // Stüdyoda boşalan parça izi kalır: düzenlemeden yeniden üretilebilir.
    if (emptied.length && r.data.tracks.length > emptied.length && !isComposition(host.getProject(projectId))) {
        removeEmptied(r, emptied, before).catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); });
    }
}

/** Boşalan oluşturulmuş izleri siler; bildirimdeki "Geri al" izi eski notalarıyla yeniden ekler. */
async function removeEmptied(r, keys, before) {
    const projectId = r.projectId;
    const gone = keys.map(k => {
        const tr = r.data.tracks.find(x => x.key === k);
        return { label: trackLabel(tr), name: tr.name, instrument: tr.instrument, notes: before.get(k) || [],
            group: r.data.groups?.find(x => x.id === tr.group) };
    });
    await flushSave(r);
    host.onProjectUpdated(await api.midi.update(projectId, { removeTracks: keys }));
    history.forget(projectId);   // silinen ize ait geri alma adımları uygulanmasın
    dropTracks(projectId, keys);
    toast(gone.map(g => g.label).join(", "), {
        title: t("midi.gen.autoRemoved"), kind: "info",
        action: { label: t("toast.undo"), run: () => restoreTracks(projectId, gone) }
    });
}

async function restoreTracks(projectId, gone) {
    if (res?.projectId === projectId) await flushSave(res);
    let project = null;
    for (const g of gone) {
        if (!g.notes.length) continue;
        const r = await api.midi.addTrack(projectId, { name: g.name, instrument: g.instrument, notes: g.notes }, { group: g.group });
        if (r.error) { toast(t(`midi.error.${r.error}`) === `midi.error.${r.error}` ? t("midi.error.SAVE_FAILED") : t(`midi.error.${r.error}`), { error: true }); break; }
        project = r.project;
    }
    if (!project) return;
    host.onProjectUpdated(project);
    rerender(projectId);
    host.rerenderLibrary();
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
        syncDuration(r);
        updateCounts(r);
        syncVelocityUi(r);
        if (r.preview.playing) startPreview();
    }
    const tracks = Object.fromEntries([...map].map(([k, notes]) => [k, { notes }]));
    host.onProjectUpdated(await api.midi.update(projectId, { tracks }));
}

function toggleRealistic(r, btn) {
    const on = !isRealistic();
    setRealistic(on);
    btn.setAttribute("aria-pressed", String(on));
    if (r.preview.playing) startPreview();
    announceRealistic(r, true);
}

let sampleToast = null, sampleRun = 0;
function closeSampleToast() {
    sampleRun++;
    sampleToast?.dismiss();
    sampleToast = null;
}

/**
 * "Gerçekçi ses" açıksa durumunu bildirir: kayıtlar hazırlanırken bildirim açık kalır, bitince
 * "hazır" olur. showReady: her şey zaten hazırsa da söyle (çalışma yeni açıldığında).
 */
function announceRealistic(r, showReady) {
    announceSamples(r.data.tracks.map(tr => ({ key: tr.key, notes: tr.notes, instrument: trackInstrument(tr), drum: isDrumTrack(tr) })), showReady);
}
/** Aynı bildirim, düzenleyici açık değilken de (stüdyonun 4. adımı) kullanılır. */
export function announceSamples(tracks, showReady) {
    closeSampleToast();
    if (!isRealistic()) return;
    const run = sampleRun;
    const done = () => toast(t("midi.realistic.ready"), { kind: "success", key: "realistic" });
    if (samplesReady(tracks)) { if (showReady) done(); return; }
    let failed = false;
    onSampleError(err => {
        console.warn("Soundfont:", err);
        failed = true;
        toast(t("midi.realistic.failed"), { error: true, key: "realistic" });
    });
    sampleToast = toast(t("midi.realistic.loading"), { key: "realistic", sticky: true });
    prepareSamples(tracks).then(() => {
        if (run !== sampleRun) return;
        sampleToast = null;
        if (!failed) done();
    });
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
    const loop = r.roll.loop?.on ? r.roll.loop : null;
    if (loop && (r.position < loop.start - 0.05 || r.position >= loop.end - 0.05)) r.position = loop.start;
    const originals = r.originalWanted
        ? [...r.originals].filter(([, o]) => o.buffer).map(([key, o]) => ({ key, buffer: o.buffer, at: o.at, enabled: r.origPicked.has(key) }))
        : [];
    r.preview.play({
        tracks: r.data.tracks.map(tr => ({ key: tr.key, notes: tr.notes, enabled: r.enabled.has(tr.key), volume: trackVolume(r.projectId, tr.key) / 100, instrument: trackInstrument(tr), drum: isDrumTrack(tr) })),
        offset: r.position,
        originals,
        originalLevel: levelPref("origLevel", 55) / 100,
        // MIDI seviyesi yalnızca orijinalle karışım içindir; kaydırıcı gizliyken MIDI tam sesle çalar.
        midiLevel: r.originalWanted ? levelPref("midiLevel", 100) / 100 : 1,
        // Konum içeriğin ötesindeyse hemen durmasın.
        duration: r.position < r.data.duration - 0.05 ? r.data.duration : r.roll.end,
        loop: loop && { start: loop.start, end: loop.end },
        metronome: metronomeFor(r)
    });
    setPlayingUi(true);
    r.win.cancelAnimationFrame(r.raf);
    const tick = () => {
        if (res !== r || !r.preview.playing) return;
        r.position = r.preview.time();
        r.showPosition(r.position);
        r.roll.setPlayhead(r.position, true);
        r.raf = r.win.requestAnimationFrame(tick);
    };
    tick();
}

/** Dışarıdan (oynatıcı veya mikser çalınca) önizlemeyi durdurur. */
export function pause() {
    if (!res?.preview.playing) return;
    res.preview.stop();
    res.win.cancelAnimationFrame(res.raf);
    setPlayingUi(false);
}

export const isPlaying = () => Boolean(res?.preview.playing);
export const hasPreview = () => Boolean(res);
/** Stüdyo taşıma çubuğu bu çalışmanın açık düzenleyicisini buradan sürer. */
export const editorRoot = projectId => (res?.projectId === projectId ? res.el : null);
export function setTrackLevel(projectId, key, percent) {
    setPref(`vol.${projectId}.${key}`, percent);
    if (res?.projectId === projectId) res.preview.setTrackVolume(key, percent / 100);
}

export function togglePreview() {
    if (!res) return;
    if (res.preview.playing) pause();
    else startPreview();
}

/** Tema değişince: açık sonuç görünümünü (ayrı penceredeyse orada da) yeni renklerle boyar. */
export function recolor() {
    if (!res) return;
    res.roll.recolor();
    for (const tr of res.data.tracks) res.roll.setColor(tr.key, trackColor(tr.key));
}

function closeResult() {
    closeNoteFx();
    if (!res) return;
    const r = res;
    flushSave(r);
    r.win.cancelAnimationFrame(r.raf);
    r.preview.close();
    r.auditioner.close();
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

function openExport(project, only = null) {
    const r = res;
    if (!r) return;
    const dlg = doc().getElementById("midi-export-dialog");
    const saved = localStorage.getItem("midi.quantize") || "0";
    const loop = r.roll?.loop?.on ? r.roll.loop : null;   // açık döngü varsa neyin aktarılacağı sorulur
    dlg.innerHTML = `
        <form method="dialog" class="export-form">
            <h2 id="midi-export-title" class="dialog-title">${escapeHtml(t("midi.export.title"))}</h2>
            <fieldset class="field">
                <legend>${escapeHtml(t("midi.export.tracks"))}</legend>
                ${r.data.tracks.map(tr => `
                    <label class="check"><input type="checkbox" name="track" value="${tr.key}"${(only ? only.includes(tr.key) : r.enabled.has(tr.key)) && tr.notes.length ? " checked" : ""}${tr.notes.length ? "" : " disabled"}>
                    <span>${escapeHtml(trackLabel(tr))} <span class="field-hint">${escapeHtml(t("midi.export.count", { n: tr.notes.length }))}</span></span></label>`).join("")}
            </fieldset>${loop ? `
            <fieldset class="field">
                <legend>${escapeHtml(t("midi.export.loop"))}</legend>
                <label class="check"><input type="radio" name="range" value="loop" checked>
                    <span>${escapeHtml(t("midi.export.loopOnly"))} <span class="field-hint">${formatPrecise(loop.start)} – ${formatPrecise(loop.end)}</span></span></label>
                <label class="check"><input type="radio" name="range" value="all">
                    <span>${escapeHtml(t("midi.export.loopAll"))}</span></label>
            </fieldset>` : ""}
            <label class="select-field">
                <span class="field-label">${escapeHtml(t("midi.export.quantize"))}</span>
                <select name="quantize">
                    ${QUANTIZE_OPTIONS.map(([k, v]) => `<option value="${v}"${v === saved ? " selected" : ""}>${escapeHtml(k === "auto" ? autoLabel(r.data.bpm) : t(`midi.quantize.${k}`))}</option>`).join("")}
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
        const choice = form.quantize.value;
        localStorage.setItem("midi.quantize", choice);
        const quantize = Number(choice === "auto"
            ? QUANTIZE_OPTIONS.find(([k]) => k === autoDivision(r.data.bpm))[1]
            : choice);
        const labels = Object.fromEntries(r.data.tracks.map(tr => [tr.key, trackLabel(tr)]));
        const volumes = Object.fromEntries(keys.map(k => [k, trackVolume(r.projectId, k) / 100]));
        // MIDI Stüdyo çalışmasında bölümler DAW'da işaret olarak görünsün.
        const sections = project.arrangement?.sections;
        const markers = sections?.length ? sectionMarkers(sections, r.data.bpm || 120, type => t(`studio.section.${type}`)) : undefined;
        try {
            const out = await api.midi.exportFile(project.id, {
                keys, quantize, labels, volumes, markers,
                range: loop && form.range.value === "loop" ? { start: loop.start, end: loop.end } : null
            });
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
    instMenu.doc.removeEventListener("pointerdown", instMenu.onDown, true);
    instMenu.doc.defaultView.removeEventListener("resize", closeInstMenu);
    instMenu = null;
}

function openInstMenu(btn) {
    const same = instMenu?.btn === btn;
    closeInstMenu();
    const key = btn.dataset.key, tr = res?.data.tracks.find(x => x.key === key);
    if (same || !tr) return;
    const cur = trackInstrument(tr);
    const d = btn.ownerDocument, w = d.defaultView;
    const el = d.createElement("div");
    el.className = "ctx-menu inst-menu";
    el.setAttribute("role", "menu");
    // Enstrümanlar aileye göre başlıklı gruplar hâlinde (piyano, gitar, yaylı…); uzun liste menü içinde kayar.
    let family = null;
    el.innerHTML = instrumentKeys(tr).map(k => {
        const f = isDrumTrack(tr) ? null : INSTRUMENTS[k]?.family ?? null;
        const head = f && f !== family ? `<div class="ctx-label">${escapeHtml(t(`studio.ifamily.${f}`))}</div>` : "";
        family = f ?? family;
        return `${head}<button type="button" role="menuitemradio" aria-checked="${k === cur}" data-inst="${k}"><span class="inst-check" aria-hidden="true">✓</span>${escapeHtml(instrumentLabel(tr, k))}</button>`;
    }).join("");
    d.body.appendChild(el);
    const rect = btn.getBoundingClientRect(), mw = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(rect.left, w.innerWidth - mw - 8))}px`;
    el.style.top = `${rect.bottom + 6 + h > w.innerHeight ? Math.max(8, rect.top - h - 6) : rect.bottom + 6}px`;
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
        const i = items.indexOf(d.activeElement);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[ev.key];
        if (to !== undefined) { ev.preventDefault(); items[(to + items.length) % items.length].focus(); }
        else if (ev.key === "Escape" || ev.key === "Tab") { ev.preventDefault(); ev.stopPropagation(); closeInstMenu(); btn.focus(); }
    });
    const onDown = ev => { if (!el.contains(ev.target) && !btn.contains(ev.target)) closeInstMenu(); };
    d.addEventListener("pointerdown", onDown, true);
    w.addEventListener("resize", closeInstMenu);
    instMenu = { el, btn, onDown, doc: d };
    (items.find(b => b.dataset.inst === cur) || items[0]).focus();
}

/* ---------------- Nota ayarları paneli (notaya sağ tık) ---------------- */

let noteFxPanel = null;

function closeNoteFx() {
    const p = noteFxPanel;
    if (!p) return;
    noteFxPanel = null;
    p.audition.close();
    p.el.remove();
    p.doc.removeEventListener("pointerdown", p.onDown, true);
    p.win.removeEventListener("resize", closeNoteFx);
    p.r.roll.endNoteFx();
    p.r.roll.focus();
}

const FX_ROWS = [
    // [ad, min, max, adım]
    ["velocity", 1, 127, 1],
    ["pan", -100, 100, 1],
    ["vib", 0, 100, 1],
    ["rate", 2, 10, 0.5],
    ["tune", -100, 100, 1],
    ["fadeIn", 0, 100, 1],
    ["fadeOut", 0, 100, 1]
];
const FX_DEFAULTS = { velocity: 100, pan: 0, vib: 0, rate: 5.5, tune: 0, fadeIn: 0, fadeOut: 0 };
const FX_PARTS = ["pan", "vib", "tune"];   // notanın yalnız bir kısmına uygulanabilenler
const fxText = (k, v) => k === "pan" ? (v === 0 ? t("midi.fx.panC") : t(v < 0 ? "midi.fx.panL" : "midi.fx.panR", { n: Math.abs(v) }))
    : k === "vib" || k.startsWith("fade") ? `${v}%` : k === "rate" ? `${v.toFixed(1)} Hz` : k === "tune" ? `${v > 0 ? "+" : ""}${v} cent` : String(v);
const fxPatch = (k, v) => ({ velocity: { velocity: v }, pan: { pan: v / 100 }, vib: { vib: v / 100 }, rate: { rate: v }, tune: { tune: v }, fadeIn: { fadeIn: v / 100 }, fadeOut: { fadeOut: v / 100 } }[k]);

/** Seçili notaların şiddet, pan, vibrato ve ince akort ayarları; değişiklik canlı uygulanır. */
function openNoteFx(r, info) {
    closeNoteFx();
    closeMenu();
    const sel = r.roll.selectionInfo();
    if (!sel) return;
    const canvas = r.el.querySelector("canvas.roll");
    const d = canvas.ownerDocument, w = d.defaultView;
    const tr = r.data.tracks.find(x => x.key === sel.track);
    const fx = { pan: 0, vib: 0, rate: 5.5, tune: 0, ...sel.fx };
    const values = { velocity: sel.velocity, pan: Math.round(fx.pan * 100), vib: Math.round(fx.vib * 100), rate: fx.rate, tune: Math.round(fx.tune),
        fadeIn: Math.round((fx.fadeIn || 0) * 100), fadeOut: Math.round((fx.fadeOut || 0) * 100) };
    // Efektin altındaki "kısım" satırı: notanın yüzde kaçından kaçına uygulanacağı (iki uçlu kaydırıcı).
    const partRow = k => {
        const [a, b] = (fx[`${k}At`] || [0, 1]).map(v => Math.round(v * 100));
        const name = t(`midi.fx.${k}`);
        const input = (end, v) => `<input type="range" name="${k}-${end}" min="0" max="100" step="1" value="${v}" aria-label="${escapeHtml(t(`midi.fx.${end}`, { name }))}">`;
        // Ayar varsayılandaysa (0) kısım satırı gizli: kaydırıcıya dokunulunca açılır.
        return `<div class="note-fx-row note-fx-part" data-part-row="${k}"${values[k] ? "" : " hidden"}>
                <span>${escapeHtml(t("midi.fx.part"))}</span>
                <span class="note-fx-range" data-part="${k}">${input("from", a)}${input("to", b)}</span>
                <output data-part-out="${k}">${a}–${b}%</output>
            </div>`;
    };
    const el = d.createElement("div");
    el.className = "ctx-menu note-fx";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", t("midi.fx.title"));
    el.innerHTML = `
        <div class="note-fx-head">
            <strong>${escapeHtml(t("midi.fx.title"))}</strong>
            <span>${escapeHtml(tr ? pitchLabel(tr, sel.pitch) : noteName(sel.pitch))}${sel.count > 1 ? " · " + escapeHtml(t("midi.fx.count", { n: sel.count })) : ""}</span>
        </div>
        ${FX_ROWS.map(([k, min, max, step]) => `
            <label class="note-fx-row">
                <span>${escapeHtml(t(`midi.fx.${k}`))}</span>
                <input type="range" name="${k}" min="${min}" max="${max}" step="${step}" value="${values[k]}"${k === "rate" && !values.vib ? " disabled" : ""}>
                <output data-fx-out="${k}">${escapeHtml(fxText(k, values[k]))}</output>
            </label>${FX_PARTS.includes(k) ? partRow(k) : ""}`).join("")}
        <div class="note-fx-foot">
            <button class="btn btn-ghost btn-small" type="button" data-fx="listen"></button>
            <button class="btn btn-ghost btn-small" type="button" data-fx="reset">${ICONS.reset}<span>${escapeHtml(t("midi.fx.reset"))}</span></button>
            <button class="btn btn-ghost btn-small" type="button" data-fx="more">${escapeHtml(t("midi.fx.more"))}</button>
        </div>`;
    d.body.appendChild(el);
    const box = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(info.clientX, w.innerWidth - box.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(info.clientY, w.innerHeight - box.height - 8))}px`;
    // Başlığından tutulup sürüklenir; pencerenin dışına taşmaz.
    const head = el.querySelector(".note-fx-head");
    head.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;
        e.preventDefault();   // odak kaydırıcıda kalsın: Esc ve boşluk çalışmaya devam etsin
        head.setPointerCapture(e.pointerId);
        const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
        head.onpointermove = m => {
            el.style.left = `${Math.max(8, Math.min(m.clientX - dx, w.innerWidth - el.offsetWidth - 8))}px`;
            el.style.top = `${Math.max(8, Math.min(m.clientY - dy, w.innerHeight - el.offsetHeight - 8))}px`;
        };
    });
    head.addEventListener("lostpointercapture", () => { head.onpointermove = null; });
    // Yalnızca seçili notaları çalar; ana önizlemenin konumu değişmesin diye ayrı bir çalıcı.
    const listenBtn = el.querySelector('[data-fx="listen"]');
    const setListening = on => { listenBtn.innerHTML = `${on ? ICONS.pause : ICONS.play}<span>${escapeHtml(t(on ? "midi.fx.stop" : "midi.fx.listen"))}</span>`; };
    const audition = createPreview({ onEnded: () => setListening(false) });
    const toggleListen = () => {
        if (audition.playing) { audition.stop(); setListening(false); return; }
        const picked = r.roll.selectionNotes();
        if (!picked.length) return;
        pause();
        host.onPreviewPlay?.();
        const all = picked.flatMap(p => p.notes);
        audition.play({
            tracks: picked.map(({ key, notes }) => {
                const track = r.data.tracks.find(x => x.key === key);
                return { key, notes, enabled: true, volume: trackVolume(r.projectId, key) / 100, instrument: trackInstrument(track), drum: isDrumTrack(track) };
            }),
            offset: all.reduce((min, n) => Math.min(min, n[1]), Infinity),
            duration: all.reduce((max, n) => Math.max(max, n[2]), 0) + 0.8   // sönme kuyruğu kesilmesin
        });
        setListening(true);
    };
    setListening(false);
    const set = (k, v) => {
        el.querySelector(`[data-fx-out="${k}"]`).textContent = fxText(k, v);
        if (k === "vib") el.querySelector('input[name="rate"]').disabled = !v;
        if (FX_PARTS.includes(k)) el.querySelector(`[data-part-row="${k}"]`).hidden = !v;
    };
    const part = k => ["from", "to"].map(end => Number(el.querySelector(`input[name="${k}-${end}"]`).value));
    const showPart = k => {
        const [a, b] = part(k);
        const range = el.querySelector(`[data-part="${k}"]`);
        range.style.setProperty("--a", `${a}%`);
        range.style.setProperty("--b", `${b}%`);
        el.querySelector(`[data-part-out="${k}"]`).textContent = `${a}–${b}%`;
    };
    FX_PARTS.forEach(showPart);   // CSP satır içi style'a izin vermiyor
    el.addEventListener("input", e => {
        const k = e.target.name, v = Number(e.target.value);
        if (!k) return;
        const [fxName, end] = k.split("-");
        if (end) {
            // Uçlar birbirini geçemez; en az %1'lik kısım kalır.
            const [a, b] = part(fxName);
            if (end === "from" && a > b - 1) e.target.value = b - 1;
            if (end === "to" && b < a + 1) e.target.value = a + 1;
            showPart(fxName);
        } else set(k, v);
        const main = end ? fxName : k;
        const patch = fxPatch(main, Number(el.querySelector(`input[name="${main}"]`).value));
        if (FX_PARTS.includes(main)) patch[`${main}At`] = part(main).map(x => x / 100);
        r.roll.applyNoteFx(patch);
    });
    // Kaydırıcıya çift tık yalnızca o ayarı varsayılana döndürür.
    el.addEventListener("dblclick", e => {
        const k = e.target.name || "";
        const end = k.split("-")[1];
        if (!end && !Object.hasOwn(FX_DEFAULTS, k)) return;
        e.target.value = end ? (end === "from" ? 0 : 100) : FX_DEFAULTS[k];
        e.target.dispatchEvent(new w.Event("input", { bubbles: true }));
    });
    el.addEventListener("click", e => {
        const b = e.target.closest("[data-fx]");
        if (!b) return;
        if (b.dataset.fx === "listen") toggleListen();
        else if (b.dataset.fx === "reset") {
            const reset = { ...FX_DEFAULTS };
            delete reset.velocity;
            for (const [k, v] of Object.entries(reset)) {
                el.querySelector(`input[name="${k}"]`).value = v;
                set(k, v);
            }
            for (const k of FX_PARTS) {
                el.querySelector(`input[name="${k}-from"]`).value = 0;
                el.querySelector(`input[name="${k}-to"]`).value = 100;
                showPart(k);
            }
            r.roll.applyNoteFx(reset);
        } else {
            closeNoteFx();
            openRollMenu(r, { ...info, menu: true });
        }
    });
    el.addEventListener("keydown", e => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeNoteFx(); }
        else if (e.key === " " && e.target.type === "range") {
            e.preventDefault(); e.stopPropagation();
            audition.stop(); setListening(false);
            togglePreview();
        }
        else e.stopPropagation();   // ok tuşları kaydırıcıda kalsın, düzenleyici kısayollarına gitmesin
    });
    const onDown = e => { if (!el.contains(e.target)) closeNoteFx(); };
    d.addEventListener("pointerdown", onDown, true);
    w.addEventListener("resize", closeNoteFx);
    noteFxPanel = { el, doc: d, win: w, r, onDown, audition };
    el.querySelector("input")?.focus();
}

/** Kalemin kanal listesi: seçilen kanal yeni notaların hedefi olur, kalem aracı açılır. */
function drawTrackItems(r) {
    const roll = r.roll;
    return [...r.data.tracks.map(tr => ({
        label: trackLabel(tr), stem: tr.key, current: tr.key === roll.drawTrack, disabled: !r.enabled.has(tr.key),
        run: () => { roll.setDrawTrack(tr.key); roll.setTool("draw"); updateToolUi(r, roll.tool); roll.focus(); }
    })), "-", { label: t("midi.track.add"), icon: ICONS.plus, run: () => addChannelSafe(r) }];
}

/** Araç kutusundaki kaleme sağ tık (ya da Menü tuşu): notanın ekleneceği kanal. */
function openDrawTrackMenu(r, btn, e) {
    closeInstMenu();
    closeNoteFx();
    const rect = btn.getBoundingClientRect();
    openMenu({
        x: e.clientX || rect.left, y: e.clientY || rect.bottom, title: t("midi.menu.drawTrack"),
        doc: btn.ownerDocument, restoreFocus: e.button === 2 ? r.roll : btn, onSpace: togglePreview,
        items: drawTrackItems(r)
    });
}

/** Nota paneline sağ tık: notada ince ayar paneli, boş yerde araç ve düzenleme menüsü. */
function openRollMenu(r, info) {
    if (info.onNote && !info.menu && !info.keyboard) { openNoteFx(r, info); return; }
    const roll = r.roll, canvas = r.el.querySelector("canvas.roll");
    const sel = roll.selectionSize > 0;
    const after = () => { updateSelectionUi(r, roll.selectionSize); roll.focus(); };
    const tool = (id, icon, key) => ({
        label: t(`midi.tool.${id}Short`), icon, shortcut: key, current: roll.tool === id,
        run: () => { roll.setTool(id); updateToolUi(r, roll.tool); roll.focus(); }
    });
    openMenu({
        x: info.clientX, y: info.clientY, doc: canvas.ownerDocument, restoreFocus: canvas, onSpace: togglePreview,
        items: [
            tool("select", ICONS.cursor, "V"),
            { ...tool("draw", ICONS.pencil, "D"), submenuTitle: t("midi.menu.drawTrack"), submenu: drawTrackItems(r) },
            tool("erase", ICONS.eraser, "E"),
            tool("split", ICONS.scissors, "S"), tool("glue", ICONS.glue, "G"), tool("zoom", ICONS.zoomRect, "Z"),
            "-",
            { label: t("midi.copy"), icon: ICONS.copy, shortcut: "Ctrl+C", disabled: !sel, run: () => { roll.copy(); after(); } },
            { label: t("midi.menu.cut"), shortcut: "Ctrl+X", disabled: !sel, run: () => { roll.cut(); after(); } },
            { label: t(info.keyboard ? "midi.paste" : "midi.menu.paste"), icon: ICONS.paste, shortcut: "Ctrl+V", disabled: !roll.hasClipboard, run: () => { roll.pasteAt(info.keyboard ? undefined : info.sec); after(); } },
            { label: t("midi.duplicate"), shortcut: "Ctrl+D", disabled: !sel, run: () => { roll.duplicate(); after(); } },
            { label: t("midi.legato"), icon: ICONS.legato, shortcut: "Ctrl+L", run: () => { roll.legato(); after(); } },
            { label: t("midi.menu.selectAll"), shortcut: "Ctrl+A", run: () => { roll.selectAll(); after(); } },
            { label: t("midi.delete"), icon: ICONS.trash, shortcut: "Del", danger: true, disabled: !sel, run: () => { roll.removeSelected(); after(); } },
            { label: t("midi.menu.noteFx"), disabled: !sel, run: () => openNoteFx(r, info) },
            { label: t("midi.menu.onNote"), disabled: !sel, run: () => { roll.openExpression(); roll.focus(); } },
            ...harmonyItems(r),
            "-",
            { label: t("midi.menu.fit"), icon: ICONS.fit, shortcut: "0", run: () => { roll.fitNotes(); roll.focus(); } },
            { label: t(fullscreen ? "midi.fullscreen.exit" : "midi.fullscreen"), icon: fullscreen ? ICONS.collapse : ICONS.expand, shortcut: "F", run: () => setFullscreen(!fullscreen) }
        ]
    });
}

/* ---------------- Kanal sırası ve grupları ---------------- */

const layoutOf = r => groups.toLayout(r.data.tracks, r.data.groups);
const groupName = n => t("midi.group.defaultName", { n });

/** Kanal listesini yeniden çizer (düzenleyicinin geri kalanı yerinde kalır). */
function drawChannels(r) {
    const box = r.el.querySelector(".midi-tracks");
    const focused = box.ownerDocument.activeElement;
    const focusKey = box.contains(focused) ? focused.getAttribute("value") ?? focused.dataset.group : null;
    closeInstMenu();
    for (const node of box.querySelectorAll(":scope > .midi-track, :scope > .midi-group")) node.remove();
    box.querySelector('[data-midi-action="add-track"]').insertAdjacentHTML("beforebegin",
        channelsHtml(layoutOf(r), key => trackRow(r.data.tracks.find(tr => tr.key === key), r.enabled.has(key))));
    syncGroupChecks(box, layoutOf(r), r.enabled);
    if (focusKey) box.querySelector(`input[value="${focusKey}"], .group-fold[data-group="${focusKey}"]`)?.focus();
}

/** Yeni sırayı ve grupları uygular, projeye kaydeder. */
async function applyLayout(r, layout) {
    const byKey = new Map(r.data.tracks.map(tr => [tr.key, tr]));
    r.data.tracks = groups.layoutKeys(layout).map(key => {
        const tr = byKey.get(key), id = groups.groupOf(layout, key)?.id;
        if (id) tr.group = id; else delete tr.group;
        return tr;
    });
    r.data.groups = layout.filter(it => it.keys).map(({ id, name, collapsed, color }) => ({ id, name, collapsed, color }));
    drawChannels(r);
    try { host.onProjectUpdated(await api.midi.update(r.projectId, { layout })); }
    catch (err) { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); }
}

const startRename = (r, id) => renameGroup(r.el.querySelector(".midi-tracks"), id, layoutOf(r).find(it => it.id === id).name,
    name => applyLayout(r, groups.patchGroup(layoutOf(r), id, { name })));

const toggleFold = (r, id) => applyLayout(r, groups.patchGroup(layoutOf(r), id, { collapsed: !layoutOf(r).find(it => it.id === id).collapsed }));

/** Gruba sağ tık: solo/sustur, ad, daraltma, sıra, nota seçimi, dışa aktarma, dağıtma. */
function openGroupMenu(r, el, e) {
    const id = el.dataset.group, layout = layoutOf(r), group = layout.find(it => it.id === id), project = currentProject();
    if (!group || !project) return;
    closeInstMenu();
    closeNoteFx();
    const { keys } = group;
    const tint = c => (c ? `color-${c}` : keys[0]);
    const paint = color => applyLayout(r, groups.patchGroup(layoutOf(r), id, { color }));
    const on = keys.some(k => r.enabled.has(k));
    const solo = keys.length < r.data.tracks.length && r.data.tracks.every(tr => r.enabled.has(tr.key) === keys.includes(tr.key));
    const noNotes = keys.every(k => !r.data.tracks.find(tr => tr.key === k).notes.length);
    const rect = el.getBoundingClientRect();
    openMenu({
        x: e.clientX || rect.left, y: e.clientY || rect.bottom, stem: tint(group.color), title: group.name,
        doc: el.ownerDocument, restoreFocus: e.button === 2 ? r.roll : el.querySelector(".group-fold"), onSpace: togglePreview,
        items: [
            { label: t(solo ? "mixer.menu.unsolo" : "mixer.menu.solo"), icon: ICONS.solo, disabled: keys.length === r.data.tracks.length,
                run: () => { for (const x of r.data.tracks) setTrackEnabled(r, x.key, solo || keys.includes(x.key)); } },
            { label: t(on ? "mixer.menu.mute" : "mixer.menu.unmute"), icon: on ? ICONS.mute : ICONS.volume, run: () => { for (const k of keys) setTrackEnabled(r, k, !on); } },
            "-",
            { label: t("midi.group.rename"), icon: ICONS.pencil, run: () => startRename(r, id) },
            { label: t("midi.group.color"), stem: tint(group.color), submenu: ["", ...groups.GROUP_COLORS].map(c => ({
                label: t(`midi.group.color.${c || "auto"}`), stem: tint(c), current: (group.color ?? "") === c, run: () => paint(c || undefined)
            })) },
            { label: t(group.collapsed ? "midi.group.expandShort" : "midi.group.collapseShort"), run: () => toggleFold(r, id) },
            ...moveItems(r, layout, { id }),
            "-",
            { label: t("midi.group.selectNotes"), icon: ICONS.cursor, disabled: !on || noNotes, run: () => { r.roll.selectTrack(keys.filter(k => r.enabled.has(k))); r.roll.focus(); } },
            { label: t("midi.group.export"), icon: ICONS.download, disabled: noNotes, run: () => openExport(project, keys) },
            { label: t("midi.group.ungroup"), run: () => applyLayout(r, groups.ungroup(layoutOf(r), id)) },
            // Dönüştürülen ve içe aktarılan kanallar silinemez; yalnızca "Grubu dağıt" kalır.
            { label: t("midi.group.remove"), icon: ICONS.trash, danger: true, disabled: !keys.every(isGenerated),
                run: () => removeGroup(project, group).catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); }) }
        ]
    });
}

/** Grubu, içindeki kanallar ve notalarıyla birlikte siler (onay ister). */
async function removeGroup(project, group) {
    const ok = await host.confirm({ title: t("midi.group.removeTitle", { group: group.name }), body: t("midi.group.removeBody", { n: group.keys.length }), ok: t("midi.group.remove") });
    const r = res;
    if (!ok || r?.projectId !== project.id) return;
    await flushSave(r);
    if (r.data.tracks.length === group.keys.length) await addChannel(r);   // düzenleyici kanalsız kalmasın
    host.onProjectUpdated(await api.midi.update(project.id, { removeTracks: group.keys }));
    history.forget(project.id);
    dropTracks(project.id, group.keys);
}

/** Menüden sola/sağa taşıma (sürüklemenin klavye karşılığı). Grup içindeki kanal grubunda kalır. */
function moveItems(r, layout, source) {
    const parent = source.key ? groups.groupOf(layout, source.key) : null;
    const siblings = parent ? parent.keys.map(key => ({ key })) : layout.map(it => (it.keys ? { id: it.id } : { key: it.key }));
    const i = siblings.findIndex(s => (source.id ? s.id === source.id : s.key === source.key));
    return [["midi.track.moveLeft", siblings[i - 1], "before"], ["midi.track.moveRight", siblings[i + 1], "after"]].map(([label, target, where]) => ({
        label: t(label), disabled: !target, run: () => applyLayout(r, groups.move(layoutOf(r), source, target, where, groupName))
    }));
}

/** Kanal menüsünün sıra ve grup bölümü. */
function arrangeItems(r, key) {
    const layout = layoutOf(r), own = groups.groupOf(layout, key);
    const others = layout.filter(it => it.keys && it !== own);
    return [
        ...moveItems(r, layout, { key }),
        { label: t("midi.group.new"), run: () => {
            const next = groups.wrap(layoutOf(r), key, groupName);
            applyLayout(r, next);
            startRename(r, groups.groupOf(next, key).id);
        } },
        ...(others.length ? [{ label: t("midi.group.addTo"), submenu: others.map(g => ({
            label: g.name, stem: g.keys[0], run: () => applyLayout(r, groups.move(layoutOf(r), { key }, { id: g.id }, "into", groupName))
        })) }] : []),
        ...(own ? [{ label: t("midi.group.leave"), run: () => applyLayout(r, groups.leaveGroup(layoutOf(r), key)) }] : [])
    ];
}

/** Kanalı açar/kapatır: kapalı kanal gizlenir, çalınmaz ve dışa aktarımda seçili gelmez. */
function setTrackEnabled(r, key, on) {
    const box = r.el.querySelector(`input[name="midi-track"][value="${key}"]`);
    if (box) box.checked = on;
    if (on) r.enabled.add(key); else r.enabled.delete(key);
    r.roll.setVisible(key, on);
    r.preview.setTrackEnabled(key, on);
    syncGroupChecks(r.el.querySelector(".midi-tracks"), layoutOf(r), r.enabled);
    syncVelocityUi(r);
}

/** Kanala sağ tık (ya da Menü tuşu): ses düzeyi, solo/sustur, enstrüman, nota seçimi, dışa aktarma. */
function openTrackMenu(r, row, e) {
    const key = row.dataset.stem, tr = r.data.tracks.find(x => x.key === key), project = currentProject();
    if (!tr || !project) return;
    closeInstMenu();
    closeNoteFx();
    const on = r.enabled.has(key);
    const solo = on && r.enabled.size === 1 && r.data.tracks.length > 1;
    const volume = trackVolume(r.projectId, key);
    const setVolume = v => { setPref(`vol.${r.projectId}.${key}`, v); r.preview.setTrackVolume(key, v / 100); };
    const rect = row.getBoundingClientRect();
    openMenu({
        x: e.clientX || rect.left, y: e.clientY || rect.bottom, stem: colorStem(key), title: trackLabel(tr),
        // Fareyle açıldıysa odak nota paneline döner: onay kutusunda kalırsa boşluk şarkıyı oynatmaz.
        doc: row.ownerDocument, restoreFocus: e.button === 2 ? r.roll : row.querySelector('input[name="midi-track"]'), onSpace: togglePreview,
        items: [
            { label: t("midi.track.volume"), slider: { value: volume, min: 0, max: 150, format: v => `${v}%`, onInput: setVolume } },
            { label: t("midi.track.volumeReset"), icon: ICONS.reset, run: () => setVolume(100) },
            "-",
            { label: t(solo ? "mixer.menu.unsolo" : "mixer.menu.solo"), icon: ICONS.solo, disabled: r.data.tracks.length < 2,
                run: () => { for (const x of r.data.tracks) setTrackEnabled(r, x.key, solo || x.key === key); } },
            { label: t(on ? "mixer.menu.mute" : "mixer.menu.unmute"), icon: on ? ICONS.mute : ICONS.volume, run: () => setTrackEnabled(r, key, !on) },
            "-",
            ...arrangeItems(r, key),
            "-",
            { label: t("midi.track.instrument"), icon: ICONS.midi, run: () => openInstMenu(row.querySelector(".inst-btn")) },
            { label: t("midi.track.selectNotes"), icon: ICONS.cursor, disabled: !on || !tr.notes.length, run: () => { r.roll.selectTrack(key); r.roll.focus(); } },
            ...(tr.drum ? [] : harmonyItems(r, { prepare: () => r.roll.selectTrack(key), disabled: !on || !tr.notes.length })),
            { label: t("midi.track.export"), icon: ICONS.download, disabled: !tr.notes.length, run: () => openExport(project, [key]) },
            ...(isDrumTrack(tr) ? [] : [{ label: t("midi.toStudio"), icon: ICONS.midi, disabled: !tr.notes.length, run: () => sendToStudio(r, project, key) }]),
            ...(isGenerated(key) ? ["-", { label: t("midi.gen.remove"), icon: ICONS.trash, danger: true, disabled: r.data.tracks.length < 2,
                run: () => removeGenerated(project, tr).catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); }) }] : [])
        ]
    });
}

/** Açık düzenleyicide izin enstrümanını değiştirir; çalma kesilmez. */
function swapInstrument(r, tr, value) {
    tr.instrument = value;
    const label = r.el.querySelector(`[data-inst-label="${tr.key}"]`);
    if (label) label.textContent = instrumentLabel(tr, trackInstrument(tr));
    r.preview.setTrackInstrument(tr.key, trackInstrument(tr));
    announceRealistic(r, false);
}

async function setInstrument(key, value) {
    const r = res, project = currentProject();
    const tr = r?.data.tracks.find(x => x.key === key);
    if (!tr || !project || !instrumentKeys(tr).includes(value)) return;
    swapInstrument(r, tr, value);
    try { host.onProjectUpdated(await api.midi.update(project.id, { tracks: { [key]: { instrument: value } } })); }
    catch (err) { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); }
}

export function handleClick(e) {
    const btn = e.target.closest("[data-midi-action]");
    const project = currentProject();
    if (!btn || !project) return false;
    const action = btn.dataset.midiAction;
    if (action === "inst-menu") openInstMenu(btn);
    else if (action === "group-fold" && res) toggleFold(res, btn.dataset.group);
    else if (action === "start") requestStart(project);
    else if (action === "cancel") cancel();
    else if (action === "redo") { formOpenFor = project.id; render(project); }
    else if (action === "close-form") { formOpenFor = null; lastError = null; render(project); }
    else if (action === "restore" || action === "retry" || action === "forget") {
        btn.disabled = true;
        recover(project, action).catch(err => { console.error(err); toast(t("midi.error.MIDI_FAILED"), { error: true }); })
            .finally(() => { btn.disabled = false; });
    }
    else if (action === "reveal-project") api.library.reveal(project.id);
    else if (action === "detach") detach();
    else if (action === "attach") reattach(true);
    else if (action === "focus-window") focusWindow();
    else if (action === "add-track" && res) addChannelSafe(res);
    else if (action === "toggle-play") togglePreview();
    else if (action === "export") openExport(project);
    else if (action === "generate") openGenerate(project);
    else if (action === "import") {
        btn.disabled = true;
        importMidi(project).catch(err => { console.error(err); toast(t("midi.error.MIDI_IMPORT_FAILED"), { error: true }); })
            .finally(() => { btn.disabled = false; });
    }
    else if (action === "zoom-in") res?.roll.zoom(1.6);
    else if (action === "zoom-out") res?.roll.zoom(1 / 1.6);
    else if (action === "zoom-fit") res?.roll.fitNotes();
    else if (action === "fullscreen") setFullscreen(!fullscreen);
    else if (action === "tool" && res) { res.roll.setTool(btn.dataset.tool); updateToolUi(res, res.roll.tool); }
    else if (action === "transpose" && res) res.roll.transpose(Number(btn.dataset.semi));
    else if (action === "quantize" && res) quantizeNow(res);
    else if (action === "quantize-settings" && res) openQuantizeMenu(res, btn);
    else if (action === "functions" && res) openFunctionsMenu(res, btn);
    else if (action === "loop" && res) toggleLoop(res);
    else if (action === "metronome" && res) {
        const on = btn.getAttribute("aria-pressed") !== "true";
        btn.setAttribute("aria-pressed", String(on));
        setPref("metronome", on ? "1" : "0");
        if (res.preview.playing) startPreview();
    }
    else if (action === "realistic" && res) toggleRealistic(res, btn);
    else if (action === "follow" && res) {
        const on = btn.getAttribute("aria-pressed") !== "true";
        btn.setAttribute("aria-pressed", String(on));
        setPref("follow", on ? "1" : "0");
        res.roll.setFollow(on);
    }
    else if (action === "vel-adjust" && res) res.roll.adjustVelocity(Number(btn.dataset.delta));
    else if (action === "delete-notes" && res) res.roll.removeSelected();
    else if (action === "copy" && res) { res.roll.copy(); updateSelectionUi(res, res.roll.selectionSize); }
    else if (action === "paste" && res) res.roll.paste();
    else if (action === "duplicate" && res) res.roll.duplicate();
    else if (action === "legato" && res) res.roll.legato();
    else if (action === "regen" && res) openRegenDialog(res);
    else if (action === "vel-lane" && res) {
        const on = btn.getAttribute("aria-pressed") !== "true";
        btn.setAttribute("aria-pressed", String(on));
        setPref("velLane", on ? "1" : "0");
        res.roll.setVelocityLane(on);
    }
    if (res && ["tool", "copy", "paste", "duplicate", "legato", "transpose", "quantize", "vel-adjust", "delete-notes", "vel-lane"].includes(action)) res.roll.focus();
    return true;
}

export async function handleChange(e) {
    const project = currentProject();
    if (!project || !e.target.closest?.("#midi-section")) return false;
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
        setTrackEnabled(res, e.target.value, e.target.checked);
    } else if (name === "midi-group" && res) {
        const keys = layoutOf(res).find(it => it.id === e.target.value)?.keys ?? [];
        const on = e.target.checked;
        for (const k of keys) setTrackEnabled(res, k, on);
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
    } else if (name === "midi-grid-type" && res) {
        if (Object.hasOwn(GRID_TYPES, e.target.value)) setPref("gridType", e.target.value);
        res.roll.redraw();
    } else if ((name === "midi-scale-type" || name === "midi-scale-root") && res) {
        setPref(name === "midi-scale-type" ? "scaleType" : "scaleRoot", e.target.value);
        res.el.querySelector('select[name="midi-scale-root"]').disabled = !scalePref();
        res.roll.redraw();
    } else if (name === "midi-seek" && res) {
        res.scrubbing = false;
        res.seek(Number(e.target.value));
    } else if (e.target.dataset?.info && res) {
        commitInfoField(res, e.target);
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
            const after = Math.round(bpm * 100) / 100;   // applyBpm düzenleyiciyi yeniden kurmuş olabilir
            if (before !== after) {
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
    const patch = { bpm: Math.round(bpm * 100) / 100 };
    // Stüdyo çalışmasında notalar ölçüye bağlıdır: tempo değişince zamanları da orantılanır.
    let moved = null;
    if (isComposition(host.getProject(projectId))) {
        const data = await readNotes(projectId);
        moved = new Map(data.tracks.map(tr => [tr.key, retime(tr.notes, data.bpm || 120, patch.bpm)]));
        patch.tracks = Object.fromEntries([...moved].map(([k, notes]) => [k, { notes }]));
    }
    const updated = await api.midi.update(projectId, patch);
    if (res?.projectId === projectId) {
        res.data.bpm = patch.bpm;
        if (moved) for (const [k, notes] of moved) res.roll.setNotes(k, notes);
        res.createdAt = updated.midi.createdAt;
        res.roll.setTempo(res.data.bpm);
        const input = res.el.querySelector('input[name="midi-bpm"]');
        if (input) input.value = String(res.data.bpm);
        const auto = res.el.querySelector('select[name="midi-snap"] option[value="auto"]');
        if (auto) auto.textContent = autoLabel(res.data.bpm);
        res.showPosition(res.position);
        if (res.preview.playing) startPreview();
    }
    host.onProjectUpdated(updated);
    if (moved) redraw(projectId);   // parçanın uzunluğu da değişti
}

/* ---------------- MIDI Stüdyo ---------------- */

/** Bekleyen düzenlemeyi yazıp notaları okur. */
export async function readNotes(projectId) {
    if (res?.projectId === projectId) await flushSave(res);
    return api.midi.get(projectId);
}

/** map: iz anahtarı → yeni notalar. Açık düzenleyiciye ve diske yazar. */
export const writeNotes = (projectId, map) => applyNotes(projectId, map);

/** map: iz anahtarı → enstrüman. Açık düzenleyicide çalmayı kesmeden uygular; düzenleyici açık değilse false döner. */
export function setInstruments(projectId, map) {
    if (res?.projectId !== projectId) return false;
    for (const tr of res.data.tracks) if (map.has(tr.key)) swapInstrument(res, tr, map.get(tr.key));
    return true;
}

/** Düzenleyiciyi yeniden kurar (iz ya da uzunluk değişince); imleç yerinde kalır. */
export function redraw(projectId) {
    if (section()?.dataset.projectId === projectId) rerender(projectId);
}

/** Bölümün başına gider; çalıyorsa oradan sürer. Döngü başka yerdeyse bölüme taşınır, yoksa imleç geri çekilirdi. */
export function seekSection(projectId, start, end) {
    if (res?.projectId !== projectId) return;
    const loop = res.roll.loop;
    if (loop?.on && (start < loop.start - 0.01 || start >= loop.end - 0.01)) res.roll.setLoop({ start, end, on: true });
    res.seek(start);
}

/** Verilen aralığı döngüye alıp baştan çalar. */
export function playRange(projectId, start, end) {
    if (res?.projectId !== projectId) return;
    res.roll.setLoop({ start, end, on: true });
    res.seek(start);
    syncLoop(res);
    if (!res.preview.playing) startPreview();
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
