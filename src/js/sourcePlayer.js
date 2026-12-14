// Kaynak oynatıcı: dalga formu ve oynatma, işlenecek bölgenin düzenlenmesi (sürükleme, tutamaçlar,
// elle zaman girişi, vuruşa yapıştırma), yakınlaştırma/kaydırma ve vuruş ızgarası.
import { t, formatDuration, formatClock } from "./i18n.js";
import { computePeaks, drawWaveform } from "./waveform.js";
import { escapeHtml, ICONS } from "./ui.js";
import { regionOf, MIN_REGION } from "./region.js";
import { formatPrecise, parseTime } from "./timecode.js";

const api = window.studio;
const MIN_VIEW_SEC = 0.5;        // en fazla yakınlaştırma: ekranda yarım saniye
const ZOOM_STEP = 1.6;
const DRAG_THRESHOLD_PX = 5;

const ICON_CROP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5v9a1 1 0 0 0 1 1h9M1.5 4.5h9a1 1 0 0 1 1 1v9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ICON_MAGNET = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v5a4 4 0 0 0 8 0v-5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 2.5h3M10.5 2.5h3M2.5 5h3M10.5 5h3" stroke="currentColor" stroke-width="1.5"/></svg>';
const ICON_ZOOM_REGION = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><rect x="5.5" y="5.5" width="5" height="5" rx="0.5" fill="currentColor"/></svg>';

const toolButton = (attr, key, icon, extra = "", textKey = "") => {
    const label = escapeHtml(t(key));
    return `<button class="btn btn-ghost btn-tool${textKey ? " has-label" : " btn-icon"}" type="button" ${attr} title="${label}" aria-label="${label}"${extra}>${icon}${textKey ? `<span>${escapeHtml(t(textKey))}</span>` : ""}</button>`;
};

const VOLUME_KEY = "player.volume";   // 0–100 arası tam sayı, oturumlar arası hatırlanır
const readVolume = () => {
    const raw = localStorage.getItem(VOLUME_KEY);
    const v = raw === null ? 100 : Number(raw);
    return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100;
};

/** Oynatıcının HTML'i; createSourcePlayer bu yapıya bağlanır. */
export function playerMarkup(p) {
    return `
        <section class="player" aria-label="${escapeHtml(p.name)}">
            <button class="play-btn" type="button" data-action="toggle-play" disabled
                aria-label="${escapeHtml(t("player.play"))}" title="${escapeHtml(t("player.play"))}">${ICONS.play}</button>
            <div class="wave-wrap">
                <div class="wave-region" hidden>
                    <span class="region-handle" data-edge="start" title="${escapeHtml(t("region.drag"))}"></span>
                    <span class="region-handle" data-edge="end" title="${escapeHtml(t("region.drag"))}"></span>
                </div>
                <canvas class="wave" role="slider" tabindex="0" aria-label="${escapeHtml(t("player.seek"))}"
                    aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></canvas>
                <div class="wave-status">${escapeHtml(t("project.decoding"))}</div>
            </div>
            <div class="wave-scroll" aria-hidden="true" hidden><div class="wave-thumb" title="${escapeHtml(t("zoom.scroll"))}"></div></div>
            <div class="player-time"><span class="now">${formatClock(0)}</span><span class="total">${formatDuration(p.durationSec)}</span></div>
            <div class="player-tools">
                <label class="player-volume" title="${escapeHtml(t("player.volume"))}">
                    <span class="visually-hidden">${escapeHtml(t("player.volume"))}</span>${ICONS.volume}
                    <input type="range" min="0" max="100" step="1" value="${readVolume()}" aria-valuetext="${readVolume()}%">
                </label>
                <div class="view-tools" role="toolbar" aria-label="${escapeHtml(t("zoom.toolbar"))}">
                    <span class="tempo-chip" hidden></span>
                    ${toolButton('data-tool="crop"', "crop.label", ICON_CROP, ' aria-pressed="false"', "crop.short")}
                    ${toolButton('data-tool="snap"', "snap.label", ICON_MAGNET, ' aria-pressed="false"', "snap.short")}
                    ${toolButton('data-tool="follow"', "wave.follow", ICONS.follow, ` aria-pressed="${localStorage.getItem("wave.follow") === "1"}"`, "wave.follow.short")}
                    <span class="tool-sep" aria-hidden="true"></span>
                    ${toolButton('data-tool="zoom-out"', "zoom.out", ICONS.minus)}
                    ${toolButton('data-tool="zoom-in"', "zoom.in", ICONS.plus)}
                    ${toolButton('data-tool="zoom-region"', "zoom.region", ICON_ZOOM_REGION)}
                    ${toolButton('data-tool="zoom-fit"', "zoom.fit", ICONS.fit)}
                </div>
                <div class="region-bar"></div>
            </div>
        </section>`;
}

/**
 * host: {
 *   peaks: Map (proje id → tepe değerleri), saveMeta(id, patch), commitRegion(id, before, after),
 *   onPlay(), reportError(err), settings(), saveSettings(patch), mediaUrl(project), colors()
 * }
 */
export function createSourcePlayer(root, project, host) {
    const $ = sel => root.querySelector(sel);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.src = host.mediaUrl(project);
    const canvas = $(".wave"), playBtn = $(".play-btn"), status = $(".wave-status");
    const now = $(".player-time .now"), total = $(".player-time .total");
    const regionEl = $(".wave-region"), regionBar = $(".region-bar");
    const scroll = $(".wave-scroll"), thumb = $(".wave-thumb");
    const tempoChip = $(".tempo-chip"), snapBtn = $('[data-tool="snap"]');
    let colors = host.colors();

    const volumeInput = $(".player-volume input");
    audio.volume = readVolume() / 100;
    volumeInput.addEventListener("input", () => {
        const v = Number(volumeInput.value);
        audio.volume = v / 100;
        volumeInput.setAttribute("aria-valuetext", `${v}%`);
        localStorage.setItem(VOLUME_KEY, String(v));
    });

    const player = {
        id: project.id, audio, alive: true, raf: 0,
        region: regionOf(project), committedRegion: regionOf(project),
        tempo: project.tempo?.bpm ? project.tempo : null,
        view: { from: 0, to: 1 },     // görünen pencere (kaydın 0–1 kesri)
        follow: localStorage.getItem("wave.follow") === "1",   // yakınken oynatma çizgisini takip et (varsayılan kapalı)
        stopAt: null
    };

    const length = () => (audio.duration > 0 ? audio.duration : project.durationSec || 0);
    const span = () => player.view.to - player.view.from;
    const fracX = frac => ((frac - player.view.from) / span()) * 100;   // kesir → tuval yüzdesi
    const timeAt = clientX => {
        const r = canvas.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
        return (player.view.from + x * span()) * length();
    };

    /* ---------------- Çizim ---------------- */

    const progress = () => (length() > 0 ? audio.currentTime / length() : 0);
    const draw = () => {
        const len = length();
        drawWaveform(canvas, host.peaks.get(project.id) || null, progress(), colors, {
            from: player.view.from, to: player.view.to,
            grid: snapOn() && len ? { ...player.tempo, duration: len } : null
        });
    };
    const renderView = () => {
        const zoomed = span() < 0.999;
        scroll.hidden = !zoomed;
        thumb.style.left = `${player.view.from * 100}%`;
        thumb.style.width = `${Math.max(2, span() * 100)}%`;
        $('[data-tool="zoom-out"]').disabled = !zoomed;
        $('[data-tool="zoom-fit"]').disabled = !zoomed;
        $('[data-tool="zoom-in"]').disabled = length() > 0 && span() * length() <= MIN_VIEW_SEC + 1e-6;
        $('[data-tool="zoom-region"]').disabled = !player.region;
        renderRegionOverlay();
        draw();
    };
    const renderRegionOverlay = () => {
        const reg = player.region, len = length();
        regionEl.hidden = !reg || !len;
        if (!reg || !len) return;
        regionEl.style.left = `${fracX(reg.start / len)}%`;
        regionEl.style.width = `${((reg.end - reg.start) / len / span()) * 100}%`;
    };

    /* ---------------- Oynatma ---------------- */

    const updateTime = () => {
        now.textContent = formatClock(audio.currentTime);
        canvas.setAttribute("aria-valuenow", audio.currentTime.toFixed(1));
        canvas.setAttribute("aria-valuetext", `${formatDuration(audio.currentTime)} / ${formatDuration(audio.duration)}`);
        followPlayhead();
        draw();
    };
    // Takip açıkken ve yakınlaştırılmışken oynatma kafası görünür alandan çıkarsa sayfayı çevir.
    // Görünüm değişince bölge katmanı ve kaydırma çubuğu da yeniden konumlanır (kırpma alanı kaymasın).
    const followPlayhead = () => {
        if (!player.follow || span() >= 1) return;
        const p = progress();
        if (p < player.view.from || p > player.view.to) setView(p - span() * 0.1, span());
    };
    const tick = () => {
        if (player.stopAt != null && audio.currentTime >= player.stopAt) {
            audio.pause();
            audio.currentTime = player.stopAt;
            player.stopAt = null;
        }
        updateTime();
        if (!audio.paused) player.raf = requestAnimationFrame(tick);
    };
    const setPlayingUi = playing => {
        const key = playing ? "player.pause" : "player.play";
        playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
        playBtn.title = t(key);
        playBtn.setAttribute("aria-label", t(key));
    };
    const seekTo = sec => {
        if (!(audio.duration > 0)) return;
        audio.currentTime = Math.min(audio.duration, Math.max(0, sec));
        updateTime();
    };

    audio.addEventListener("loadedmetadata", () => {
        if (!player.alive) return;
        playBtn.disabled = false;
        total.textContent = formatDuration(Number.isFinite(audio.duration) ? audio.duration : project.durationSec);
        canvas.setAttribute("aria-valuemax", audio.duration.toFixed(1));
        if (project.durationSec == null && Number.isFinite(audio.duration)) host.saveMeta(project.id, { durationSec: audio.duration });
        renderRegionBar();
        renderView();
        updateTime();
    });
    audio.addEventListener("play", () => { host.onPlay(); setPlayingUi(true); cancelAnimationFrame(player.raf); tick(); });
    audio.addEventListener("pause", () => { setPlayingUi(false); updateTime(); });
    audio.addEventListener("ended", () => { audio.currentTime = 0; updateTime(); });

    player.toggle = () => {
        if (!(audio.duration > 0)) return;
        if (audio.paused) { player.stopAt = null; audio.play().catch(host.reportError); } else audio.pause();
    };

    /* ---------------- Yakınlaştırma ---------------- */

    /** Pencereyi ayarlar; from kaydın başı/sonu dışına taşmaz. */
    function setView(from, width, render = true) {
        const len = length();
        const minWidth = len > 0 ? Math.min(1, MIN_VIEW_SEC / len) : 1;
        const w = Math.min(1, Math.max(minWidth, width));
        const f = Math.min(1 - w, Math.max(0, from));
        player.view = { from: f, to: f + w };
        if (render) renderView();
    }
    const zoomAround = (factor, anchorFrac) => {
        const w = span() / factor;
        const rel = (anchorFrac - player.view.from) / span();
        setView(anchorFrac - rel * w, w);
    };
    const anchor = () => {
        const p = progress();
        return p >= player.view.from && p <= player.view.to ? p : (player.view.from + player.view.to) / 2;
    };
    player.seekBy = sec => seekTo(audio.currentTime + sec);
    player.zoomIn = () => zoomAround(ZOOM_STEP, anchor());
    player.zoomOut = () => zoomAround(1 / ZOOM_STEP, anchor());
    player.zoomFit = () => setView(0, 1);
    player.zoomRegion = () => {
        const reg = player.region, len = length();
        if (!reg || !len) return;
        const pad = (reg.end - reg.start) * 0.08;
        setView((reg.start - pad) / len, (reg.end - reg.start + 2 * pad) / len);
    };

    canvas.addEventListener("wheel", e => {
        if (!length()) return;
        if (e.ctrlKey) {
            e.preventDefault();
            const r = canvas.getBoundingClientRect();
            const at = player.view.from + ((e.clientX - r.left) / r.width) * span();
            zoomAround(e.deltaY < 0 ? 1.25 : 0.8, at);
        } else if (span() < 1 && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
            e.preventDefault();
            const delta = (e.shiftKey ? e.deltaY : e.deltaX) / canvas.clientWidth;
            setView(player.view.from + delta * span(), span());
        }
    }, { passive: false });

    thumb.addEventListener("pointerdown", e => {
        e.preventDefault();
        thumb.setPointerCapture(e.pointerId);
        const x0 = e.clientX, from0 = player.view.from, width = scroll.clientWidth;
        thumb.onpointermove = ev => setView(from0 + (ev.clientX - x0) / width, span());
        thumb.onpointerup = () => { thumb.onpointermove = thumb.onpointerup = null; };
    });
    scroll.addEventListener("pointerdown", e => {
        if (e.target !== scroll) return;
        const r = scroll.getBoundingClientRect();
        setView((e.clientX - r.left) / r.width - span() / 2, span());
    });

    /* ---------------- Vuruş ızgarası ve yapıştırma ---------------- */

    const snapOn = () => host.settings().snapToBeat && !!player.tempo;
    /** Alt basılıyken yapıştırma geçici olarak kapanır. */
    const snap = (sec, ev) => {
        if (!snapOn() || ev?.altKey) return sec;
        const beat = 60 / player.tempo.bpm;
        const snapped = player.tempo.firstBeat + Math.round((sec - player.tempo.firstBeat) / beat) * beat;
        return Math.min(length(), Math.max(0, snapped));
    };
    const renderTempo = () => {
        const has = !!player.tempo;
        tempoChip.hidden = !has;
        if (has) {
            tempoChip.textContent = t("tempo.chip", { bpm: Math.round(player.tempo.bpm) });
            tempoChip.title = t("tempo.chipHint");
        }
        snapBtn.disabled = !has;
        snapBtn.setAttribute("aria-pressed", String(snapOn()));
        const label = has ? t("snap.label") : t(project.tempo ? "snap.noTempo" : "snap.analyzing");
        snapBtn.title = label;
        snapBtn.setAttribute("aria-label", label);
    };

    /* ---------------- Bölge ---------------- */

    const clampRegion = (start, end) => {
        const len = length();
        start = Math.max(0, Math.min(start, len - MIN_REGION));
        end = Math.min(len, Math.max(end, start + MIN_REGION));
        return { start, end };
    };
    const sameRegion = (a, b) => (!a && !b) || (a && b && Math.abs(a.start - b.start) < 5e-4 && Math.abs(a.end - b.end) < 5e-4);

    function commit(reg) {
        const before = player.committedRegion;
        const after = reg && reg.end - reg.start >= MIN_REGION ? { start: reg.start, end: reg.end } : null;
        player.region = after;
        renderRegionBar();
        renderView();
        if (sameRegion(before, after)) return;
        player.committedRegion = after;
        host.commitRegion(project.id, before, after);
    }

    /** Geri al / yinele ve dışarıdan gelen değişiklik: kaydetmeden görünüme uygular. */
    player.applyRegion = region => {
        player.region = region;
        player.committedRegion = region;
        renderRegionBar();
        renderView();
    };
    player.setRegionEdge = edge => {
        const cur = audio.currentTime, len = length();
        if (!len) return;
        const r = player.region || { start: 0, end: len };
        commit(edge === "start" ? clampRegion(cur, Math.max(r.end, cur + MIN_REGION)) : clampRegion(Math.min(r.start, cur - MIN_REGION), cur));
    };
    player.clearRegion = () => { if (player.region) commit(null); };
    player.playRegion = () => {
        if (!player.region) return;
        seekTo(player.region.start);
        player.stopAt = player.region.end;
        audio.play().catch(host.reportError);
    };

    function renderRegionBar() {
        const reg = player.region;
        if (!reg) {
            regionBar.innerHTML = `<span class="region-hint">${escapeHtml(t("region.hint"))}</span>`;
            return;
        }
        const field = (edge, value) => `
            <label class="time-field">
                <span class="visually-hidden">${escapeHtml(t(`region.${edge}`))}</span>
                <input type="text" inputmode="decimal" spellcheck="false" autocomplete="off" data-edge="${edge}"
                    value="${formatPrecise(value)}" title="${escapeHtml(t("region.fieldHint"))}" aria-label="${escapeHtml(t(`region.${edge}`))}">
            </label>`;
        regionBar.innerHTML = `
            <span class="region-label">${escapeHtml(t("region.label"))}</span>
            ${field("start", reg.start)}
            <span class="region-dash" aria-hidden="true">–</span>
            ${field("end", reg.end)}
            <span class="region-length" title="${escapeHtml(t("region.length"))}">${escapeHtml(formatPrecise(reg.end - reg.start))}</span>
            <button class="btn btn-ghost btn-small" type="button" data-region="play">${ICONS.play}<span>${escapeHtml(t("region.play"))}</span></button>
            <button class="btn btn-ghost btn-small" type="button" data-region="clear">${ICONS.close}<span>${escapeHtml(t("region.clear"))}</span></button>`;
    }

    /** Zaman alanından bölgeye: geçersiz değer eski değere döner ve kısa bir hata gösterir. */
    function commitField(input) {
        const sec = parseTime(input.value);
        const reg = player.region;
        if (!reg) return;
        if (!Number.isFinite(sec) || sec > length()) {
            input.value = formatPrecise(reg[input.dataset.edge]);
            input.classList.add("is-invalid");
            setTimeout(() => input.classList.remove("is-invalid"), 900);
            return;
        }
        commit(input.dataset.edge === "start" ? clampRegion(sec, Math.max(reg.end, sec + MIN_REGION)) : clampRegion(Math.min(reg.start, sec - MIN_REGION), sec));
    }

    regionBar.addEventListener("click", e => {
        const act = e.target.closest("[data-region]")?.dataset.region;
        if (act === "play") player.playRegion();
        else if (act === "clear") player.clearRegion();
    });
    regionBar.addEventListener("change", e => { if (e.target.dataset.edge) commitField(e.target); });
    regionBar.addEventListener("keydown", e => {
        const input = e.target;
        if (!input.dataset?.edge || !player.region) return;
        if (e.key === "Enter") { e.preventDefault(); commitField(input); input.select(); }
        else if (e.key === "Escape") { e.preventDefault(); input.value = formatPrecise(player.region[input.dataset.edge]); input.blur(); }
        else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            // ↑/↓ 0,1 sn; Shift 1 sn; Alt 0,01 sn. Yapıştırma açıksa Shift bir vuruş.
            e.preventDefault();
            const dir = e.key === "ArrowUp" ? 1 : -1;
            const edge = input.dataset.edge, cur = player.region[edge];
            const beat = snapOn() ? 60 / player.tempo.bpm : 1;
            const step = e.altKey ? 0.01 : e.shiftKey ? beat : 0.1;
            const next = edge === "start"
                ? clampRegion(cur + dir * step, Math.max(player.region.end, cur + dir * step + MIN_REGION))
                : clampRegion(Math.min(player.region.start, cur + dir * step - MIN_REGION), cur + dir * step);
            commit(next);
            regionBar.querySelector(`input[data-edge="${edge}"]`)?.focus();
        }
    });

    regionEl.addEventListener("pointerdown", e => {
        const edge = e.target.closest(".region-handle")?.dataset.edge;
        if (e.button !== 0 || !edge || !player.region) return;
        e.preventDefault();
        e.stopPropagation();
        const handle = e.target;
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = ev => {
            const at = snap(timeAt(ev.clientX), ev), r = player.region;
            player.region = edge === "start" ? clampRegion(Math.min(at, r.end - MIN_REGION), r.end) : clampRegion(r.start, Math.max(at, r.start + MIN_REGION));
            renderRegionOverlay();
            renderRegionBar();
        };
        handle.onpointerup = () => { handle.onpointermove = handle.onpointerup = null; commit(player.region); };
    });

    canvas.addEventListener("pointerdown", e => {
        if (e.button !== 0 || !length()) return;
        canvas.setPointerCapture(e.pointerId);
        if (!player.cropMode) {
            // Normal mod: basılı tutup sürükleyerek oynatma konumunu kaydır.
            player.stopAt = null;
            seekTo(timeAt(e.clientX));
            canvas.onpointermove = ev => seekTo(timeAt(ev.clientX));
            canvas.onpointerup = canvas.onpointercancel = () => { canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null; };
            return;
        }
        const x0 = e.clientX, t0 = timeAt(e.clientX);
        let dragging = false;
        canvas.onpointermove = ev => {
            if (!dragging && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD_PX) return;
            dragging = true;
            const a = snap(t0, ev), b = snap(timeAt(ev.clientX), ev);
            player.region = { start: Math.min(a, b), end: Math.max(a, b) };
            renderRegionOverlay();
        };
        canvas.onpointerup = ev => {
            canvas.onpointermove = canvas.onpointerup = null;
            if (dragging) commit(player.region && player.region.end - player.region.start >= MIN_REGION ? player.region : player.committedRegion);
            else { player.stopAt = null; seekTo(timeAt(ev.clientX)); }
        };
    });

    canvas.addEventListener("keydown", e => {
        const step = e.shiftKey ? 10 : 5;
        if (e.key === "ArrowLeft") seekTo(audio.currentTime - step);
        else if (e.key === "ArrowRight") seekTo(audio.currentTime + step);
        else if (e.key === "Home") seekTo(0);
        else if (e.key === "End") seekTo(audio.duration - 0.05);
        else if (e.key === "Escape" && player.region) player.clearRegion();
        else if (e.key === "+" || e.key === "=") player.zoomIn();
        else if (e.key === "-") player.zoomOut();
        else if (e.key === "0") player.zoomFit();
        else return;
        e.preventDefault();
    });

    $(".view-tools").addEventListener("click", e => {
        const tool = e.target.closest("[data-tool]")?.dataset.tool;
        if (tool === "zoom-in") player.zoomIn();
        else if (tool === "zoom-out") player.zoomOut();
        else if (tool === "zoom-fit") player.zoomFit();
        else if (tool === "zoom-region") player.zoomRegion();
        else if (tool === "crop") {
            player.cropMode = !player.cropMode;
            $('[data-tool="crop"]').setAttribute("aria-pressed", String(player.cropMode));
            canvas.style.cursor = player.cropMode ? "crosshair" : "";
        }
        else if (tool === "follow") {
            player.follow = !player.follow;
            localStorage.setItem("wave.follow", player.follow ? "1" : "0");
            $('[data-tool="follow"]').setAttribute("aria-pressed", String(player.follow));
            followPlayhead();
        }
        else if (tool === "snap") host.saveSettings({ snapToBeat: !host.settings().snapToBeat }).then(() => { renderTempo(); draw(); });
    });

    /* ---------------- Yükleme ---------------- */

    async function loadPeaks() {
        try {
            const res = await fetch(host.mediaUrl(project));
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            // Örnekleme hızı yalnızca çözüm için; dalga formu ve süre ölçeğe duyarsız.
            const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await res.arrayBuffer());
            // Yakınlaştırmada da ayrıntılı kalsın: ~3 ms'de bir kova.
            host.peaks.set(project.id, computePeaks(buffer, Math.min(400000, Math.ceil(buffer.length / 128))));
            const patch = { channels: buffer.numberOfChannels };
            if (project.durationSec == null) patch.durationSec = buffer.duration;
            if (project.channels !== buffer.numberOfChannels || patch.durationSec != null) host.saveMeta(project.id, patch);
            if (!player.alive) return;
            status.hidden = true;
            draw();
            if (!project.tempo) analyzeTempo(buffer);
        } catch (err) {
            console.error(err);
            if (!player.alive) return;
            status.textContent = t("project.decodeFailed");
            status.classList.add("is-error");
        }
    }

    /** İlk açılışta bir kez: tek kanala indirip 22 050 Hz'e seyreltir, ana süreçte tempo bulunur. */
    async function analyzeTempo(buffer) {
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        const n = Math.floor(buffer.length / 2), mono = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            let v = 0;
            for (const ch of channels) v += ch[2 * i] + ch[2 * i + 1];
            mono[i] = v / (2 * channels.length);
        }
        try {
            const updated = await api.library.analyzeTempo(project.id, mono);
            host.replaceProject(updated);
            project.tempo = updated.tempo;
            if (!player.alive) return;
            player.tempo = updated.tempo?.bpm ? updated.tempo : null;
            renderTempo();
            draw();
        } catch (err) {
            console.warn("Tempo analysis failed", err);
        }
    }

    player.recolor = () => { colors = host.colors(); draw(); };
    player.resize = new ResizeObserver(draw);
    player.resize.observe(canvas);
    player.destroy = () => {
        player.alive = false;
        cancelAnimationFrame(player.raf);
        player.resize.disconnect();
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
    };

    renderRegionBar();
    renderTempo();
    renderView();
    if (host.peaks.has(project.id)) status.hidden = true;
    else if (project.source.available === false) { status.textContent = t("library.missing"); status.classList.add("is-error"); }
    else loadPeaks();
    return player;
}
