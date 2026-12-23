// MIDI Stüdyo: sesli projeden bağımsız, sıfırdan şarkı yazma çalışma alanı.
// Üstte taşıma çubuğu ve konum göstergesi, ortada zaman çizelgesi (parça başlıkları + klipler) ve denetçi,
// altta ortak nota düzenleyicisi (midi.js). Taşıma denetimleri düzenleyicinin kendi denetimlerini sürer.
import { t, formatDuration, formatClock, formatDate } from "./i18n.js";
import { $, escapeHtml, ICONS, toast, openMenu } from "./ui.js";
import { DRUM_KIT_KEYS, INSTRUMENTS, INSTRUMENT_FAMILIES, createPreview, prepareSamples, samplesReady } from "./midiPreview.js";
import { isRealistic, setRealistic } from "./soundfont.js";
import { STYLES, STYLE_KEYS, STYLE_FAMILIES, KEY_NAMES, MODES, modeGroups, isMinorMode, PATTERN_KEYS, HARMONY_KEYS, barCells, barToCells, cellsToBar, parseChord, formatChord } from "./midiGenerate.js";
import { exportAudio, AUDIO_FORMATS, MAX_STEMS } from "./studioAudio.js";
import * as song from "./songBuilder.js";
import { attachChordMenu, insertChord } from "./chordPicker.js";
import * as midi from "./midi.js";
import * as history from "./history.js";
import { detectKey } from "./midiOps.js";

const api = window.studio;
const MAX_SECTIONS = 64;
const MORE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h.01M8 8h.01M12.5 8h.01"/></svg>';
const BACK_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>';
const START_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3v10M12.5 3.5 6.5 8l6 4.5z"/></svg>';
const DICE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2.2"/><path d="M5.5 5.5h.01M10.5 5.5h.01M8 8h.01M5.5 10.5h.01M10.5 10.5h.01" stroke-width="2.2"/></svg>';
const KEYS_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="4" width="13" height="8.5" rx="1.5"/><path d="M4 6.8h.01M6.7 6.8h.01M9.3 6.8h.01M12 6.8h.01M5 9.8h6" stroke-width="1.6"/></svg>';
const LEFT_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3.5M7 4.5 3.5 8 7 11.5"/></svg>';
const RIGHT_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9.5M9 4.5l3.5 3.5L9 11.5"/></svg>';
const WAND_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5l8-8M9 4l1.5 1.5"/><path d="M12 1.8v2.4M10.8 3h2.4M13.6 6.8v1.8M12.7 7.7h1.8M6.6 1.6v1.8M5.7 2.5h1.8"/></svg>';

let host = null;            // { getProject, onProjectUpdated, compositions, open, rename, reveal, remove }
let ws = null;              // çalışma alanı kökü (#studio-mount)
let projectId = null;
let busy = false;
let tracks = [];            // klip önizlemeleri için diskteki izler
let tab = "section";
let partTab = "melody";     // Parça sekmesinde gösterilen parça (çalışmada yoksa ilk parça: partNow)
let auditioner = null;      // enstrüman önizlemesi (düzenleyicinin çalmasından bağımsız)
let frame = 0;
let els = null;             // her karede güncellenen üst çubuk öğeleri
let src = null;             // düzenleyicinin izlenen öğeleri
let geometry = null;        // bölümlerin zaman çizelgesindeki yeri; çizim, boyut ya da tempo değişince yeniden ölçülür
let shown = "";             // çizilmiş son imleç yeri
let playingAt = null;       // çalma sırasında seçilmiş son bölüm (yalnız bölüm değişince seçim taşınır)
let seen = null;            // en son bağlanılan düzenleyici tuvali: yeniden kurulunca sustur/solo yeniden uygulanır
let drag = null;            // sürüklenen bölüm kimliği
let notesTimer = 0;
let resize = null;
const picked = new Map();   // çalışma kimliği → { section, part }
const chordEdits = new Map();   // "bölüm:ölçü" → hücre yazıları: yazılmış ama henüz işlenmemiş akorlar
const chordSizes = new Map();   // "bölüm:ölçü" → elle seçilen hücre (akor) sayısı
let painting = false;       // denetçi yeniden çizilirken düşen odak olayları sayılmaz

export function init(h) { host = h; }

export function unmount() {
    cancelAnimationFrame(frame);
    auditioner?.close();
    auditioner = null;
    clearTimeout(notesTimer);
    resize?.disconnect();
    ws = els = src = geometry = playingAt = null;
    projectId = null;
    seen = null;
    tracks = [];
}

const report = err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); };
const option = (value, label, current) => `<option value="${value}"${String(value) === String(current) ? " selected" : ""}>${escapeHtml(label)}</option>`;
const select = (name, options, label) => `
    <label class="select-field"><span class="field-label">${escapeHtml(label)}</span><select name="${name}" data-focus="${name}">${options}</select></label>`;
const group = (label, body) => `<optgroup label="${escapeHtml(label)}">${body}</optgroup>`;
/** Tarzlar aileye göre gruplanır (Pop & Rock, Urban, …). */
const styleOptions = current => STYLE_FAMILIES.map(f => group(t(`studio.family.${f}`),
    STYLE_KEYS.filter(k => STYLES[k].family === f).map(k => option(k, t(`midi.gen.style.${k}`), current)).join(""))).join("");
const keyOptions = key => KEY_NAMES.map((n, k) => option(k, n, key)).join("");
const modeOptions = (style, mode) => modeGroups(style, mode).map(([g, list]) =>
    group(t(`midi.gen.modeGroup.${g}`), list.map(m => option(m, t(`midi.gen.${m}`), mode)).join(""))).join("");
/** Bas parçasında bas ailesi ve birkaç alçak çalgı; diğerlerinde bas dışındaki bütün aileler. */
function instOptions(part, current) {
    if (part === "drums") return DRUM_KIT_KEYS.map(k => option(k, t(`midi.kit.${k}`), current)).join("");
    const keys = Object.keys(INSTRUMENTS);
    const families = part === "bass" ? ["bass", ...INSTRUMENT_FAMILIES.filter(f => f !== "bass")] : INSTRUMENT_FAMILIES.filter(f => f !== "bass");
    return families.map(f => {
        const list = keys.filter(k => INSTRUMENTS[k].family === f && (part !== "bass" || f === "bass" || song.BASS_EXTRA.includes(k)));
        return list.length ? group(t(`studio.ifamily.${f}`), list.map(k => option(k, t(`midi.instrument.${k}`), current)).join("")) : "";
    }).join("");
}
/** Parça sekmesinde gösterilen parça (çalışmada olmayan bir anahtar kalmışsa en üstteki). */
const partNow = arr => (arr.parts[partTab] ? partTab : song.displayParts(arr)[0]);
/** Kanalın adı: oluştururken verilen ad, yoksa rolün adı. */
const partName = (arr, part) => arr.parts[part].name || t(`midi.gen.part.${song.roleOf(arr, part)}`);
const bpmOf = project => project.midi?.bpm || 120;
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);
const current = () => host.getProject(projectId);
const typeName = type => t(`studio.section.${type}`);
const sectionName = (sections, i) => song.sectionNames(sections, typeName)[i];
const iconBtn = (action, key, icon, extra = "") => {
    const label = escapeHtml(t(key));
    return `<button type="button" class="btn btn-ghost btn-icon" data-studio-action="${action}" title="${label}" aria-label="${label}"${extra}>${icon}</button>`;
};
/** "Tuş: iş · Tuş: iş" biçimindeki kısayol metnini tuş/açıklama listesine çevirir. */
const keyList = text => `<dl class="ws-keylist">${text.split(" · ").map(item => {
    const at = item.indexOf(": ");
    return at < 0 ? `<dd class="ws-keylist-wide">${escapeHtml(item)}</dd>`
        : `<dt>${item.slice(0, at).split(/\s*\+\s*/).map(k => `<kbd>${escapeHtml(k)}</kbd>`).join("+")}</dt><dd>${escapeHtml(item.slice(at + 2))}</dd>`;
}).join("")}</dl>`;
/** Şarkı yapısını renkli şerit olarak gösterir (giriş ekranı). Genişlikler CSSOM ile verilir (CSP). */
/** Üç çizgili enerji göstergesi; düğme içinde yalnız süs olarak kullanılır. */
const energyMeter = (level, decorative = false) => `<span class="ws-energy" data-level="${level}" ${decorative ? 'aria-hidden="true"' : `role="img" aria-label="${escapeHtml(`${t("studio.energy")}: ${t(`studio.energy.${level}`)}`)}"`}><i></i><i></i><i></i></span>`;
const strip = sections => `<span class="ws-strip" aria-hidden="true">${sections.map(s => `<i data-type="${s.type}" data-grow="${s.bars}"></i>`).join("")}</span>`;

/* ---------------- Giriş ekranı ---------------- */

/** Tarzın kısa tanıtımı: önerilen tempo, dizi ve ilk enstrümanlar. */
const styleInfo = style => {
    const st = STYLES[style];
    const names = [...new Set(st.instruments.filter(k => INSTRUMENTS[k]?.family !== "bass"))].slice(0, 4).map(k => t(`midi.instrument.${k}`));
    return t("studio.styleInfo", { bpm: st.bpm, mode: t(`midi.gen.${st.mode}`), instruments: names.join(", ") });
};

/* Kartların sırası kullanıcının sürüklediği gibi kalır; henüz sıralanmamış (yeni) çalışmalar başta durur. */
const ORDER_KEY = "studio.order";
function ordered(list) {
    let order = [];
    try { order = JSON.parse(localStorage.getItem(ORDER_KEY)) || []; } catch { /* bozuk kayıt */ }
    return [...list].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** Aynı adlı başka bir çalışma var mı (büyük/küçük harf ayrımı olmadan)? */
export const nameTaken = (name, exceptId = null) => host.compositions()
    .some(p => p.id !== exceptId && p.name.localeCompare(name, "tr", { sensitivity: "accent" }) === 0);

/** Kullanılmayan ilk "Beste n". */
function defaultName() {
    let n = 1;
    while (nameTaken(t("studio.defaultName", { n }))) n++;
    return t("studio.defaultName", { n });
}

/* ---------------- Yeni çalışma: yapı ve kanal düzenleyicileri ---------------- */

/** Giriş formunun düzenlenen hâli: bölüm planı ve kanal listesi (üstten alta). */
const plan = { template: "song", preset: "auto", style: "pop", styleChosen: false, sections: [], channels: [], edited: false, chanEdited: false };
/** "auto" dizilimi seçili tarza göre kurulur. */
const freshChannels = key => (key === "auto" ? song.styleChannels(plan.style) : song.presetChannels(key, plan.style));
function resetPlan(template = "song", preset = "auto") {
    Object.assign(plan, { template, preset, style: "pop", styleChosen: false, edited: false, chanEdited: false, sections: song.templateSections(template), channels: freshChannels(preset) });
}

/*
 * Kullanıcının kaydettiği hazır yapılar ve kanal dizilimleri aynı kodla yönetilir. Bu bilgisayarda (localStorage)
 * saklanır; kayıtlı öğenin kart anahtarı "my:<kimlik>" olur. sel/edited/items: plan'daki alan adları.
 */
const NEW_ITEM = "new";   // henüz kaydedilmemiş, sıfırdan kurulan öğe
const LIBS = {
    structure: {
        store: "studio.structures", group: "mine", radio: "studio-template", text: "studio.mine",
        sel: "template", edited: "edited", items: "sections",
        builtinName: key => t(`studio.template.${key}`),
        builtin: key => song.templateSections(key),
        blank: () => [{ type: "verse", bars: song.SECTION_TYPES.verse.bars }],
        pack: ({ type, bars }) => ({ type, bars }),
        valid: list => list.length <= song.MAX_PLAN && list.every(s => Object.hasOwn(song.SECTION_TYPES, s?.type) && song.SECTION_BARS.includes(s.bars)),
        render: () => renderPlan(),
        body: list => t("studio.plan.summary", { sections: list.length, bars: song.totalBars(list) }),
        art: list => strip(list)
    },
    channels: {
        store: "studio.lineups", group: "mychan", radio: "studio-chan-preset", text: "studio.mychan",
        sel: "preset", edited: "chanEdited", items: "channels",
        builtinName: key => t(`studio.chpreset.${key}`),
        builtin: key => freshChannels(key),
        blank: () => [{ kind: "melody", name: "", instrument: "" }],
        pack: ({ kind, name, instrument }) => ({ kind, name: name.trim(), instrument }),
        valid: list => list.every(c => Object.hasOwn(song.CHANNEL_KINDS, c?.kind) && typeof c.name === "string" && typeof c.instrument === "string") && canHold(list),
        render: () => renderChannels(),
        body: list => `${t("studio.chan.countN", { n: list.length })}: ${list.map(c => c.name || kindLabel(c.kind)).join(", ")}`,
        art: list => `<span class="ws-strip" aria-hidden="true">${list.map(c => `<i data-role="${song.CHANNEL_KINDS[c.kind].role}" data-grow="1"></i>`).join("")}</span>`
    }
};
function savedItems(lib) {
    const { store, items, valid } = LIBS[lib];
    let list = [];
    try { list = JSON.parse(localStorage.getItem(store)); } catch { /* bozuk kayıt */ }
    return (Array.isArray(list) ? list : []).filter(x => typeof x?.id === "string" && typeof x.name === "string"
        && Array.isArray(x[items]) && x[items].length > 0 && valid(x[items]));
}
const storeItems = (lib, list) => localStorage.setItem(LIBS[lib].store, JSON.stringify(list));
const savedItem = (lib, key) => (key.startsWith("my:") ? savedItems(lib).find(x => `my:${x.id}` === key) : null);
/** Seçili öğenin özet kartındaki adı; elle değiştirildiyse belirtilir. */
function chosenName(lib) {
    const { sel, edited, text, builtinName } = LIBS[lib], key = plan[sel];
    if (key === NEW_ITEM) return t(`${text}.new`);
    return (savedItem(lib, key)?.name ?? builtinName(key)) + (plan[edited] ? ` (${t("studio.plan.edited")})` : "");
}

const kindLabel = k => t(`studio.kind.${k}`);
const kindOptions = current => song.KIND_GROUPS.map(g => group(t(`studio.kindgroup.${g}`),
    Object.keys(song.CHANNEL_KINDS).filter(k => song.CHANNEL_KINDS[k].group === g).map(k => option(k, kindLabel(k), current)).join(""))).join("");
/** Kanal adları: boş bırakılan türün adını alır, aynı ad yinelenirse numaralanır. */
function resolvedChannels() {
    const seen = new Map();
    return plan.channels.map(c => {
        const base = c.name.trim() || kindLabel(c.kind);
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        return { ...c, name: n > 1 ? `${base} ${n}` : base };
    });
}

const planChip = (sec, i, n) => `
    <li class="studio-plan-item" data-type="${sec.type}" data-i="${i}">
        <span class="studio-plan-no" aria-hidden="true">${i + 1}</span>
        <select name="plan-type" data-i="${i}" aria-label="${escapeHtml(t("studio.plan.item", { n: i + 1 }))}">${Object.keys(song.SECTION_TYPES).map(k => option(k, t(`studio.section.${k}`), sec.type)).join("")}</select>
        <select name="plan-bars" data-i="${i}" aria-label="${escapeHtml(t("midi.gen.bars"))} ${i + 1}">${song.SECTION_BARS.map(b => option(b, t("midi.gen.barsN", { n: b }), sec.bars)).join("")}</select>
        <span class="studio-row-btns">
            <button type="button" class="btn btn-ghost btn-icon" data-plan-act="left" data-i="${i}" aria-label="${escapeHtml(t("studio.moveLeft"))}" title="${escapeHtml(t("studio.moveLeft"))}"${i === 0 ? " disabled" : ""}>←</button>
            <button type="button" class="btn btn-ghost btn-icon" data-plan-act="right" data-i="${i}" aria-label="${escapeHtml(t("studio.moveRight"))}" title="${escapeHtml(t("studio.moveRight"))}"${i === n - 1 ? " disabled" : ""}>→</button>
            <button type="button" class="btn btn-ghost btn-icon" data-plan-act="remove" data-i="${i}" aria-label="${escapeHtml(t("studio.remove"))}" title="${escapeHtml(t("studio.remove"))}"${n < 2 ? " disabled" : ""}>${ICONS.trash}</button>
        </span>
    </li>`;

const chanRow = (c, i, n) => {
    const kind = song.CHANNEL_KINDS[c.kind];
    const label = t("studio.chan.item", { n: i + 1 });
    const btn = (act, text, key, off) => `<button type="button" class="btn btn-ghost btn-icon" data-chan-act="${act}" data-i="${i}" aria-label="${escapeHtml(t(key, { n: i + 1 }))}" title="${escapeHtml(t(key, { n: i + 1 }))}"${off ? " disabled" : ""}>${text}</button>`;
    return `
    <li class="studio-chan" data-role="${kind.role}" data-i="${i}">
        <span class="studio-chan-no" aria-hidden="true">${i + 1}</span>
        <input type="text" name="chan-name" data-i="${i}" maxlength="30" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(kindLabel(c.kind))}" value="${escapeHtml(c.name)}" aria-label="${escapeHtml(`${label}: ${t("studio.chan.name")}`)}">
        <select name="chan-kind" data-i="${i}" aria-label="${escapeHtml(`${label}: ${t("studio.chan.kind")}`)}">${kindOptions(c.kind)}</select>
        <select name="chan-inst" data-i="${i}" aria-label="${escapeHtml(`${label}: ${t(kind.role === "drums" ? "midi.instrument.drums" : "midi.instrument")}`)}">${option("", t("studio.chan.instAuto"), c.instrument || "")}${instOptions(kind.role, c.instrument || "")}</select>
        <span class="studio-row-btns">${btn("up", "↑", "studio.chan.up", i === 0)}${btn("down", "↓", "studio.chan.down", i === n - 1)}${btn("remove", ICONS.trash, "studio.chan.remove", n < 2)}</span>
    </li>`;
};

let formEl = null;
function renderPlan(focus) {
    const list = formEl.querySelector(".studio-plan-list");
    list.innerHTML = plan.sections.map((sec, i) => planChip(sec, i, plan.sections.length)).join("");
    paintPlanSummary();
    formEl.querySelector("[data-plan-add]").disabled = plan.sections.length >= song.MAX_PLAN;
    if (focus) (list.querySelector(focus) || list.querySelector("select"))?.focus();
}
function paintPlanSummary() {
    formEl.querySelector('[data-studio="plan-summary"]').textContent = t("studio.plan.summary", { sections: plan.sections.length, bars: song.totalBars(plan.sections) });
    paintSummaries();
}
/** Formdaki iki özet kartı: seçili yapı ve kanal dizilimi. Ayrıntılar pencerelerde düzenlenir. */
function paintSummaries() {
    const box = formEl.querySelector('[data-studio="structure-summary"]');
    const name = chosenName("structure");
    // Bölüm adları şeridin üstünde, kendi genişliğinde (yer yoksa gizlenir).
    const labels = `<span class="sh-plan-names" aria-hidden="true">${plan.sections.map(s => `<i data-type="${s.type}" data-grow="${s.bars}">${escapeHtml(typeName(s.type))}</i>`).join("")}</span>`;
    box.innerHTML = `<span class="sh-sum-line"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(t("studio.plan.summary", { sections: plan.sections.length, bars: song.totalBars(plan.sections) }))}</span></span>${labels}${strip(plan.sections)}`;
    for (const i of box.querySelectorAll("[data-grow]")) i.style.flexGrow = i.dataset.grow;
    const chans = formEl.querySelector('[data-studio="chan-summary"]');
    chans.innerHTML = `<span class="sh-sum-line"><strong>${escapeHtml(chosenName("channels"))}</strong><span>${escapeHtml(t("studio.chan.count", { n: plan.channels.length, max: song.MAX_PARTS }))}</span></span>
        <span class="studio-chips">${resolvedChannels().map(c => `<span class="studio-chip" data-role="${song.CHANNEL_KINDS[c.kind].role}">${escapeHtml(c.name)}</span>`).join("")}</span>`;
    renderInstruments();
}
const instName = (role, key) => t(`midi.${role === "drums" ? "kit" : "instrument"}.${key}`);
/** 4. adım: her kanalın enstrümanı. Boş seçim tarzın (ya da kanal türünün) varsayılanıdır. */
function renderInstruments() {
    const list = formEl.querySelector(".studio-inst-list");
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.i : null;
    list.innerHTML = resolvedChannels().map((c, i) => {
        const { role } = song.CHANNEL_KINDS[c.kind];
        // Dizilimin kendi enstrümanı da (ör. cazda vibrafon) varsayılandır; yalnız kullanıcının seçtiği ayrı gösterilir.
        const auto = t("studio.inst.auto", { name: instName(role, song.channelInstrument(plan.style, { kind: c.kind, instrument: c.base ?? c.instrument })) });
        const picked = c.base === undefined ? "" : c.instrument;
        const play = escapeHtml(t("studio.inst.play", { track: c.name }));
        return `
        <li class="studio-chan studio-inst${picked ? " is-picked" : ""}" data-role="${role}">
            <span class="studio-inst-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
            <select name="inst-pick" data-i="${i}" aria-label="${escapeHtml(t("midi.instrument.for", { track: c.name }))}">${option("", auto, picked)}${instOptions(role, picked)}</select>
            <button type="button" class="btn btn-ghost btn-icon btn-small" data-inst-play="${i}" aria-label="${play}" title="${play}">${ICONS.play}</button>
        </li>`;
    }).join("");
    formEl.querySelector("[data-inst-reset]").disabled = plan.channels.every(c => c.base === undefined);
    if (focused !== null) list.querySelector(`[data-i="${focused}"]`)?.focus();
}
/** Kanalın o anki enstrümanını formdaki tonda kısaca dinletir. */
function auditionChannel(c) {
    audition(channelSound(c));
}
function channelSound(c) {
    const value = name => formEl.querySelector(`[name="studio-new-${name}"]`).value;
    return { instrument: song.channelInstrument(plan.style, c), role: song.CHANNEL_KINDS[c.kind].role, key: Number(value("key")), mode: value("mode") };
}
/** İlk değişiklikte dizilimin kendi enstrümanı saklanır: "Varsayılana dön" onu geri getirir. */
function setInstrument(c, instrument) {
    c.base ??= c.instrument;
    c.instrument = instrument || c.base;
    if (!instrument) delete c.base;
}
function renderChannels(focus) {
    const list = formEl.querySelector(".studio-chan-list");
    list.innerHTML = plan.channels.map((c, i) => chanRow(c, i, plan.channels.length)).join("");
    const full = plan.channels.length >= song.MAX_PARTS;
    formEl.querySelector('[data-studio="chan-count"]').textContent = t("studio.chan.count", { n: plan.channels.length, max: song.MAX_PARTS });
    formEl.querySelector("[data-chan-add]").disabled = full;
    paintSummaries();
    if (focus) (list.querySelector(focus) || list.querySelector("select"))?.focus();
}
const canHold = list => song.fitsChannels(list.map(c => song.CHANNEL_KINDS[c.kind].role));

function bindBuilder(scope) {
    const form = scope;   // özet kartları ve iki pencere aynı kökte; olaylar kökten dinlenir
    formEl = scope;
    renderPlan();
    renderChannels();
    form.addEventListener("click", e => {
        const instMode = e.target.closest("[data-inst-mode]");
        if (instMode) {
            for (const b of instMode.parentElement.children) b.setAttribute("aria-pressed", String(b === instMode));
            return;
        }
        const real = e.target.closest("[data-inst-realistic]");
        if (real) {
            const on = !isRealistic();
            setRealistic(on);
            real.setAttribute("aria-pressed", String(on));
            midi.announceSamples(plan.channels.map(c => auditionTrack(channelSound(c))), true);
            return;
        }
        const play = e.target.closest("[data-inst-play]");
        if (play) { auditionChannel(plan.channels[play.dataset.instPlay]); return; }
        const shuffle = e.target.closest("[data-inst-shuffle]");
        if (shuffle || e.target.closest("[data-inst-reset]")) {
            const anything = form.querySelector('[data-inst-mode="any"]').getAttribute("aria-pressed") === "true";
            for (const c of plan.channels) {
                if (shuffle) setInstrument(c, song.shuffleInstrument(plan.style, c, anything));
                else if (c.base !== undefined) { c.instrument = c.base; delete c.base; }
            }
            renderChannels();
            // "Varsayılana dön" artık pasif: odak kaybolmasın.
            if (!shuffle) form.querySelector("[data-inst-shuffle]").focus();
            return;
        }
        const open = e.target.closest("[data-studio-dialog]");
        if (open) { form.querySelector(`#studio-${open.dataset.studioDialog}-dialog`).showModal(); return; }
        if (e.target.closest("[data-studio-close]")) { e.target.closest("dialog").close(); return; }
        if (e.target.closest("[data-mine-new]")) { newItem(e.target.closest("[data-mine-new]").dataset.mineNew); return; }
        if (e.target.closest("[data-mine-save]")) { saveItem(e.target.closest(".studio-save").dataset.lib); return; }
        const mine = e.target.closest("[data-mine-act]");
        if (mine) {
            e.preventDefault();   // düğme kart etiketinin içinde: kart ayrıca seçilmesin
            const { lib, id, mineAct } = mine.dataset;
            if (mineAct === "remove") removeItem(lib, id);
            else { applyItem(lib, `my:${id}`); libDialog(lib).showModal(); }
            return;
        }
        const tab = e.target.closest("[data-studio-group]");
        if (tab) {
            const box = tab.closest(".sh-step-body");
            for (const b of box.querySelectorAll("[data-studio-group]")) b.setAttribute("aria-pressed", String(b === tab));
            for (const c of box.querySelectorAll(".studio-template")) c.hidden = c.dataset.group !== tab.dataset.studioGroup;
            return;
        }
        const planAct = e.target.closest("[data-plan-act]");
        if (planAct) {
            const i = Number(planAct.dataset.i), act = planAct.dataset.planAct, list = plan.sections;
            plan.edited = true;
            if (act === "remove" && list.length > 1) { list.splice(i, 1); renderPlan(`[data-i="${Math.min(i, list.length - 1)}"][data-plan-act="remove"]`); }
            else if (act === "left" && i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; renderPlan(`[data-i="${i - 1}"][data-plan-act="left"]:not(:disabled)`); }
            else if (act === "right" && i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; renderPlan(`[data-i="${i + 1}"][data-plan-act="right"]:not(:disabled)`); }
            return;
        }
        if (e.target.closest("[data-plan-add]")) {
            if (plan.sections.length >= song.MAX_PLAN) return;
            const type = form.querySelector('[name="studio-plan-add-type"]').value;
            plan.edited = true;
            plan.sections.push({ type, bars: song.SECTION_TYPES[type].bars });
            renderPlan(`[data-i="${plan.sections.length - 1}"][name="plan-type"]`);
            return;
        }
        const chanAct = e.target.closest("[data-chan-act]");
        if (chanAct) {
            const i = Number(chanAct.dataset.i), act = chanAct.dataset.chanAct, list = plan.channels;
            if (act === "remove" && list.length > 1) list.splice(i, 1);
            else if (act === "up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
            else if (act === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
            else return;
            plan.chanEdited = true;
            const to = act === "up" ? i - 1 : act === "down" ? i + 1 : Math.min(i, list.length - 1);
            renderChannels(`[data-i="${to}"][data-chan-act="${act}"]:not(:disabled)`);
            return;
        }
        if (e.target.closest("[data-chan-add]")) {
            const kind = form.querySelector('[name="studio-chan-add-kind"]').value;
            const next = [...plan.channels, { kind, name: "", instrument: "" }];
            if (!canHold(next)) { toast(t("studio.chan.max", { max: song.MAX_PARTS }), { error: true }); return; }
            plan.channels = next;
            plan.chanEdited = true;
            renderChannels(`[data-i="${next.length - 1}"][name="chan-name"]`);
        }
    });
    form.addEventListener("input", e => {
        if (e.target.name === "studio-mine-name") { e.target.removeAttribute("aria-invalid"); e.target.closest(".studio-save").querySelector("[role=alert]").textContent = ""; }
        else if (e.target.name === "chan-name") { plan.channels[Number(e.target.dataset.i)].name = e.target.value; plan.chanEdited = true; paintSummaries(); }
    });
    form.addEventListener("keydown", e => {
        if (e.target.name === "studio-mine-name" && e.key === "Enter") { e.preventDefault(); saveItem(e.target.closest(".studio-save").dataset.lib); }
    });
    form.addEventListener("change", e => {
        const { name, value } = e.target, i = Number(e.target.dataset.i);
        if (name === "studio-template") applyItem("structure", value);
        else if (name === "plan-type") { plan.edited = true; plan.sections[i].type = value; paintSummaries(); e.target.closest("li").dataset.type = value; }
        else if (name === "plan-bars") { plan.edited = true; plan.sections[i].bars = Number(value); paintPlanSummary(); }
        else if (name === "studio-chan-preset") applyItem("channels", value);
        else if (name === "chan-inst") { Object.assign(plan.channels[i], { instrument: value, base: "" }); plan.chanEdited = true; paintSummaries(); }
        else if (name === "inst-pick") {
            setInstrument(plan.channels[i], value);
            auditionChannel(plan.channels[i]);
            renderChannels();
        }
        else if (name === "chan-kind") {
            const next = plan.channels.map((c, n) => (n === i ? { ...c, kind: value, instrument: "", base: undefined, in: undefined } : c));
            if (!canHold(next)) { toast(t("studio.chan.max", { max: song.MAX_PARTS }), { error: true }); renderChannels(`[data-i="${i}"][name="chan-kind"]`); return; }
            plan.channels = next;
            plan.chanEdited = true;
            renderChannels(`[data-i="${i}"][name="chan-kind"]`);
        } else return;
    });
}
const libDialog = lib => formEl.querySelector(`#studio-${lib}-dialog`);
const libTab = group => formEl.querySelector(`[data-studio-group="${group}"]`);

/** Hazır ya da kayıtlı bir kartı seçer. */
function applyItem(lib, key) {
    const { sel, edited, items, radio, builtin, render } = LIBS[lib];
    const saved = savedItem(lib, key);
    Object.assign(plan, { [sel]: key, [edited]: false, [items]: saved ? saved[items].map(x => ({ ...x })) : builtin(key) });
    const input = formEl.querySelector(`input[name="${radio}"][value="${key}"]`);
    input.checked = true;
    const card = input.closest(".studio-template");
    if (card.hidden) libTab(card.dataset.group).click();
    render();
    paintSaveBar(lib);
}

/** Penceredeki kaydetme satırı: kayıtlı bir öğe seçiliyse onu günceller, değilse yenisini kaydeder. */
function paintSaveBar(lib) {
    const { sel, text } = LIBS[lib], mine = savedItem(lib, plan[sel]), box = libDialog(lib).querySelector(".studio-save");
    const input = box.querySelector("input");
    input.value = mine?.name ?? "";
    input.removeAttribute("aria-invalid");
    box.querySelector("[role=alert]").textContent = "";
    box.querySelector("button span").textContent = t(mine ? "studio.mine.update" : `${text}.save`);
}

/** Sıfırdan bir öğeyle düzenleme penceresini açar. */
function newItem(lib) {
    const { sel, edited, items, radio, group, blank, render } = LIBS[lib];
    Object.assign(plan, { [sel]: NEW_ITEM, [edited]: true, [items]: blank() });
    for (const r of formEl.querySelectorAll(`input[name="${radio}"]`)) r.checked = false;
    libTab(group).click();
    render();
    paintSaveBar(lib);
    libDialog(lib).showModal();
}

function saveItem(lib) {
    const { sel, items, text, pack } = LIBS[lib], box = libDialog(lib).querySelector(".studio-save"), input = box.querySelector("input");
    const name = input.value.trim(), list = savedItems(lib), old = savedItem(lib, plan[sel]);
    const taken = list.some(x => x.id !== old?.id && x.name.localeCompare(name, "tr", { sensitivity: "accent" }) === 0);
    if (!name || taken) {
        box.querySelector("[role=alert]").textContent = t(name ? `${text}.taken` : "studio.mine.needName", { name });   // bildirim pencerenin arkasında kalırdı
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
    }
    const item = { id: old?.id ?? crypto.randomUUID(), name, [items]: plan[items].map(pack) };
    storeItems(lib, old ? list.map(x => (x.id === old.id ? item : x)) : [...list, item]);
    renderCards(lib);
    applyItem(lib, `my:${item.id}`);
    libDialog(lib).close();
    toast(t(`${text}.saved`, { name }), { kind: "success" });
}

function removeItem(lib, id) {
    const { sel, edited, text } = LIBS[lib], list = savedItems(lib), at = list.findIndex(x => x.id === id);
    if (at < 0) return;
    const [item] = list.splice(at, 1);
    storeItems(lib, list);
    // Silinen öğe seçiliyse içeriği formda kalır; yalnız kaydı gider.
    if (plan[sel] === `my:${id}`) Object.assign(plan, { [sel]: NEW_ITEM, [edited]: true });
    const repaint = () => { if (formEl?.isConnected) { renderCards(lib); paintSummaries(); paintSaveBar(lib); } };
    repaint();
    formEl.querySelector(`.studio-template[data-mine-new="${lib}"]`)?.focus();
    toast(t(`${text}.removed`, { name: item.name }), {
        kind: "undo", action: { label: t("toast.undo"), run: () => {
            const now = savedItems(lib);
            now.splice(at, 0, item);
            storeItems(lib, now);
            repaint();
        } }
    });
}

/** Kayıtlı öğelerin kartları ve sonda "yeni" kartı. */
const savedCards = (lib, hidden) => {
    const { sel, items, group, radio, text, body, art } = LIBS[lib];
    const btn = (x, act, key, icon) => `<button type="button" class="btn btn-ghost btn-icon btn-small" data-mine-act="${act}" data-lib="${lib}" data-id="${escapeHtml(x.id)}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(`${x.name}: ${t(key)}`)}">${icon}</button>`;
    const saved = savedItems(lib);
    return saved.map(x => `
        <label class="choice studio-template is-mine" data-group="${group}"${hidden ? " hidden" : ""}>
            <input type="radio" name="${radio}" value="my:${escapeHtml(x.id)}"${plan[sel] === `my:${x.id}` ? " checked" : ""}>
            <span class="choice-title">${escapeHtml(x.name)}</span>
            <span class="choice-body">${escapeHtml(body(x[items]))}</span>
            <span class="studio-mine-btns">${btn(x, "edit", "studio.mine.edit", ICONS.rename)}${btn(x, "remove", `${text}.remove`, ICONS.trash)}</span>
            ${art(x[items])}
        </label>`).join("") + `
        <button type="button" class="studio-template studio-template-new" data-group="${group}" data-mine-new="${lib}"${hidden ? " hidden" : ""}>${ICONS.plus}<span>${escapeHtml(t(`${text}.new`))}</span>${saved.length ? "" : `<small>${escapeHtml(t(`${text}.empty`))}</small>`}</button>`;
};
function renderCards(lib) {
    const { group } = LIBS[lib], tab = libTab(group), box = tab.closest(".sh-step-body").querySelector(".studio-templates");
    for (const c of box.querySelectorAll(`[data-group="${group}"]`)) c.remove();
    box.insertAdjacentHTML("beforeend", savedCards(lib, tab.getAttribute("aria-pressed") !== "true"));
    for (const i of box.querySelectorAll("[data-grow]")) i.style.flexGrow = i.dataset.grow;
}
/** Düzenleme penceresinin altındaki "hazır olarak kaydet" satırı. */
const saveBar = lib => `
                <div class="studio-save" data-lib="${lib}">
                    <label class="select-field"><span class="field-label">${escapeHtml(t(`${LIBS[lib].text}.name`))}</span>
                        <input type="text" name="studio-mine-name" maxlength="40" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(t(`${LIBS[lib].text}.placeholder`))}" aria-describedby="studio-${lib}-save-error"></label>
                    <button type="button" class="btn" data-mine-save>${ICONS.check}<span>${escapeHtml(t(`${LIBS[lib].text}.save`))}</span></button>
                    <p class="studio-save-error" id="studio-${lib}-save-error" role="alert"></p>
                </div>`;

/** Giriş formunda numaralı bir adım: başlık, isteğe bağlı sağdaki düğme ve gövde. */
const step = (n, title, body, tool = "") => `
    <section class="sh-step" aria-labelledby="sh-step-${n}">
        <header class="sh-step-head">
            <span class="sh-step-no" aria-hidden="true">${n}</span>
            <h3 id="sh-step-${n}">${escapeHtml(title)}</h3>
            ${tool}
        </header>
        <div class="sh-step-body">${body}</div>
    </section>`;

/** Çalışma kartı: ad ve tarih, yapı şeridi, tarz · ton · tempo. */
const workCard = p => `
    <li><button type="button" class="studio-item" draggable="true" data-studio-open="${p.id}" aria-haspopup="menu">
        <span class="studio-item-top">
            <span class="studio-item-name">${escapeHtml(p.name)}</span>
            <span class="studio-item-date">${escapeHtml(formatDate(p.updatedAt))}</span>
        </span>
        ${strip(p.arrangement.sections)}
        <span class="studio-item-meta">${escapeHtml([
            t(`midi.gen.style.${p.arrangement.style}`), `${KEY_NAMES[p.arrangement.key]} ${t(`midi.gen.${p.arrangement.mode}`)}`, `${bpmOf(p)} BPM`
        ].join(" · "))}</span>
    </button></li>`;

export function homeMarkup() {
    const list = ordered(host.compositions());
    resetPlan();
    const groups = Object.keys(song.TEMPLATE_GROUPS);
    const templates = groups.flatMap(g => song.TEMPLATE_GROUPS[g].map(k => `
        <label class="choice studio-template" data-group="${g}"${g === groups[0] ? "" : " hidden"}>
            <input type="radio" name="studio-template" value="${k}"${k === plan.template ? " checked" : ""}>
            <span class="choice-title">${escapeHtml(t(`studio.template.${k}`))}</span>
            <span class="choice-body">${escapeHtml(t(`studio.template.${k}.body`))}</span>
            ${strip(song.templateSections(k))}
        </label>`)).join("") + savedCards("structure", true);
    const groupTabs = [...groups, "mine"].map((g, i) => `<button type="button" data-studio-group="${g}" aria-pressed="${i === 0}">${escapeHtml(t(`studio.templateGroup.${g}`))}</button>`).join("");
    const lineups = ["auto", ...Object.keys(song.CHANNEL_PRESETS)].map(k => `
        <label class="choice studio-template" data-group="ready">
            <input type="radio" name="studio-chan-preset" value="${k}"${k === plan.preset ? " checked" : ""}>
            <span class="choice-title">${escapeHtml(t(`studio.chpreset.${k}`))}</span>
            <span class="choice-body">${escapeHtml(LIBS.channels.body(freshChannels(k)))}</span>
            ${LIBS.channels.art(freshChannels(k))}
        </label>`).join("") + savedCards("channels", true);
    const lineupTabs = ["ready", "mychan"].map((g, i) => `<button type="button" data-studio-group="${g}" aria-pressed="${i === 0}">${escapeHtml(t(`studio.templateGroup.${g}`))}</button>`).join("");
    const newBtn = lib => `<button type="button" class="btn btn-small btn-ghost sh-step-tool" data-mine-new="${lib}">${ICONS.plus}<span>${escapeHtml(t(`${LIBS[lib].text}.new`))}</span></button>`;
    const typeOptions = Object.keys(song.SECTION_TYPES).map(k => option(k, t(`studio.section.${k}`), "intro")).join("");
    const addKinds = kindOptions("melody");
    const editBtn = (dialog, key) => `<button type="button" class="btn btn-small btn-ghost sh-step-tool" data-studio-dialog="${dialog}">${ICONS.rename}<span>${escapeHtml(t(key))}</span></button>`;
    // Çalışma varsa liste formdan önce gelir: dar pencerede uzun formun altında kalmasın (geniş pencerede sağ sütunda).
    const recent = `
            <aside class="sh-recent" aria-labelledby="studio-recent">
                <header class="sh-recent-head">
                    <h2 id="studio-recent">${escapeHtml(t("studio.recent"))}</h2>
                    <span class="sh-count">${list.length}</span>
                </header>
                ${list.length ? `
                <p class="sh-note">${escapeHtml(t("studio.recentHint"))}</p>
                <div class="studio-select-bar" hidden>
                    <span class="studio-select-count" role="status" aria-live="polite"></span>
                    <button type="button" class="btn btn-small btn-ghost" data-studio-select-all>${escapeHtml(t("studio.selectAll"))}</button>
                    <button type="button" class="btn btn-small btn-danger" data-studio-select-delete>${ICONS.trash}<span>${escapeHtml(t("studio.deleteSelected"))}</span></button>
                    <button type="button" class="btn btn-small" data-studio-select-cancel>${escapeHtml(t("studio.selectCancel"))}</button>
                </div>
                <ul class="studio-list">${list.map(workCard).join("")}</ul>` : `
                <div class="sh-empty">${ICONS.midi}<p>${escapeHtml(t("studio.empty"))}</p></div>`}
            </aside>`;
    return `
        <div class="main-inner studio-home" id="studio-home">
            <header class="sh-hero">
                <div class="sh-hero-text">
                    <h1>${escapeHtml(t("studio.title"))}</h1>
                    <p>${escapeHtml(t("studio.intro"))}</p>
                </div>
            </header>
            <div class="sh-layout">
            ${list.length ? recent : ""}
            <form id="studio-new" class="sh-new" novalidate aria-labelledby="sh-new-title">
                <header class="sh-new-head">
                    <h2 id="sh-new-title">${escapeHtml(t("studio.new"))}</h2>
                    <p>${escapeHtml(t("studio.newHint"))}</p>
                </header>
                ${step(1, t("studio.step.sound"), `
                    <div class="studio-fields">
                        ${select("studio-new-style", styleOptions("pop"), t("midi.gen.style"))}
                        ${select("studio-new-key", keyOptions(0), t("midi.gen.key"))}
                        ${select("studio-new-mode", modeOptions("pop", "major"), t("midi.gen.mode"))}
                        <label class="select-field"><span class="field-label">${escapeHtml(t("studio.tempo"))}</span>
                            <input type="number" name="studio-new-bpm" min="40" max="240" value="${STYLES.pop.bpm}"></label>
                        ${select("studio-new-stereo", ["stereo", "mono"].map(k => option(k, t(`studio.stereo.${k}`), "stereo")).join(""), t("studio.stereo"))}
                    </div>
                    <p class="sh-note studio-style-info" data-studio="style-info">${escapeHtml(styleInfo("pop"))}</p>`)}
                ${step(2, t("studio.template"), `
                    <div class="ws-seg studio-group-tabs" role="group" aria-label="${escapeHtml(t("studio.template"))}" data-cols="${groups.length + 1}">${groupTabs}</div>
                    <div class="studio-templates" role="radiogroup" aria-label="${escapeHtml(t("studio.template"))}">${templates}</div>
                    <div class="sh-summary" data-studio="structure-summary"></div>`,
                    newBtn("structure") + editBtn("structure", "studio.structure.edit"))}
                ${step(3, t("studio.chan"), `
                    <div class="ws-seg sh-lineup-tabs" role="group" aria-label="${escapeHtml(t("studio.chan.preset"))}" data-cols="2">${lineupTabs}</div>
                    <div class="studio-templates" role="radiogroup" aria-label="${escapeHtml(t("studio.chan.preset"))}">${lineups}</div>
                    <div class="sh-summary" data-studio="chan-summary"></div>`, newBtn("channels") + editBtn("channels", "studio.chan.edit"))}
                ${step(4, t("studio.step.inst"), `
                    <div class="studio-inst-tools">
                        <span class="field-label" aria-hidden="true">${escapeHtml(t("studio.inst.mode"))}</span>
                        <div class="ws-seg" role="group" aria-label="${escapeHtml(t("studio.inst.mode"))}" data-cols="2">${["style", "any"].map((m, i) => `<button type="button" data-inst-mode="${m}" aria-pressed="${i === 0}">${escapeHtml(t(`studio.inst.${m}`))}</button>`).join("")}</div>
                        <button type="button" class="btn btn-small" data-inst-shuffle>${DICE_ICON}<span>${escapeHtml(t("studio.inst.shuffle"))}</span></button>
                        <button type="button" class="btn btn-small btn-ghost" data-inst-reset>${escapeHtml(t("studio.inst.reset"))}</button>
                    </div>
                    <ul class="studio-inst-list" aria-label="${escapeHtml(t("studio.step.inst"))}"></ul>`,
                    `<button type="button" class="studio-switch sh-step-tool" data-inst-realistic aria-pressed="${isRealistic()}" title="${escapeHtml(t("midi.realistic.hint"))}"><span>${escapeHtml(t("midi.realistic"))}</span><i aria-hidden="true"></i></button>`)}
                ${step(5, t("studio.creativity"), `
                    <label class="ws-field studio-creativity"><span class="ws-field-head"><span class="visually-hidden">${escapeHtml(t("studio.creativity"))}</span><output data-studio="new-creativity">${creativityText(song.GROOVE_DEFAULTS.creativity)}</output></span>
                        <input type="range" name="studio-new-creativity" min="0" max="100" step="5" value="${song.GROOVE_DEFAULTS.creativity}"></label>
                    <p class="sh-note">${escapeHtml(t("studio.creativityHint"))}</p>`)}
                <footer class="sh-create">
                    <label class="select-field studio-name"><span class="field-label">${escapeHtml(t("studio.name"))}</span>
                        <input type="text" name="studio-name" maxlength="100" autocomplete="off" spellcheck="false" value="${escapeHtml(defaultName())}"></label>
                    <div class="sh-create-actions">
                        <button class="btn btn-large" type="button" data-studio-surprise title="${escapeHtml(t("studio.surpriseHint"))}">${DICE_ICON}<span>${escapeHtml(t("studio.surprise"))}</span></button>
                        <button class="btn btn-primary btn-large" type="submit">${ICONS.plus}<span>${escapeHtml(t("studio.create"))}</span></button>
                    </div>
                </footer>
            </form>
            ${list.length ? "" : recent}
            </div>
            <dialog id="studio-structure-dialog" class="dialog dialog-wide dialog-chart" aria-labelledby="studio-structure-title">
                <h2 id="studio-structure-title" class="dialog-title">${escapeHtml(t("studio.structure.edit"))}</h2>
                <div class="studio-dlg-body">
                    <div class="studio-plan">
                        <div class="studio-plan-head">
                            <span class="field-label">${escapeHtml(t("studio.plan"))}</span>
                            <span class="field-hint" data-studio="plan-summary" role="status"></span>
                        </div>
                        <ol class="studio-plan-list" aria-label="${escapeHtml(t("studio.plan"))}"></ol>
                        <div class="studio-add">
                            <label class="select-field"><span class="field-label">${escapeHtml(t("studio.sectionType"))}</span><select name="studio-plan-add-type">${typeOptions}</select></label>
                            <button type="button" class="btn" data-plan-add>${ICONS.plus}<span>${escapeHtml(t("studio.plan.add"))}</span></button>
                        </div>
                    </div>
                </div>${saveBar("structure")}
                <div class="dialog-actions"><button type="button" class="btn btn-primary" data-studio-close>${escapeHtml(t("studio.setup.done"))}</button></div>
            </dialog>
            <dialog id="studio-channels-dialog" class="dialog dialog-wide dialog-chart" aria-labelledby="studio-channels-title">
                <h2 id="studio-channels-title" class="dialog-title">${escapeHtml(t("studio.chan"))} <span class="studio-chan-count" data-studio="chan-count"></span></h2>
                <div class="studio-dlg-body">
                    <p class="field-hint">${escapeHtml(t("studio.chan.hint"))}</p>
                    <ol class="studio-chan-list" aria-label="${escapeHtml(t("studio.chan"))}"></ol>
                    <div class="studio-add">
                        <label class="select-field"><span class="field-label">${escapeHtml(t("studio.chan.addKind"))}</span><select name="studio-chan-add-kind">${addKinds}</select></label>
                        <button type="button" class="btn" data-chan-add>${ICONS.plus}<span>${escapeHtml(t("studio.chan.add"))}</span></button>
                    </div>
                </div>${saveBar("channels")}
                <div class="dialog-actions"><button type="button" class="btn btn-primary" data-studio-close>${escapeHtml(t("studio.setup.done"))}</button></div>
            </dialog>
        </div>`;
}

/** Çalışma kartları: sağ tık menüsü, sürükleyerek (ya da Alt+↑↓) sıralama, F2 ve Delete. */
function bindList(list) {
    let row = null;   // sürüklenen satır
    const card = e => e.target.closest?.(".studio-item");
    const save = () => localStorage.setItem(ORDER_KEY, JSON.stringify([...list.querySelectorAll(".studio-item")].map(b => b.dataset.studioOpen)));
    // Çoklu seçim: karta uzun basınca açılır; sonra kartlara dokunmak seçimi değiştirir.
    const bar = list.parentElement.querySelector(".studio-select-bar");
    const cardsAll = () => [...list.querySelectorAll(".studio-item")];
    const chosen = () => cardsAll().filter(b => b.classList.contains("is-selected"));
    const selecting = () => list.classList.contains("is-selecting");
    const paint = () => {
        const n = chosen().length;
        bar.hidden = !selecting();
        bar.querySelector(".studio-select-count").textContent = t("studio.selectedCount", { n });
        bar.querySelector("[data-studio-select-delete]").disabled = n === 0;
    };
    const toggle = (btn, on = !btn.classList.contains("is-selected")) => {
        btn.classList.toggle("is-selected", on);
        btn.setAttribute("aria-pressed", String(on));
    };
    const enter = btn => {
        list.classList.add("is-selecting");
        for (const b of cardsAll()) { b.draggable = false; b.setAttribute("aria-pressed", String(b.classList.contains("is-selected"))); }
        if (btn) toggle(btn, true);
        paint();
    };
    const leave = () => {
        list.classList.remove("is-selecting");
        for (const b of cardsAll()) { b.draggable = true; b.classList.remove("is-selected"); b.removeAttribute("aria-pressed"); }
        paint();
    };
    const removeChosen = async () => {
        const ids = chosen().map(b => b.dataset.studioOpen);
        if (!ids.length) return;
        await host.remove(ids);
        if (list.isConnected) leave();
    };
    let pressTimer = 0, pressX = 0, pressY = 0, justPressed = false;
    const cancelPress = () => { clearTimeout(pressTimer); pressTimer = 0; };
    list.addEventListener("pointerdown", e => {
        const btn = card(e);
        if (!btn || e.button !== 0 || selecting()) return;
        pressX = e.clientX; pressY = e.clientY;
        pressTimer = setTimeout(() => { pressTimer = 0; justPressed = true; enter(btn); }, 500);
    });
    list.addEventListener("pointermove", e => { if (pressTimer && Math.hypot(e.clientX - pressX, e.clientY - pressY) > 6) cancelPress(); });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) list.addEventListener(type, cancelPress);
    // Uzun basışın bıraktığı tıklama kartı açmasın; seçim modunda tıklama seçimi değiştirir.
    list.addEventListener("click", e => {
        const btn = card(e);
        if (!btn) return;
        if (justPressed) { justPressed = false; e.stopPropagation(); e.preventDefault(); return; }
        if (selecting()) { e.stopPropagation(); e.preventDefault(); toggle(btn); paint(); }
    }, true);
    bar.addEventListener("click", e => {
        if (e.target.closest("[data-studio-select-cancel]")) { leave(); }
        else if (e.target.closest("[data-studio-select-all]")) {
            const all = chosen().length < cardsAll().length;
            for (const b of cardsAll()) toggle(b, all);
            paint();
        } else if (e.target.closest("[data-studio-select-delete]")) removeChosen();
    });
    list.addEventListener("contextmenu", e => {
        const btn = card(e);
        if (!btn) return;
        e.preventDefault();
        if (selecting()) return;
        const id = btn.dataset.studioOpen;
        const r = btn.getBoundingClientRect();
        openMenu({
            x: e.clientX || r.left, y: e.clientY || r.bottom, restoreFocus: btn, title: btn.querySelector(".studio-item-name").textContent,
            items: [
                { label: t("project.reveal.short"), icon: ICONS.folder, run: () => host.reveal(id) },
                { label: t("project.rename.short"), icon: ICONS.rename, shortcut: "F2", run: () => renameCard(btn) },
                "-",
                { label: t("studio.delete"), icon: ICONS.trash, shortcut: "Del", danger: true, run: () => host.remove(id) }
            ]
        });
    });
    list.addEventListener("keydown", e => {
        const btn = card(e);
        if (!btn) return;
        const li = btn.parentElement;
        if (selecting()) {
            if (e.key === "Escape") leave();
            else if (e.key === "Delete") removeChosen();
            else return;
        } else if (e.key === "F2") renameCard(btn);
        else if (e.key === "Delete") host.remove(btn.dataset.studioOpen);
        else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            const other = e.key === "ArrowUp" ? li.previousElementSibling : li.nextElementSibling;
            if (other) { other[e.key === "ArrowUp" ? "before" : "after"](li); btn.focus(); save(); }
        } else return;
        e.preventDefault();
    });
    list.addEventListener("dragstart", e => {
        const btn = card(e);
        if (!btn) return;
        row = btn.parentElement;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", btn.dataset.studioOpen);
        btn.classList.add("is-dragging");
    });
    list.addEventListener("dragover", e => {
        if (!row) return;
        e.preventDefault();
        const li = e.target.closest("li");
        if (!li || li === row) return;
        const r = li.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        if ((after ? li.nextElementSibling : li.previousElementSibling) !== row) li[after ? "after" : "before"](row);
    });
    list.addEventListener("drop", e => { if (row) e.preventDefault(); });
    list.addEventListener("dragend", () => {
        if (!row) return;
        row.firstElementChild.classList.remove("is-dragging");
        row = null;
        save();
    });
}

/** Kartın yerinde ad düzenleme: Enter ya da odak kaybı kaydeder, Esc vazgeçer. */
function renameCard(btn) {
    const id = btn.dataset.studioOpen;
    const old = btn.querySelector(".studio-item-name").textContent;
    const input = document.createElement("input");
    input.className = "studio-item-rename";
    input.value = old;
    input.maxLength = 200;
    input.setAttribute("aria-label", t("project.rename"));
    btn.hidden = true;
    btn.after(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (commit, refocus) => {
        if (done) return;
        done = true;
        const name = input.value.trim();
        input.remove();
        btn.hidden = false;
        if (refocus) btn.focus();
        if (commit && name && name !== old) await host.renameTo(id, old, name).catch(report);
    };
    input.addEventListener("keydown", e => {
        e.stopPropagation();   // genel kısayollar ve liste tuşları devreye girmesin
        if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false, true); }
    });
    input.addEventListener("blur", () => finish(true, false));
}

export function bindHome(root) {
    const cards = root.querySelector(".studio-list");
    if (cards) bindList(cards);
    for (const i of root.querySelectorAll("[data-grow]")) i.style.flexGrow = i.dataset.grow;
    const form = root.querySelector("#studio-new");
    bindBuilder(root);
    form.addEventListener("input", e => { if (["studio-name", "studio-new-bpm"].includes(e.target.name)) e.target.removeAttribute("aria-invalid"); });
    const applyStyle = style => {
        form.elements["studio-new-bpm"].value = String(STYLES[style].bpm);
        form.elements["studio-new-bpm"].removeAttribute("aria-invalid");
        form.elements["studio-new-mode"].innerHTML = modeOptions(style, STYLES[style].mode);
        form.querySelector('[data-studio="style-info"]').textContent = styleInfo(style);
        // "Tarza göre" dizilimi ve kartı seçilen tarzı izler; elle değiştirilmiş kanallara dokunulmaz.
        plan.style = style;
        if (plan.preset === "auto" && !plan.chanEdited) plan.channels = freshChannels("auto");
        const card = form.querySelector('input[name="studio-chan-preset"][value="auto"]').closest(".studio-template");
        card.querySelector(".choice-body").textContent = LIBS.channels.body(freshChannels("auto"));
        card.querySelector(".ws-strip").outerHTML = LIBS.channels.art(freshChannels("auto"));
        renderChannels();
    };
    form.addEventListener("change", e => {
        if (e.target.name === "studio-new-style") { plan.styleChosen = true; applyStyle(e.target.value); }
        // Tarz elle seçilmediyse "Sinematik" yapı ya da "Orkestra" dizilimi kendi tarzını da getirir: yoksa pop çalardı.
        const styles = { "studio-template": song.TEMPLATE_STYLES, "studio-chan-preset": song.PRESET_STYLES }[e.target.name];
        const own = !plan.styleChosen && styles?.[e.target.value];
        if (own && own !== plan.style) {
            form.elements["studio-new-style"].value = own;
            applyStyle(own);
            toast(t("studio.styleFollowed", { style: t(`midi.gen.style.${own}`) }), { kind: "info", key: "style" });
        }
        const mood = e.target.name === "studio-template" && song.MOODS[e.target.value];
        if (!mood) return;
        form.elements["studio-new-bpm"].value = String(mood.bpm);
        form.elements["studio-new-bpm"].removeAttribute("aria-invalid");
        // Tarzın listesinde olmayan dizi de seçilebilsin diye liste duygunun dizisiyle yeniden kurulur.
        form.elements["studio-new-mode"].innerHTML = modeOptions(form.elements["studio-new-style"].value, mood.mode);
    });
    form.addEventListener("input", e => {
        if (e.target.name === "studio-new-creativity") form.querySelector('[data-studio="new-creativity"]').textContent = creativityText(e.target.value);
    });
    // Şaşırt beni: rastgele tarz, ton, tempo ve yapıyla hemen yeni bir şarkı.
    form.querySelector("[data-studio-surprise]").addEventListener("click", () => {
        const any = list => list[Math.floor(Math.random() * list.length)];
        const style = any(STYLE_KEYS);
        form.elements["studio-new-style"].value = style;
        applyStyle(style);
        form.elements["studio-new-key"].value = String(Math.floor(Math.random() * 12));
        form.elements["studio-new-bpm"].value = String(Math.min(240, Math.max(40, STYLES[style].bpm + any([-6, -3, 0, 0, 3, 6]))));
        applyItem("structure", any(Object.keys(song.TEMPLATES).filter(k => !["blank", "loop", "jingle"].includes(k))));
        applyItem("channels", "auto");
        form.elements["studio-new-creativity"].value = String(50 + 5 * Math.floor(Math.random() * 11));   // sürpriz: orta ve üstü
        create(form).catch(report);
    });
    form.addEventListener("submit", e => {
        e.preventDefault();
        create(form).catch(report);
    });
}

async function create(form) {
    if (busy) return;
    const name = form.elements["studio-name"].value.trim();
    if (!name) { form.elements["studio-name"].focus(); return; }
    if (nameTaken(name)) {
        toast(t("studio.nameTaken", { name }), { error: true });
        form.elements["studio-name"].setAttribute("aria-invalid", "true");
        form.elements["studio-name"].select();
        return;
    }
    const bpm = Number(form.elements["studio-new-bpm"].value);
    if (!(bpm >= 40 && bpm <= 240)) {
        toast(t("midi.tempo.range"), { error: true });
        form.elements["studio-new-bpm"].setAttribute("aria-invalid", "true");
        form.elements["studio-new-bpm"].focus();
        return;
    }
    const template = plan.template;
    const key = form.elements["studio-new-key"].value, mode = form.elements["studio-new-mode"].value;
    const arrangement = song.createArrangement({ template, style: form.elements["studio-new-style"].value, key: Number(key), mode, sections: plan.sections.map(x => ({ ...x })), channels: resolvedChannels(), creativity: Number(form.elements["studio-new-creativity"].value), stereo: form.elements["studio-new-stereo"].value !== "mono" });
    busy = true;
    try {
        const trackNames = Object.fromEntries(song.partKeys(arrangement).map(p => [p, partName(arrangement, p)]));
        const out = await api.composer.create({ name, bpm, arrangement, trackNames, groupName: t(`midi.gen.style.${arrangement.style}`) });
        if (out.error) throw new Error(out.message);
        const project = out.project;
        setLevels(project, resolvedChannels());
        if (template !== "blank") {
            const data = await api.midi.get(project.id);
            const patch = {};
            for (const part of song.partKeys(project.arrangement)) {
                const track = data.tracks.find(x => x.key === project.arrangement.parts[part].track);
                patch[track.key] = { notes: project.arrangement.sections.flatMap((_, i) => song.buildPart(project.arrangement, i, part, bpm)) };
            }
            await host.open(await api.midi.update(project.id, { tracks: patch }));
        } else await host.open(project);
    } finally { busy = false; }
}

/** Yeni çalışmanın kanalları tarza uygun dengeyle başlar (kullanıcı kaydırıcılardan değiştirebilir). */
function setLevels(project, channels) {
    const arr = project.arrangement, levels = song.mixLevels(arr.style, channels);
    song.displayParts(arr).forEach((part, i) => midi.setTrackLevel(project.id, arr.parts[part].track, levels[i]));
}

/**
 * Şarkıdan çıkarılan bir melodiyle yeni çalışma: notalar melodi parçasına yazılır, ilk notanın ölçüsü 1. ölçü olur.
 * Ton melodiden tahmin edilir, akorlar melodiye göre çıkarılır; bas, akor ve davul kapalı başlar (klibe tıklayınca
 * melodiye uyan eşlik üretilir). source: { name, bpm, firstBeat, notes, instrument? }
 */
export async function createFromMelody({ name, bpm, firstBeat = 0, notes, instrument }) {
    if (busy) return null;
    const pitched = notes.filter(n => n[2] > n[1]).map(n => n.slice()).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (!pitched.length) { toast(t("studio.fromMelody.empty"), { error: true }); return null; }
    // Stüdyo 40–240 BPM çalışır; dışındaki tempo ölçüleri bozmadan sınıra çekilir.
    const srcBpm = Number(bpm) > 0 ? Number(bpm) : 120;
    const tempo = Math.min(240, Math.max(40, Math.round(srcBpm * 100) / 100));
    const srcBar = song.barSeconds(srcBpm);
    // İlk notanın düştüğü ölçünün başı (kaynağın ilk vuruşuna göre) 1. ölçü olur; vuruş içindeki yeri korunur.
    const anchor = firstBeat + Math.floor((pitched[0][1] - firstBeat) / srcBar + 1e-6) * srcBar;
    let list = pitched.map(n => [n[0], +Math.max(0, n[1] - anchor).toFixed(4), +(n[2] - anchor).toFixed(4), ...n.slice(3)]);
    if (tempo !== srcBpm) list = song.retime(list, srcBpm, tempo);
    const barSec = song.barSeconds(tempo), limit = MAX_SECTIONS * 8 * barSec;
    list = list.filter(n => n[1] < limit - 0.001).map(n => (n[2] > limit ? [n[0], n[1], +limit.toFixed(4), ...n.slice(3)] : n));
    const used = Math.max(1, Math.ceil(Math.max(...list.map(n => n[2])) / barSec - 1e-3));
    const { root, type } = detectKey(list);
    const arrangement = song.createArrangement({ template: "blank", style: "pop", key: root, mode: type });
    if (INSTRUMENTS[instrument]) arrangement.parts.melody.instrument = instrument;
    // 8 ölçülük bölümler; artan kısım en yakın büyük bölüm boyuna yuvarlanır.
    const sizes = [];
    for (let left = used; left > 0; left -= 8) sizes.push(left >= 8 ? 8 : song.SECTION_BARS.find(b => b >= left));
    const total = sizes.reduce((a, b) => a + b, 0);
    const chart = song.harmonize(list, { key: root, mode: type, bars: total, bpm: tempo });
    let at = 0;
    arrangement.sections = sizes.map(bars => {
        const from = at;
        at += bars;
        const has = list.some(n => n[1] >= from * barSec - 0.001 && n[1] < at * barSec - 0.001);
        return {
            id: song.newSectionId(), type: "verse", bars, energy: 2, seed: randomSeed(),
            parts: { drums: false, bass: false, chords: false, melody: has },
            chords: song.joinChart(chart.slice(from, at))
        };
    });
    let title = String(name).trim().slice(0, 96) || defaultName();
    for (let n = 2; nameTaken(title); n++) title = `${String(name).trim().slice(0, 92)} ${n}`;
    busy = true;
    try {
        const trackNames = Object.fromEntries(song.partKeys(arrangement).map(p => [p, partName(arrangement, p)]));
        const out = await api.composer.create({ name: title, bpm: tempo, arrangement, trackNames, groupName: t(`midi.gen.style.${arrangement.style}`) });
        if (out.error) throw new Error(out.message);
        const project = out.project;
        setLevels(project);
        const updated = await api.midi.update(project.id, { tracks: { [project.arrangement.parts.melody.track]: { notes: list } } });
        if (updated?.error) throw new Error(updated.message);
        await host.open(updated);
        toast(t("studio.fromMelody.done", { name: title }), { kind: "success" });
        return updated;
    } finally { busy = false; }
}

/* ---------------- Sustur / solo / ses düzeyi ---------------- */

const mixKey = () => `studio.mix.${projectId}`;
function mixState() {
    try {
        const v = JSON.parse(localStorage.getItem(mixKey()));
        if (Array.isArray(v?.mute) && Array.isArray(v?.solo)) return v;
    } catch { /* bozuk kayıt */ }
    return { mute: [], solo: [] };
}
const audible = (mix, key) => (mix.solo.length ? mix.solo.includes(key) : !mix.mute.includes(key));
const volumeOf = key => { const v = Number(localStorage.getItem(`midi.vol.${projectId}.${key}`) ?? 100); return Number.isFinite(v) ? v : 100; };

/** Düzenleyicinin kanal onay kutuları üzerinden uygulanır: çalma ve .mid dışa aktarma aynı durumu görür. */
function applyMix() {
    const editor = midi.editorRoot(projectId);
    if (!editor) return;
    const mix = mixState();
    for (const part of song.partKeys(current().arrangement)) {
        const key = current().arrangement.parts[part].track;
        const box = editor.querySelector(`input[name="midi-track"][value="${key}"]`);
        if (box && box.checked !== audible(mix, key)) box.click();
    }
}

function toggleMix(kind, key) {
    const mix = mixState();
    mix[kind] = mix[kind].includes(key) ? mix[kind].filter(k => k !== key) : [...mix[kind], key];
    localStorage.setItem(mixKey(), JSON.stringify(mix));
    applyMix();
    renderTimeline();
}

/* ---------------- Çalışma alanı ---------------- */

export function mount(el, project) {
    ws = el;
    projectId = project.id;
    const back = escapeHtml(t("studio.back"));
    const scrubHint = escapeHtml(t("studio.scrubHint"));
    el.innerHTML = `
        <header class="ws-bar">
            <div class="ws-id">
                <button type="button" class="btn btn-ghost btn-icon" data-action="studio-home" title="${back}" aria-label="${back}">${BACK_ICON}</button>
                <div class="ws-title">
                    <h1 class="project-title" id="project-title" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</h1>
                    <span class="ws-meta" data-studio="meta"></span>
                </div>
                ${iconBtn("more", "studio.more", MORE_ICON, ' aria-haspopup="menu"')}
            </div>
            <div class="ws-deck">
                <div class="ws-transport" role="group" aria-label="${escapeHtml(t("studio.transport"))}">
                    ${iconBtn("start", "studio.toStart", START_ICON)}
                    <button type="button" class="play-btn" data-studio-action="play" data-studio="play"></button>
                    ${iconBtn("loop", "midi.loop", ICONS.loop, ' aria-pressed="false"')}
                    ${iconBtn("metronome", "midi.metronome", ICONS.metronome, ' aria-pressed="false"')}
                    <button type="button" class="studio-switch" data-studio-action="realistic" aria-pressed="false" title="${escapeHtml(t("midi.realistic.hint"))}"><span>${escapeHtml(t("midi.realistic"))}</span><i aria-hidden="true"></i></button>
                </div>
                <div class="ws-lcd">
                    <div class="ws-readout ws-scrub" data-studio-scrub="bars" title="${scrubHint}"><span class="ws-cap">${escapeHtml(t("studio.position"))}</span><output data-studio="bars">1.1.1.000</output></div>
                    <div class="ws-readout ws-scrub" data-studio-scrub="time" title="${scrubHint}"><span class="ws-cap">${escapeHtml(t("studio.time"))}</span><output data-studio="time">${formatClock(0)}</output></div>
                    <label class="ws-readout"><span class="ws-cap">BPM</span><input type="number" name="studio-bpm" min="40" max="240" step="0.01" value="${bpmOf(project)}"></label>
                    <label class="ws-readout ws-readout-key"><span class="ws-cap">${escapeHtml(t("midi.gen.key"))}</span><select name="studio-key">${keyOptions(project.arrangement.key)}</select></label>
                    <label class="ws-readout ws-readout-key"><span class="ws-cap">${escapeHtml(t("midi.gen.mode"))}</span><select name="studio-mode">${modeOptions(project.arrangement.style, project.arrangement.mode)}</select></label>
                </div>
            </div>
            <div class="ws-end">
                <button type="button" class="btn btn-ghost btn-icon" data-action="undo">${ICONS.undo}</button>
                <button type="button" class="btn btn-ghost btn-icon" data-action="redo">${ICONS.redo}</button>
                <button type="button" class="btn" data-studio-action="export" data-studio="export" aria-haspopup="menu">${ICONS.download}<span>${escapeHtml(t("studio.export"))}</span></button>
            </div>
            <input type="range" class="seek-slider ws-seek" name="studio-seek" data-studio="seek" min="0" max="1" step="0.01" value="0" aria-label="${escapeHtml(t("studio.seek"))}">
        </header>
        <div class="ws-body">
            <section class="ws-arrange" aria-labelledby="ws-arrange-title">
                <div class="ws-arrange-head">
                    <div class="ws-heading">
                        <h2 id="ws-arrange-title">${escapeHtml(t("studio.arrangement"))}</h2>
                        <span class="ws-summary" data-studio="summary"></span>
                    </div>
                    <div class="ws-add" role="group" aria-label="${escapeHtml(t("studio.add"))}">
                        <select name="studio-add-type" aria-label="${escapeHtml(t("studio.sectionType"))}">${Object.keys(song.SECTION_TYPES).map(k => option(k, t(`studio.section.${k}`), "chorus")).join("")}</select>
                        <button type="button" class="btn btn-small" data-studio-action="add">${ICONS.plus}<span>${escapeHtml(t("studio.add"))}</span></button>
                    </div>
                    <button type="button" class="btn btn-ghost btn-icon btn-small ws-keys-btn" popovertarget="ws-keys" title="${escapeHtml(t("studio.shortcuts"))}" aria-label="${escapeHtml(t("studio.shortcuts"))}">${KEYS_ICON}</button>
                    <div id="ws-keys" class="ws-pop" popover>
                        <h3>${escapeHtml(t("studio.shortcuts"))}</h3>
                        ${keyList(t("studio.keys"))}
                        <h3>${escapeHtml(t("studio.chords"))}</h3>
                        ${keyList(t("studio.chords.keys"))}
                    </div>
                </div>
                <div class="ws-scroll" data-studio="timeline"></div>
            </section>
            <aside class="ws-inspector" data-studio="inspector" aria-label="${escapeHtml(t("studio.inspector"))}"></aside>
        </div>
        <dialog class="dialog dialog-wide dialog-chart ws-chord-dialog" data-studio="chord-dialog" aria-labelledby="studio-chord-title">
            <h2 id="studio-chord-title" class="dialog-title"></h2>
            <p class="ws-note">${escapeHtml(t("studio.chords.tip"))}</p>
            <div class="ws-chord-tools">
                <label class="select-field"><span class="field-label">${escapeHtml(t("studio.chords.sizeAll"))}</span><select name="studio-chord-size-all">${option("", "—", "")}${[1, 2, 3, 4].map(n => option(n, t("studio.chords.sizeN", { n }), "")).join("")}</select></label>
                <button type="button" class="btn" data-studio-action="chords-auto" data-focus="dlg-chords-auto">${WAND_ICON}<span>${escapeHtml(t("studio.chords.auto"))}</span></button>
            </div>
            <div class="ws-chord-grid" data-studio="chord-bars"></div>
            <div class="dialog-actions"><button type="button" class="btn btn-primary" data-studio-action="chords-close">${escapeHtml(t("studio.chords.done"))}</button></div>
        </dialog>`;
    el.addEventListener("dblclick", e => { if (e.target.id === "project-title") host.rename(); });
    el.addEventListener("keydown", onKey);
    el.addEventListener("focusin", onFocusIn);
    attachChordMenu({ root: el, host: el.querySelector('[data-studio="chord-dialog"]'), hint: "studio.chords.menuHint", selector: 'input[name="studio-bar"]', keyMode: () => current().arrangement, onPick: pickChord });
    el.addEventListener("focusout", onFocusOut);
    el.addEventListener("input", onInput);
    el.addEventListener("pointerdown", onScrub);
    el.addEventListener("contextmenu", onContext);
    el.addEventListener("dragstart", onDrag);
    el.addEventListener("dragover", onDrag);
    el.addEventListener("drop", onDrag);
    el.addEventListener("dragend", () => { drag = null; });
    // Denetçi üst çubuğun altında yapışık durur; çubuk satır kaydırınca yüksekliği değişebilir.
    const bar = el.querySelector(".ws-bar");
    const by = name => el.querySelector(`[data-studio="${name}"]`);
    els = {
        bars: by("bars"), time: by("time"), play: by("play"), seek: by("seek"),
        toggles: ["loop", "metronome", "realistic"].map(name => [name, el.querySelector(`[data-studio-action="${name}"]`)])
    };
    resize = new ResizeObserver(() => {
        geometry = null;
        el.style.setProperty("--ws-bar-h", `${bar.offsetHeight}px`);
        fitInspector();
        drawClips();
    });
    resize.observe(el.querySelector('[data-studio="timeline"]'));
    resize.observe(bar);
    render(project);
    loadNotes();
    frame = requestAnimationFrame(tick);
}

/** Proje değişince (nota düzenleme, tempo, ad): özet, gösterge ve klipler yenilenir. */
export function refresh(project) {
    if (project.id !== projectId || !ws) return;
    geometry = null;   // tempo değişmiş olabilir
    renderSummary(project);
    const bpm = ws.querySelector('[name="studio-bpm"]');
    if (document.activeElement !== bpm) bpm.value = String(bpmOf(project));
    clearTimeout(notesTimer);
    notesTimer = setTimeout(loadNotes, 60);
}

async function loadNotes() {
    const id = projectId;
    try {
        const data = await api.midi.get(id);
        if (id !== projectId) return;
        tracks = data.tracks;
        drawClips();
    } catch (err) { console.error(err); }
}

/** Taşıma göstergelerini düzenleyiciden okur; yalnız değişeni yazar. */
function tick() {
    if (!ws) return;
    frame = requestAnimationFrame(tick);
    if (!src?.roll.isConnected) {
        const editor = midi.editorRoot(projectId), roll = editor?.querySelector("canvas.roll");
        if (!roll) return;
        src = {
            roll, bars: editor.querySelector('[data-midi="bars"]'), time: editor.querySelector('[data-midi="now"]'), seek: editor.querySelector('input[name="midi-seek"]'),
            toggles: els.toggles.map(([name]) => editor.querySelector(`[data-midi-action="${name}"]`))
        };
        if (roll !== seen) { seen = roll; applyMix(); }
    }
    for (const name of ["bars", "time"]) {
        const value = src[name]?.textContent ?? "";
        if (els[name].textContent !== value) els[name].textContent = value;
    }
    const { play, seek } = els;
    const playing = midi.isPlaying();
    if (play.dataset.playing !== String(playing)) {
        play.dataset.playing = String(playing);
        play.innerHTML = playing ? ICONS.pause : ICONS.play;
        const label = t(playing ? "midi.preview.pause" : "midi.preview.play");
        play.title = label;
        play.setAttribute("aria-label", label);
    }
    els.toggles.forEach(([, btn], i) => {
        const value = src.toggles[i]?.getAttribute("aria-pressed") ?? "false";
        if (btn.getAttribute("aria-pressed") !== value) btn.setAttribute("aria-pressed", value);
    });
    const source = src.seek;
    const sec = Number(source?.value) || 0;
    if (source && seek.max !== source.max) seek.max = source.max;
    if (seek.value !== String(sec)) seek.value = String(sec);
    const progress = `${Math.min(100, (sec / Number(seek.max)) * 100)}%`;
    if (seek.style.getPropertyValue("--p") !== progress) seek.style.setProperty("--p", progress);
    const i = movePlayhead(sec);
    if (playing) followSection(i);
    else playingAt = null;
}

/** İmleci ve çalan ölçünün akorunu gösterir; konumun düştüğü bölümün sırasını döndürür. */
function movePlayhead(sec) {
    const project = current();
    if (!project) return -1;
    if (!geometry) {
        const bar = song.barSeconds(bpmOf(project));
        const cells = [...ws.querySelectorAll(".ws-ruler")];
        let at = 0;
        geometry = {
            bar, head: ws.querySelector(".ws-playhead"),
            list: project.arrangement.sections.map((s, i) => {
                const start = at;
                at += s.bars * bar;
                return { id: s.id, start, end: at, left: cells[i]?.offsetLeft ?? 0, width: cells[i]?.offsetWidth ?? 0 };
            })
        };
        shown = "";
    }
    const { list, bar, head } = geometry;
    // Yarım milisaniyelik pay: bölüm başına gidilince yuvarlama yüzünden önceki bölüm sayılmasın.
    const past = list.findIndex(s => sec + 0.006 < s.end), i = past < 0 ? list.length - 1 : past;
    const s = list[i];
    const f = Math.min(1, Math.max(0, (sec - s.start) / (s.end - s.start)));
    const place = `translateX(${(s.left + f * s.width).toFixed(1)}px)`;
    const n = Math.max(0, Math.floor((sec + 0.006 - s.start) / bar));
    if (shown === place + n) return i;
    shown = place + n;
    head.style.transform = place;
    // Denetçideki akor listesi: çalan ölçü işaretlenir ve görünür kalır.
    const box = ws.querySelector(".ws-chord-preview");
    if (!box) return i;
    const cell = box.dataset.section === s.id ? box.children[n] : null, old = box.querySelector(".is-playing");
    if (cell === old) return i;
    old?.classList.remove("is-playing");
    if (!cell) return i;
    cell.classList.add("is-playing");
    if (cell.offsetTop < box.scrollTop || cell.offsetTop + cell.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = cell.offsetTop;
    return i;
}

/**
 * Çalma yeni bir bölüme geçince seçim ve denetçi onu izler. Kullanıcı o sırada denetçide, akor penceresinde ya da bir
 * menüdeyse beklenir: bastığı düğme başka bir bölüme işlemesin.
 */
function followSection(i) {
    const s = geometry?.list[i];
    if (!s || s.id === playingAt) return;
    const { section, part } = selection();
    if (section.id !== s.id) {
        if (drag || busy || ws.querySelector(".ws-inspector:hover, .ws-inspector :focus-visible, dialog[open]") || document.querySelector(".ctx-menu:not([hidden])")) return;
        pick(s.id, part);
        showSelection();
        const box = ws.querySelector('[data-studio="timeline"]'), label = box.querySelector(".ws-label")?.offsetWidth ?? 0;
        if (s.left - label < box.scrollLeft || s.left + Math.min(s.width, 120) > box.scrollLeft + box.clientWidth) box.scrollLeft = s.left - label;
    }
    playingAt = s.id;
}

/** Yalnız seçim değişince: zaman çizelgesi yeniden kurulmaz, işaretler ve denetçi yenilenir. */
function showSelection() {
    const { section, part } = selection();
    for (const el of ws.querySelectorAll(".ws-section")) el.setAttribute("aria-pressed", String(el.dataset.studioSection === section.id));
    for (const el of ws.querySelectorAll(".ws-chords")) el.classList.toggle("is-current", el.dataset.studioSection === section.id);
    for (const el of ws.querySelectorAll(".ws-clip")) {
        el.setAttribute("aria-pressed", String(!el.classList.contains("is-empty") && el.dataset.studioClip === section.id && el.dataset.part === part));
    }
    renderInspector();
    renderChordDialog();
}

/** Düzenleyicinin bir denetimine değer yazar (üst çubuk aynı işi onun üzerinden yapar). */
function drive(name, value) {
    const input = midi.editorRoot(projectId)?.querySelector(`input[name="${name}"]`);
    if (!input) return;
    input.value = String(value);
    input.dispatchEvent(new input.ownerDocument.defaultView.Event("change", { bubbles: true }));
}
const press = action => midi.editorRoot(projectId)?.querySelector(`[data-midi-action="${action}"]`)?.click();

/** Konum ve süre göstergeleri sürüklenerek sarılır (sağa/yukarı ileri): konum vuruş vuruş, süre 0,1 sn adımlarla. */
function onScrub(e) {
    const box = e.target.closest("[data-studio-scrub]");
    if (!box || e.button !== 0) return;
    const source = midi.editorRoot(projectId)?.querySelector('input[name="midi-seek"]');
    if (!source) return;
    e.preventDefault();   // metin seçimi başlamasın
    const beats = box.dataset.studioScrub === "bars";
    const step = beats ? 60 / bpmOf(current()) : 0.1;
    const pixels = beats ? 10 : 3;   // adım başına sürükleme
    const from = Number(source.value) || 0, x = e.clientX, y = e.clientY;
    let last = 0;
    const move = ev => {
        const n = Math.round((ev.clientX - x - (ev.clientY - y)) / pixels);
        if (n === last) return;
        last = n;
        drive("midi-seek", Math.max(0, from + n * step).toFixed(2));
    };
    const end = () => {
        for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) box.removeEventListener(type, end);
        box.removeEventListener("pointermove", move);
    };
    box.setPointerCapture(e.pointerId);
    box.addEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) box.addEventListener(type, end);
}

/* ---------------- Çizim ---------------- */

function selection(arr = current().arrangement) {
    const p = picked.get(projectId) || {};
    const index = Math.max(0, arr.sections.findIndex(s => s.id === p.section));
    return { index, section: arr.sections[index], part: p.part || null };
}
const pick = (section, part = null) => picked.set(projectId, { section, part });

function renderSummary(project) {
    const { sections } = project.arrangement;
    const bars = song.totalBars(sections);
    ws.querySelector('[data-studio="summary"]').textContent =
        t("studio.summary", { sections: sections.length, bars, time: formatDuration(bars * song.barSeconds(bpmOf(project))) });
    const { style, key, mode } = project.arrangement;
    ws.querySelector('[data-studio="meta"]').textContent = `${t(`midi.gen.style.${style}`)} · ${KEY_NAMES[key]} ${t(`midi.gen.${mode}`)} · ${bpmOf(project)} BPM`;
}

function render(project = current()) {
    if (!ws || !project || project.id !== projectId) return;
    const active = ws.contains(document.activeElement) ? document.activeElement : null;
    const focus = active?.dataset.focus ?? null;
    const typing = active?.name === "studio-bar" ? { value: active.value, from: active.selectionStart, to: active.selectionEnd } : null;
    painting = true;
    renderSummary(project);
    ws.querySelector('[name="studio-key"]').value = String(project.arrangement.key);
    ws.querySelector('[name="studio-mode"]').innerHTML = modeOptions(project.arrangement.style, project.arrangement.mode);
    ws.querySelector('[data-studio-action="add"]').disabled = project.arrangement.sections.length >= MAX_SECTIONS;
    renderTimeline();
    renderInspector();
    renderChordDialog();
    const next = focus ? ws.querySelector(`[data-focus="${focus}"]`) : null;
    next?.focus({ preventScroll: true });
    if (next && typing) {
        next.value = typing.value;
        next.setSelectionRange(typing.from, typing.to);
    }
    painting = false;
}

function renderTimeline() {
    const arr = current().arrangement;
    const box = ws.querySelector('[data-studio="timeline"]');
    const { index, part: activePart } = selection(arr);
    const mix = mixState();
    const scroll = box.scrollLeft;
    const focus = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    let bar = 1;
    const heads = arr.sections.map((s, i) => {
        const first = bar;
        bar += s.bars;
        return `<button type="button" class="ws-section" draggable="true" data-type="${s.type}" data-studio-section="${s.id}" data-focus="head-${s.id}" aria-pressed="${i === index}">
            <span class="ws-section-name">${escapeHtml(sectionName(arr.sections, i))}</span>
            <span class="ws-section-meta"><span>${first}–${bar - 1}</span>${energyMeter(s.energy)}</span>
        </button>`;
    }).join("");
    bar = 1;
    const rulers = arr.sections.map(s => {
        const first = bar;
        bar += s.bars;
        return `<div class="ws-ruler" data-studio-ruler="${s.id}" data-bars="${s.bars}"><span>${first}</span></div>`;
    }).join("");
    const rows = song.displayParts(arr).map(part => {
        const name = partName(arr, part);
        const { instrument, track } = arr.parts[part];
        const options = instOptions(song.roleOf(arr, part), instrument);
        const toggle = (kind, letter, key) => `<button type="button" class="ws-toggle is-${kind}" data-studio-mix="${kind}" data-track="${track}" data-focus="${kind}-${part}"
            aria-pressed="${mix[kind].includes(track)}" title="${escapeHtml(t(key, { stem: name }))}" aria-label="${escapeHtml(t(key, { stem: name }))}">${letter}</button>`;
        const role = song.roleOf(arr, part);
        return `
            <div class="ws-track${audible(mix, track) ? "" : " is-silent"}${part === activePart ? " is-current" : ""}" data-stem="${track}" data-part="${part}" data-role="${role}">
                <button type="button" class="ws-track-name" data-studio-part-open="${part}" data-focus="name-${part}" title="${escapeHtml(t("studio.partSettings", { part: name }))}">
                    <span>${escapeHtml(name)}</span>${name !== t(`midi.gen.part.${role}`) ? `<small>${escapeHtml(t(`midi.gen.part.${role}`))}</small>` : ""}</button>
                ${toggle("mute", "M", "mixer.muteStem")}${toggle("solo", "S", "mixer.soloStem")}
                <select name="studio-inst" data-part="${part}" data-focus="inst-${part}" aria-label="${escapeHtml(t("midi.instrument.for", { track: name }))}">${options}</select>
                <input type="range" name="studio-volume" min="0" max="150" step="1" value="${volumeOf(track)}" data-track="${track}" data-focus="vol-${part}"
                    aria-label="${escapeHtml(t("mixer.level", { stem: name }))}" title="${escapeHtml(t("studio.volumeHint"))}">
            </div>
            ${arr.sections.map((s, i) => {
                const on = s.parts[part];
                const label = t(on ? "studio.clip" : "studio.clipEmpty", { part: name, section: sectionName(arr.sections, i) });
                return `<button type="button" class="ws-clip${on ? "" : " is-empty"}${audible(mix, track) ? "" : " is-silent"}" data-part="${part}" data-role="${song.roleOf(arr, part)}" data-studio-clip="${s.id}"
                    data-focus="clip-${part}-${s.id}" aria-pressed="${on && i === index && activePart === part}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">
                    ${on ? "<canvas></canvas>" : ICONS.plus}</button>`;
            }).join("")}`;
    }).join("");
    const chords = arr.sections.map((s, i) => `
        <button type="button" class="ws-chords${i === index ? " is-current" : ""}" data-studio-section="${s.id}" tabindex="-1" title="${escapeHtml(s.chords)}">${escapeHtml(s.chords)}</button>`).join("");
    box.innerHTML = `
        <div class="ws-grid">
            <span class="ws-label">${escapeHtml(t("studio.sections"))}</span>${heads}
            <span class="ws-label">${escapeHtml(t("studio.ruler"))}</span>${rulers}
            ${rows}
            <div class="ws-track-add"><button type="button" class="btn btn-ghost btn-small" data-studio-action="channel-add" data-focus="channel-add" aria-haspopup="menu">${ICONS.plus}<span>${escapeHtml(t("studio.chan.add"))}</span></button></div>
            <span class="ws-label">${escapeHtml(t("studio.chords"))}</span>${chords}
            <i class="ws-playhead" aria-hidden="true"></i>
        </div>`;
    // CSP satır içi style özniteliğine izin vermez; ölçüler CSSOM ile verilir.
    box.querySelector(".ws-grid").style.gridTemplateColumns = `var(--ws-head) ${arr.sections.map(s => `minmax(${Math.max(72, s.bars * 11)}px, ${s.bars}fr)`).join(" ")}`;
    // Az kanalda satırlar yükselir: panelin altı boş kalmaz, klip önizlemeleri okunur.
    box.querySelector(".ws-grid").style.setProperty("--clip-h", `${Math.min(96, Math.max(64, Math.floor(344 / song.displayParts(arr).length)))}px`);
    for (const r of box.querySelectorAll(".ws-ruler")) r.style.setProperty("--bars", r.dataset.bars);
    box.scrollLeft = scroll;
    if (focus) box.querySelector(`[data-focus="${focus}"]`)?.focus({ preventScroll: true });
    geometry = null;
    fitInspector();
    drawClips();
}

/**
 * Denetçi en çok düzenleme panelinin kendi yüksekliği kadar uzar (en az 520 px), fazlası kendi içinde kayar:
 * iki panel aynı boyda kalır ve nota düzenleyicisi aşağı itilmez. Panel uzatılmış olabileceği için ızgaradan ölçülür.
 */
function fitInspector() {
    const arrange = ws?.querySelector(".ws-arrange"), grid = arrange?.querySelector(".ws-grid");
    if (!grid) return;
    const scroll = arrange.querySelector(".ws-scroll");
    const natural = arrange.querySelector(".ws-arrange-head").offsetHeight + grid.offsetHeight + scroll.offsetHeight - scroll.clientHeight;
    ws.style.setProperty("--ws-arr-h", `${natural}px`);
}

/** Kliplere notaların küçük görünümünü çizer (DAW'lardaki klip önizlemesi). */
function drawClips() {
    const project = ws && current();
    if (!project || !tracks.length) return;
    const { sections, parts } = project.arrangement;
    const bpm = bpmOf(project);
    const dpr = window.devicePixelRatio || 1;
    const ranges = sections.map((_, i) => song.sectionRange(sections, i, bpm));
    const at = new Map(sections.map((s, i) => [s.id, i]));
    for (const part of song.partKeys(project.arrangement)) {
        const notes = tracks.find(x => x.key === parts[part].track)?.notes || [];
        // Notalar bir kez bölümlere dağıtılır; her klip yalnız kendininkileri çizer.
        const bySection = sections.map(() => []);
        let color = null;
        for (const n of notes) {
            const i = ranges.findIndex(r => n[1] >= r.start - 0.001 && n[1] < r.end - 0.001);
            if (i >= 0) bySection[i].push(n);
        }
        let lo = 127, hi = 0;
        for (const n of notes) { lo = Math.min(lo, n[0]); hi = Math.max(hi, n[0]); }
        const span = Math.max(8, hi - lo + 1);
        for (const clip of ws.querySelectorAll(`.ws-clip[data-part="${part}"]`)) {
            const canvas = clip.querySelector("canvas");
            const i = at.get(clip.dataset.studioClip);
            if (!canvas || i === undefined) continue;
            const w = canvas.clientWidth, h = canvas.clientHeight;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            const g = canvas.getContext("2d");
            g.scale(dpr, dpr);
            if (!color) { const css = getComputedStyle(clip); color = css.getPropertyValue("--c").trim() || css.color; }   // renk kanala ait
            g.fillStyle = color;
            const { start, end } = ranges[i];
            for (const n of bySection[i]) {
                const x = (n[1] - start) / (end - start) * w;
                const y = h - 2 - (n[0] - lo + 0.5) / span * (h - 4);
                g.fillRect(x, y - 1, Math.max(1.5, (n[2] - n[1]) / (end - start) * w - 0.5), 2);
            }
        }
    }
}

/** Ölçü başına akor yazıları (şema kısaysa döngüyle doldurulur). */
function chordBars(section) {
    const chart = song.splitChart(section.chords);
    return Array.from({ length: section.bars }, (_, i) => (chart.length ? chart[i % chart.length] : ""));
}
/** Tek ölçülük çok akorlu yazı "|" olmadan ölçülere bölünürdü; "%" ölçüsüyle korunur. */
const chartText = bars => {
    if (!bars.some(Boolean)) return "";
    const list = bars.map(x => x || "%");   // sondaki boş ölçüler yazıda kaybolmasın
    return list.length === 1 && /\s/.test(list[0]) ? `${list[0]} | %` : song.joinChart(list);
};

/* ---------------- Akor yazımı (Band-in-a-Box gibi) ---------------- */

/** Boş ilk hücrenin sürdüreceği akor: önceki ölçülerde en son yazılan, yoksa tonik. */
function heldChord(arr, bars, index) {
    for (let i = index - 1; i >= 0; i--) {
        const chords = bars[i].replace(/%/g, "").trim().split(/\s+/).filter(Boolean);
        if (chords.length) return chords.at(-1);
    }
    return KEY_NAMES[arr.key] + (isMinorMode(arr.mode) ? "m" : "");
}

/** Hücre boş ya da tek bir tanınan akor olabilir. */
const validCell = text => !text.trim() || Boolean(parseChord(text.trim()));
const tidyCell = text => formatChord(text.trim()) ?? text.trim();
const cellsOf = (section, bar) => [...ws.querySelectorAll(`input[name="studio-bar"][data-bar="${bar}"]`)];
/** Ölçünün gösterilen hücre sayısı: yazının gerektirdiği ya da elle seçilen (büyük olan). */
const sizeOf = (section, bar, text) => Math.max(barCells(text), chordSizes.get(`${section.id}:${bar}`) ?? 2);

/** Hücreden çıkarken (ya da Enter'da) yazımı düzeltir ve ölçüyü sıraya alır. */
function commitCell(input) {
    input.value = tidyCell(input.value);
    if (input.value === input.dataset.saved && !chordEdits.size) return;
    const { section } = selection(current().arrangement);
    const cells = cellsOf(section, input.dataset.bar);
    const key = `${section.id}:${input.dataset.bar}`;
    if (cells.every(c => c.value === c.dataset.saved)) { chordEdits.delete(key); return; }
    chordEdits.set(key, cells.map(c => c.value));
    const valid = validCell(input.value);
    input.setAttribute("aria-invalid", String(!valid));
    if (!valid) { toast(t("midi.gen.chart.invalid"), { error: true }); return; }
    flushChords().catch(err => { console.error(err); toast(t("midi.error.SAVE_FAILED"), { error: true }); });
}

let flushing = false;
/** Sıradaki akorları tek adımda işler; üretim sürerken yazılanlar bir sonraki turda eklenir. */
async function flushChords() {
    if (flushing) return;
    flushing = true;
    try {
        for (;;) {
            const ready = [...chordEdits].filter(([, cells]) => cells.every(validCell));
            if (!ready.length || !projectId) return;
            if (busy) { await new Promise(r => setTimeout(r, 80)); continue; }
            const { sections } = current().arrangement;
            const indices = [...new Set(ready.map(([k]) => sections.findIndex(s => s.id === k.split(":")[0])))].filter(i => i >= 0);
            const done = () => { for (const [k, cells] of ready) if (chordEdits.get(k) === cells) chordEdits.delete(k); };
            if (!indices.length) { done(); continue; }
            await change(a => {
                for (const i of indices) {
                    const s = a.sections[i], bars = chordBars(s);
                    for (const [k, cells] of ready.filter(([k]) => k.startsWith(`${s.id}:`)).sort((x, y) => x[0].split(":")[1] - y[0].split(":")[1])) {
                        const bar = Number(k.split(":")[1]);
                        if (bar < bars.length) bars[bar] = cellsToBar(cells, heldChord(a, bars, bar));
                    }
                    s.chords = chartText(bars);
                }
                done();
            }, generateInto(indices, HARMONIC));
        }
    } finally { flushing = false; }
}

/** Akor menüsünden seçilen akoru hücreye yazar ve sonraki hücreye geçer. */
function pickChord(cell, chord) {
    const cells = [...ws.querySelectorAll('input[name="studio-bar"]')];
    const next = cells[cells.indexOf(cell) + 1];
    insertChord(cell, chord, false);
    if (next) next.focus();   // hücreden çıkış yazımı işler
    else commitCell(cell);
}

function onFocusIn(e) { if (e.target.name === "studio-bar") e.target.select(); }
function onFocusOut(e) { if (!painting && e.target.name === "studio-bar" && e.target.isConnected) commitCell(e.target); }

/** Enter: sonraki hücre; yukarı/aşağı: bir satır; sol/sağ: imleç uçtaysa komşu hücre. */
function onCellKey(e) {
    const cells = [...ws.querySelectorAll('input[name="studio-bar"]')], i = cells.indexOf(e.target);
    const { selectionStart: from, selectionEnd: to, value } = e.target;
    const row = e.key === "ArrowUp" ? -4 : e.key === "ArrowDown" ? 4 : 0;
    if (row) {   // aynı hücre sırası, dört ölçülük satırın üstü/altı
        e.preventDefault();
        const bar = Number(e.target.dataset.bar), at = cells.filter(c => c.dataset.bar === e.target.dataset.bar).indexOf(e.target);
        const list = cells.filter(c => Number(c.dataset.bar) === bar + row);
        list[Math.min(at, list.length - 1)]?.focus();
        return;
    }
    const step = e.key === "Enter" ? 1
        : e.key === "ArrowLeft" && from === 0 ? -1 : e.key === "ArrowRight" && to === value.length ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    if (cells[i + step]) cells[i + step].focus();
    else if (e.key === "Enter") commitCell(e.target);
}

/** Seçili bölümün akor penceresi: her ölçü 1-4 akorluk; denetçi yalnız özeti gösterir. */
function renderChordDialog() {
    const box = ws.querySelector('[data-studio="chord-bars"]');
    const arr = current().arrangement;
    const { index, section: sec } = selection(arr);
    const first = arr.sections.slice(0, index).reduce((n, s) => n + s.bars, 1);
    ws.querySelector("#studio-chord-title").textContent = `${sectionName(arr.sections, index)} · ${t("studio.chords")}`;
    const scroll = box.scrollTop;
    box.innerHTML = chordBars(sec).map((c, i) => {
        const typed = chordEdits.get(`${sec.id}:${i}`);
        const size = typed?.length ?? sizeOf(sec, i, c);
        const saved = barToCells(c, size);
        return `
        <div class="ws-chord-bar">
            <header><span>${first + i}</span>
                <select name="studio-chord-size" data-bar="${i}" data-focus="size-${i}" aria-label="${escapeHtml(t("studio.chords.sizeBar", { n: first + i }))}">${[1, 2, 3, 4].map(n => option(n, t("studio.chords.sizeN", { n }), size)).join("")}</select></header>
            <div class="ws-chord-cells">${saved.map((value, h) => {
                const text = typed?.[h] ?? value;
                return `<input type="text" name="studio-bar" data-bar="${i}" data-focus="bar-${i}-${h}" data-saved="${escapeHtml(value)}" value="${escapeHtml(text)}" maxlength="12" spellcheck="false" autocomplete="off"
                    aria-label="${escapeHtml(t("studio.chords.cell", { bar: first + i, n: h + 1 }))}" aria-invalid="${!validCell(text)}">`;
            }).join("")}</div>
        </div>`;
    }).join("");
    box.scrollTop = scroll;
}

/** Bir ölçünün (bar) ya da bölümün bütün ölçülerinin akor sayısını değiştirir; azaltmak fazla akorları siler. */
async function resizeBars(size, only) {
    const { section } = selection(current().arrangement);
    const id = section.id, list = only === undefined ? [...Array(section.bars).keys()] : [only];
    for (const bar of list) { chordSizes.set(`${id}:${bar}`, size); chordEdits.delete(`${id}:${bar}`); }
    const shrink = bars => list.filter(i => barCells(bars[i]) > size);
    if (!shrink(chordBars(section)).length) { render(); return; }
    const index = current().arrangement.sections.findIndex(s => s.id === id);
    await change(a => {
        const s = a.sections[index], bars = chordBars(s);
        for (const i of shrink(bars)) bars[i] = cellsToBar(barToCells(bars[i], size), heldChord(a, bars, i));
        s.chords = chartText(bars);
    }, generateInto([index], HARMONIC));
}

function renderInspector() {
    const arr = current().arrangement;
    const { index, section: sec, part } = selection(arr);
    const box = ws.querySelector('[data-studio="inspector"]');
    const scroll = box.scrollTop;
    const act = (action, label, { icon = "", disabled = false, cls = "", title = "", vars } = {}) =>
        `<button type="button" class="btn btn-small ${cls}" data-studio-action="${action}" data-focus="act-${action}"${title ? ` title="${escapeHtml(t(title))}"` : ""}${disabled ? " disabled" : ""}>${icon}<span>${escapeHtml(t(label, vars))}</span></button>`;
    const tabs = ["section", "part", "song"].map(k => `<button type="button" role="tab" class="ws-tab" data-studio-tab="${k}" data-focus="tab-${k}" aria-selected="${tab === k}">${escapeHtml(t(`studio.tab.${k}`))}</button>`).join("");
    /** Denetçide başlıklı bir grup; başlığın sağında isteğe bağlı bir düğme. */
    const groupBox = (title, body, tool = "") => `
        <section class="ws-group">
            ${title ? `<header class="ws-group-head"><h4>${escapeHtml(title)}</h4>${tool}</header>` : ""}
            ${body}
        </section>`;
    /** Seçili öğenin kimlik başlığı: renk, ad ve kısa bilgi. */
    const context = (attrs, name, info) => `
        <header class="ws-ctx" ${attrs}>
            <h3>${escapeHtml(name)}</h3><span>${escapeHtml(info)}</span>
        </header>`;

    const sectionPane = () => {
        const first = arr.sections.slice(0, index).reduce((n, s) => n + s.bars, 1);
        return `
        ${context(`data-type="${sec.type}"`, sectionName(arr.sections, index), t("studio.insp.range", { from: first, to: first + sec.bars - 1, n: sec.bars }))}
        ${groupBox("", `
            <div class="ws-fields">
                ${select("studio-type", Object.keys(song.SECTION_TYPES).map(k => option(k, t(`studio.section.${k}`), sec.type)).join(""), t("studio.sectionType"))}
                ${select("studio-bars", song.SECTION_BARS.map(n => option(n, t("midi.gen.barsN", { n }), sec.bars)).join(""), t("midi.gen.bars"))}
            </div>
            <div class="ws-field">
                <span class="field-label">${escapeHtml(t("studio.energy"))}</span>
                <div class="ws-seg" role="group" aria-label="${escapeHtml(t("studio.energy"))}">${[1, 2, 3].map(n =>
                    `<button type="button" data-studio-energy="${n}" data-focus="energy-${n}" aria-pressed="${sec.energy === n}">${energyMeter(n, true)}<span>${escapeHtml(t(`studio.energy.${n}`))}</span></button>`).join("")}</div>
            </div>`)}
        ${groupBox(t("studio.chords"), `
            <div class="ws-chord-preview" data-section="${sec.id}">${chordBars(sec).map((c, i) =>
                `<span><small>${first + i}</small>${escapeHtml(c.replace(/%/g, "").trim() || "%")}</span>`).join("")}</div>
            <div class="ws-actions">${act("chords-edit", "studio.chords.edit", { cls: "is-wide" })}</div>`)}
        ${part && sec.parts[part] ? groupBox(t("studio.clipTitle", { part: partName(arr, part) }), `
            <div class="ws-actions">${act("clip-regenerate", "studio.clipRegenerate", { icon: ICONS.redo, cls: "is-wide", vars: { part: partName(arr, part) } })}${act("clip-remove", "studio.clipRemove", { icon: ICONS.trash, cls: "btn-ghost is-danger is-wide" })}</div>`) : ""}
        ${groupBox(t("studio.insp.generate"), `
            <div class="ws-actions">
                ${act("listen", "studio.listen", { icon: ICONS.play, cls: "is-wide" })}
                ${act("regenerate", "studio.regenerate", { icon: ICONS.redo, cls: "is-wide" })}
            </div>
            <p class="ws-note">${escapeHtml(t("studio.regenerateHint"))}</p>`)}
        ${groupBox(t("studio.insp.arrange"), `
            <div class="ws-actions">
                ${act("left", "studio.moveLeft", { icon: LEFT_ICON, disabled: index === 0, cls: "btn-ghost" })}
                ${act("right", "studio.moveRight", { icon: RIGHT_ICON, disabled: index === arr.sections.length - 1, cls: "btn-ghost" })}
                ${act("duplicate", "midi.duplicate", { icon: ICONS.copy, disabled: arr.sections.length >= MAX_SECTIONS, cls: "btn-ghost" })}
                ${act("remove", "studio.remove", { icon: ICONS.trash, disabled: arr.sections.length < 2, cls: "btn-ghost is-danger" })}
            </div>`)}`;
    };
    const seg = (name, values, current, label) => `
        <div class="ws-field"><span class="field-label">${escapeHtml(t(label))}</span>
            <div class="ws-seg" role="group" aria-label="${escapeHtml(t(label))}" data-cols="${values.length}">${values.map(([v, text]) =>
                `<button type="button" data-studio-set="${name}" data-value="${v}" data-focus="${name}-${v}" aria-pressed="${String(v) === String(current)}">${escapeHtml(text)}</button>`).join("")}</div>
        </div>`;
    const range = (name, label, value, text) => `
        <label class="ws-field"><span class="ws-field-head"><span class="field-label">${escapeHtml(t(label))}</span><output data-studio="${name.replace("studio-", "")}">${text}</output></span>
            <input type="range" name="${name}" min="0" max="100" step="5" value="${value}" data-focus="${name.replace("studio-", "")}"></label>`;
    const g = songView(arr), pending = songPending(arr);   // bekleyen seçimler de gösterilir
    const songPane = () => `
        ${groupBox(t("studio.step.sound"), `
            <div class="ws-fields">
                ${select("studio-style", styleOptions(g.style), t("midi.gen.style"))}
                ${select("studio-key", keyOptions(g.key), t("midi.gen.key"))}
                ${select("studio-mode", modeOptions(g.style, g.mode), t("midi.gen.mode"))}
            </div>
            <p class="ws-note">${escapeHtml(styleInfo(g.style))}</p>`)}
        ${groupBox(t("studio.groove"), `
            <div class="ws-fields">
                ${select("studio-swing", [-1, 0, 15, 30, 50, 66, 85, 100].map(v => option(v, v < 0 ? t("studio.swing.auto") : `%${v}`, g.swing)).join(""), t("studio.swing"))}
                ${select("studio-harmony", HARMONY_KEYS.map(k => option(k, t(`studio.harmony.${k}`), g.harmony)).join(""), t("studio.harmony"))}
            </div>
            ${range("studio-humanize", "studio.humanize", g.humanize, `%${g.humanize}`)}
            ${range("studio-creativity", "studio.creativity", g.creativity, creativityText(g.creativity))}
            <p class="ws-note">${escapeHtml(t("studio.creativityHint"))}</p>
            ${seg("density", [1, 2, 3].map(n => [n, t(`studio.density.${n}`)]), g.density, "studio.density")}
            <label class="check"><input type="checkbox" name="studio-fills" data-focus="fills"${g.fills ? " checked" : ""}><span>${escapeHtml(t("studio.fills"))}</span></label>`)}
        ${groupBox(t("studio.melodyFeel"), `
            ${select("studio-texture", ["mono", "poly"].map(k => option(k, t(`midi.gen.texture.${k}`), g.texture)).join(""), t("midi.gen.texture"))}
            <label class="check"><input type="checkbox" name="studio-expression" data-focus="expression"${g.expression ? " checked" : ""}><span>${escapeHtml(t("midi.gen.expr"))}</span></label>`)}
        ${groupBox(t("studio.stereo"), `
            <select name="studio-stereo" data-focus="studio-stereo" aria-label="${escapeHtml(t("studio.stereo"))}">${["stereo", "mono"].map(k => option(k, t(`studio.stereo.${k}`), g.stereo ? "stereo" : "mono")).join("")}</select>
            <p class="ws-note">${escapeHtml(t("studio.stereoHint"))}</p>`)}
        ${groupBox(t("studio.seed"), `
            <input type="number" name="studio-seed" min="0" max="${song.MAX_SEED}" step="1" value="${g.seed ?? ""}" placeholder="${escapeHtml(t("studio.seed.none"))}" data-focus="seed" aria-label="${escapeHtml(t("studio.seed"))}">
            <p class="ws-note">${escapeHtml(t("studio.seedHint"))}</p>`)}
        ${groupBox("", `
            <div class="ws-actions">
                ${act("generate-all", "studio.generateAll", { icon: ICONS.redo, cls: `is-wide${pending ? " btn-primary" : ""}` })}
                ${act("generate-new", "studio.generateNew", { icon: DICE_ICON, cls: "is-wide" })}
            </div>
            <div class="ws-pending" data-studio="song-pending">
                <p class="ws-note" role="status">${escapeHtml(t(pending ? "studio.pending" : "studio.songHint"))}</p>
                <button type="button" class="btn btn-ghost btn-small" data-studio-action="song-discard"${pending ? "" : " hidden"}>${escapeHtml(t("studio.pending.discard"))}</button>
            </div>`)}`;
    const partPane = () => {
        const P = partNow(arr), role = song.roleOf(arr, P), opts = song.partOpts(arr, P), name = partName(arr, P);
        const patterns = PATTERN_KEYS[role];
        const order = song.displayParts(arr);
        const picker = order.length > 4
            ? select("studio-part-pick", order.map(k => option(k, partName(arr, k), P)).join(""), t("studio.part"))
            : seg("part", order.map(k => [k, partName(arr, k)]), P, "studio.part");
        const clips = arr.sections.filter(s => s.parts[P]).length;
        return `
        ${groupBox("", `${picker}<p class="ws-note">${escapeHtml(t("studio.insp.clips", { n: clips, total: arr.sections.length }))}</p>
            <div class="ws-actions">
                ${act("channel-add", "studio.chan.add", { icon: ICONS.plus })}
                ${act("channel-remove", "studio.chan.delete", { icon: ICONS.trash, cls: "btn-ghost is-danger", disabled: order.length < 2 })}
            </div>`)}
        ${groupBox(t(role === "drums" ? "midi.instrument.drums" : "midi.instrument"), `
            <div class="ws-inline">
                <select name="studio-part-inst" data-part="${P}" data-focus="part-inst" aria-label="${escapeHtml(t("midi.instrument.for", { track: name }))}">${instOptions(role, arr.parts[P].instrument)}</select>
                ${act("audition", "studio.audition", { icon: ICONS.play })}
            </div>
            ${patterns || role !== "drums" ? `<div class="ws-fields">
                ${patterns ? select("studio-pattern", patterns.map(k => option(k, t(`studio.pattern.${role}.${k}`), opts.pattern)).join(""), t("studio.pattern")) : ""}
                ${role !== "drums" ? select("studio-octave", song.OCTAVES.map(n => option(n, n ? t("studio.octaveN", { n: n > 0 ? `+${n}` : String(n) }) : t("studio.octave0"), opts.octave)).join(""), t("studio.octave")) : ""}
            </div>` : ""}`)}
        ${groupBox(t("studio.insp.generate"), `
            <div class="ws-actions">
                ${act("part-regenerate", "studio.partRegenerate", { icon: ICONS.redo, cls: "is-wide" })}
                ${act("part-regenerate-here", "studio.partRegenerateHere", { icon: ICONS.redo, cls: "is-wide", disabled: !sec.parts[P], vars: { section: sectionName(arr.sections, index) } })}
            </div>
            <p class="ws-note">${escapeHtml(t(role === "melody" ? "studio.partHint.melody" : "studio.partHint"))}</p>`)}`;
    };

    const pane = tab === "song" ? songPane() : tab === "part" ? partPane() : sectionPane();
    box.innerHTML = `<div class="ws-tabs" role="tablist" aria-label="${escapeHtml(t("studio.inspector"))}">${tabs}</div><div class="ws-pane" role="tabpanel" data-tab="${tab}">${pane}</div>`;
    box.scrollTop = scroll;
    shown = "";   // çalan ölçünün işareti yeni listede de çizilsin
}

/* ---------------- Değişiklikler ---------------- */

/** Düzenleyiciyi yeniden kurarken sayfa yukarı sıçramasın diye yerini tutar. */
function redrawEditor(id) {
    const point = $("#midi-mount");
    if (point) {
        point.style.minHeight = `${point.offsetHeight}px`;
        setTimeout(() => { point.style.minHeight = ""; }, 600);
    }
    midi.redraw(id);
}

async function saveArrangement(id, arrangement) {
    const out = await api.composer.save(id, arrangement);
    if (out.error) throw new Error(out.message);
    host.onProjectUpdated(out.project);
    return out.project.arrangement;
}

/** Parçanın izi silinmişse boş olarak yeniden açar. */
async function ensureTracks(id, arr, data) {
    let added = false;
    for (const part of song.partKeys(arr)) {
        if (data.tracks.some(x => x.key === arr.parts[part].track)) continue;
        const out = await api.midi.addTrack(id, {
            name: partName(arr, part), instrument: arr.parts[part].instrument, drum: song.roleOf(arr, part) === "drums", notes: [], empty: true
        });
        if (out.error) throw new Error(out.message);
        arr.parts[part].track = out.key;
        host.onProjectUpdated(out.project);
        added = true;
    }
    return added ? api.midi.get(id) : data;
}

/**
 * Tek geri alınabilir adım: düzenlemeyi ve (varsa) notaları birlikte değiştirir.
 * mutate(arr): düzenlemeyi değiştirir. notes(data, arr, before): { izAnahtarı: yeni notalar } döndürür.
 */
async function change(mutate, notes) {
    if (busy || !projectId) return false;
    busy = true;
    const id = projectId;
    try {
        const prev = host.getProject(id).arrangement;
        const next = structuredClone(prev);
        mutate(next);
        const before = new Map(), after = new Map();
        let added = false;
        if (notes) {
            const stored = await midi.readNotes(id), data = await ensureTracks(id, next, stored);
            added = data !== stored;
            for (const [key, list] of Object.entries(notes(data, next, prev))) {
                const old = data.tracks.find(x => x.key === key).notes;
                if (JSON.stringify(old) === JSON.stringify(list)) continue;
                before.set(key, old.map(n => n.slice()));
                after.set(key, list);
            }
        }
        const saved = await saveArrangement(id, next);
        if (after.size) await midi.writeNotes(id, after);
        // Notalar açık düzenleyiciye yerinde yazılır, çalma sürer; yalnız iz ya da uzunluk değişince yeniden kurulur.
        const rebuild = added || !midi.editorRoot(id) || next.sections.length !== prev.sections.length || song.totalBars(next.sections) !== song.totalBars(prev.sections);
        const restore = async (arr, map) => {
            await saveArrangement(id, arr);
            if (map.size) await midi.writeNotes(id, map);
            await applyInstruments(id);
            render();
            if (rebuild) redrawEditor(id);
        };
        history.record({ projectId: id, label: t("studio.history"), undo: () => restore(prev, before), redo: () => restore(saved, after) });
        render();
        if (rebuild) redrawEditor(id);
        return true;
    } finally { busy = false; }
}

/* ---------------- Kanal ekleme ve silme ---------------- */

/** Silinen ya da geri alınan izi eski anahtarıyla yerine koyar. */
async function putTrack(id, tr) {
    const out = await api.midi.addTrack(id, { name: tr.name, instrument: tr.instrument, drum: tr.drum === true, notes: tr.notes, empty: true },
        { key: tr.key, ...(tr.group ? { group: { id: tr.group } } : {}) });
    if (out.error) throw new Error(out.message);
    host.onProjectUpdated(out.project);
    return out.key;
}
const dropTrack = async (id, key) => host.onProjectUpdated(await api.midi.update(id, { removeTracks: [key] }));

/** Kanal listesi değişince iz, düzenleme ve düzenleyici birlikte yenilenir. */
async function showChannels(id) {
    await applyInstruments(id);
    render();
    redrawEditor(id);
}

/** Kanal değişikliğini tek geri alınabilir adım olarak uygular. build(prev, data) → { apply, revert } | null. */
async function channelStep(build) {
    if (busy || !projectId) return false;
    busy = true;
    const id = projectId;
    try {
        const prev = host.getProject(id).arrangement;
        const step = build(prev, await midi.readNotes(id));
        if (!step) return false;
        await step.apply();
        history.record({
            projectId: id, label: t("studio.history"),
            undo: async () => { await step.revert(); await showChannels(id); },
            redo: async () => { await step.apply(); await showChannels(id); }
        });
        await showChannels(id);
        return true;
    } finally { busy = false; }
}

function addPart(kind) {
    const id = projectId;
    return channelStep((prev, data) => {
        const next = structuredClone(prev);
        const names = new Set(song.partKeys(prev).map(k => partName(prev, k)));
        let name = kindLabel(kind);
        for (let n = 2; names.has(name); n++) name = `${kindLabel(kind)} ${n}`;
        const key = song.addChannel(next, kind, name);
        if (!key) { toast(t("studio.chan.max", { max: song.MAX_PARTS }), { error: true }); return null; }
        const tr = {
            name, instrument: next.parts[key].instrument, drum: song.roleOf(next, key) === "drums", notes: [],
            group: data.tracks.find(x => Object.values(prev.parts).some(p => p.track === x.key))?.group
        };
        // Şarkıda nota varsa yeni kanal da çalar hâlde gelir.
        if (data.tracks.some(x => x.notes.length)) {
            next.sections.forEach((_, i) => { tr.notes = song.replaceRange(tr.notes, song.sectionRange(next.sections, i, data.bpm), song.buildPart(next, i, key, data.bpm)); });
        }
        return {
            apply: async () => {
                tr.key = next.parts[key].track = await putTrack(id, tr);
                midi.setTrackLevel(id, tr.key, song.mixLevel(next.style, kind));
                await saveArrangement(id, next);
                partTab = key;
                tab = "part";
            },
            revert: async () => { await saveArrangement(id, prev); await dropTrack(id, tr.key); }
        };
    });
}

function removePart(part) {
    const id = projectId;
    const name = partName(current().arrangement, part);
    return channelStep((prev, data) => {
        const next = structuredClone(prev);
        if (!song.removeChannel(next, part)) return null;
        const track = prev.parts[part].track;
        const tr = data.tracks.find(x => x.key === track);
        return {
            apply: async () => {
                // Anahtar yeniden kullanılır: eski sustur/solo/ses düzeyi yeni kanala geçmesin (yalnız kalan solo her şeyi sustururdu).
                const mix = mixState();
                localStorage.setItem(mixKey(), JSON.stringify({ mute: mix.mute.filter(k => k !== track), solo: mix.solo.filter(k => k !== track) }));
                localStorage.removeItem(`midi.vol.${id}.${track}`);
                await saveArrangement(id, next);
                if (tr) await dropTrack(id, track);
            },
            revert: async () => {
                if (tr) await putTrack(id, tr);
                await saveArrangement(id, prev);
            }
        };
    }).then(ok => { if (ok) toast(t("studio.chan.removed", { name }), { kind: "undo", action: { label: t("toast.undo"), run: () => history.undo()?.catch(report) } }); });
}

/** Tür listesinden kanal ekleme menüsü. */
function openChannelMenu(btn) {
    const r = btn.getBoundingClientRect();
    openMenu({
        x: r.left, y: r.bottom + 4, restoreFocus: btn, title: t("studio.chan.addKind"),
        items: song.KIND_GROUPS.map(g => ({
            label: t(`studio.kindgroup.${g}`),
            submenu: Object.keys(song.CHANNEL_KINDS).filter(k => song.CHANNEL_KINDS[k].group === g).map(k => ({ label: kindLabel(k), run: () => addPart(k).catch(report) }))
        }))
    });
}

/** Seçili bölümlerin seçili parçalarını yeniden üretir. */
const HARMONIC = { roles: ["bass", "chords", "melody"] };   // akor şemasına bağlı roller
const resolveParts = (arr, parts) => (parts === "all" ? song.partKeys(arr) : Array.isArray(parts) ? parts : song.partsByRole(arr, ...parts.roles));
const generateInto = (indexes, parts) => (data, arr) => Object.fromEntries(resolveParts(arr, parts).map(part => {
    const key = arr.parts[part].track;
    let list = data.tracks.find(x => x.key === key).notes;
    for (const i of indexes) list = song.replaceRange(list, song.sectionRange(arr.sections, i, data.bpm), song.buildPart(arr, i, part, data.bpm));
    return [key, list];
}));

/** Bölümler yer ya da boy değiştirince bütün izlerin notaları onlarla gider. */
const carryNotes = (data, arr, prev) => Object.fromEntries(data.tracks.map(tr =>
    [tr.key, song.rearrange(tr.notes, prev.sections, arr.sections, data.bpm)]));

const dropFrom = arr => { for (const s of arr.sections) delete s.from; };

/** Bölüm listesini değiştirir; `fill` verilen yeni bölüm, çalışmada nota varsa hemen üretilir. */
function restructure(mutate, fill) {
    return change(mutate, (data, arr, prev) => {
        const map = carryNotes(data, arr, prev);
        dropFrom(arr);
        const index = fill ? arr.sections.findIndex(s => s.id === fill) : -1;
        if (index >= 0 && data.tracks.some(tr => tr.notes.length)) {
            const merged = { ...data, tracks: data.tracks.map(tr => ({ ...tr, notes: map[tr.key] })) };
            Object.assign(map, generateInto([index], "all")(merged, arr));
        }
        return map;
    });
}

const moveSection = (from, to) => restructure(a => { const [s] = a.sections.splice(from, 1); a.sections.splice(to, 0, s); });

/** Bir parçayı bir bölümde açar (üretir) ya da kapatır (notalarını kaldırır). */
function setClip(index, part, on) {
    pick(current().arrangement.sections[index].id, on ? part : null);
    return change(a => { a.sections[index].parts[part] = on; }, generateInto([index], [part]));
}

/** Hızlı art arda basışta üretim kaybolmaz: süren iş bitince bir kez daha çalışır. */
const REGENERATE = new Set(["generate-all", "generate-new", "regenerate", "clip-regenerate", "part-regenerate-here", "part-regenerate"]);
let waiting = false;
async function runWhenIdle(action, anchor) {
    if (waiting) return;
    waiting = true;
    const id = projectId;
    try { while (busy) await new Promise(r => setTimeout(r, 40)); }
    finally { waiting = false; }
    if (projectId === id) await runAction(action, anchor);
}

function runAction(action, anchor) {
    if (busy && REGENERATE.has(action)) return runWhenIdle(action, anchor);
    const project = current();
    const arr = project.arrangement;
    const { index: i, part } = selection(arr);
    const id = arr.sections[i].id;
    const at = a => a.sections.findIndex(s => s.id === id);
    switch (action) {
        case "play": return midi.togglePreview();
        case "start": return drive("midi-seek", 0);
        case "loop": case "metronome": case "realistic": return press(action);
        case "more": return openMore(anchor);
        case "export": return openExportMenu(anchor);
        case "channel-add": return openChannelMenu(anchor);
        case "channel-remove": return removePart(partNow(arr));
        // Aynı seed ve ayarlar aynı şarkıyı verir; "Yeni seed ile üret" başka bir şarkı getirir.
        case "generate-all":
            return generateSong();
        case "generate-new":
            return generateSong({ seed: song.randomSeed() });
        case "song-discard":
            drafts.delete(projectId);
            return render();
        // Bölüm ve klip üretimi yalnız istenen klipleri yeni seed'lerle yazar, gerisine dokunmaz.
        case "regenerate":
            return remade(change(a => song.reroll(a, at(a), song.partKeys(a)), generateInto([i], "all")), "studio.sectionDone", { section: sectionName(arr.sections, i) });
        case "clip-regenerate":
        case "part-regenerate-here": return regenerateClip(i, action === "clip-regenerate" ? part : partNow(arr));
        case "clip-remove": return setClip(i, part, false);
        case "listen": {
            const { start, end } = song.sectionRange(arr.sections, i, bpmOf(project));
            return midi.playRange(projectId, start, end);
        }
        case "audition": return auditionPart(partNow(arr));
        case "part-regenerate": {
            const P = partNow(arr);
            return remade(change(a => song.rerollSong(a, [P]), generateInto(arr.sections.map((_, n) => n), [P])), "studio.partDone", { part: partName(arr, P) });
        }
        case "chords-edit":
            return ws.querySelector('[data-studio="chord-dialog"]').showModal();
        case "chords-close":
            return ws.querySelector('[data-studio="chord-dialog"]').close();
        case "chords-auto":
            return change(a => { const s = a.sections[at(a)]; s.chords = song.autoChords(a, s.bars, Math.floor(Math.random() * 2 ** 31), s.type); }, generateInto([i], HARMONIC));
        case "left": return i > 0 ? moveSection(i, i - 1) : null;
        case "right": return i < arr.sections.length - 1 ? moveSection(i, i + 1) : null;
        case "duplicate": {
            if (arr.sections.length >= MAX_SECTIONS) return null;
            const copy = song.newSectionId();
            pick(copy);
            return restructure(a => a.sections.splice(i + 1, 0, { ...structuredClone(a.sections[i]), id: copy, from: id }));
        }
        case "remove":
            if (arr.sections.length < 2) return null;
            pick(arr.sections[i + 1]?.id ?? arr.sections[i - 1]?.id);
            return restructure(a => a.sections.splice(i, 1));
        case "add": {
            if (arr.sections.length >= MAX_SECTIONS) return null;
            const section = song.makeSection(arr, ws.querySelector('[name="studio-add-type"]').value);
            pick(section.id);
            return restructure(a => a.sections.splice(i + 1, 0, section), section.id);
        }
        default: return null;
    }
}
/**
 * Parçanın enstrümanını kısa bir örnekle dinletir: melodide dizinin ilk sesleri, akorda tonik akoru,
 * basta kök–beşli–oktav, davulda bir ölçülük ritim. Düzenleyicinin çalmasını kesmez.
 */
function auditionPart(part) {
    const arr = current().arrangement;
    audition({ instrument: arr.parts[part].instrument, role: song.roleOf(arr, part), key: arr.key, mode: arr.mode, octave: song.partOpts(arr, part).octave });
}
function audition(sound) {
    const tracks = [auditionTrack(sound)], turn = ++auditionTurn;
    const play = () => {
        if (turn !== auditionTurn) return;   // beklerken başka bir örnek istendi
        auditioner ||= createPreview();
        auditioner.play({ tracks, offset: 0, duration: 3.5 });
    };
    // Gerçekçi ses açıkken ilk dinletme sentezle çalmasın: kayıtlar gelince çalınır.
    if (!isRealistic() || samplesReady(tracks)) return play();
    midi.announceSamples(tracks, false);
    prepareSamples(tracks).then(play);
}
let auditionTurn = 0;
function auditionTrack({ instrument, role, key, mode, octave = 0 }) {
    const scale = MODES[mode] || MODES.major;
    const beat = 0.22;
    let notes;
    if (role === "drums") {
        notes = [[36, 0], [42, 1], [38, 2], [42, 3], [36, 4], [36, 5], [38, 6], [46, 7]].map(([p, i]) => [p, i * beat, i * beat + 0.1, 100]);
    } else {
        const shift = (INSTRUMENTS[instrument]?.shift ?? 0) + octave * 12;
        const root = (role === "bass" ? 36 : 60) + key + shift;
        const tones = [0, 2, 4].map(d => scale[d]);
        if (role === "bass") notes = [[0, 0, 2], [7, 2, 2], [12, 4, 2], [0, 6, 2]].map(([iv, i, l]) => [root + iv, i * beat, (i + l) * beat - 0.02, 100]);
        else if (role === "chords") notes = [...tones.map((iv, i) => [root + iv, i * beat, 7 * beat, 90]), ...tones.map(iv => [root + iv, 4 * beat, 8 * beat, 96])];
        else notes = [0, 1, 2, 3, 4, 2, 0].map((d, i) => [root + scale[d] + (d >= 7 ? 12 : 0), i * beat, (i + (i === 6 ? 3 : 1)) * beat - 0.02, 96]);
        notes.sort((a, b) => a[1] - b[1]);
    }
    return { key: "audition", notes, instrument, drum: role === "drums", volume: 1 };
}

/** Yalnız bir kanalın bir bölümünü yeniden üretir. */
function regenerateClip(index, part) {
    const { sections } = current().arrangement;
    return remade(change(a => song.reroll(a, index, [part]), generateInto([index], [part])),
        "studio.clipDone", { part: partName(current().arrangement, part), section: sectionName(sections, index) });
}
/** Neyin yeniden üretildiğini (ve geri alınabildiğini) söyler; düğme sessiz kalmasın. */
const remade = (done, key, vars) => done.then(ok => { if (ok) toast(t(key, vars), { kind: "info", key: "remade" }); });
const run = (action, anchor) => Promise.resolve(runAction(action, anchor)).catch(report);

function openMore(btn) {
    const r = btn.getBoundingClientRect();
    openMenu({
        x: r.left, y: r.bottom + 4, restoreFocus: btn,
        items: [
            { label: t("project.rename.short"), icon: ICONS.rename, shortcut: "F2", run: () => host.rename() },
            { label: t("project.reveal.short"), icon: ICONS.folder, run: () => host.reveal() },
            "-",
            { label: t("studio.delete"), icon: ICONS.trash, danger: true, run: () => host.remove() }
        ]
    });
}

function openExportMenu(btn) {
    const r = btn.getBoundingClientRect();
    openMenu({
        x: r.right - 240, y: r.bottom + 4, restoreFocus: btn, title: t("studio.export"),
        items: [
            { label: t("studio.export.midi"), icon: ICONS.midi, run: () => press("export") },
            "-",
            ...AUDIO_FORMATS.map(format => ({ label: t("studio.export.audio", { format: t(`format.${format}`) }), run: () => bounce(format) })),
            "-",
            ...AUDIO_FORMATS.filter(f => f !== "mp3").map(format => ({ label: t("studio.export.stems", { format: t(`format.${format}`) }), run: () => bounce(format, true) }))
        ]
    });
}

/** Karışımı ya da iz başına stem'leri (sustur/solo ve ses düzeyleriyle) ses dosyasına yazar. */
async function bounce(format, stems = false) {
    const project = current();
    const btn = ws.querySelector('[data-studio="export"]');
    const label = btn.querySelector("span");
    btn.disabled = true;
    try {
        const data = await midi.readNotes(project.id);
        const mix = mixState();
        const list = data.tracks.filter(tr => tr.notes.length && audible(mix, tr.key)).map(tr => ({
            key: tr.key, label: tr.name || tr.key, notes: tr.notes, instrument: tr.instrument || "auto", drum: tr.drum === true, volume: volumeOf(tr.key) / 100
        }));
        if (!list.length) { toast(t("studio.export.empty"), { error: true }); return; }
        if (stems && list.length > MAX_STEMS) { toast(t("studio.export.tooMany", { n: MAX_STEMS }), { error: true }); return; }
        // Düzenlemenin sonrasına elle yazılmış notalar da kesilmesin.
        const lastNote = list.reduce((m, tr) => tr.notes.reduce((x, n) => Math.max(x, n[2]), m), 0);
        const seconds = Math.max(song.totalBars(project.arrangement.sections) * song.barSeconds(data.bpm), lastNote);
        await exportAudio({
            project, tracks: list, seconds, format, stems,
            onStage: (stage, step) => { label.textContent = t(`studio.export.${stage}`) + (step ? ` ${step.n}/${step.total}` : ""); }
        });
    } catch (err) {
        console.error(err);
        toast(t("studio.export.failed"), { error: true });
    } finally {
        btn.disabled = false;
        label.textContent = t("studio.export");
    }
}

/* ---------------- Olaylar ---------------- */

export function handleClick(e) {
    const open = e.target.closest("[data-studio-open]");
    if (open) { host.open(open.dataset.studioOpen); return true; }
    if (!ws?.contains(e.target)) return false;
    const action = e.target.closest("[data-studio-action]");
    const mixBtn = e.target.closest("[data-studio-mix]");
    const clip = e.target.closest("[data-studio-clip]");
    const head = e.target.closest("[data-studio-section]");
    const ruler = e.target.closest("[data-studio-ruler]");
    const tabBtn = e.target.closest("[data-studio-tab]");
    const energy = e.target.closest("[data-studio-energy]");
    const setBtn = e.target.closest("[data-studio-set]");
    const partOpen = e.target.closest("[data-studio-part-open]");
    if (action) run(action.dataset.studioAction, action);
    else if (mixBtn) toggleMix(mixBtn.dataset.studioMix, mixBtn.dataset.track);
    else if (tabBtn) { tab = tabBtn.dataset.studioTab; render(); }
    else if (partOpen) { partTab = partOpen.dataset.studioPartOpen; tab = "part"; render(); }
    else if (setBtn) {
        const { studioSet: what, value } = setBtn.dataset;
        if (what === "part") { partTab = value; render(); }
        else if (what === "density") { draftSong({ density: Number(value) }); render(); }
    }
    else if (energy) {
        const { index } = selection();
        change(a => { a.sections[index].energy = Number(energy.dataset.studioEnergy); }, generateInto([index], "all")).catch(report);
    } else if (clip) {
        const id = clip.dataset.studioClip, part = clip.dataset.part;
        const index = current().arrangement.sections.findIndex(s => s.id === id);
        tab = "section";
        partTab = part;
        if (clip.classList.contains("is-empty")) setClip(index, part, true).catch(report);
        else { pick(id, part); render(); }
    } else if (head) {
        // Bölüm başlığı ve akor satırı: bölüm seçilir ve başına gidilir (çalıyorsa oradan sürer).
        const id = head.dataset.studioSection, { sections } = current().arrangement;
        pick(id);
        tab = "section";
        render();
        const { start, end } = song.sectionRange(sections, sections.findIndex(s => s.id === id), bpmOf(current()));
        midi.seekSection(projectId, start, end);
    } else if (ruler) {
        const { sections } = current().arrangement;
        const i = sections.findIndex(s => s.id === ruler.dataset.studioRuler);
        const { start, end } = song.sectionRange(sections, i, bpmOf(current()));
        const r = ruler.getBoundingClientRect();
        drive("midi-seek", (start + (end - start) * (e.clientX - r.left) / r.width).toFixed(2));
    } else return false;
    return true;
}

function onContext(e) {
    const chan = e.target.closest("[data-studio-part-open]");
    if (chan) {
        e.preventDefault();
        const part = chan.dataset.studioPartOpen, arr = current().arrangement;
        const r = chan.getBoundingClientRect();
        openMenu({
            x: e.clientX || r.left, y: e.clientY || r.bottom, restoreFocus: chan, title: partName(arr, part),
            items: [
                { label: t("studio.partSettings", { part: partName(arr, part) }), run: () => { partTab = part; tab = "part"; render(); } },
                "-",
                { label: t("studio.chan.delete"), icon: ICONS.trash, danger: true, disabled: song.partKeys(arr).length < 2, run: () => removePart(part).catch(report) }
            ]
        });
        return;
    }
    const clip = e.target.closest("[data-studio-clip]");
    const head = e.target.closest("[data-studio-section]");
    if (!clip && !head) return;
    e.preventDefault();
    const id = clip ? clip.dataset.studioClip : head.dataset.studioSection;
    const part = clip && !clip.classList.contains("is-empty") ? clip.dataset.part : null;
    pick(id, part);
    render();
    const anchor = ws.querySelector(part ? `[data-focus="clip-${part}-${id}"]` : `[data-focus="head-${id}"]`);
    const arr = current().arrangement, { sections } = arr;
    const index = sections.findIndex(s => s.id === id);
    const r = anchor.getBoundingClientRect();
    const item = (action, label, { vars, ...extra } = {}) => ({ label: t(label, vars), run: () => run(action), ...extra });
    const playing = song.displayParts(arr).filter(p => sections[index].parts[p]);
    openMenu({
        x: e.clientX || r.left, y: e.clientY || r.bottom, restoreFocus: anchor,
        title: part ? `${partName(arr, part)} · ${sectionName(sections, index)}` : sectionName(sections, index),
        items: [
            ...(part ? [item("clip-regenerate", "studio.clipRegenerate", { vars: { part: partName(arr, part) }, icon: ICONS.redo, shortcut: "V" })]
                : playing.length ? [{
                    label: t("studio.regenerateOne"), icon: ICONS.redo,
                    submenu: playing.map(p => ({ label: partName(arr, p), run: () => regenerateClip(index, p).catch(report) }))
                }] : []),
            item("regenerate", "studio.regenerate", { icon: ICONS.redo, shortcut: "Shift+V", disabled: !playing.length }),
            "-",
            item("listen", "studio.listen", { icon: ICONS.play, shortcut: "Enter" }),
            ...(part ? [item("clip-remove", "studio.clipRemove", { icon: ICONS.trash, shortcut: "Del" })] : []),
            "-",
            item("duplicate", "midi.duplicate", { icon: ICONS.copy, shortcut: "Ctrl+D" }),
            item("left", "studio.moveLeft", { shortcut: "Alt+←", disabled: index === 0 }),
            item("right", "studio.moveRight", { shortcut: "Alt+→", disabled: index === sections.length - 1 }),
            item("remove", "studio.remove", { icon: ICONS.trash, danger: true, disabled: sections.length < 2 })
        ]
    });
}

/** Zaman çizelgesi klavyesi: ← → bölüm seç, Alt ile taşı, Delete sil, Ctrl+D çoğalt, Enter dinle, Boşluk çal. */
function onKey(e) {
    if (e.target.name === "studio-bar") return onCellKey(e);
    if (e.defaultPrevented || !e.target.closest(".ws-scroll") || e.target.closest("select, input")) return;
    const arr = current().arrangement;
    // Çalma seçimi ilerletmiş olabilir: kısayol odaktaki klibe ya da bölüme işler.
    const target = e.target.closest("[data-studio-clip], [data-studio-section]");
    const targetId = target?.dataset.studioClip ?? target?.dataset.studioSection;
    if (targetId && targetId !== selection(arr).section.id) pick(targetId, target.matches("[data-studio-clip]:not(.is-empty)") ? target.dataset.part : null);
    const { index, part } = selection(arr);
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.code === "Space") run("play");
    else if (step && e.altKey) run(step < 0 ? "left" : "right");
    else if (step) {
        const next = arr.sections[index + step];
        if (next) {
            pick(next.id, part);
            render();
            ws.querySelector(part && next.parts[part] ? `[data-focus="clip-${part}-${next.id}"]` : `[data-focus="head-${next.id}"]`)?.focus();
        }
    } else if (e.key === "Delete" || e.key === "Backspace") run(part ? "clip-remove" : "remove");
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") run("duplicate");
    else if (e.key.toLowerCase() === "v" && !e.ctrlKey && !e.metaKey && !e.altKey) run(part && !e.shiftKey ? "clip-regenerate" : "regenerate");
    else if (e.key === "Enter" && e.target.closest("[data-studio-section], [data-studio-clip]:not(.is-empty)")) run("listen");
    else return;
    e.preventDefault();   // genel kısayollar (ör. Delete = projeyi sil) devreye girmesin
}

/** Bölüm başlığını sürükleyip bırakarak sıralama. */
function onDrag(e) {
    const head = e.target.closest?.(".ws-section");
    if (e.type === "dragstart") {
        drag = head?.dataset.studioSection ?? null;
        if (drag) e.dataTransfer.setData("text/plain", drag);
        return;
    }
    if (!drag || !head) return;
    e.preventDefault();
    e.stopPropagation();   // pencereye dosya bırakma katmanı açılmasın
    if (e.type !== "drop") return;
    const { sections } = current().arrangement;
    const from = sections.findIndex(s => s.id === drag), to = sections.findIndex(s => s.id === head.dataset.studioSection);
    drag = null;
    if (from >= 0 && to >= 0 && from !== to) {
        pick(sections[from].id);
        moveSection(from, to)?.catch(report);
    }
}

function onInput(e) {
    if (e.target.name === "studio-volume") midi.setTrackLevel(projectId, e.target.dataset.track, Number(e.target.value));
    else if (e.target.name === "studio-seek") drive("midi-seek", e.target.value);
    else if (e.target.name === "studio-humanize") ws.querySelector('[data-studio="humanize"]').textContent = `%${e.target.value}`;
    else if (e.target.name === "studio-creativity") ws.querySelector('[data-studio="creativity"]').textContent = creativityText(e.target.value);
}

/* Şarkı sekmesi: seçimler taslakta bekler, "Yeniden üret" hepsini tek adımda uygular. */
const drafts = new Map();   // çalışma kimliği → bekleyen ayarlar (song.songSettings alanları)
const TONE_FIELDS = { "studio-style": "style", "studio-key": "key", "studio-mode": "mode" };
const SONG_INPUTS = {
    ...TONE_FIELDS, "studio-swing": "swing", "studio-harmony": "harmony", "studio-humanize": "humanize", "studio-creativity": "creativity",
    "studio-fills": "fills", "studio-texture": "texture", "studio-expression": "expression", "studio-stereo": "stereo", "studio-seed": "seed"
};
const NUMERIC = new Set(["key", "swing", "humanize", "creativity", "density", "seed"]);
const songValue = (field, input) => (input.type === "checkbox" ? input.checked : field === "stereo" ? input.value === "stereo" : NUMERIC.has(field) ? Number(input.value) : input.value);
const songView = arr => ({ ...song.songSettings(arr), ...drafts.get(projectId) });
const songPending = arr => {
    const now = song.songSettings(arr);
    return Object.entries(drafts.get(projectId) ?? {}).some(([k, v]) => v !== now[k]);
};
const draftSong = patch => drafts.set(projectId, { ...drafts.get(projectId), ...patch });

/** Bekleyen değişiklik durumunu yerinde yazar: denetçi yeniden kurulsaydı alandan düğmeye yapılan tıklama kaybolurdu. */
function paintPending() {
    const box = ws.querySelector('[data-studio="song-pending"]');
    if (!box) return;
    const on = songPending(current().arrangement);
    box.querySelector('[role="status"]').textContent = t(on ? "studio.pending" : "studio.songHint");
    box.querySelector('[data-studio-action="song-discard"]').hidden = !on;
    ws.querySelector('[data-studio-action="generate-all"]').classList.toggle("btn-primary", on);
}

function onSongInput(input) {
    const field = SONG_INPUTS[input.name], arr = current().arrangement;
    if (field === "seed") {
        const n = Math.round(Number(input.value));
        if (!input.value.trim() || !(n >= 0 && n <= song.MAX_SEED)) {   // geçersiz: önceki değere dön
            input.value = songView(arr).seed ?? "";
            return;
        }
        input.value = n;
    }
    const value = songValue(field, input);
    draftSong({ [field]: value, ...(field === "style" ? { mode: STYLES[value].mode } : {}) });
    if (field === "style") render();   // mod listesi ve tarz bilgisi değişir
    else paintPending();
}

/** Taslağı uygular ve bütün bölümleri üretir. extra: taslağa eklenen ayarlar (ör. yeni seed). */
async function generateSong(extra = {}) {
    const id = projectId, patch = { ...drafts.get(id), ...extra };
    const ok = await change(a => song.applySong(a, patch), (data, a) => generateInto(a.sections.map((_, i) => i), "all")(data, a));
    if (!ok) return;
    drafts.delete(id);
    await applyInstruments(id);
    if (projectId !== id) return;
    render();
    toast(t("studio.generated"), { kind: "info", key: "remade" });
}

export async function handleChange(e) {
    if (!ws?.contains(e.target)) return false;
    const { name, value } = e.target;
    const arr = current().arrangement;
    const { index } = selection(arr);
    if (SONG_INPUTS[name] && e.target.closest(".ws-inspector")) onSongInput(e.target);
    else if (TONE_FIELDS[name]) {
        // Üst çubuktaki ton ve mod hemen uygulanır: nota varsa bütün şarkı yeniden üretilir (geri alınabilir).
        const field = TONE_FIELDS[name], patch = { [field]: songValue(field, e.target) };
        if (await change(a => song.applySong(a, patch), (data, a) =>
            data.tracks.some(tr => tr.notes.length) ? generateInto(a.sections.map((_, i) => i), "all")(data, a) : {})) {
            delete drafts.get(projectId)?.[field];
            render();
        }
    } else if (name === "studio-bpm") {
        const bpm = Number(value);
        if (bpm >= 40 && bpm <= 240) drive("midi-bpm", bpm);
        else { toast(t("midi.tempo.range"), { error: true }); e.target.value = String(bpmOf(current())); }
    } else if (name === "studio-pattern" || name === "studio-octave") {
        const P = partNow(arr), field = name === "studio-pattern" ? "pattern" : "octave";
        await change(a => { a.parts[P][field] = field === "octave" ? Number(value) : value; }, generateInto(arr.sections.map((_, i) => i), [P]));
    } else if (name === "studio-part-pick") { partTab = value; render();
    } else if (name === "studio-part-inst") {
        const { part } = e.target.dataset;
        // Şarkı çalıyorsa yeni ses zaten duyulur; örnek yalnız sessizken çalınır.
        if (await setPartInstrument(part, value) && !midi.isPlaying()) auditionPart(part);
    } else if (name === "studio-inst") await setPartInstrument(e.target.dataset.part, value);
    else if (name === "studio-chord-size") await resizeBars(Number(value), Number(e.target.dataset.bar));
    else if (name === "studio-chord-size-all") {
        e.target.value = "";
        if (value) await resizeBars(Number(value));
    }
    else if (name === "studio-type") await change(a => { a.sections[index].type = value; });
    else if (name === "studio-bars") {
        const bars = Number(value);
        const id = arr.sections[index].id;
        await restructure(a => {
            const s = a.sections[index];
            const hadChords = song.splitChart(s.chords).length > 0;
            s.bars = bars;
            if (hadChords) s.chords = chartText(chordBars(s));
        }, id);
    } else if (name === "studio-bar") {
        // Akor hücreleri odak ve Enter olaylarıyla işlenir (commitCell).
    } else if (!["studio-add-type", "studio-volume", "studio-seek"].includes(name)) return false;
    return true;
}

/** Yaratıcılık yüzdesi ve sözlü karşılığı ("%60 · Dengeli"). */
const creativityText = v => `%${v} · ${t(Number(v) < 35 ? "studio.creativity.safe" : Number(v) < 70 ? "studio.creativity.balanced" : "studio.creativity.bold")}`;

/** Parçanın enstrümanını değiştirir. Art arda seçimler sıraya girer: kayıt sürerken yapılan seçim kaybolmaz. */
let instQueue = Promise.resolve();
function setPartInstrument(part, value) {
    const id = projectId;
    const job = instQueue.then(async () => {
        if (projectId !== id) return false;
        const ok = await change(a => { a.parts[part].instrument = value; });
        if (ok) await applyInstruments(id);
        else render();   // başka bir işlem sürüyordu: liste kayıtlı değere dönsün
        return ok && projectId === id;
    });
    instQueue = job.catch(() => {});
    return job;
}

/** Düzenlemede seçilen enstrümanları izlere de yazar; çalma kesilmez. */
async function applyInstruments(id) {
    const arr = host.getProject(id).arrangement;
    const data = await midi.readNotes(id);
    const patch = {};
    for (const part of song.partKeys(arr)) {
        const tr = data.tracks.find(x => x.key === arr.parts[part].track);
        if (tr && tr.instrument !== arr.parts[part].instrument) patch[tr.key] = { instrument: arr.parts[part].instrument };
    }
    if (!Object.keys(patch).length) return;
    const live = midi.setInstruments(id, new Map(Object.entries(patch).map(([key, p]) => [key, p.instrument])));
    host.onProjectUpdated(await api.midi.update(id, { tracks: patch }));
    if (!live) redrawEditor(id);
}
