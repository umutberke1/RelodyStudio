// Salt okunur piyano rulosu: notalar iz rengiyle, vuruş/ölçü ızgarası, oynatma çizgisi.
// Zaman yatay; perde aralığı notalara göre sığdırılır. Izgarada sürükleyerek pencereye yakınlaştırılır, Alt + sürükleme kaydırır, çift tıklama sığdırır.

const KEYS_W = 44;
const RULER_H = 22;
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const noteName = p => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * canvas: çizim yüzeyi; scroller: yatay kaydırma çubuğu (içinde genişlik veren bir div).
 * hooks: { onSeek(sec), onHover(note|null) }
 */
export function createPianoRoll(canvas, scroller, hooks = {}) {
    const ctx = canvas.getContext("2d");
    const spacer = scroller.firstElementChild;
    const colors = {
        accent: cssVar("--accent"),
        bg: cssVar("--surface-0"), black: cssVar("--surface-1"), line: cssVar("--line"),
        strong: cssVar("--line-strong"), text: cssVar("--text-3"), text1: cssVar("--text-1"),
        keyW: cssVar("--surface-3"), keyB: cssVar("--surface-1")
    };
    let data = { tracks: [], duration: 1, bpm: null, firstBeat: 0 };
    let lo = 48, hi = 84;          // gösterilen perde aralığı (dahil)
    let fullLo = 48, fullHi = 84;  // tüm notaları saran aralık
    let sel = null;                // sürükleyerek seçilen yakınlaştırma penceresi (piksel)
    let pps = 50;                  // saniye başına piksel
    let scroll = 0;                // sol kenardaki saniye
    let playhead = 0;
    let fitted = true;             // boyut değişince sığdırmayı koru
    let hover = null;
    let raf = 0;
    let syncing = false;

    const width = () => canvas.clientWidth;
    const height = () => canvas.clientHeight;
    const laneW = () => Math.max(1, width() - KEYS_W);
    const rowH = () => (height() - RULER_H) / (hi - lo + 1);
    const visibleSec = () => laneW() / pps;
    const maxScroll = () => Math.max(0, data.duration - visibleSec());
    const xOf = sec => KEYS_W + (sec - scroll) * pps;
    const yOf = pitch => RULER_H + (hi - pitch) * rowH();

    function setRange() {
        let min = Infinity, max = -Infinity;
        for (const tr of data.tracks) for (const n of tr.notes) { if (n[0] < min) min = n[0]; if (n[0] > max) max = n[0]; }
        if (!Number.isFinite(min)) { min = 48; max = 84; }
        min -= 2; max += 2;
        // En az iki oktav göster; aralığı ortadan genişlet.
        if (max - min < 24) { const c = (min + max) / 2; min = Math.round(c - 12); max = min + 24; }
        fullLo = lo = Math.max(0, min); fullHi = hi = Math.min(127, max);
    }

    function syncScroller() {
        syncing = true;
        spacer.style.width = `${Math.ceil(data.duration * pps + KEYS_W)}px`;
        scroller.scrollLeft = scroll * pps;
        syncing = false;
    }
    scroller.addEventListener("scroll", () => {
        if (syncing) return;
        scroll = Math.min(maxScroll(), scroller.scrollLeft / pps);
        fitted = false;
        request();
    });

    function request() {
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
    }

    function draw() {
        const dpr = window.devicePixelRatio || 1;
        const W = width(), H = height();
        if (!W || !H) return;
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = colors.bg;
        ctx.fillRect(0, 0, W, H);
        const rh = rowH();

        // Siyah tuş satırları ve C çizgileri
        for (let p = lo; p <= hi; p++) {
            const y = yOf(p);
            if (BLACK.has(p % 12)) { ctx.fillStyle = colors.black; ctx.fillRect(KEYS_W, y, W - KEYS_W, rh); }
            if (p % 12 === 0) { ctx.fillStyle = colors.line; ctx.fillRect(KEYS_W, y + rh - 1, W - KEYS_W, 1); }
        }

        // Zaman ızgarası: tempo varsa vuruş/ölçü, yoksa saniye
        ctx.font = "11px 'Cascadia Mono', Consolas, monospace";
        ctx.textBaseline = "middle";
        const left = scroll, right = scroll + visibleSec();
        if (data.bpm) {
            const beat = 60 / data.bpm;
            const showBeats = beat * pps >= 8;
            const showBars = beat * 4 * pps >= 6;
            const first = Math.floor((left - data.firstBeat) / beat);
            for (let b = first; data.firstBeat + b * beat <= right; b++) {
                const x = Math.round(xOf(data.firstBeat + b * beat)) + 0.5;
                if (x < KEYS_W) continue;
                const isBar = ((b % 4) + 4) % 4 === 0;
                if (isBar ? !showBars : !showBeats) continue;
                ctx.fillStyle = isBar ? colors.strong : colors.line;
                ctx.globalAlpha = isBar ? 0.9 : 0.6;
                ctx.fillRect(x - 0.5, RULER_H, 1, H - RULER_H);
                ctx.globalAlpha = 1;
            }
        } else {
            let step = 1;
            while (step * pps < 64) step *= 2;
            for (let s = Math.floor(left / step) * step; s <= right; s += step) {
                const x = Math.round(xOf(s)) + 0.5;
                if (x < KEYS_W) continue;
                ctx.fillStyle = colors.line;
                ctx.fillRect(x - 0.5, RULER_H, 1, H - RULER_H);
            }
        }

        // Notalar
        const pad = rh > 6 ? 1 : 0;
        for (const tr of data.tracks) {
            if (!tr.visible) continue;
            ctx.fillStyle = tr.color;
            for (const n of tr.notes) {
                if (n[2] < left || n[1] > right) continue;
                if (n[0] < lo || n[0] > hi) continue;
                const x = xOf(n[1]), w = Math.max(2, (n[2] - n[1]) * pps - 1);
                ctx.globalAlpha = 0.45 + 0.55 * (n[3] / 127);
                ctx.fillRect(Math.max(KEYS_W, x), yOf(n[0]) + pad, w - Math.max(0, KEYS_W - x), Math.max(1, rh - pad * 2));
            }
        }
        ctx.globalAlpha = 1;
        if (hover) {
            ctx.strokeStyle = colors.text1;
            ctx.lineWidth = 1.5;
            const x = xOf(hover.note[1]);
            ctx.strokeRect(Math.max(KEYS_W, x) + 0.5, yOf(hover.note[0]) + 0.5, Math.max(2, (hover.note[2] - hover.note[1]) * pps - 1), rh - 1);
        }

        // Cetvel ve klavye şeridi (notaların üstünde kalır)
        ctx.fillStyle = colors.keyB;
        ctx.fillRect(0, 0, W, RULER_H);
        ctx.fillStyle = colors.line;
        ctx.fillRect(0, RULER_H - 1, W, 1);
        rulerLabels(left, right);
        for (let p = lo; p <= hi; p++) {
            const y = yOf(p);
            ctx.fillStyle = BLACK.has(p % 12) ? colors.keyB : colors.keyW;
            ctx.fillRect(0, y, KEYS_W - 1, rh - (rh > 4 ? 1 : 0));
            if (p % 12 === 0 && rh >= 5) {
                ctx.fillStyle = colors.text1;
                ctx.fillText(noteName(p), 4, y + rh / 2);
            }
        }
        ctx.fillStyle = colors.line;
        ctx.fillRect(KEYS_W - 1, 0, 1, H);

        if (sel) {
            const x0 = Math.min(sel.x0, sel.x1), y0 = Math.min(sel.y0, sel.y1);
            const w = Math.abs(sel.x1 - sel.x0), h = Math.abs(sel.y1 - sel.y0);
            ctx.fillStyle = colors.accent;
            ctx.globalAlpha = 0.18;
            ctx.fillRect(x0, y0, w, h);
            ctx.globalAlpha = 1;
            ctx.strokeStyle = colors.accent;
            ctx.lineWidth = 1;
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
        }

        // Oynatma çizgisi
        const px = xOf(playhead);
        if (px >= KEYS_W && px <= W) {
            ctx.fillStyle = colors.text1;
            ctx.fillRect(Math.round(px), 0, 1, H);
        }
    }

    /** Cetvel: tempo varsa ölçü numaraları (1'den), yoksa saniye. */
    function rulerLabels(left, right) {
        ctx.fillStyle = colors.text;
        const label = (sec, text) => {
            const x = Math.round(xOf(sec));
            if (x < KEYS_W) return;
            ctx.fillRect(x, RULER_H - 6, 1, 5);
            ctx.fillText(text, x + 4, RULER_H / 2);
        };
        if (data.bpm) {
            const bar = (60 / data.bpm) * 4;
            let step = 1;
            while (bar * step * pps < 56) step *= 2;
            for (let k = Math.max(0, Math.floor((left - data.firstBeat) / bar)); data.firstBeat + k * bar <= right; k++) {
                if (k % step === 0) label(data.firstBeat + k * bar, String(k + 1));
            }
        } else {
            let step = 1;
            while (step * pps < 64) step *= 2;
            for (let s = Math.floor(left / step) * step; s <= right; s += step) label(s, `${s}s`);
        }
    }

    function fit() {
        pps = laneW() / Math.max(1, data.duration);
        scroll = 0;
        lo = fullLo; hi = fullHi;
        fitted = true;
        syncScroller();
        request();
    }

    /** Odak saniyesi sabit kalacak biçimde yakınlaştırır. */
    function zoom(factor, anchorSec = scroll + visibleSec() / 2) {
        const minPps = laneW() / Math.max(1, data.duration);
        const anchorX = (anchorSec - scroll) * pps;
        pps = Math.min(800, Math.max(minPps, pps * factor));
        scroll = Math.min(maxScroll(), Math.max(0, anchorSec - anchorX / pps));
        fitted = pps <= minPps + 1e-6;
        syncScroller();
        request();
    }

    /** Seçilen zaman ve perde penceresine yakınlaştırır. */
    function zoomTo(x0, y0, x1, y1) {
        const t0 = scroll + (Math.min(x0, x1) - KEYS_W) / pps;
        const t1 = scroll + (Math.max(x0, x1) - KEYS_W) / pps;
        const rh = rowH();
        const pitchAt = y => hi - Math.floor((Math.min(Math.max(y, RULER_H), height() - 1) - RULER_H) / rh);
        const pa = pitchAt(y0), pb = pitchAt(y1);
        const minPps = laneW() / Math.max(1, data.duration);
        const span = Math.max(0.05, t1 - Math.max(0, t0));
        pps = Math.min(800, Math.max(minPps, laneW() / span));
        scroll = Math.min(maxScroll(), Math.max(0, t0));
        let nLo = Math.min(pa, pb), nHi = Math.max(pa, pb);
        if (nHi - nLo < 4) { const c = (nHi + nLo) / 2; nLo = Math.round(c - 2); nHi = nLo + 4; }
        lo = Math.max(fullLo, nLo); hi = Math.min(fullHi, Math.max(nHi, lo + 4));
        fitted = pps <= minPps + 1e-6 && lo === fullLo && hi === fullHi;
        syncScroller();
        request();
    }

    function scrollBy(sec) {
        scroll = Math.min(maxScroll(), Math.max(0, scroll + sec));
        fitted = false;
        syncScroller();
        request();
    }

    function hitTest(x, y) {
        if (x < KEYS_W || y < RULER_H) return null;
        const sec = scroll + (x - KEYS_W) / pps;
        const pitch = hi - Math.floor((y - RULER_H) / rowH());
        for (let i = data.tracks.length - 1; i >= 0; i--) {
            const tr = data.tracks[i];
            if (!tr.visible) continue;
            for (const n of tr.notes) if (n[0] === pitch && n[1] <= sec && n[2] >= sec) return { note: n, track: tr };
        }
        return null;
    }

    const secAt = clientX => {
        const r = canvas.getBoundingClientRect();
        return Math.min(data.duration, Math.max(0, scroll + (clientX - r.left - KEYS_W) / pps));
    };

    const DRAG_MIN = 5;
    canvas.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;
        canvas.setPointerCapture(e.pointerId);
        const r = canvas.getBoundingClientRect();
        const x0 = e.clientX - r.left, y0 = e.clientY - r.top;
        // Alt + sürükleme: görünümü tutup kaydırır (zaman ve perde).
        if (e.altKey) {
            e.preventDefault();
            const sx = e.clientX, sy = e.clientY, scroll0 = scroll, hi0 = hi, span = hi - lo, rh0 = rowH();
            canvas.style.cursor = "grabbing";
            const done = () => { canvas.style.cursor = ""; canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null; };
            canvas.onpointermove = ev => {
                scroll = Math.min(maxScroll(), Math.max(0, scroll0 - (ev.clientX - sx) / pps));
                const nHi = Math.min(fullHi, Math.max(fullLo + span, hi0 + Math.round((ev.clientY - sy) / rh0)));
                hi = nHi; lo = nHi - span;
                fitted = false;
                syncScroller();
                request();
            };
            canvas.onpointerup = canvas.onpointercancel = done;
            return;
        }
        // Cetvelde ve klavye şeridinde sürükleme konumu kaydırır; ızgarada pencere seçer.
        if (y0 < RULER_H || x0 < KEYS_W) {
            hooks.onSeek?.(secAt(e.clientX));
            canvas.onpointermove = ev => hooks.onSeek?.(secAt(ev.clientX));
            canvas.onpointerup = () => { canvas.onpointermove = null; canvas.onpointerup = null; };
            return;
        }
        const clampX = x => Math.min(width(), Math.max(KEYS_W, x));
        const clampY = y => Math.min(height(), Math.max(RULER_H, y));
        const end = () => { sel = null; canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null; canvas.removeEventListener("keydown", esc, true); request(); };
        const esc = ev => { if (ev.key === "Escape") { ev.stopPropagation(); end(); } };
        canvas.addEventListener("keydown", esc, true);
        canvas.onpointermove = ev => {
            const x = ev.clientX - r.left, y = ev.clientY - r.top;
            if (!sel && Math.hypot(x - x0, y - y0) < DRAG_MIN) return;
            sel = { x0, y0, x1: clampX(x), y1: clampY(y) };
            request();
        };
        canvas.onpointercancel = end;
        canvas.onpointerup = ev => {
            const s = sel;
            end();
            if (s && Math.abs(s.x1 - s.x0) >= DRAG_MIN && Math.abs(s.y1 - s.y0) >= DRAG_MIN) zoomTo(s.x0, s.y0, s.x1, s.y1);
            else if (!s) hooks.onSeek?.(secAt(ev.clientX));
        };
    });
    canvas.addEventListener("dblclick", e => {
        const r = canvas.getBoundingClientRect();
        if (e.clientY - r.top >= RULER_H && e.clientX - r.left >= KEYS_W) fit();
    });
    canvas.addEventListener("pointermove", e => {
        if (canvas.onpointermove) return;
        const r = canvas.getBoundingClientRect();
        const h = hitTest(e.clientX - r.left, e.clientY - r.top);
        if (h?.note !== hover?.note) { hover = h; hooks.onHover?.(h); request(); }
    });
    canvas.addEventListener("pointerleave", () => {
        if (hover) { hover = null; hooks.onHover?.(null); request(); }
    });
    canvas.addEventListener("wheel", e => {
        if (e.ctrlKey) {
            e.preventDefault();
            zoom(Math.exp(-e.deltaY * 0.0025), secAt(e.clientX));
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            e.preventDefault();
            scrollBy((e.shiftKey ? e.deltaY : e.deltaX) / pps);
        }
    }, { passive: false });
    canvas.addEventListener("keydown", e => {
        const page = visibleSec() * 0.25;
        if (e.key === "ArrowLeft") scrollBy(-page);
        else if (e.key === "ArrowRight") scrollBy(page);
        else if (e.key === "+" || e.key === "=") zoom(1.5);
        else if (e.key === "-") zoom(1 / 1.5);
        else if (e.key === "0") fit();
        else if (e.key === "Home") scrollBy(-data.duration);
        else if (e.key === "End") scrollBy(data.duration);
        else return;
        e.preventDefault();
        e.stopPropagation();
    });

    const resize = new ResizeObserver(() => {
        if (fitted) fit();
        else { scroll = Math.min(scroll, maxScroll()); syncScroller(); draw(); }
    });
    resize.observe(canvas);

    return {
        setData(next) {
            const keepView = data.tracks.length && next.duration === data.duration;
            data = next;
            setRange();
            if (!keepView) fit(); else { syncScroller(); request(); }
        },
        setVisible(key, visible) {
            const tr = data.tracks.find(x => x.key === key);
            if (tr) { tr.visible = visible; request(); }
        },
        setTempo(bpm) { data.bpm = bpm; request(); },
        setPlayhead(sec, follow) {
            playhead = sec;
            // Çalarken çizgi görünümün sağına yaklaşırsa sayfa çevir.
            if (follow && !fitted && (sec > scroll + visibleSec() * 0.92 || sec < scroll)) {
                scroll = Math.min(maxScroll(), Math.max(0, sec - visibleSec() * 0.08));
                syncScroller();
            }
            request();
        },
        zoom, zoomTo, fit, scrollBy,
        destroy() { resize.disconnect(); cancelAnimationFrame(raf); }
    };
}
