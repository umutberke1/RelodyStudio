// Stem mikseri: Web Audio ile canlı miks. Stem başına seviye (dB), pan, sustur/solo, seviye göstergesi,
// çok izli dalga formu ve ortak oynatma çizgisi; dalga panelinde yakınlaştırma/kaydırma ve stem kırpma
// bölgesi (MIDI dönüştürme ve dışa aktarmada kullanılır). Ayarlar projeyle birlikte kaydedilir.
import { t, formatDuration, formatClock } from "./i18n.js";
import { escapeHtml, ICONS, openMenu, toast } from "./ui.js";
import { computePeaks, drawWaveform } from "./waveform.js";
import { stemLabel } from "./stems.js";
import * as exportDialog from "./exportDialog.js";
import { regionText, MIN_REGION } from "./region.js";
import * as history from "./history.js";

const api = window.studio;
const MIN_DB = -60, MAX_DB = 6;
const MIN_VIEW_SEC = 0.5;        // en fazla yakınlaştırma: ekranda yarım saniye
const ZOOM_STEP = 1.6;
const DRAG_THRESHOLD_PX = 5;

let ctx = null;                 // paylaşılan AudioContext
const bufferCache = { id: null, buffers: null, peaks: null };
let m = null;                   // bağlı mikser durumu

export const dbToGain = db => (db <= MIN_DB ? 0 : Math.pow(10, db / 20));
const formatDb = db => (db <= MIN_DB ? "−∞" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)}`);

/** Kayıtlı ayarları stem listesine göre tamamlar. */
export function mixFor(project) {
    const out = {};
    for (const key of project.stems.order) {
        const saved = project.mix?.[key];
        out[key] = { gain: saved?.gain ?? 0, pan: saved?.pan ?? 0, mute: saved?.mute ?? false, solo: saved?.solo ?? false };
    }
    return out;
}

/** Sustur/solo kuralı: herhangi bir solo varsa yalnızca solo olanlar duyulur; sustur her zaman kazanır. */
export function isAudible(mix, key) {
    const anySolo = Object.values(mix).some(x => x.solo);
    const s = mix[key];
    return !s.mute && (!anySolo || s.solo);
}

/* ---------------- Bağlama ---------------- */

let lastHooks = null;   // mikser kapalıyken geri alınan ayarı kaydetmek için

export function mount(container, project, hooks) {
    unmount();
    lastHooks = hooks;
    // Her bağlamada yeni bir kök: dinleyiciler eski köke takılı kalır, birikmez.
    container.innerHTML = '<div class="mixer"></div>';
    const root = container.firstElementChild;
    m = {
        project, hooks, container: root,
        mix: mixFor(project),
        nodes: {}, sources: [], master: null, masterAnalyser: null,
        buffers: null, duration: 0,
        playing: false, startAt: 0, offset: 0,
        raf: 0, saveTimer: 0, meters: {}, clip: false, alive: true, resize: null,
        view: { from: 0, to: 1 },              // görünen pencere (stem süresinin 0–1 kesri)
        crop: project.stems.crop || null,      // stem kırpma bölgesi (stem başından sn)
        cropMode: false, stopAt: null
    };
    root.innerHTML = view(project);
    bind(root);
    const mine = m;
    load(project).catch(err => {
        console.error(err);
        if (m !== mine || !mine.alive) return;
        root.querySelector(".mixer-status").textContent = t("mixer.loadFailed");
        root.querySelector(".mixer-status").classList.add("is-error");
        // Dosya uygulama açıkken silinmiş olabilir: kurtarma seçeneklerine geç.
        window.studio.library.get(project.id).then(p => {
            if (m === mine && mine.alive && p.stems?.missing?.length) hooks.onMissing?.(p);
        }).catch(() => {});
    });
}

export function unmount() {
    if (!m) return;
    m.alive = false;
    stopSources();
    cancelAnimationFrame(m.raf);
    m.resize?.disconnect();
    flushSave();
    for (const n of Object.values(m.nodes)) { n.gain.disconnect(); n.pan.disconnect(); n.analyser.disconnect(); }
    m.master?.disconnect();
    m = null;
}

/** Tema değişince dalga formlarını yeni renklerle boyar. */
export const redraw = () => drawLanes();
export const isMounted = () => Boolean(m?.buffers);
export const isPlaying = () => Boolean(m?.playing);

const tool = (name, key, icon, extra = "", textKey = "") => {
    const label = escapeHtml(t(key));
    return `<button class="btn btn-ghost btn-tool${textKey ? " has-label" : " btn-icon"}" type="button" data-lane-tool="${name}" title="${label}" aria-label="${label}"${extra}>${icon}${textKey ? `<span>${escapeHtml(t(textKey))}</span>` : ""}</button>`;
};

function view(project) {
    const st = project.stems;
    const meta = [t(`model.${st.model}`), t(st.device === "dml" ? "device.dml" : "device.cpu"), t("stems.took", { time: formatDuration(Math.round(st.seconds)) }), ...(st.region ? [regionText(st.region)] : [])].join(" · ");
    const rows = st.order.map(key => {
        const s = mixFor(project)[key];
        const label = escapeHtml(stemLabel(key));
        return `
            <div class="track" data-stem="${key}">
                <div class="track-head">
                    <i class="stem-swatch"></i>
                    <span class="track-name" title="${label}">${label}</span>
                    <button class="ms-btn" type="button" data-mix="mute" data-key="${key}" aria-pressed="${s.mute}"
                        title="${escapeHtml(t("mixer.mute"))}" aria-label="${escapeHtml(t("mixer.muteStem", { stem: stemLabel(key) }))}">${escapeHtml(t("mixer.mute.short"))}</button>
                    <button class="ms-btn" type="button" data-mix="solo" data-key="${key}" aria-pressed="${s.solo}"
                        title="${escapeHtml(t("mixer.solo"))}" aria-label="${escapeHtml(t("mixer.soloStem", { stem: stemLabel(key) }))}">${escapeHtml(t("mixer.solo.short"))}</button>
                    <input class="fader" type="range" min="${MIN_DB}" max="${MAX_DB}" step="0.5" value="${s.gain}" data-mix="gain" data-key="${key}"
                        aria-label="${escapeHtml(t("mixer.level", { stem: stemLabel(key) }))}" title="${escapeHtml(t("mixer.faderHint"))}">
                    <output class="db" data-db="${key}">${formatDb(s.gain)}</output>
                    <div class="pan-field"><span aria-hidden="true">L</span>
                    <input class="pan" type="range" min="-1" max="1" step="0.05" value="${s.pan}" data-mix="pan" data-key="${key}"
                        aria-label="${escapeHtml(t("mixer.pan", { stem: stemLabel(key) }))}" title="${escapeHtml(t("mixer.panHint"))}">
                    <span aria-hidden="true">R</span></div>
                </div>
                <div class="track-lane"><canvas class="lane-wave" data-key="${key}" aria-hidden="true"></canvas></div>
                <div class="meter" aria-hidden="true"><div class="meter-fill" data-meter="${key}"></div></div>
            </div>`;
    }).join("");
    return `
        <div class="panel-head">
            <div>
                <h2 id="stem-heading" class="panel-title">${escapeHtml(t("mixer.title"))}</h2>
                <p class="panel-sub">${escapeHtml(meta)}</p>
            </div>
            <div class="panel-actions">
                <button class="btn" type="button" data-stem-action="redo">${ICONS.redo}<span>${escapeHtml(t("stems.redo"))}</span></button>
                <button class="btn btn-primary" type="button" data-mix="export" disabled>${ICONS.download}<span>${escapeHtml(t("export.open"))}</span></button>
            </div>
        </div>
        <div class="transport">
            <button class="play-btn" type="button" data-mix="play" disabled aria-label="${escapeHtml(t("player.play"))}" title="${escapeHtml(t("player.play"))}">${ICONS.play}</button>
            <div class="transport-time"><span class="now">${formatClock(0)}</span><span class="sep">/</span><span class="total">${formatDuration(st.parts[st.order[0]].length / st.sampleRate)}</span></div>
            <span class="mixer-status" role="status">${escapeHtml(t("mixer.loading"))}</span>
            <button class="btn btn-ghost" type="button" data-mix="reset" title="${escapeHtml(t("mixer.resetHint"))}">${escapeHtml(t("mixer.reset"))}</button>
            <div class="master-meter" title="${escapeHtml(t("mixer.master"))}">
                <span>${escapeHtml(t("mixer.master"))}</span>
                <div class="meter meter-h"><div class="meter-fill" data-meter="__master"></div></div>
                <button class="clip" type="button" data-mix="clip" aria-label="${escapeHtml(t("mixer.clip"))}" title="${escapeHtml(t("mixer.clip"))}"></button>
            </div>
        </div>
        <div class="lane-tools">
            <div class="view-tools" role="toolbar" aria-label="${escapeHtml(t("zoom.toolbar"))}">
                ${tool("crop", "mixer.crop", ICONS.crop, ' aria-pressed="false"', "mixer.crop.short")}
                <span class="tool-sep" aria-hidden="true"></span>
                ${tool("zoom-out", "zoom.out", ICONS.minus)}
                ${tool("zoom-in", "zoom.in", ICONS.plus)}
                ${tool("zoom-region", "mixer.zoomRegion", ICONS.zoomRegion)}
                ${tool("zoom-fit", "zoom.fit", ICONS.fit)}
            </div>
            <div class="region-bar" data-stem-region-bar></div>
        </div>
        <div class="tracks" role="group" aria-label="${escapeHtml(t("mixer.title"))}">
            ${rows}
            <div class="wave-region stem-region" hidden>
                <span class="region-handle" data-edge="start" title="${escapeHtml(t("region.drag"))}"></span>
                <span class="region-handle" data-edge="end" title="${escapeHtml(t("region.drag"))}"></span>
            </div>
            <div class="playhead" aria-hidden="true"></div>
        </div>
        <div class="wave-scroll lane-scroll" aria-hidden="true" hidden><div class="wave-thumb" title="${escapeHtml(t("zoom.scroll"))}"></div></div>
        <p class="panel-note">${escapeHtml(t("mixer.hint"))}</p>`;
}

/* ---------------- Yükleme ---------------- */

const audioCtx = () => (ctx ??= new AudioContext({ latencyHint: "playback" }));

/** Açılışta boşta bir kez çağrılır: ses aygıtı başlatma maliyeti ilk şarkının açılışına binmesin. */
export function warmUp() {
    try { audioCtx(); } catch { /* ses aygıtı yoksa mikser açılırken zaten hata verir */ }
}

async function load(project) {
    const ac = audioCtx();
    const st = project.stems;
    let buffers;
    if (bufferCache.id === project.id && bufferCache.createdAt === st.createdAt) buffers = bufferCache.buffers;
    else {
        bufferCache.id = null; bufferCache.buffers = null; bufferCache.peaks = null;   // önceki şarkının belleğini bırak
        const decoded = await Promise.all(st.order.map(async key => {
            const res = await fetch(`media://lib/${project.id}/${st.dir}/${encodeURIComponent(st.parts[key].file)}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return [key, await ac.decodeAudioData(await res.arrayBuffer())];
        }));
        buffers = Object.fromEntries(decoded);
        Object.assign(bufferCache, { id: project.id, createdAt: st.createdAt, buffers, peaks: {} });
    }
    if (!m?.alive || m.project !== project) return;
    m.buffers = buffers;
    m.duration = Math.max(...Object.values(buffers).map(b => b.duration));

    m.master = ac.createGain();
    m.masterAnalyser = ac.createAnalyser();
    m.masterAnalyser.fftSize = 1024;
    m.master.connect(m.masterAnalyser).connect(ac.destination);
    for (const key of st.order) {
        const gain = ac.createGain(), pan = ac.createStereoPanner(), analyser = ac.createAnalyser();
        analyser.fftSize = 1024;
        gain.connect(pan).connect(analyser).connect(m.master);
        m.nodes[key] = { gain, pan, analyser };
    }
    applyMix(true);

    const root = m.container;
    root.querySelector(".mixer-status").textContent = "";
    root.querySelector('[data-mix="play"]').disabled = false;
    root.querySelector('[data-mix="export"]').disabled = false;
    root.querySelector(".total").textContent = formatDuration(m.duration);
    m.resize = new ResizeObserver(renderLanes);
    m.resize.observe(root.querySelector(".tracks"));
    renderRegionBar();
    renderLanes();
}

/* ---------------- Görünüm penceresi (yakınlaştırma) ---------------- */

const span = () => m.view.to - m.view.from;

function setView(from, width) {
    const len = m.duration;
    const minWidth = len > 0 ? Math.min(1, MIN_VIEW_SEC / len) : 1;
    const w = Math.min(1, Math.max(minWidth, width));
    const f = Math.min(1 - w, Math.max(0, from));
    m.view = { from: f, to: f + w };
    renderLanes();
}
const zoomAround = (factor, anchorFrac) => {
    const w = span() / factor;
    const rel = (anchorFrac - m.view.from) / span();
    setView(anchorFrac - rel * w, w);
};
const zoomAnchor = () => {
    const p = m.duration ? position() / m.duration : 0;
    return p >= m.view.from && p <= m.view.to ? p : (m.view.from + m.view.to) / 2;
};
function zoomToCrop() {
    const c = m.crop;
    if (!c || !m.duration) return;
    const pad = (c.end - c.start) * 0.08;
    setView((c.start - pad) / m.duration, (c.end - c.start + 2 * pad) / m.duration);
}

/** Dalga formları, bölge katmanı, kaydırma çubuğu ve araç düğmeleri. */
function renderLanes() {
    if (!m?.buffers) return;
    drawLanes();
    const root = m.container;
    const zoomed = span() < 0.999;
    const scroll = root.querySelector(".lane-scroll"), thumb = scroll.firstElementChild;
    scroll.hidden = !zoomed;
    thumb.style.left = `${m.view.from * 100}%`;
    thumb.style.width = `${Math.max(2, span() * 100)}%`;
    const btn = name => root.querySelector(`[data-lane-tool="${name}"]`);
    btn("zoom-out").disabled = !zoomed;
    btn("zoom-fit").disabled = !zoomed;
    btn("zoom-in").disabled = span() * m.duration <= MIN_VIEW_SEC + 1e-6;
    btn("zoom-region").disabled = !m.crop;
    renderRegionOverlay();
    updatePlayhead();
}

/** Stem süresi içindeki saniyeyi şerit içi piksele çevirir (görünüm penceresine göre). */
const laneX = (sec, laneW) => ((sec / m.duration - m.view.from) / span()) * laneW;
const laneTime = (clientX, lane) => {
    const r = lane.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return (m.view.from + x * span()) * m.duration;
};

function renderRegionOverlay() {
    const el = m.container.querySelector(".stem-region");
    const c = m.crop;
    const lane = m.container.querySelector(".track-lane");
    if (!c || !lane || !m.duration) { el.hidden = true; return; }
    const w = lane.clientWidth;
    const a = laneX(c.start, w), b = laneX(c.end, w);
    if (b < 0 || a > w) { el.hidden = true; return; }
    el.hidden = false;
    const x0 = Math.max(0, a), x1 = Math.min(w, b);
    el.style.left = `${lane.offsetLeft + x0}px`;
    el.style.width = `${Math.max(1, x1 - x0)}px`;
    el.style.height = `${m.container.querySelector(".tracks").scrollHeight}px`;
    el.querySelector('[data-edge="start"]').hidden = a < 0;
    el.querySelector('[data-edge="end"]').hidden = b > w;
}

function renderRegionBar() {
    const bar = m.container.querySelector("[data-stem-region-bar]");
    const c = m.crop;
    bar.innerHTML = c
        ? `<span class="region-label">${escapeHtml(t("mixer.region"))}</span>
           <span class="region-range">${escapeHtml(regionText(c))}</span>
           <button class="btn btn-ghost btn-small" type="button" data-lane-region="play">${ICONS.play}<span>${escapeHtml(t("region.play"))}</span></button>
           <button class="btn btn-ghost btn-small" type="button" data-lane-region="clear">${ICONS.close}<span>${escapeHtml(t("region.clear"))}</span></button>`
        : `<span class="region-hint">${escapeHtml(t("mixer.region.hint"))}</span>`;
}

/* ---------------- Stem kırpma bölgesi ---------------- */

const sameCrop = (a, b) => (!a && !b) || (a && b && Math.abs(a.start - b.start) < 5e-4 && Math.abs(a.end - b.end) < 5e-4);
const clampCrop = (start, end) => {
    const len = m.duration;
    start = Math.max(0, Math.min(start, len - MIN_REGION));
    end = Math.min(len, Math.max(end, start + MIN_REGION));
    return { start: +start.toFixed(3), end: +end.toFixed(3) };
};

/** Bölgeyi uygular, kaydeder ve geri alma geçmişine yazar. */
function commitCrop(next, before = m.committedCrop ?? m.project.stems.crop ?? null) {
    const after = next && next.end - next.start >= MIN_REGION ? next : null;
    m.crop = after;
    renderRegionBar();
    renderLanes();
    if (sameCrop(before, after)) return;
    m.committedCrop = after;
    const id = m.project.id;
    saveCrop(id, after);
    history.record({ projectId: id, label: t(after ? "history.stemRegion" : "history.stemRegionClear"), undo: () => applyCrop(id, before), redo: () => applyCrop(id, after) });
}

function saveCrop(id, crop) {
    const hooks = m?.hooks || lastHooks;
    api.library.updateStemRegion(id, crop).then(p => { hooks?.onSaved(p); hooks?.onRegion?.(p); }).catch(err => {
        console.error("Stem region save failed", err);
        toast(t("mixer.region.saveFailed"), { error: true });
    });
}

function applyCrop(id, crop) {
    if (m?.project.id === id) {
        m.crop = crop;
        m.committedCrop = crop;
        renderRegionBar();
        renderLanes();
    }
    saveCrop(id, crop);
}

export const crop = () => m?.crop || null;

function drawLanes() {
    if (!m?.buffers) return;
    for (const canvas of m.container.querySelectorAll(".lane-wave")) {
        const key = canvas.dataset.key;
        // Yakınlaştırmada da ayrıntılı kalsın: ~6 ms'de bir kova.
        bufferCache.peaks[key] ??= computePeaks(m.buffers[key], Math.min(200000, Math.max(1600, Math.ceil(m.buffers[key].length / 256))));
        const color = getComputedStyle(canvas.closest(".track")).getPropertyValue("--c").trim();
        const axis = getComputedStyle(document.documentElement).getPropertyValue("--line").trim();
        drawWaveform(canvas, bufferCache.peaks[key], 0, { wave: color, played: color, head: color, axis }, { absolute: true, from: m.view.from, to: m.view.to });
    }
}

/* ---------------- Miks ---------------- */

function applyMix(immediate = false) {
    if (!m?.nodes) return;
    const ac = audioCtx();
    const parts = m.project.stems.parts;
    for (const [key, n] of Object.entries(m.nodes)) {
        const s = m.mix[key];
        const target = isAudible(m.mix, key) ? dbToGain(s.gain) * (parts[key].scale || 1) : 0;
        if (immediate) { n.gain.gain.value = target; n.pan.pan.value = s.pan; }
        else {
            n.gain.gain.setTargetAtTime(target, ac.currentTime, 0.015);
            n.pan.pan.setTargetAtTime(s.pan, ac.currentTime, 0.015);
        }
    }
    for (const track of m.container.querySelectorAll(".track")) {
        const key = track.dataset.stem;
        track.classList.toggle("is-silent", !isAudible(m.mix, key));
        track.querySelector('[data-mix="mute"]').setAttribute("aria-pressed", String(m.mix[key].mute));
        track.querySelector('[data-mix="solo"]').setAttribute("aria-pressed", String(m.mix[key].solo));
    }
}

function scheduleSave() {
    clearTimeout(m.saveTimer);
    m.saveTimer = setTimeout(flushSave, 400);
}

function flushSave() {
    if (!m?.saveTimer) return;
    clearTimeout(m.saveTimer);
    m.saveTimer = 0;
    const id = m.project.id;
    const hooks = m.hooks;
    api.mix.save(id, m.mix).then(p => hooks.onSaved(p)).catch(err => console.error("Mix save failed", err));
}

function setValue(key, field, value) {
    m.mix[key][field] = value;
    if (field === "gain") m.container.querySelector(`[data-db="${key}"]`).textContent = formatDb(value);
    applyMix();
    scheduleSave();
}

/* ---------------- Geri al / yinele ---------------- */

const cloneMix = mix => JSON.parse(JSON.stringify(mix));

function remember(label, before, mergeKey = null) {
    const id = m.project.id, after = cloneMix(m.mix);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    history.record({ projectId: id, label, mergeKey, undo: () => setMixFor(id, before), redo: () => setMixFor(id, after) });
}

async function setMixFor(id, mix) {
    if (m?.project.id === id) {
        m.mix = cloneMix(mix);
        for (const input of m.container.querySelectorAll("input[data-mix]")) input.value = String(m.mix[input.dataset.key][input.dataset.mix]);
        for (const key of Object.keys(m.mix)) m.container.querySelector(`[data-db="${key}"]`).textContent = formatDb(m.mix[key].gain);
        applyMix();
        scheduleSave();
        flushSave();
    } else {
        lastHooks?.onSaved(await api.mix.save(id, mix));
    }
}

/* ---------------- Oynatma ---------------- */

const position = () => (m.playing ? Math.min(m.duration, audioCtx().currentTime - m.startAt) : m.offset);

function stopSources() {
    for (const s of m?.sources || []) { s.onended = null; try { s.stop(); } catch {} s.disconnect(); }
    if (m) m.sources = [];
}

function startSources(offset) {
    const ac = audioCtx();
    const when = ac.currentTime + 0.03;
    m.sources = Object.entries(m.buffers).map(([key, buffer]) => {
        const src = ac.createBufferSource();
        src.buffer = buffer;
        src.connect(m.nodes[key].gain);
        src.start(when, Math.min(offset, buffer.duration));
        return src;
    });
    m.startAt = when - offset;
    m.sources[0].onended = () => { if (m?.playing && position() >= m.duration - 0.05) { pause(); seek(0); } };
}

export async function play() {
    if (!m?.buffers || m.playing) return;
    m.hooks.onPlay?.();
    const ac = audioCtx();
    if (ac.state === "suspended") await ac.resume();
    if (m.offset >= m.duration) m.offset = 0;
    startSources(m.offset);
    m.playing = true;
    setPlayUi();
    loop();
}

export function pause() {
    if (!m?.playing) return;
    m.offset = position();
    m.playing = false;
    stopSources();
    setPlayUi();
}

export function toggle() { if (m?.playing) pause(); else { if (m) m.stopAt = null; play(); } }

function playCrop() {
    if (!m?.crop) return;
    seek(m.crop.start);
    m.stopAt = m.crop.end;
    if (!m.playing) play();
}

/** Yakınken oynatma çizgisi görünümden çıkarsa sayfa çevir. */
function followView() {
    if (!m.playing || span() >= 1 || !m.duration) return;
    const p = position() / m.duration;
    if (p < m.view.from || p > m.view.to) setView(p - span() * 0.1, span());
}

function seek(sec) {
    if (!m?.buffers) return;
    const pos = Math.max(0, Math.min(m.duration, sec));
    if (m.playing) { stopSources(); startSources(pos); } else m.offset = pos;
    updatePlayhead();
}

function setPlayUi() {
    const btn = m.container.querySelector('[data-mix="play"]');
    const key = m.playing ? "player.pause" : "player.play";
    btn.innerHTML = m.playing ? ICONS.pause : ICONS.play;
    btn.title = t(key);
    btn.setAttribute("aria-label", t(key));
}

function updatePlayhead() {
    if (!m?.buffers) return;
    const pos = position();
    m.container.querySelector(".transport .now").textContent = formatClock(pos);
    const lane = m.container.querySelector(".track-lane");
    const tracks = m.container.querySelector(".tracks");
    const head = m.container.querySelector(".playhead");
    const lx = laneX(pos, lane.clientWidth);
    head.hidden = lx < 0 || lx > lane.clientWidth;
    const x = lane.offsetLeft + lx;
    head.style.transform = `translateX(${x}px)`;
    head.style.height = `${tracks.scrollHeight}px`;
}

const METER_FLOOR = -48;      // dBFS
const METER_FALL = 20;        // dB/sn, tepe göstergesi düşüş hızı
const meterBuf = new Float32Array(1024);

/** Göstergeler: anlık tepe, zamana bağlı 20 dB/sn düşüş; −48..0 dBFS aralığı. */
function updateMeters(dt) {
    const read = (analyser, id) => {
        analyser.getFloatTimeDomainData(meterBuf);
        let peak = 0;
        for (let i = 0; i < meterBuf.length; i++) { const a = Math.abs(meterBuf[i]); if (a > peak) peak = a; }
        const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
        const prevDb = m.meters[id] ?? -Infinity;
        const db = Math.max(peakDb, prevDb - METER_FALL * dt);
        m.meters[id] = db < METER_FLOOR - 1 ? -Infinity : db;
        const fill = m.container.querySelector(`[data-meter="${id}"]`);
        if (fill) fill.style.setProperty("--level", String(Math.max(0, Math.min(1, (db - METER_FLOOR) / -METER_FLOOR))));
        return peak;
    };
    for (const [key, n] of Object.entries(m.nodes)) read(n.analyser, key);
    if (read(m.masterAnalyser, "__master") >= 1 && !m.clip) {
        m.clip = true;
        m.container.querySelector('[data-mix="clip"]').classList.add("is-on");
    }
}

function loop() {
    cancelAnimationFrame(m.raf);
    let last = performance.now();
    const frame = now => {
        if (!m?.alive) return;
        const dt = Math.min(0.25, (now - last) / 1000);
        last = now;
        if (m.playing && m.stopAt != null && position() >= m.stopAt) {
            const at = m.stopAt;
            m.stopAt = null;
            pause();
            seek(at);
        }
        followView();
        updatePlayhead();
        updateMeters(dt);
        const decaying = Object.values(m.meters).some(v => v > -Infinity);
        if (m.playing || decaying) m.raf = requestAnimationFrame(frame);
    };
    m.raf = requestAnimationFrame(frame);
}

/* ---------------- Olaylar ---------------- */

function bind(root) {
    root.addEventListener("click", e => {
        const el = e.target.closest("[data-mix]");
        if (!el || !m) return;
        const { mix: action, key } = el.dataset;
        const before = cloneMix(m.mix);
        if (action === "play") toggle();
        else if (action === "mute") {
            setValue(key, "mute", !m.mix[key].mute);
            remember(t("history.mute", { stem: stemLabel(key) }), before);
        } else if (action === "solo") {
            if (e.altKey) {
                // Alt+tık: yalnızca bu stem solo
                const only = !(m.mix[key].solo && Object.values(m.mix).filter(x => x.solo).length === 1);
                for (const k of Object.keys(m.mix)) m.mix[k].solo = only && k === key;
                applyMix(); scheduleSave();
            } else setValue(key, "solo", !m.mix[key].solo);
            remember(t("history.solo", { stem: stemLabel(key) }), before);
        } else if (action === "reset") {
            for (const k of Object.keys(m.mix)) m.mix[k] = { gain: 0, pan: 0, mute: false, solo: false };
            for (const input of root.querySelectorAll("input[data-mix]")) input.value = "0";
            for (const k of Object.keys(m.mix)) root.querySelector(`[data-db="${k}"]`).textContent = formatDb(0);
            applyMix(); scheduleSave();
            remember(t("history.mixReset"), before);
        } else if (action === "clip") {
            m.clip = false;
            el.classList.remove("is-on");
        } else if (action === "export") {
            flushSave();
            exportDialog.open(m.project, m.mix);
        }
    });
    // Sürükleme tek adımdır: ilk "input"ta önceki durum alınır, "change"te (bırakınca) kaydedilir.
    const sliderLabel = el => t(el.dataset.mix === "gain" ? "history.gain" : "history.pan", { stem: stemLabel(el.dataset.key) });
    root.addEventListener("input", e => {
        const el = e.target;
        if (el.dataset.mix !== "gain" && el.dataset.mix !== "pan") return;
        m.gestureBefore ??= cloneMix(m.mix);
        setValue(el.dataset.key, el.dataset.mix, Number(el.value));
    });
    root.addEventListener("change", e => {
        const el = e.target;
        if ((el.dataset.mix !== "gain" && el.dataset.mix !== "pan") || !m.gestureBefore) return;
        remember(sliderLabel(el), m.gestureBefore, `${el.dataset.key}:${el.dataset.mix}`);
        m.gestureBefore = null;
    });
    root.addEventListener("dblclick", e => {
        const el = e.target.closest('input[data-mix="gain"], input[data-mix="pan"]');
        if (!el) return;
        const before = cloneMix(m.mix);
        el.value = "0";
        setValue(el.dataset.key, el.dataset.mix, 0);
        remember(sliderLabel(el), before, `${el.dataset.key}:${el.dataset.mix}`);
    });
    root.addEventListener("pointerdown", e => {
        if (!m?.buffers || e.button !== 0) return;
        const handle = e.target.closest(".stem-region .region-handle");
        if (handle) { dragHandle(e, handle); return; }
        if (e.target.closest(".lane-scroll .wave-thumb")) { dragThumb(e); return; }
        const scroll = e.target.closest(".lane-scroll");
        if (scroll) {
            const r = scroll.getBoundingClientRect();
            setView((e.clientX - r.left) / r.width - span() / 2, span());
            return;
        }
        const lane = e.target.closest(".track-lane");
        if (!lane) return;
        lane.setPointerCapture(e.pointerId);
        if (!m.cropMode) {
            // Normal: basılı tutup sürükleyerek konum seç.
            m.stopAt = null;
            seek(laneTime(e.clientX, lane));
            lane.onpointermove = ev => seek(laneTime(ev.clientX, lane));
            lane.onpointerup = lane.onpointercancel = () => { lane.onpointermove = lane.onpointerup = lane.onpointercancel = null; };
            return;
        }
        // Kırpma modu: sürükleyerek bölge seç; sürüklemeden tıklamak konum seçer.
        const x0 = e.clientX, t0 = laneTime(e.clientX, lane), before = m.crop;
        let dragging = false;
        lane.onpointermove = ev => {
            if (!dragging && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD_PX) return;
            dragging = true;
            const t1 = laneTime(ev.clientX, lane);
            m.crop = { start: Math.min(t0, t1), end: Math.max(t0, t1) };
            renderRegionOverlay();
        };
        lane.onpointerup = ev => {
            lane.onpointermove = lane.onpointerup = lane.onpointercancel = null;
            if (dragging) commitCrop(m.crop && m.crop.end - m.crop.start >= MIN_REGION ? clampCrop(m.crop.start, m.crop.end) : before, before);
            else { m.stopAt = null; seek(laneTime(ev.clientX, lane)); }
        };
        lane.onpointercancel = () => { lane.onpointermove = lane.onpointerup = lane.onpointercancel = null; m.crop = before; renderRegionOverlay(); };
    });
    root.addEventListener("wheel", e => {
        const lane = e.target.closest(".track-lane");
        if (!lane || !m?.buffers) return;
        if (e.ctrlKey) {
            e.preventDefault();
            const r = lane.getBoundingClientRect();
            zoomAround(e.deltaY < 0 ? 1.25 : 0.8, m.view.from + ((e.clientX - r.left) / r.width) * span());
        } else if (span() < 1 && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
            e.preventDefault();
            const delta = (e.shiftKey ? e.deltaY : e.deltaX) / lane.clientWidth;
            setView(m.view.from + delta * span(), span());
        }
    }, { passive: false });
    root.addEventListener("click", e => {
        const name = e.target.closest("[data-lane-tool]")?.dataset.laneTool;
        const region = e.target.closest("[data-lane-region]")?.dataset.laneRegion;
        if (!m?.buffers || (!name && !region)) return;
        if (name === "zoom-in") zoomAround(ZOOM_STEP, zoomAnchor());
        else if (name === "zoom-out") zoomAround(1 / ZOOM_STEP, zoomAnchor());
        else if (name === "zoom-fit") setView(0, 1);
        else if (name === "zoom-region") zoomToCrop();
        else if (name === "crop") setCropMode(!m.cropMode);
        else if (region === "play") playCrop();
        else if (region === "clear") commitCrop(null);
    });
    root.addEventListener("contextmenu", e => {
        const track = e.target.closest(".track");
        if (!track || !m) return;
        e.preventDefault();
        openStemMenu(track.dataset.stem, e.clientX, e.clientY);
    });
    root.addEventListener("keydown", e => {
        if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && e.target.closest(".track")) {
            e.preventDefault();
            const r = e.target.getBoundingClientRect();
            openStemMenu(e.target.closest(".track").dataset.stem, r.left + 12, r.bottom);
        }
    });
}

function setCropMode(on) {
    m.cropMode = on;
    m.container.querySelector('[data-lane-tool="crop"]').setAttribute("aria-pressed", String(on));
    m.container.querySelector(".tracks").classList.toggle("is-cropping", on);
}

function dragHandle(e, handle) {
    e.preventDefault();
    e.stopPropagation();
    const edge = handle.dataset.edge, lane = m.container.querySelector(".track-lane"), before = m.crop;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove = ev => {
        const at = laneTime(ev.clientX, lane), c = m.crop;
        m.crop = edge === "start" ? clampCrop(Math.min(at, c.end - MIN_REGION), c.end) : clampCrop(c.start, Math.max(at, c.start + MIN_REGION));
        renderRegionOverlay();
    };
    handle.onpointerup = () => { handle.onpointermove = handle.onpointerup = null; commitCrop(m.crop, before); };
}

function dragThumb(e) {
    e.preventDefault();
    const thumb = e.target.closest(".wave-thumb"), scroll = thumb.parentElement;
    thumb.setPointerCapture(e.pointerId);
    const x0 = e.clientX, from0 = m.view.from, width = scroll.clientWidth;
    thumb.onpointermove = ev => setView(from0 + (ev.clientX - x0) / width, span());
    thumb.onpointerup = () => { thumb.onpointermove = thumb.onpointerup = null; };
}

/** Stem kanalının sağ tık menüsü: dışa aktar, MIDI'ye dönüştür, solo/sustur, sıfırla. */
function openStemMenu(key, x, y) {
    if (!m?.mix[key]) return;
    const s = m.mix[key];
    const toggle = field => {
        const before = cloneMix(m.mix);
        setValue(key, field, !m.mix[key][field]);
        remember(t(field === "mute" ? "history.mute" : "history.solo", { stem: stemLabel(key) }), before);
    };
    openMenu({
        x, y, stem: key, title: stemLabel(key), doc: m.container.ownerDocument,
        items: [
            { label: t("mixer.menu.export"), icon: ICONS.download, disabled: !m.buffers, run: () => { flushSave(); exportDialog.open(m.project, m.mix, { keys: [key] }); } },
            ...(m.crop ? [{ label: t("mixer.menu.exportRegion"), icon: ICONS.crop, disabled: !m.buffers, run: () => { flushSave(); exportDialog.open(m.project, m.mix, { keys: [key], region: m.crop }); } }] : []),
            { label: t("mixer.menu.midi"), icon: ICONS.midi, disabled: !m.hooks.onConvertMidi, run: () => m.hooks.onConvertMidi?.(m.project, key) },
            "-",
            { label: t(s.solo ? "mixer.menu.unsolo" : "mixer.menu.solo"), icon: ICONS.solo, run: () => toggle("solo") },
            { label: t(s.mute ? "mixer.menu.unmute" : "mixer.menu.mute"), icon: ICONS.mute, run: () => toggle("mute") },
            {
                label: t("mixer.menu.reset"), icon: ICONS.reset, disabled: s.gain === 0 && s.pan === 0,
                run: () => {
                    const before = cloneMix(m.mix);
                    for (const field of ["gain", "pan"]) {
                        m.container.querySelector(`input[data-mix="${field}"][data-key="${key}"]`).value = "0";
                        setValue(key, field, 0);
                    }
                    remember(t("history.mixReset"), before);
                }
            }
        ]
    });
}

export const seekBy = sec => seek(position() + sec);

export function handleKey(e) {
    if (!m?.buffers) return false;
    const step = e.shiftKey ? 10 : 5;
    if (e.key === "ArrowLeft") seek(position() - step);
    else if (e.key === "ArrowRight") seek(position() + step);
    else if (e.key === "Home") seek(0);
    else return false;
    return true;
}
