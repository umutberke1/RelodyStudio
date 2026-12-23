// Piyano rulosu: notalar iz rengiyle, vuruş/ölçü ızgarası, oynatma çizgisi; nota seçme ve düzenleme.
// Zaman yatay, perde dikey. Sağ (ya da orta) tuşla sürükleme görünümü kaydırır.
// Seç aracı: notayı tıkla/sürükle (taşı), sağ kenarından sürükle (uzat), boşlukta sürükle (çoklu seçim),
// boşlukta çift tıkla (nota ekle). Kalem: tıkla ya da sürükleyerek nota çiz. Silgi: tıkla/sürükle sil.
// Yakınlaştır aracı: sürükleyerek pencere seç, çift tıkla notaları sığdır. Alttaki velocity şeridinde çubukları
// sürükleyerek şiddet çizilir (seçim varsa yalnızca seçili notalar). Makas notayı böler, tutkal aynı
// perdedeki sonraki notayla birleştirir. Notaya çift tıklamak fade, pan, vibrato ve akort şeritlerini açar.
// Gezinme Cubase gibidir: cetvelde aşağı/yukarı sürüklemek yakınlaştırır/uzaklaştırır, üst yarıda yana sürüklemek
// döngü çizer, alt yarıda konumu taşır. Klavyeye basmak notayı çaldırır, klavyeyi yana sürüklemek perdeyi yakınlaştırır.

import * as ops from "./midiOps.js";

const KEYS_W = 44;
const RULER_H = 32;
const LOOP_H = 13;      // cetvelin üstündeki döngü şeridi; altı zaman cetveli
const MAX_PPS = 1200;
const MIN_SPAN = 6;     // dikeyde en az görünen perde aralığı
// Fade dışındaki ince ayar işaretleri (vibrato dalgası, pan/akort etiketi, kısım çizgisi) yalnızca yakından
// görünür (vibrato tutamakları dahil): satır en az bu kadar yüksek ve nota en az bu kadar genişken.
const DETAIL_ROW_PX = 16;
const DETAIL_NOTE_PX = 40;
const PITCH_MIN = 0, PITCH_MAX = 127;   // dikey kaydırma sınırları: tüm MIDI aralığı
const EDGE = 6;         // notanın iki kenarında uzatma tutamacı (piksel)
const DRAG_MIN = 4;
const VEL_H = 72;       // velocity şeridi yüksekliği
const TOOLS = ["select", "draw", "erase", "split", "glue", "zoom"];
const TOOL_KEYS = { v: "select", d: "draw", e: "erase", s: "split", g: "glue", z: "zoom" };
// Harf kısayolu → midi.js komutu. J/L uygulamanın geri kalanındaki gibi 5 sn geri/ileri sarar.
const COMMAND_KEYS = { n: "snap", t: "follow", m: "metronome", j: "seekBack", l: "seekForward" };
const MIN_LOOP = 0.25;
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const noteName = p => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * canvas: çizim yüzeyi; scroller: yatay kaydırma çubuğu (içinde genişlik veren bir div).
 * hooks: { onSeek(sec), onHover(hit|null), onEdit({ before: Map(key → notalar), label }), snap() → ızgara sn (0 = serbest),
 *          onSelection(n), onCommand(ad), fxLabel(ayar, değer) → yazı, onAudition(izAnahtarı, perde, şiddet, notaAyarları), scale() → { root, type } | null, onLoop(döngü) }
 */
export function createPianoRoll(canvas, scroller, hooks = {}) {
    const ctx = canvas.getContext("2d");
    // Ayrılmış pencerede de doğru çalışsın: zamanlayıcı, ölçüm ve piksel oranı tuvalin penceresinden.
    const view = canvas.ownerDocument.defaultView || window;
    const spacer = scroller.firstElementChild;
    const colors = {};
    const readColors = () => Object.assign(colors, {
        accent: cssVar("--accent"),
        bg: cssVar("--surface-0"), black: cssVar("--surface-1"), line: cssVar("--line"),
        strong: cssVar("--line-strong"), text: cssVar("--text-3"), text1: cssVar("--text-1"),
        keyW: cssVar("--surface-3"), keyB: cssVar("--surface-1")
    });
    readColors();
    // data.duration: gezinilebilen zaman çizelgesi (içerikten uzundur); songEnd: sesin süresi;
    // contentEnd: sesin ya da son notanın sonu ("sığdır" buraya kadar gösterir).
    let data = { tracks: [], duration: 1, bpm: null, firstBeat: 0 };
    let songEnd = 1, contentEnd = 1;
    let lo = 48, hi = 84;          // gösterilen perde aralığı (dahil)
    let fullLo = 48, fullHi = 84;  // tüm notaları saran aralık
    let rect = null;               // sürüklenen dikdörtgen: { kind: "zoom" | "select", x0, y0, x1, y1 }
    let pps = 50;                  // saniye başına piksel
    let scroll = 0;                // sol kenardaki saniye
    let playhead = 0;
    let followPlayhead = false;    // çalarken çizgiyi izle (kullanıcı açar)
    let fitted = true;             // boyut değişince sığdırmayı koru
    let hover = null;
    let expr = null;               // üzerinde ayar şeritleri açık olan nota
    let tool = "select";
    let raf = 0;
    const scene = canvas.ownerDocument.createElement("canvas");   // oynatma çizgisi dışındaki her şeyin son görüntüsü
    let drawn = { W: 0, H: 0, dpr: 0 };   // o görüntünün boyutu (boyut değişince ResizeObserver yeniden çizdirir)
    let stale = true;              // görüntü eskidi: notalar, ızgara ya da görünüm değişti
    let yOff = 0;                  // pan sırasında satır içi piksel kayması (görüntüyü akıcı tutar)
    let expectedLeft = 0;          // kaydırma çubuğuna son yazılan değer (kendi olayımızı ayırt etmek için)
    const selection = new Map();   // nota dizisi → iz
    let activeKey = null;          // yeni notanın ekleneceği iz
    let velLane = hooks.velocityLane ?? true;
    let clipboard = null;          // [{ key, note }] (kopyalanan notalar, ilk notanın başına göre)
    let loop = null;               // { start, end, on }

    const width = () => canvas.clientWidth;
    const height = () => canvas.clientHeight;
    const laneW = () => Math.max(1, width() - KEYS_W);
    const laneH = () => (velLane ? VEL_H : 0);
    const notesBottom = () => height() - laneH();
    const rowH = () => (notesBottom() - RULER_H) / (hi - lo + 1);
    const visibleSec = () => laneW() / pps;
    // En fazla, tüm içeriğin yarısı kadar yer kaplayacağı kadar uzaklaşılır (boş uzantıyı göstermenin anlamı yok).
    const minPps = () => Math.max(laneW() / Math.max(1, data.duration), fitPps() * 0.5);
    const fitPps = () => laneW() / Math.max(1, contentEnd);
    const maxScroll = () => Math.max(0, data.duration - visibleSec());
    const xOf = sec => KEYS_W + (sec - scroll) * pps;
    const yOf = pitch => RULER_H + yOff + (hi - pitch) * rowH();
    const beatSec = () => 60 / (data.bpm || 120);
    const isFitted = () => Math.abs(pps - fitPps()) < 1e-6 && scroll === 0 && lo === fullLo && hi === fullHi;

    /** Çizelgeyi içeriğin ötesine uzatır; sona nota yazıldıkça yeniden uzar, yani pratikte sınır yoktur. */
    function updateExtent() {
        contentEnd = songEnd;
        for (const tr of data.tracks) for (const n of tr.notes) if (n[2] > contentEnd) contentEnd = n[2];
        data.duration = contentEnd + Math.max(120, songEnd);
    }

    /* ---------- Görünüm ---------- */

    function noteRange() {
        let min = Infinity, max = -Infinity;
        for (const tr of data.tracks) for (const n of tr.notes) { if (n[0] < min) min = n[0]; if (n[0] > max) max = n[0]; }
        if (!Number.isFinite(min)) { min = 48; max = 84; }
        min -= 2; max += 2;
        // En az iki oktav göster; aralığı ortadan genişlet.
        if (max - min < 24) { const c = (min + max) / 2; min = Math.round(c - 12); max = min + 24; }
        return [Math.max(0, min), Math.min(127, max)];
    }

/** Dikey görünümü kaydırır/ölçekler; notaların dışına da (tüm MIDI aralığında) serbestçe gidilebilir. */
    function setPitch(newLo, span) {
        span = clamp(Math.round(span), MIN_SPAN, PITCH_MAX - PITCH_MIN);
        lo = clamp(Math.round(newLo), PITCH_MIN, PITCH_MAX - span);
        hi = lo + span;
        yOff = 0;
    }

    /** Düzenlemeden sonra tam aralığı notaları kapsayacak biçimde genişletir (daraltmaz). */
    function extendRange() {
        const wasFull = lo === fullLo && hi === fullHi;
        const [a, b] = noteRange();
        fullLo = Math.min(fullLo, a);
        fullHi = Math.max(fullHi, b);
        if (wasFull) { lo = fullLo; hi = fullHi; }
    }

    function syncScroller() {
        spacer.style.width = `${Math.ceil(data.duration * pps + KEYS_W)}px`;
        expectedLeft = Math.round(scroll * pps);
        if (Math.abs(scroller.scrollLeft - expectedLeft) > 0.5) scroller.scrollLeft = expectedLeft;
    }
    scroller.addEventListener("scroll", () => {
        // Kendi yazdığımız değerin yankısı: yok say (yuvarlanmış değer görünümü titretmesin).
        if (Math.abs(scroller.scrollLeft - expectedLeft) <= 1) return;
        expectedLeft = scroller.scrollLeft;
        scroll = clamp(scroller.scrollLeft / pps, 0, maxScroll());
        fitted = false;
        request();
    });

    function changed() {
        fitted = isFitted();
        syncScroller();
        request();
    }

    function request() {
        stale = true;
        requestFrame();
    }
    function requestFrame() {
        if (!raf) raf = view.requestAnimationFrame(() => { raf = 0; draw(); });
    }

    function fit() {
        pps = fitPps();
        scroll = 0;
        lo = fullLo; hi = fullHi;
        fitted = true;
        syncScroller();
        request();
    }

    /** Görünen notaları panele yayar (zamanda ve perdede); nota yoksa tüm şarkıyı gösterir. */
    function fitNotes() {
        let t0 = Infinity, t1 = -Infinity, min = Infinity, max = -Infinity;
        for (const tr of data.tracks) {
            if (tr.visible === false) continue;
            for (const [p, start, end] of tr.notes) {
                t0 = Math.min(t0, start); t1 = Math.max(t1, end);
                min = Math.min(min, p); max = Math.max(max, p);
            }
        }
        if (!Number.isFinite(t0)) return fit();
        const pad = Math.max(0.1, (t1 - t0) * 0.02);
        pps = clamp(laneW() / (t1 - t0 + 2 * pad), minPps(), MAX_PPS);
        scroll = clamp(t0 - pad, 0, maxScroll());
        const span = Math.max(MIN_SPAN, max - min + 2);
        setPitch((min + max) / 2 - span / 2, span);
        changed();
    }

    /** Zamanda yakınlaştırır; odak saniyesi yerinde kalır. Uzaklaşırken perde aralığı da açılır. */
    /** Seçilen pencere kadar uzaklaşır: şu anki görünüm dikdörtgenin içine sığar. */
    function zoomOutTo(x0, y0, x1, y1) {
        const rx = Math.min(x0, x1), rw = Math.abs(x1 - x0);
        const ry = Math.min(y0, y1), rh = Math.abs(y1 - y0);
        const laneH = notesBottom() - RULER_H;
        const prevPps = pps, span = hi - lo, hi0 = hi;
        pps = clamp(prevPps * rw / laneW(), minPps(), MAX_PPS);
        scroll = clamp(scroll - (rx - KEYS_W) / pps, 0, maxScroll());
        const nextSpan = span * laneH / Math.max(1, rh);
        const nHi = hi0 + (ry - RULER_H) * nextSpan / laneH;
        setPitch(nHi - nextSpan, nextSpan);
        changed();
    }
    /** Yalnızca zamanda yakınlaştırır; perde aralığına dokunmaz (iki eksen ayrı ve öngörülebilir). */
    function zoom(factor, anchorSec = scroll + visibleSec() / 2) {
        const anchorX = (anchorSec - scroll) * pps;
        pps = clamp(pps * factor, minPps(), MAX_PPS);
        scroll = clamp(anchorSec - anchorX / pps, 0, maxScroll());
        changed();
    }

    /** Perde ekseninde yakınlaştırır (f > 1 uzaklaşır). */
    function zoomPitchBy(f, anchorPitch = (lo + hi) / 2) {
        const span = hi - lo;
        const next = clamp(span * f, MIN_SPAN, PITCH_MAX - PITCH_MIN);
        const rel = span ? (anchorPitch - lo) / span : 0.5;
        setPitch(anchorPitch - rel * next, next);
    }

    /** Seçilen zaman ve perde penceresine yakınlaştırır. */
    function zoomTo(x0, y0, x1, y1) {
        const t0 = scroll + (Math.min(x0, x1) - KEYS_W) / pps;
        const t1 = scroll + (Math.max(x0, x1) - KEYS_W) / pps;
        const pa = pitchAt(y0), pb = pitchAt(y1);
        pps = clamp(laneW() / Math.max(0.05, t1 - Math.max(0, t0)), minPps(), MAX_PPS);
        scroll = clamp(t0, 0, maxScroll());
        const nLo = Math.min(pa, pb), nHi = Math.max(pa, pb);
        const span = Math.max(MIN_SPAN, nHi - nLo);
        setPitch((nLo + nHi) / 2 - span / 2, span);
        changed();
    }

    function scrollBy(sec) {
        scroll = clamp(scroll + sec, 0, maxScroll());
        changed();
    }

    /* ---------- Çizim ---------- */

    function draw() {
        const dpr = view.devicePixelRatio || 1;
        // Çalarken yalnız çizgi kayar: notalar her karede yeniden çizilmez ve ölçülmez, son görüntü kopyalanır.
        if (!stale && dpr === drawn.dpr) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.drawImage(scene, 0, 0);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawPlayhead(drawn.W, drawn.H);
            return;
        }
        const W = width(), H = height();
        if (!W || !H) return;
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawScene(W, H);
        scene.width = canvas.width;
        scene.height = canvas.height;
        scene.getContext("2d").drawImage(canvas, 0, 0);
        drawn = { W, H, dpr };
        stale = false;
        drawPlayhead(W, H);
    }

    function drawScene(W, H) {
        ctx.fillStyle = colors.bg;
        ctx.fillRect(0, 0, W, H);
        const rh = rowH();

        // Siyah tuş satırları ve C çizgileri
        for (let p = Math.max(PITCH_MIN, lo - 1); p <= Math.min(PITCH_MAX, hi + 1); p++) {
            const y = yOf(p);
            if (BLACK.has(p % 12)) { ctx.fillStyle = colors.black; ctx.fillRect(KEYS_W, y, W - KEYS_W, rh); }
            if (p % 12 === 0) { ctx.fillStyle = colors.line; ctx.fillRect(KEYS_W, y + rh - 1, W - KEYS_W, 1); }
        }
        // Gam yardımcısı: gamdaki satırlar vurgulanır, kök ses daha belirgin.
        const scale = hooks.scale?.();
        if (scale) {
            ctx.fillStyle = colors.accent;
            for (let p = Math.max(PITCH_MIN, lo - 1); p <= Math.min(PITCH_MAX, hi + 1); p++) {
                if (!ops.inScale(p, scale)) continue;
                ctx.globalAlpha = p % 12 === scale.root ? 0.16 : 0.07;
                ctx.fillRect(KEYS_W, yOf(p), W - KEYS_W, Math.max(1, rh - 1));
            }
            ctx.globalAlpha = 1;
        }
        // Sesin bittiği yerden sonrası hafif koyu; nota yazılabilir.
        const endX = Math.max(KEYS_W, xOf(songEnd));
        if (endX < W) {
            ctx.fillStyle = "#000";
            ctx.globalAlpha = 0.18;
            ctx.fillRect(endX, RULER_H, W - endX, notesBottom() - RULER_H);
            ctx.globalAlpha = 1;
            ctx.fillStyle = colors.strong;
            ctx.fillRect(Math.round(endX), RULER_H, 1, notesBottom() - RULER_H);
        }
        if (loop?.on) {
            const x0 = Math.max(KEYS_W, xOf(loop.start)), x1 = Math.min(W, xOf(loop.end));
            if (x1 > x0) {
                ctx.fillStyle = colors.accent;
                ctx.globalAlpha = 0.06;
                ctx.fillRect(x0, RULER_H, x1 - x0, notesBottom() - RULER_H);
                ctx.globalAlpha = 1;
            }
        }

        // Zaman ızgarası: tempo varsa vuruş/ölçü (ve sıkıysa alt bölümler), yoksa saniye
        ctx.font = "11px 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace";
        ctx.textBaseline = "middle";
        const left = scroll, right = scroll + visibleSec();
        if (data.bpm || hooks.snap?.()) {
            const beat = beatSec();
            const grid = hooks.snap?.() || 0;
            // Seçili ızgara çok sıkışıksa aralık ikiye katlanarak seyreltilir (en fazla vuruşa kadar)
            let step = grid || beat;
            while (step * pps < 7 && step < beat) step *= 2;
            const showBars = beat * 4 * pps >= 6;
            const frac = v => Math.abs(v - Math.round(v)) < 1e-6;
            const first = Math.floor((left - data.firstBeat) / step);
            for (let i = first; data.firstBeat + i * step <= right; i++) {
                const rel = i * step;
                const x = Math.round(xOf(data.firstBeat + rel));
                if (x < KEYS_W) continue;
                const isBar = frac(rel / (beat * 4));
                const isBeat = frac(rel / beat);
                if (isBar ? !showBars : step * pps < 4) continue;
                ctx.fillStyle = colors.text;
                ctx.globalAlpha = isBar ? 0.3 : isBeat ? 0.17 : 0.09;
                ctx.fillRect(x, RULER_H, 1, notesBottom() - RULER_H);
                ctx.globalAlpha = 1;
            }
        } else {
            let step = 1;
            while (step * pps < 64) step *= 2;
            for (let s = Math.floor(left / step) * step; s <= right; s += step) {
                const x = Math.round(xOf(s));
                if (x < KEYS_W) continue;
                ctx.fillStyle = colors.line;
                ctx.fillRect(x, RULER_H, 1, notesBottom() - RULER_H);
            }
        }

        // Notalar
        const pad = rh > 6 ? 1 : 0;
        const box = n => {
            const x = xOf(n[1]), w = Math.max(2, (n[2] - n[1]) * pps - 1);
            const x0 = Math.max(KEYS_W, x);
            return [x0, yOf(n[0]) + pad, w - (x0 - x), Math.max(1, rh - pad * 2)];
        };
        for (const tr of data.tracks) {
            if (!tr.visible) continue;
            ctx.fillStyle = tr.color;
            for (const n of tr.notes) {
                if (n[2] < left || n[1] > right) continue;
                if (n[0] < lo - 1 || n[0] > hi + 1) continue;
                ctx.globalAlpha = selection.has(n) ? 1 : 0.45 + 0.5 * (n[3] / 127);
                const [x, y, w, h] = box(n);
                if (w > 0) ctx.fillRect(x, y, w, h);
            }
        }
        ctx.globalAlpha = 1;
        // Satır yeterince yüksekse notanın içinde adı yazar.
        if (rh >= 13) {
            ctx.fillStyle = colors.bg;
            for (const tr of data.tracks) {
                if (!tr.visible || tr.drum) continue;
                for (const n of tr.notes) {
                    if (n[2] < left || n[1] > right || n[0] < lo - 1 || n[0] > hi + 1) continue;
                    const [x, y, w, h] = box(n);
                    if (w >= 28) ctx.fillText(noteName(n[0]), x + 3, y + h / 2 + 0.5);
                }
            }
        }
        // Fade: kısılan köşeler zemin rengiyle kesilir. Kısım: ayarın uygulandığı yer altta çizgiyle gösterilir.
        const detail = (n, w) => rh >= DETAIL_ROW_PX && w >= DETAIL_NOTE_PX;
        for (const tr of data.tracks) {
            if (!tr.visible) continue;
            for (const n of tr.notes) {
                if (!n[4] || n[2] < left || n[1] > right || n[0] < lo - 1 || n[0] > hi + 1) continue;
                const { fadeIn = 0, fadeOut = 0, panAt, vibAt, tuneAt } = n[4];
                const x = xOf(n[1]), w = (n[2] - n[1]) * pps - 1, y = yOf(n[0]) + pad, h = Math.max(1, rh - pad * 2);
                const k = 1 / Math.max(1, fadeIn + fadeOut);
                ctx.save();
                ctx.beginPath();
                ctx.rect(KEYS_W, y, width() - KEYS_W, h);
                ctx.clip();
                ctx.fillStyle = colors.bg;
                for (const [edge, len] of [[x, fadeIn * k * w], [x + w, -fadeOut * k * w]]) {
                    if (!len) continue;
                    ctx.beginPath();
                    ctx.moveTo(edge, y); ctx.lineTo(edge + len, y); ctx.lineTo(edge, y + h);
                    ctx.fill();
                }
                ctx.fillStyle = colors.text1;
                const near = detail(n, w);
                if (near) for (const at of [panAt, tuneAt]) if (at && h > 4) ctx.fillRect(x + at[0] * w, y + h - 2, (at[1] - at[0]) * w, 2);
                ctx.restore();
                drawShape(n, x, w, y + h / 2, Math.max(h / 2, 8), near);
            }
        }
        // Ayarlı notalar: sağ uçta L/R pan, ↑↓ akort. Yazı sığmazsa sol üst köşede küçük çizgi.
        for (const tr of data.tracks) {
            if (!tr.visible) continue;
            for (const n of tr.notes) {
                if (!n[4] || n[2] < left || n[1] > right || n[0] < lo - 1 || n[0] > hi + 1) continue;
                const { pan, tune } = n[4];
                const tag = (pan ? (pan < 0 ? "L" : "R") : "") + (tune ? (tune > 0 ? "↑" : "↓") : "");
                if (!tag) continue;   // yalnızca hız (rate) değiştiyse duyulan bir fark yok
                const [x, y, w, h] = box(n);
                if (!detail(n, w)) continue;
                const tw = ctx.measureText(tag).width;
                // Nota adı yazılıysa onun üstüne binmesin.
                if (h >= 9 && w >= tw + (rh >= 13 && !tr.drum && w >= 28 ? 30 : 6)) {
                    ctx.fillStyle = colors.bg;
                    ctx.fillText(tag, x + w - tw - 3, y + h / 2 + 0.5);
                } else if (w > 3 && h > 3) {
                    ctx.fillStyle = colors.text1;
                    ctx.fillRect(x + 1, y + 1, Math.min(5, w - 2), 2);
                }
            }
        }
        if (selection.size) {
            ctx.strokeStyle = colors.text1;
            ctx.lineWidth = 1.5;
            for (const n of selection.keys()) {
                if (n[2] < left || n[1] > right || n[0] < lo - 1 || n[0] > hi + 1) continue;
                const [x, y, w, h] = box(n);
                if (w > 0) ctx.strokeRect(x + 0.75, y + 0.75, Math.max(1, w - 1.5), Math.max(1, h - 1.5));
            }
        }
        if (hover && !selection.has(hover.note) && hover.note[0] >= lo - 1 && hover.note[0] <= hi + 1) {
            ctx.strokeStyle = colors.text1;
            ctx.globalAlpha = 0.6;
            ctx.lineWidth = 1;
            const [x, y, w, h] = box(hover.note);
            if (w > 0) ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
            ctx.globalAlpha = 1;
        }

        // Dikey konum göstergesi: tüm MIDI aralığında görünen bölüm.
        if (hi - lo < PITCH_MAX - PITCH_MIN) {
            const top = RULER_H, track = notesBottom() - RULER_H, total = PITCH_MAX - PITCH_MIN + 1;
            const th = Math.max(16, track * (hi - lo + 1) / total);
            const ty = top + (track - th) * (PITCH_MAX - hi) / Math.max(1, total - (hi - lo + 1));
            ctx.globalAlpha = 0.35;
            ctx.fillStyle = colors.text1;
            ctx.fillRect(W - 5, ty, 3, th);
            ctx.globalAlpha = 1;
        }
        if (velLane) drawVelocityLane(W, H, left, right);

        // Cetvel ve klavye şeridi (notaların üstünde kalır)
        ctx.fillStyle = colors.keyB;
        ctx.fillRect(0, 0, W, RULER_H);
        ctx.fillStyle = colors.line;
        ctx.fillRect(0, RULER_H - 1, W, 1);
        ctx.fillRect(0, LOOP_H, W, 1);
        ctx.fillStyle = colors.text;
        ctx.fillText("Loop", 6, LOOP_H / 2 + 0.5);
        if (loop) {
            const a = xOf(loop.start), b = xOf(loop.end);
            const x0 = Math.max(KEYS_W, a), x1 = Math.min(W, b);
            if (x1 > x0) {
                ctx.fillStyle = loop.on ? colors.accent : colors.text;
                ctx.globalAlpha = loop.on ? 0.7 : 0.35;
                ctx.fillRect(x0, 1, x1 - x0, LOOP_H - 2);
                ctx.globalAlpha = 1;
                // Uçlardaki tutamaçlar
                if (a >= KEYS_W) ctx.fillRect(a, 0, 3, LOOP_H);
                if (b <= W && b - 3 >= KEYS_W) ctx.fillRect(b - 3, 0, 3, LOOP_H);
            }
        }
        rulerLabels(left, right);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, RULER_H, KEYS_W, notesBottom() - RULER_H);
        ctx.clip();
        for (let p = Math.max(PITCH_MIN, lo - 1); p <= Math.min(PITCH_MAX, hi + 1); p++) {
            const y = yOf(p);
            ctx.fillStyle = BLACK.has(p % 12) ? colors.keyB : colors.keyW;
            ctx.fillRect(0, y, KEYS_W - 1, rh - (rh > 4 ? 1 : 0));
            if ((p % 12 === 0 && rh >= 5) || (rh >= 14 && !BLACK.has(p % 12))) {
                ctx.fillStyle = p % 12 === 0 ? colors.text1 : colors.text;
                ctx.fillText(noteName(p), 4, y + rh / 2);
            }
        }
        ctx.restore();
        ctx.fillStyle = colors.line;
        ctx.fillRect(KEYS_W - 1, 0, 1, H);

        if (rect) {
            const x0 = Math.min(rect.x0, rect.x1), y0 = Math.min(rect.y0, rect.y1);
            const w = Math.abs(rect.x1 - rect.x0), h = Math.abs(rect.y1 - rect.y0);
            const c = rect.kind === "zoom" ? colors.accent : colors.text1;
            ctx.fillStyle = c;
            ctx.globalAlpha = rect.kind === "zoom" ? 0.18 : 0.08;
            ctx.fillRect(x0, y0, w, h);
            ctx.globalAlpha = 1;
            ctx.strokeStyle = c;
            ctx.lineWidth = 1;
            ctx.setLineDash(rect.kind === "zoom" && !rect.out ? [] : [4, 3]);
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
            ctx.setLineDash([]);
        }

        drawHandles();
        drawExpression();
    }

    function drawPlayhead(W, H) {
        const px = xOf(playhead);
        if (px >= KEYS_W && px <= W) {
            ctx.fillStyle = colors.accent;
            ctx.fillRect(Math.round(px), 0, 1.5, H);
            ctx.beginPath();
            ctx.moveTo(Math.round(px) - 5, 0); ctx.lineTo(Math.round(px) + 6, 0); ctx.lineTo(Math.round(px) + 0.5, 7);
            ctx.fill();
        }
    }

    /** Velocity şeridi: her notanın başında şiddeti kadar yüksek bir çubuk. */
    function drawVelocityLane(W, H, left, right) {
        const top = notesBottom();
        ctx.fillStyle = colors.keyB;
        ctx.fillRect(0, top, W, H - top);
        ctx.fillStyle = colors.line;
        ctx.fillRect(0, top, W, 1);
        ctx.globalAlpha = 0.5;
        for (const v of [32, 64, 96]) ctx.fillRect(KEYS_W, top + 4 + (1 - v / 127) * (H - top - 8), W - KEYS_W, 1);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.text;
        ctx.fillText("Vel", 6, top + 12);
        const barH = v => (v / 127) * (H - top - 8);
        for (const tr of data.tracks) {
            if (!tr.visible) continue;
            for (const n of tr.notes) {
                if (n[1] < left - 0.5 || n[1] > right) continue;
                const x = Math.round(xOf(n[1]));
                if (x < KEYS_W) continue;
                const sel = selection.has(n);
                ctx.fillStyle = sel ? colors.text1 : tr.color;
                ctx.globalAlpha = sel ? 1 : 0.75;
                const h = barH(n[3]);
                ctx.fillRect(x, H - 4 - h, 2, h);
                ctx.fillRect(x - 2, H - 4 - h, 6, 2);
            }
        }
        ctx.globalAlpha = 1;
    }

    /** Cetvel: tempo varsa ölçü numaraları (1'den), yoksa saniye. */
    function rulerLabels(left, right) {
        ctx.fillStyle = colors.text;
        const label = (sec, text) => {
            const x = Math.round(xOf(sec));
            if (x < KEYS_W) return;
            ctx.fillRect(x, RULER_H - 6, 1, 5);
            ctx.fillText(text, x + 4, (LOOP_H + RULER_H) / 2);
        };
        if (data.bpm || hooks.snap?.()) {
            const bar = beatSec() * 4;
            let step = 1;
            while (bar * step * pps < 56) step *= 2;
            const beats = beatSec() * pps >= 48;   // yakınken vuruşlar da numaralanır (3.2, 3.3 …)
            for (let k = Math.max(0, Math.floor((left - data.firstBeat) / bar)); data.firstBeat + k * bar <= right; k++) {
                if (k % step === 0) label(data.firstBeat + k * bar, String(k + 1));
                if (beats) for (let b = 1; b < 4; b++) label(data.firstBeat + k * bar + b * beatSec(), `${k + 1}.${b + 1}`);
            }
        } else {
            let step = 1;
            while (step * pps < 64) step *= 2;
            for (let s = Math.floor(left / step) * step; s <= right; s += step) label(s, `${s}s`);
        }
    }

    /* ---------- Düzenleme ---------- */

    const snapSec = (sec, grid = hooks.snap?.() || 0) =>
        grid ? data.firstBeat + Math.round((sec - data.firstBeat) / grid) * grid : sec;
    const trackOf = key => data.tracks.find(tr => tr.key === key);
    /** Yeni notanın gideceği kanal: etkin kanal, gizliyse ilk açık kanal. */
    const drawTarget = () => (trackOf(activeKey)?.visible ? trackOf(activeKey) : data.tracks.find(x => x.visible));
    const sortNotes = tr => tr.notes.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const snapshot = keys => new Map([...keys].map(k => [k, trackOf(k).notes.map(n => n.slice())]));

    /** Düzenlenecek notalar: seçim varsa seçim, yoksa görünen izlerin tümü. */
    function targets() {
        if (selection.size) return [...selection].map(([note, tr]) => ({ note, tr }));
        return data.tracks.filter(tr => tr.visible).flatMap(tr => tr.notes.map(note => ({ note, tr })));
    }

    function commit(before, label) {
        for (const key of before.keys()) sortNotes(trackOf(key));
        extendRange();
        updateExtent();
        syncScroller();
        request();
        hooks.onEdit?.({ before, label });
    }

    function selectionChanged() {
        hooks.onSelection?.(selection.size);
        request();
    }

    function transpose(semi) {
        const list = targets();
        if (!list.length || !semi) return;
        let min = 127, max = 0;
        for (const { note } of list) { min = Math.min(min, note[0]); max = Math.max(max, note[0]); }
        semi = clamp(semi, -min, 127 - max);
        if (!semi) return;
        const before = snapshot(new Set(list.map(x => x.tr.key)));
        for (const { note } of list) note[0] += semi;
        commit(before, "transpose");
    }

    /** Ses şiddeti (1–127): fn(eski) → yeni. Seçim varsa seçili notalar, yoksa görünen izler. */
    function changeVelocity(fn) {
        const list = targets();
        if (!list.length) return;
        const next = list.map(({ note }) => clamp(Math.round(fn(note[3])), 1, 127));
        if (list.every(({ note }, i) => note[3] === next[i])) return;
        const before = snapshot(new Set(list.map(x => x.tr.key)));
        list.forEach(({ note }, i) => { note[3] = next[i]; });
        commit(before, "velocity");
    }
    const setVelocity = v => changeVelocity(() => v);
    const adjustVelocity = d => changeVelocity(v => v + d);
    /** Düzenlenecek notaların ortalama şiddeti (nota yoksa null). */
    function averageVelocity() {
        const list = targets();
        return list.length ? Math.round(list.reduce((s, { note }) => s + note[3], 0) / list.length) : null;
    }

    /**
     * midiOps işlemini düzenlenecek notalara (seçim, yoksa görünen izler) iz iz uygular.
     * fn(notalar, izinTümNotaları, iz) → { remove?, add? }; eklenenler seçilir. Hiçbir şey değişmediyse geçmişe yazılmaz.
     */
    /** İşlemlerin uygulanacağı davul dışı notalar (seçim, yoksa görünen izler). */
    const pitchedTargets = () => targets().filter(x => !x.tr.drum).map(x => x.note);

    function transform(label, fn) {
        const byTrack = new Map();
        for (const { note, tr } of targets()) {
            if (!byTrack.has(tr)) byTrack.set(tr, []);
            byTrack.get(tr).push(note);
        }
        if (!byTrack.size) return false;
        const before = snapshot([...byTrack.keys()].map(tr => tr.key));
        let removed = 0;
        for (const [tr, notes] of byTrack) {
            const result = fn(notes, tr.notes, tr);
            const gone = new Set(result?.remove);
            for (const n of result?.add ?? []) { tr.notes.push(n); selection.set(n, tr); removed++; }
            if (!gone.size) continue;
            removed += gone.size;
            const keep = tr.notes.filter(n => !gone.has(n));
            tr.notes.length = 0;
            tr.notes.push(...keep);
            for (const n of gone) selection.delete(n);
        }
        if (!removed && [...before].every(([k, notes]) => JSON.stringify(notes) === JSON.stringify(trackOf(k).notes))) return false;
        hover = null;
        commit(before, label);
        selectionChanged();
        return true;
    }

    /** Davul izinde perde bir çalgıdır; gam uygulanmaz. */
    const scalePitch = (pitch, tr) => {
        const scale = hooks.scale?.();
        return scale && !tr.drum ? ops.toScale(pitch, scale) : pitch;
    };
    const audition = (tr, note) => hooks.onAudition?.(tr.key, note[0], note[3], note[4]);

    function removeSelected() {
        if (!selection.size) return;
        const before = snapshot(new Set([...selection.values()].map(tr => tr.key)));
        for (const tr of new Set(selection.values())) {
            const keep = tr.notes.filter(n => !selection.has(n));
            tr.notes.length = 0;
            tr.notes.push(...keep);
        }
        selection.clear();
        hover = null;
        commit(before, "delete");
        selectionChanged();
    }

    function nudge(dt) {
        if (!selection.size) return;
        let min = Infinity, max = -Infinity;
        for (const n of selection.keys()) { min = Math.min(min, n[1]); max = Math.max(max, n[2]); }
        dt = clamp(dt, -min, data.duration - max);
        if (!dt) return;
        const before = snapshot(new Set([...selection.values()].map(tr => tr.key)));
        for (const n of selection.keys()) { n[1] = +(n[1] + dt).toFixed(4); n[2] = +(n[2] + dt).toFixed(4); }
        commit(before, "move");
    }

    /** Oynatma çizgisini ızgara adımıyla (Shift: vuruş) bir sonraki/önceki çizgiye taşır; görünümde tutar. */
    function stepPlayhead(dir, step) {
        const fb = data.firstBeat || 0, k = (playhead - fb) / step;
        const next = fb + (dir > 0 ? Math.floor(k + 1e-6) + 1 : Math.ceil(k - 1e-6) - 1) * step;
        const to = clamp(+next.toFixed(4), 0, data.duration);
        hooks.onSeek?.(to);
        if (to < scroll || to > scroll + visibleSec()) {
            scroll = clamp(to - visibleSec() * (dir > 0 ? 0.1 : 0.9), 0, maxScroll());
            changed();
        }
    }

    function addNote(sec, pitch) {
        const tr = drawTarget();
        if (!tr) return;
        const len = hooks.snap?.() || beatSec() / 2;
        const s = clamp(hooks.snap?.() ? snapSec(sec) : sec, 0, Math.max(0, data.duration - len));
        const note = [scalePitch(clamp(pitch, 0, 127), tr), +s.toFixed(4), +Math.min(data.duration, s + len).toFixed(4), 96];
        audition(tr, note);
        const before = snapshot([tr.key]);
        tr.notes.push(note);
        selection.clear();
        selection.set(note, tr);
        commit(before, "add");
        selectionChanged();
    }

    /** Seçili notaları panoya kopyalar (başlangıçları ilk notaya göre). */
    function copySelection() {
        if (!selection.size) return false;
        const list = [...selection].sort((a, b) => a[0][1] - b[0][1]);
        const t0 = list[0][0][1];
        clipboard = list.map(([n, tr]) => ({ key: tr.key, note: n[4] ? [n[0], n[1] - t0, n[2] - t0, n[3], n[4]] : [n[0], n[1] - t0, n[2] - t0, n[3]] }));
        return true;
    }

    /** Panodaki notaları verilen saniyeye yapıştırır ve yeni notaları seçer. */
    function pasteAt(sec, label = "paste") {
        if (!clipboard?.length) return false;
        const at = Math.max(0, hooks.snap?.() ? snapSec(sec) : sec);
        const keys = new Set(clipboard.map(c => (trackOf(c.key)?.visible ? c.key : null)).filter(Boolean));
        const fallback = data.tracks.find(x => x.visible);
        if (!keys.size && !fallback) return false;
        const target = c => (trackOf(c.key)?.visible ? trackOf(c.key) : fallback);
        const before = snapshot(new Set(clipboard.map(c => target(c).key)));
        selection.clear();
        for (const c of clipboard) {
            const s = at + c.note[1];
            if (s >= data.duration) continue;
            const note = [c.note[0], +s.toFixed(4), +Math.min(data.duration, at + c.note[2]).toFixed(4), c.note[3]];
            if (c.note[4]) note.push(c.note[4]);
            if (note[2] - note[1] < 0.01) continue;
            const tr = target(c);
            tr.notes.push(note);
            selection.set(note, tr);
        }
        commit(before, label);
        selectionChanged();
        return true;
    }

    /** Seçimi, bittiği yerin hemen ardına (ızgaraya) çoğaltır. */
    function duplicate() {
        if (!selection.size) return;
        let min = Infinity, max = -Infinity;
        for (const n of selection.keys()) { min = Math.min(min, n[1]); max = Math.max(max, n[2]); }
        const grid = hooks.snap?.() || 0;
        const len = grid ? Math.max(grid, Math.ceil((max - min) / grid - 1e-6) * grid) : max - min;
        const saved = clipboard;
        copySelection();
        pasteAt(min + len, "duplicate");
        clipboard = saved;
    }

    function cut() {
        if (!copySelection()) return;
        removeSelected();
    }

    /** Legato: her nota, aynı izdeki bir sonraki notanın başına kadar uzar (en fazla 4 vuruş). */
    function legato() {
        const list = targets();
        if (!list.length) return;
        const before = snapshot(new Set(list.map(x => x.tr.key)));
        const maxLen = beatSec() * 4;
        let changed = false;
        for (const { note, tr } of list) {
            const next = tr.notes.find(n => n !== note && n[1] > note[1] + 0.01);
            const end = next ? Math.min(next[1], note[1] + maxLen) : note[2];
            if (end > note[2] + 1e-4) { note[2] = +end.toFixed(4); changed = true; }
        }
        if (changed) commit(before, "legato");
    }

    /** Bilgi satırı için seçimin özeti: ilk notanın değerleri ve seçilen nota sayısı. */
    function selectionInfo() {
        if (!selection.size) return null;
        const first = [...selection.keys()].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
        return { count: selection.size, pitch: first[0], start: first[1], length: first[2] - first[1], velocity: first[3], fx: { ...(first[4] || {}) }, track: selection.get(first).key };
    }

    /** Seçili notalar iz iz, başlangıca göre sıralı (önizlemede dinlemek için). */
    function selectionNotes() {
        const byTrack = new Map();
        for (const [note, tr] of selection) {
            if (!byTrack.has(tr.key)) byTrack.set(tr.key, []);
            byTrack.get(tr.key).push(note);
        }
        return [...byTrack].map(([key, notes]) => ({ key, notes: notes.sort((a, b) => a[1] - b[1]) }));
    }

    /*
     * Nota ayarları (sağ tık paneli): şiddet ve n[4] = { pan -1..1, vib 0..1, rate Hz, tune cent,
     * fadeIn, fadeOut 0..1, panAt/vibAt/tuneAt [başı, sonu] nota uzunluğunun oranı }.
     * Kaydırıcı oynarken canlı uygulanır; panel kapanınca tek geri alma adımı olarak kaydedilir.
     * n[4] nesnesi yerinde değiştirilmez, yenisiyle değiştirilir (geri alma anlık görüntüleri paylaşır).
     */
    const FX_DEFAULTS = { pan: 0, vib: 0, rate: 5.5, tune: 0, fadeIn: 0, fadeOut: 0 };
    let fxEdit = null;
    function applyNoteFx(patch) {
        if (!selection.size) return;
        fxEdit ||= { before: snapshot(new Set([...selection.values()].map(tr => tr.key))), changed: false };
        for (const n of selection.keys()) {
            if (Number.isFinite(patch.velocity)) n[3] = clamp(Math.round(patch.velocity), 1, 127);
            const fx = { ...(n[4] || {}) };
            for (const k of Object.keys(FX_DEFAULTS)) {
                if (!(k in patch)) continue;
                const v = Number(patch[k]);
                if (!Number.isFinite(v) || v === FX_DEFAULTS[k]) delete fx[k];
                else fx[k] = v;
            }
            for (const k of ["panAt", "vibAt", "tuneAt"]) {
                if (!(k in patch)) continue;
                const [a, b] = patch[k];
                if (a <= 0 && b >= 1) delete fx[k];
                else fx[k] = [a, b];
            }
            for (const k of ["pan", "vib", "tune"]) if (!fx[k]) delete fx[`${k}At`];
            if (Object.keys(fx).length) n[4] = fx;
            else n.length = 4;
        }
        fxEdit.changed = true;
        request();
    }
    function endNoteFx() {
        const e = fxEdit;
        fxEdit = null;
        if (e?.changed) { commit(e.before, "noteFx"); selectionChanged(); }
    }

    /*
     * Nota üstü düzenleme (çift tık): notanın hemen altında fade, pan, vibrato ve akort şeritleri.
     * Fade tutamaçları yana; efekt şeridinde uçlar kısmı boyutlandırır, yatay sürükleme kısmı çizer/taşır,
     * dikey sürükleme değeri, tekerlek vibrato hızını değiştirir; çift tık o ayarı sıfırlar.
     */
    const LANE_H = 22;
    const GRAB = 7;
    const EFFECTS = { pan: { unit: 0.01, min: -1, start: -0.5, max: 1, ui: 100 }, vib: { unit: 0.01, min: 0, start: 0.5, max: 1, ui: 100 }, tune: { unit: 1, min: -100, start: 25, max: 100, ui: 1 } };

    /* Vibrato dalgası ve fade eğrisi: notanın üzerinde, satır inceyse satırdan taşarak çizilir. */
    const WAVE = 28;        // derinlik %100 iken dalga yüksekliği (piksel)
    const HANDLE_Y = 13;    // tutamaçların nota ortasına uzaklığı

    function drawShape(n, x, w, mid, half, near = true) {
        const { fadeIn = 0, fadeOut = 0, vib, rate = FX_DEFAULTS.rate, vibAt = [0, 1] } = n[4];
        ctx.save();
        ctx.beginPath();
        ctx.rect(KEYS_W, RULER_H, width() - KEYS_W, notesBottom() - RULER_H);
        ctx.clip();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colors.text1;
        if (fadeIn || fadeOut) {
            const k = 1 / Math.max(1, fadeIn + fadeOut);
            ctx.beginPath();
            ctx.moveTo(x, mid + half);
            ctx.lineTo(x + fadeIn * k * w, mid - half);
            ctx.lineTo(x + w - fadeOut * k * w, mid - half);
            ctx.lineTo(x + w, mid + half);
            ctx.stroke();
        }
        if (vib && near) {
            const from = x + vibAt[0] * w, to = x + vibAt[1] * w, period = pps / rate;
            const attack = Math.min(0.12 * pps, (to - from) / 2) || 1;
            const step = clamp(period / 10, 0.5, 2);
            ctx.beginPath();
            for (let px = Math.max(from, KEYS_W); px <= Math.min(to, width()); px += step) {
                const amp = vib * WAVE * Math.min(1, (px - from) / attack);
                const py = mid - amp * Math.sin((px - from) / period * 2 * Math.PI);
                ctx.lineTo(px, py);
            }
            ctx.stroke();
        }
        ctx.restore();
    }

    /** Tutamaçlar yalnızca tek nota seçiliyken: üstte fade ve vibrato şiddeti, altta vibrato kısmı. */
    function handleLayout() {
        if (selection.size !== 1 || tool !== "select") return null;
        const [n, tr] = selection.entries().next().value;
        if (!tr.visible || n[0] < lo || n[0] > hi) return null;
        const x = xOf(n[1]), w = (n[2] - n[1]) * pps, mid = yOf(n[0]) + rowH() / 2;
        if (w < 24) return null;
        const fx = n[4] || {};
        const list = [
            { key: "fade", part: "in", hx: x + (fx.fadeIn || 0) * w, hy: mid - HANDLE_Y },
            { key: "fade", part: "out", hx: x + w - (fx.fadeOut || 0) * w, hy: mid - HANDLE_Y }
        ];
        let bar = null;
        if (fx.vib && !tr.drum && rowH() >= DETAIL_ROW_PX && w >= DETAIL_NOTE_PX) {
            const [a, b] = fx.vibAt || [0, 1];
            bar = { a: x + a * w, b: x + b * w, y: mid + HANDLE_Y, full: a <= 0 && b >= 1 };
            list.push({ key: "vib", part: "from", hx: bar.a, hy: bar.y }, { key: "vib", part: "to", hx: bar.b, hy: bar.y },
                { key: "vib", part: "depth", hx: (bar.a + bar.b) / 2, hy: mid - Math.max(HANDLE_Y + 10, fx.vib * WAVE + 9) });
        }
        return { note: n, x, w, mid, list, bar };
    }

    function handleHit(px, py) {
        const l = handleLayout();
        if (!l || px < KEYS_W || py < RULER_H || inVelLane(py)) return null;
        const found = l.list.find(h => Math.abs(px - h.hx) <= GRAB - 1 && Math.abs(py - h.hy) <= GRAB - 1);
        if (found) return { ...found, note: l.note, l };
        const bar = l.bar;
        if (bar && Math.abs(py - bar.y) <= 4 && px > bar.a && px < bar.b) return { key: "vib", part: bar.full ? "empty" : "body", note: l.note, l };
        return null;
    }

    function drawHandles() {
        const l = handleLayout();
        if (!l) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(KEYS_W, RULER_H, width() - KEYS_W, notesBottom() - RULER_H);
        ctx.clip();
        ctx.fillStyle = colors.accent;
        if (l.bar) ctx.fillRect(l.bar.a, l.bar.y - 1, l.bar.b - l.bar.a, 2);
        ctx.strokeStyle = colors.bg;
        ctx.lineWidth = 1.5;
        for (const h of l.list) {
            ctx.fillStyle = h.key === "vib" ? colors.accent : colors.text1;
            ctx.beginPath();
            if (h.key === "vib") ctx.arc(h.hx, h.hy, 4.5, 0, Math.PI * 2);
            else ctx.rect(h.hx - 4, h.hy - 4, 8, 8);
            ctx.fill();
            ctx.stroke();
        }
        ctx.restore();
    }

    function exprLayout() {
        if (!expr) return null;
        const tr = selection.get(expr);
        if (!tr) { expr = null; return null; }
        const keys = tr.drum ? ["fade", "pan"] : ["fade", "pan", "vib", "tune"];   // davulda vibrato/akort çalınmaz
        const h = keys.length * LANE_H, noteTop = yOf(expr[0]);
        // Dalga ve tutamaçlar açıkta kalsın diye şeritler notadan biraz uzakta durur.
        const mid = noteTop + rowH() / 2, gap = Math.max(HANDLE_Y + 7, (expr[4]?.vib || 0) * WAVE + 6);
        const top = mid + gap + h <= notesBottom() ? mid + gap : Math.max(RULER_H, mid - gap - h);
        return { keys, top, h, x: xOf(expr[1]), w: Math.max(1, (expr[2] - expr[1]) * pps) };
    }
    const partOf = key => expr[4]?.[`${key}At`] || [0, 1];

    function exprHit(px, py) {
        const l = exprLayout();
        if (!l || px < Math.max(KEYS_W, l.x - GRAB) || px > l.x + l.w + GRAB || py < l.top || py >= l.top + l.h) return null;
        const key = l.keys[Math.floor((py - l.top) / LANE_H)];
        const near = f => Math.abs(px - (l.x + f * l.w));
        if (key === "fade") {
            const a = near(expr[4]?.fadeIn || 0), b = near(1 - (expr[4]?.fadeOut || 0));
            // Üst üste gelirlerse imlecin tarafındaki tutamaç.
            return { key, part: a < b || (a === b && px < l.x + l.w / 2) ? "in" : "out", l };
        }
        const [a, b] = partOf(key);
        const on = Boolean(expr[4]?.[key]);
        const part = on && near(a) <= GRAB ? "from" : on && near(b) <= GRAB ? "to"
            : on && (a > 0 || b < 1) && px > l.x + a * l.w && px < l.x + b * l.w ? "body" : "empty";
        return { key, part, l };
    }

    function drawExpression() {
        const l = exprLayout();
        if (!l) return;
        const fx = expr[4] || {};
        ctx.save();
        ctx.beginPath();
        ctx.rect(KEYS_W, RULER_H, width() - KEYS_W, notesBottom() - RULER_H);
        ctx.clip();
        ctx.fillStyle = colors.black;
        ctx.fillRect(l.x, l.top, l.w, l.h);
        ctx.strokeStyle = colors.strong;
        ctx.lineWidth = 1;
        l.keys.forEach((key, i) => {
            const y = l.top + i * LANE_H, mid = y + LANE_H / 2 + 0.5;
            ctx.strokeRect(l.x + 0.5, y + 0.5, l.w - 1, LANE_H - 1);
            let text;
            if (key === "fade") {
                const a = l.x + (fx.fadeIn || 0) * l.w, b = l.x + (1 - (fx.fadeOut || 0)) * l.w;
                ctx.fillStyle = colors.accent;
                ctx.globalAlpha = 0.35;
                ctx.beginPath();
                ctx.moveTo(l.x, y + LANE_H - 2); ctx.lineTo(a, y + 2); ctx.lineTo(b, y + 2); ctx.lineTo(l.x + l.w, y + LANE_H - 2);
                ctx.fill();
                ctx.globalAlpha = 1;
                ctx.fillStyle = colors.text1;
                for (const hx of [a, b]) ctx.fillRect(clamp(hx - 3, l.x, l.x + l.w - 6), y + 1, 6, 8);
                text = `${hooks.fxLabel?.("fadeIn", Math.round((fx.fadeIn || 0) * 100))} · ${hooks.fxLabel?.("fadeOut", Math.round((fx.fadeOut || 0) * 100))}`;
            } else {
                const [a, b] = partOf(key), v = fx[key] || 0;
                text = hooks.fxLabel?.(key, Math.round(v * EFFECTS[key].ui));
                if (v) {
                    ctx.fillStyle = colors.accent;
                    ctx.globalAlpha = 0.45;
                    ctx.fillRect(l.x + a * l.w, y + 2, (b - a) * l.w, LANE_H - 4);
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = colors.text1;
                    ctx.fillRect(l.x + a * l.w, y + 2, 3, LANE_H - 4);
                    ctx.fillRect(l.x + b * l.w - 3, y + 2, 3, LANE_H - 4);
                    if (a > 0 || b < 1) text += ` · ${Math.round(a * 100)}–${Math.round(b * 100)}%`;
                    if (key === "vib") text += ` · ${hooks.fxLabel?.("rate", fx.rate ?? FX_DEFAULTS.rate)}`;
                }
            }
            ctx.fillStyle = colors.text1;
            ctx.fillText(text || "", Math.max(KEYS_W, l.x) + 10, mid);
        });
        ctx.restore();
    }

    function openExpression(note = selection.keys().next().value) {
        const tr = selection.get(note);
        if (!tr) return;
        expr = note;
        // Kısa notada şeritler tutulamaz: yakınlaştır ve notayı görünüme al.
        const w = (note[2] - note[1]) * pps;
        if (w < 260) zoom(360 / w, note[1]);
        if (xOf(note[1]) < KEYS_W || xOf(note[2]) > width()) scrollBy(note[1] - scroll - visibleSec() * 0.1);
        request();
    }

    function startExprDrag(e, hit, x0, y0) {
        const { key, part, l } = hit;
        const note = hit.note || expr, spec = EFFECTS[key];
        const value0 = note[4]?.[key] || 0, [a0, b0] = note[4]?.[`${key}At`] || [0, 1];
        const saved = [...selection.keys()].map(n => [n, n[4]]);
        const at = px => clamp((px - l.x) / l.w, 0, 1);
        const f0 = at(x0);
        // Dalga üzerindeki tutamaçlarda eksen bellidir; derinlik tutamacı imleci birebir izler.
        const onNote = Boolean(hit.note);
        let axis = part === "depth" ? "y" : onNote || (part !== "body" && part !== "empty") ? "x" : null;
        const unit = part === "depth" ? 1 / WAVE : spec?.unit;
        let moved = false;
        drag(e, {
            move: ev => {
                const [px, py] = local(ev);
                if (!moved && Math.hypot(px - x0, py - y0) < DRAG_MIN) return;
                moved = true;
                axis ||= Math.abs(px - x0) >= Math.abs(py - y0) ? "x" : "y";
                const f = at(px);
                if (key === "fade") {
                    const fx = note[4] || {};
                    applyNoteFx(part === "in" ? { fadeIn: +Math.min(f, 1 - (fx.fadeOut || 0)).toFixed(3) }
                        : { fadeOut: +Math.min(1 - f, 1 - (fx.fadeIn || 0)).toFixed(3) });
                    return;
                }
                let value = value0 || spec.start, a = a0, b = b0;
                if (axis === "y") value = +clamp(value0 + Math.round(y0 - py) * unit, spec.min, spec.max).toFixed(2);
                else if (part === "from") a = Math.min(f, b0 - 0.01);
                else if (part === "to") b = Math.max(f, a0 + 0.01);
                else if (part === "body") { a = clamp(a0 + f - f0, 0, 1 - (b0 - a0)); b = a + b0 - a0; }
                else { a = Math.min(f0, f, 0.99); b = Math.max(f0, f, a + 0.01); }
                applyNoteFx({ [key]: value, [`${key}At`]: [+a.toFixed(3), +b.toFixed(3)] });
            },
            cancel: () => {
                for (const [n, fx] of saved) if (fx) n[4] = fx; else n.length = 4;
                fxEdit = null;
            },
            up: endNoteFx
        });
    }

    function resetLane(key) {
        applyNoteFx(key === "fade" ? { fadeIn: 0, fadeOut: 0 } : { [key]: 0, [`${key}At`]: [0, 1] });
        endNoteFx();
    }

    /**
     * Bilgi satırından düzenleme. Birden çok nota seçiliyse başlangıç ve perde ilk notaya göre kaydırılır,
     * uzunluk ve şiddet hepsine aynen uygulanır.
     */
    function editSelection(patch) {
        const info = selectionInfo();
        if (!info) return;
        const notes = [...selection.keys()];
        const before = snapshot(new Set([...selection.values()].map(tr => tr.key)));
        let dp = 0, dt = 0;
        if (Number.isFinite(patch.pitch)) {
            let min = 127, max = 0;
            for (const n of notes) { min = Math.min(min, n[0]); max = Math.max(max, n[0]); }
            dp = clamp(Math.round(patch.pitch) - info.pitch, -min, 127 - max);
        }
        if (Number.isFinite(patch.start)) {
            let min = Infinity, max = -Infinity;
            for (const n of notes) { min = Math.min(min, n[1]); max = Math.max(max, n[2]); }
            dt = clamp(patch.start - info.start, -min, data.duration - max);
        }
        for (const n of notes) {
            n[0] += dp;
            n[1] = +(n[1] + dt).toFixed(4);
            n[2] = +(n[2] + dt).toFixed(4);
            if (Number.isFinite(patch.length) && patch.length > 0) n[2] = +clamp(n[1] + patch.length, n[1] + 0.01, data.duration).toFixed(4);
            if (Number.isFinite(patch.velocity)) n[3] = clamp(Math.round(patch.velocity), 1, 127);
        }
        commit(before, "info");
        selectionChanged();
    }

    function selectAll() {
        selection.clear();
        for (const tr of data.tracks) if (tr.visible) for (const n of tr.notes) selection.set(n, tr);
        selectionChanged();
    }

    /** Yalnızca verilen izin tüm notalarını seçer. */
    function selectTrack(key) {
        const keys = [].concat(key);   // tek kanal ya da bir grubun kanalları
        selection.clear();
        for (const tr of data.tracks) if (keys.includes(tr.key) && tr.visible) for (const n of tr.notes) selection.set(n, tr);
        selectionChanged();
    }

    function clearSelection() {
        if (!selection.size) return;
        selection.clear();
        selectionChanged();
    }

    /* ---------- Fare ---------- */

    const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const pitchAt = y => clamp(hi - Math.floor((clamp(y, RULER_H, notesBottom() - 1) - RULER_H - yOff) / rowH()), PITCH_MIN, PITCH_MAX);
    const inVelLane = y => velLane && y >= notesBottom();
    const velAt = y => clamp(Math.round((1 - (y - notesBottom() - 4) / (laneH() - 8)) * 127), 1, 127);
    const secAt = x => clamp(scroll + (x - KEYS_W) / pps, 0, data.duration);

    function hitTest(x, y) {
        if (x < KEYS_W || y < RULER_H || inVelLane(y)) return null;
        const pitch = pitchAt(y);
        for (let i = data.tracks.length - 1; i >= 0; i--) {
            const tr = data.tracks[i];
            if (!tr.visible) continue;
            for (const n of tr.notes) {
                if (n[0] !== pitch) continue;
                const x1 = xOf(n[1]), x2 = xOf(n[2]);
                if (x < x1 - 3 || x > x2 + 3) continue;
                // Uzun notada iki kenar da tutamaç: "start" sol, "end" sağ.
                const edge = (x2 - x1) > EDGE * 1.5 ? (x2 - x <= EDGE ? "end" : x - x1 <= EDGE ? "start" : null) : null;
                return { note: n, track: tr, edge };
            }
        }
        return null;
    }

    function setCursor(hit) {
        let c = "";
        if (tool === "zoom") c = "zoom-in";
        else if (tool === "split" || tool === "glue") c = hit ? "pointer" : "default";
        else if (tool === "erase") c = hit ? "not-allowed" : "default";
        else if (tool === "draw" && !hit) c = "copy";
        else if (hit) c = hit.edge ? "ew-resize" : "grab";
        else c = "crosshair";
        if (canvas.style.cursor !== c) canvas.style.cursor = c;
    }

    /** Sürükleme oturumu: pointer yakalanır, Esc iptal eder. */
    function drag(e, { move, up, cancel }) {
        try { canvas.setPointerCapture(e.pointerId); } catch { /* sentetik olay */ }
        const end = () => {
            canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null;
            canvas.removeEventListener("keydown", esc, true);
        };
        const esc = ev => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(); cancel?.(); request(); } };
        canvas.addEventListener("keydown", esc, true);
        canvas.onpointermove = move;
        canvas.onpointerup = ev => { end(); up?.(ev); };
        canvas.onpointercancel = () => { end(); cancel?.(); request(); };
    }

    function startPan(e) {
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, scroll0 = scroll, lo0 = lo, span = hi - lo, rh0 = rowH();
        canvas.style.cursor = "grabbing";
        drag(e, {
            move: ev => {
                scroll = clamp(scroll0 - (ev.clientX - sx) / pps, 0, maxScroll());
                // Dikeyde piksel piksel: tam satırlar perde aralığını, kalan kesir yOff'u kaydırır.
                const dy = ev.clientY - sy, whole = Math.trunc(dy / rh0), want = lo0 + whole;
                setPitch(want, span);
                if (lo === want) yOff = dy - whole * rh0;
                changed();
            },
            up: () => setCursor(null)
        });
    }

    function startRect(e, kind, x0, y0, rightBtn = false) {
        const additive = e.shiftKey || e.ctrlKey;
        drag(e, {
            move: ev => {
                const [x, y] = local(ev);
                if (!rect && Math.hypot(x - x0, y - y0) < DRAG_MIN) return;
                rect = { kind, out: kind === "zoom" && ev.shiftKey, x0, y0, x1: clamp(x, KEYS_W, width()), y1: clamp(y, RULER_H, notesBottom()) };
                request();
            },
            cancel: () => { rect = null; },
            up: ev => {
                const r = rect;
                rect = null;
                if (!r) {
                    if (rightBtn) { request(); openContextMenu(ev, x0, y0); return; }
                    if (kind === "select" && !additive) clearSelection();
                    hooks.onSeek?.(secAt(local(ev)[0]));
                    request();
                    return;
                }
                if (kind === "zoom") {
                    if (Math.abs(r.x1 - r.x0) >= DRAG_MIN && Math.abs(r.y1 - r.y0) >= DRAG_MIN) (ev.shiftKey ? zoomOutTo : zoomTo)(r.x0, r.y0, r.x1, r.y1);
                    else request();
                    return;
                }
                const t0 = secAt(Math.min(r.x0, r.x1)), t1 = secAt(Math.max(r.x0, r.x1));
                const pHi = pitchAt(Math.min(r.y0, r.y1)), pLo = pitchAt(Math.max(r.y0, r.y1));
                if (!additive) selection.clear();
                for (const tr of data.tracks) {
                    if (!tr.visible) continue;
                    for (const n of tr.notes) if (n[0] >= pLo && n[0] <= pHi && n[2] >= t0 && n[1] <= t1) selection.set(n, tr);
                }
                selectionChanged();
            }
        });
    }

    function startNoteDrag(e, hit, x0, y0) {
        if (e.shiftKey || e.ctrlKey) {
            if (selection.has(hit.note)) selection.delete(hit.note); else selection.set(hit.note, hit.track);
            selectionChanged();
            if (!selection.has(hit.note)) return;
        } else if (!selection.has(hit.note)) {
            selection.clear();
            selection.set(hit.note, hit.track);
            selectionChanged();
        }
        activeKey = hit.track.key;
        const resize = hit.edge;
        if (!resize) audition(hit.track, hit.note);
        let heard = hit.note[0];
        const orig = new Map([...selection.keys()].map(n => [n, n.slice()]));
        const before = snapshot(new Set([...selection.values()].map(tr => tr.key)));
        let minS = Infinity, maxE = -Infinity, minP = 127, maxP = 0;
        for (const n of orig.values()) { minS = Math.min(minS, n[1]); maxE = Math.max(maxE, n[2]); minP = Math.min(minP, n[0]); maxP = Math.max(maxP, n[0]); }
        const anchor = orig.get(hit.note);
        const rh0 = rowH();
        let moved = false;
        canvas.style.cursor = resize ? "ew-resize" : "grabbing";
        const restore = () => { for (const [n, o] of orig) { n[0] = o[0]; n[1] = o[1]; n[2] = o[2]; } };
        drag(e, {
            move: ev => {
                const [x, y] = local(ev);
                if (!moved && Math.hypot(x - x0, y - y0) < DRAG_MIN) return;
                moved = true;
                const raw = (x - x0) / pps;
                if (resize === "end") {
                    const end = snapSec(anchor[2] + raw);
                    const dt = end - anchor[2];
                    for (const [n, o] of orig) n[2] = +clamp(o[2] + dt, o[1] + 0.02, data.duration).toFixed(4);
                } else if (resize === "start") {
                    const start = snapSec(anchor[1] + raw);
                    const dt = start - anchor[1];
                    for (const [n, o] of orig) n[1] = +clamp(o[1] + dt, 0, o[2] - 0.02).toFixed(4);
                } else {
                    const dt = clamp(snapSec(anchor[1] + raw) - anchor[1], -minS, data.duration - maxE);
                    const dp = clamp(-Math.round((y - y0) / rh0), -minP, 127 - maxP);
                    for (const [n, o] of orig) { n[0] = o[0] + dp; n[1] = +(o[1] + dt).toFixed(4); n[2] = +(o[2] + dt).toFixed(4); }
                    if (hit.note[0] !== heard) { heard = hit.note[0]; audition(hit.track, hit.note); }
                }
                hooks.onHover?.({ note: hit.note, track: hit.track });
                request();
            },
            cancel: restore,
            up: () => {
                setCursor(hit);
                if (moved) commit(before, resize ? "resize" : "move");
            }
        });
    }

    /** Kalem: tıklanan yere nota koyar; sağa sürükledikçe uzunluk ızgaraya göre artar. */
    function startDraw(e, x0, y0) {
        const tr = drawTarget();
        if (!tr) return;
        const grid = hooks.snap?.() || 0;
        const len0 = grid || beatSec() / 2;
        const s = clamp(grid ? Math.floor((secAt(x0) - data.firstBeat) / grid) * grid + data.firstBeat : secAt(x0), 0, Math.max(0, data.duration - len0));
        const note = [scalePitch(pitchAt(y0), tr), +s.toFixed(4), +Math.min(data.duration, s + len0).toFixed(4), hooks.drawVelocity?.() ?? 100];
        audition(tr, note);
        const before = snapshot([tr.key]);
        tr.notes.push(note);
        selection.clear();
        selection.set(note, tr);
        activeKey = tr.key;
        hooks.onHover?.({ note, track: tr });
        request();
        drag(e, {
            move: ev => {
                const end = secAt(local(ev)[0]);
                const e2 = grid ? note[1] + Math.max(grid, Math.ceil((end - note[1]) / grid) * grid) : Math.max(note[1] + 0.02, end);
                note[2] = +clamp(e2, note[1] + 0.01, data.duration).toFixed(4);
                hooks.onHover?.({ note, track: tr });
                request();
            },
            cancel: () => { tr.notes.splice(tr.notes.indexOf(note), 1); selection.delete(note); },
            up: () => { commit(before, "add"); selectionChanged(); }
        });
    }

    /** Silgi: tıklanan ve sürüklerken üzerinden geçilen notaları siler (tek geri alma adımı). */
    function startErase(e, x0, y0) {
        const removed = new Map();   // nota → iz
        const before = snapshot(new Set(data.tracks.filter(tr => tr.visible).map(tr => tr.key)));
        const hitAt = (x, y) => {
            const h = hitTest(x, y);
            if (!h || removed.has(h.note)) return;
            removed.set(h.note, h.track);
            h.track.notes.splice(h.track.notes.indexOf(h.note), 1);
            selection.delete(h.note);
            if (hover?.note === h.note) hover = null;
            request();
        };
        hitAt(x0, y0);
        drag(e, {
            move: ev => hitAt(...local(ev)),
            cancel: () => { for (const [n, tr] of removed) tr.notes.push(n); for (const tr of new Set(removed.values())) sortNotes(tr); },
            up: () => {
                if (!removed.size) return;
                for (const k of [...before.keys()]) if (![...removed.values()].some(tr => tr.key === k)) before.delete(k);
                commit(before, "delete");
                selectionChanged();
            }
        });
    }

    /** Makas: tıklanan notayı ızgaradaki en yakın yerden böler. Tutkal: sonraki aynı perdeyle birleştirir. */
    function cutOrGlue(hit, x) {
        const { note, track: tr } = hit;
        const before = snapshot([tr.key]);
        selection.clear();
        if (tool === "split") {
            const raw = secAt(x), snapped = snapSec(raw);
            const second = ops.split(note, snapped > note[1] && snapped < note[2] ? snapped : raw);
            if (!second) { selectionChanged(); return; }
            tr.notes.push(second);
            selection.set(second, tr);
        } else {
            const next = ops.glue(note, tr.notes);
            if (!next) { selectionChanged(); return; }
            tr.notes.splice(tr.notes.indexOf(next), 1);
            selection.set(note, tr);
        }
        hover = null;
        commit(before, tool);
        selectionChanged();
    }

    function setLoop(next) {
        loop = next && next.end - next.start >= MIN_LOOP ? { ...next } : null;
        request();
    }

    /** Döngüyü seçimin kapladığı aralığa kurar ve açar. */
    function loopSelection() {
        if (!selection.size) return false;
        let a = Infinity, b = 0;
        for (const n of selection.keys()) { a = Math.min(a, n[1]); b = Math.max(b, n[2]); }
        setLoop({ start: a, end: Math.min(data.duration, Math.max(b, a + MIN_LOOP)), on: true });
        hooks.onLoop?.(loop);
        return true;
    }

    /** Ctrl+←/→: önceki ya da sonraki notayı seçer (Shift: seçime ekler) ve dinletir. */
    function selectAdjacent(dir, add) {
        const all = data.tracks.filter(tr => tr.visible).flatMap(tr => tr.notes.map(note => [note, tr]))
            .sort((a, b) => a[0][1] - b[0][1] || a[0][0] - b[0][0]);
        if (!all.length) return;
        const picked = all.flatMap(([n], i) => (selection.has(n) ? [i] : []));
        const from = picked.length ? (dir > 0 ? picked[picked.length - 1] : picked[0]) : (dir > 0 ? -1 : all.length);
        const [note, tr] = all[clamp(from + dir, 0, all.length - 1)];
        if (!add) selection.clear();
        selection.set(note, tr);
        activeKey = tr.key;
        if (note[1] < scroll || note[1] > scroll + visibleSec()) { scroll = clamp(note[1] - visibleSec() * 0.1, 0, maxScroll()); syncScroller(); }
        if (note[0] < lo || note[0] > hi) setPitch(note[0] - (hi - lo) / 2, hi - lo);
        audition(tr, note);
        selectionChanged();
    }

    /** Döngü şeridinde imlecin altındaki parça: "start" | "end" (uç), "body" ya da "new" (boş yer). */
    function loopPart(x) {
        if (!loop) return "new";
        const a = xOf(loop.start), b = xOf(loop.end);
        if (Math.abs(x - b) <= EDGE) return "end";
        if (Math.abs(x - a) <= EDGE) return "start";
        return x > a && x < b ? "body" : "new";
    }

    /** Döngü şeridi: boş yerde sürükle = çiz, uçtan = boyutlandır, ortadan = taşı, tıkla = aç/kapat. */
    function startLoopDrag(e, x0) {
        const prev = loop, part = loopPart(x0), anchor = secAt(x0);
        const snapped = sec => clamp(snapSec(sec), 0, data.duration);
        let moved = false;
        drag(e, {
            move: ev => {
                const [x] = local(ev);
                moved ||= Math.abs(x - x0) >= DRAG_MIN;
                if (!moved) return;
                if (part === "body") {
                    const len = prev.end - prev.start;
                    const start = clamp(snapSec(prev.start + secAt(x) - anchor), 0, Math.max(0, data.duration - len));
                    setLoop({ start, end: start + len, on: prev.on });
                } else {
                    const a = part === "start" ? prev.end : part === "end" ? prev.start : snapped(anchor);
                    const b = snapped(secAt(x));
                    setLoop({ start: Math.min(a, b), end: Math.max(a, b), on: part === "new" || prev.on });
                }
            },
            cancel: () => { loop = prev; },
            up: () => {
                if (!moved && part === "new") { hooks.onSeek?.(anchor); return; }
                if (!moved) loop = { ...prev, on: !prev.on };
                loop ||= prev;   // çok kısa aralık: eski döngü kalsın
                request();
                hooks.onLoop?.(loop);
            }
        });
    }

    /**
     * Zaman cetveli: tıklama ve yana sürükleme oynatma konumunu taşır; dikey sürükleme
     * fare altındaki an sabit kalarak yakınlaştırır (aşağı yakınlaştırır).
     */
    function startRulerDrag(e, x0, y0) {
        const pps0 = pps, anchor = secAt(x0);
        let mode = null;
        drag(e, {
            move: ev => {
                const [x, y] = local(ev);
                if (!mode) {
                    const dx = Math.abs(x - x0), dy = Math.abs(y - y0);
                    if (Math.max(dx, dy) < DRAG_MIN) return;
                    mode = dy > dx ? "zoom" : "seek";
                }
                if (mode === "zoom") {
                    pps = clamp(pps0 * Math.exp((y - y0) * 0.012), minPps(), MAX_PPS);
                    scroll = clamp(anchor - (x - KEYS_W) / pps, 0, maxScroll());
                    changed();
                } else hooks.onSeek?.(secAt(x));
            },
            up: () => { if (!mode) hooks.onSeek?.(anchor); }
        });
    }

    /** Klavye şeridi: basınca ve dikey gezdirince nota çalar; yana sürüklemek perdeyi yakınlaştırır (sağa: büyüt). */
    function startKeyboardDrag(e, x0, y0) {
        const tr = drawTarget();
        const lo0 = lo, span0 = hi - lo, anchor = pitchAt(y0);
        let last = anchor, zooming = false;
        if (tr) hooks.onAudition?.(tr.key, last, 100);
        drag(e, {
            move: ev => {
                const [x, y] = local(ev);
                zooming ||= Math.abs(x - x0) > DRAG_MIN * 2 && Math.abs(x - x0) > Math.abs(y - y0);
                if (zooming) {
                    const next = clamp(span0 * Math.exp(-(x - x0) * 0.012), MIN_SPAN, PITCH_MAX - PITCH_MIN);
                    const rel = span0 ? (anchor - lo0) / span0 : 0.5;
                    setPitch(anchor - rel * next, next);
                    changed();
                    return;
                }
                const p = pitchAt(y);
                if (p !== last && tr) { last = p; hooks.onAudition?.(tr.key, p, 100); }
            }
        });
    }

    /** Velocity şeridinde sürükleme: imlecin geçtiği notaların şiddeti imlecin yüksekliğine ayarlanır. */
    function startVelocityDraw(e, x0, y0) {
        const onlySelected = selection.size > 0;
        const pool = onlySelected ? [...selection].map(([note, tr]) => ({ note, tr }))
            : data.tracks.filter(tr => tr.visible).flatMap(tr => tr.notes.map(note => ({ note, tr })));
        const orig = new Map();
        let lastX = x0;
        const apply = (xa, xb, y) => {
            const a = Math.min(xa, xb) - 3, b = Math.max(xa, xb) + 3, v = velAt(y);
            for (const { note } of pool) {
                const x = xOf(note[1]);
                if (x < a || x > b) continue;
                if (!orig.has(note)) orig.set(note, note[3]);
                note[3] = v;
            }
            hooks.onVelocityPreview?.(v);
            request();
        };
        apply(x0, x0, y0);
        drag(e, {
            move: ev => { const [x, y] = local(ev); apply(lastX, x, y); lastX = x; },
            cancel: () => { for (const [n, v] of orig) n[3] = v; },
            up: () => {
                if (![...orig].some(([n, v]) => n[3] !== v)) return;
                const keys = new Set(pool.filter(p => orig.has(p.note)).map(p => p.tr.key));
                const before = snapshot(keys);
                // snapshot şu anki (değişmiş) hâli alır; önceki şiddetleri geri yaz.
                for (const [k, notes] of before) {
                    const tr = trackOf(k);
                    tr.notes.forEach((n, i) => { if (orig.has(n)) notes[i][3] = orig.get(n); });
                }
                commit(before, "velocity");
            }
        });
    }

    canvas.addEventListener("contextmenu", e => e.preventDefault());
    canvas.addEventListener("pointerdown", e => {
        canvas.focus({ preventScroll: true });
        if (e.button === 1) { startPan(e); return; }
        if (e.button !== 0 && e.button !== 2) return;
        const [x0, y0] = local(e);
        const grip = e.button === 0 ? exprHit(x0, y0) || handleHit(x0, y0) : null;
        if (grip) { startExprDrag(e, grip, x0, y0); return; }
        if (expr && hitTest(x0, y0)?.note !== expr && y0 >= RULER_H) { expr = null; request(); }
        // Sağ tuş: tıklama araç menüsünü açar, sürükleme yakınlaştırma penceresi çizer (Shift: uzaklaştırma).
        if (e.button === 2) {
            if (y0 >= RULER_H && x0 >= KEYS_W && !inVelLane(y0)) startRect(e, "zoom", x0, y0, true);
            else openContextMenu(e, x0, y0);
            return;
        }
        if (inVelLane(y0)) { if (x0 >= KEYS_W) startVelocityDraw(e, x0, y0); return; }
        if (y0 < LOOP_H) { if (x0 >= KEYS_W) startLoopDrag(e, x0); return; }
        if (y0 < RULER_H) { startRulerDrag(e, x0, y0); return; }
        if (x0 < KEYS_W) { startKeyboardDrag(e, x0, y0); return; }
        if (tool === "zoom") { startRect(e, "zoom", x0, y0); return; }
        if (tool === "erase") { startErase(e, x0, y0); return; }
        const hit = hitTest(x0, y0);
        if (tool === "split" || tool === "glue") { if (hit) cutOrGlue(hit, x0); else hooks.onSeek?.(secAt(x0)); return; }
        if (hit) startNoteDrag(e, hit, x0, y0);
        else if (tool === "draw") startDraw(e, x0, y0);
        else startRect(e, "select", x0, y0);
    });
    canvas.addEventListener("dblclick", e => {
        const [x, y] = local(e);
        if (y >= LOOP_H && y < RULER_H) { fitNotes(); return; }   // cetvelde çift tık: notaları sığdır
        if (y < RULER_H || x < KEYS_W || inVelLane(y)) return;
        const lane = exprHit(x, y) || handleHit(x, y);
        if (lane) resetLane(lane.key);
        else if (tool === "zoom") fitNotes();
        else if (tool === "select") {
            const hit = hitTest(x, y);
            if (!hit) addNote(secAt(x), pitchAt(y));
            else if (selection.has(hit.note)) openExpression(hit.note);
        }
    });
    canvas.addEventListener("pointermove", e => {
        if (canvas.onpointermove) return;
        const [x, y] = local(e);
        const lane = exprHit(x, y) || handleHit(x, y);
        if (lane) {
            canvas.style.cursor = lane.part === "depth" ? "ns-resize" : lane.part === "body" ? "move" : lane.part === "empty" ? "crosshair" : "ew-resize";
            if (hover) { hover = null; hooks.onHover?.(null); request(); }
            return;
        }
        const h = hitTest(x, y);
        setCursor(h);
        if (y < LOOP_H) canvas.style.cursor = { start: "ew-resize", end: "ew-resize", body: "grab", new: "crosshair" }[loopPart(x)];
        else if (y < RULER_H) canvas.style.cursor = "pointer";
        else if (x < KEYS_W && !inVelLane(y)) canvas.style.cursor = "pointer";
        if (h?.note !== hover?.note) { hover = h; hooks.onHover?.(h); request(); }
    });
    canvas.addEventListener("pointerleave", () => {
        if (hover && !canvas.onpointermove) { hover = null; hooks.onHover?.(null); request(); }
    });
    let wheelRows = 0;
    canvas.addEventListener("wheel", e => {
        e.preventDefault();
        const [x, y] = local(e);
        if (!e.ctrlKey && !e.shiftKey && exprHit(x, y)?.key === "vib" && expr[4]?.vib && e.deltaY) {
            applyNoteFx({ rate: clamp((expr[4].rate ?? FX_DEFAULTS.rate) - Math.sign(e.deltaY) * 0.5, 2, 10) });
            endNoteFx();
            return;
        }
        const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        // Tekerlek: dikey kaydır · Shift: yatay kaydır · Ctrl: zamanı yakınlaştır · Alt (ya da Ctrl+Shift): perdeyi yakınlaştır.
        // Yakınlaştırmada imlecin altındaki nokta yerinde kalır. Dokunmatik yüzeyde iki parmakla büyütme Ctrl olarak gelir.
        const zd = clamp(delta, -240, 240);
        if (e.ctrlKey && !e.shiftKey && !e.altKey) zoom(Math.exp(-zd * 0.003), secAt(x));
        else if (e.ctrlKey || e.altKey) { zoomPitchBy(Math.exp((clamp(delta || e.deltaX, -240, 240)) * 0.003), pitchAt(y)); changed(); }
        else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) scrollBy((e.shiftKey ? delta || e.deltaX : e.deltaX) / pps);
        else {
            // Piksel kadar kaydır; küçük (dokunmatik yüzey) adımlar birikir.
            wheelRows += delta / Math.max(4, rowH());
            const step = Math.trunc(wheelRows);
            if (step) { wheelRows -= step; setPitch(lo - step, hi - lo); changed(); }
        }
    }, { passive: false });
    canvas.addEventListener("keydown", e => {
        const page = visibleSec() * 0.25;
        const grid = hooks.snap?.() || beatSec() / 4;
        const k = e.key;
        const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
        const letter = plain && !e.shiftKey ? k.toLowerCase() : "";
        if ((k === "Delete" || k === "Backspace") && selection.size) removeSelected();
        else if ((k === "ArrowUp" || k === "ArrowDown") && selection.size) {
            transpose((k === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1));
            const [note, tr] = selection.entries().next().value;
            audition(tr, note);
        }
        else if ((k === "ArrowLeft" || k === "ArrowRight") && e.ctrlKey) selectAdjacent(k === "ArrowLeft" ? -1 : 1, e.shiftKey);
        else if ((k === "ArrowLeft" || k === "ArrowRight") && e.altKey) scrollBy((k === "ArrowLeft" ? -1 : 1) * page);
        else if ((k === "ArrowLeft" || k === "ArrowRight") && selection.size) nudge((k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? beatSec() : grid));
        else if (k === "ArrowLeft" || k === "ArrowRight") stepPlayhead(k === "ArrowLeft" ? -1 : 1, e.shiftKey ? beatSec() : grid);
        else if (k === "ArrowUp") { setPitch(lo + 2, hi - lo); changed(); }
        else if (k === "ArrowDown") { setPitch(lo - 2, hi - lo); changed(); }
        else if (e.ctrlKey && k.toLowerCase() === "a") selectAll();
        else if (e.ctrlKey && k.toLowerCase() === "c") { if (!copySelection()) return; }
        else if (e.ctrlKey && k.toLowerCase() === "x") cut();
        else if (e.ctrlKey && k.toLowerCase() === "v") { if (!pasteAt(playhead)) return; }
        else if (e.ctrlKey && k.toLowerCase() === "d") duplicate();
        else if (e.ctrlKey && k.toLowerCase() === "l") legato();
        else if (k === "Escape" && expr) { expr = null; request(); }
        else if (k === "Escape" && selection.size) clearSelection();
        else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) {
            const r = canvas.getBoundingClientRect();
            hooks.onContextMenu?.({ clientX: r.left + KEYS_W + 24, clientY: r.top + RULER_H + 24, sec: secAt(KEYS_W + 24), onNote: false, keyboard: true });
        }
        else if (!e.ctrlKey && !e.metaKey && e.altKey && (k === "+" || k === "=")) { zoomPitchBy(1 / 1.4); changed(); }
        else if (!e.ctrlKey && !e.metaKey && e.altKey && (k === "-" || k === "_")) { zoomPitchBy(1.4); changed(); }
        else if (plain && (k === "+" || k === "=")) zoom(1.5);
        else if (plain && k === "-") zoom(1 / 1.5);
        else if (plain && k === "0") fitNotes();
        else if (letter === "q") hooks.onQuantize?.();
        else if (letter === "p") { if (!loopSelection()) return; }
        else if (plain && e.shiftKey && k.toLowerCase() === "p") hooks.onCommand?.("loop");
        else if (COMMAND_KEYS[letter]) hooks.onCommand?.(COMMAND_KEYS[letter]);
        else if (e.ctrlKey && k === "Home") hooks.onSeek?.(0);
        else if (k === "Home") scrollBy(-data.duration);
        else if (k === "End") scrollBy(data.duration);
        else if (TOOL_KEYS[letter]) {
            setTool(TOOL_KEYS[letter]);
            hooks.onTool?.(tool);
        }
        else return;
        e.preventDefault();
        e.stopPropagation();
    });

    /** Nokta, birden çok seçili notayı saran dikdörtgenin içinde mi? */
    function inSelectionBox(x, y) {
        if (selection.size < 2 || x < KEYS_W || y < RULER_H || inVelLane(y)) return false;
        const notes = [...selection.keys()], sec = secAt(x), pitch = pitchAt(y);
        return notes.some(n => n[1] <= sec) && notes.some(n => n[2] >= sec)
            && notes.some(n => n[0] <= pitch) && notes.some(n => n[0] >= pitch);
    }

    /**
     * Sağ tık menüsü: seçili olmayan notaya tıklandıysa önce o seçilir; menüyü midi.js çizer.
     * Çoklu seçimin içindeki boşluğa tıklamak da notaya tıklamak sayılır (ince ayar paneli açılır).
     */
    function openContextMenu(ev, x, y) {
        const hit = hitTest(x, y);
        if (hit && !selection.has(hit.note)) {
            selection.clear();
            selection.set(hit.note, hit.track);
            selectionChanged();
            request();
        }
        hooks.onContextMenu?.({ clientX: ev.clientX, clientY: ev.clientY, sec: secAt(x), onNote: Boolean(hit) || inSelectionBox(x, y) });
    }

    function setTool(next) {
        tool = TOOLS.includes(next) ? next : "select";
        setCursor(null);
    }

    const resize = new view.ResizeObserver(() => {
        if (fitted) fit();
        else { scroll = Math.min(scroll, maxScroll()); syncScroller(); stale = true; draw(); }
    });
    resize.observe(canvas);

    return {
        setData(next) {
            const keepView = data.tracks.length && next.duration === songEnd;
            songEnd = next.duration;
            data = { ...next };
            updateExtent();
            selection.clear();
            loop = null;
            [fullLo, fullHi] = noteRange();
            if (!keepView) fit();
            else { setPitch(lo, hi - lo); syncScroller(); request(); }
        },
        /** Bir izi görünümden kaldırır; yakınlaştırma, döngü ve imleç olduğu gibi kalır. */
        removeTrack(key) {
            if (!trackOf(key)) return;
            data = { ...data, tracks: data.tracks.filter(tr => tr.key !== key) };
            selection.clear();
            hover = null;
            selectionChanged();
            request();
        },
        addTrack(tr) { data = { ...data, tracks: [...data.tracks, tr] }; request(); },
        /** Bir izin notalarını yerinde değiştirir (geri al/yinele). Dizi kimliği korunur. */
        setNotes(key, notes) {
            const tr = trackOf(key);
            if (!tr) return;
            tr.notes.length = 0;
            tr.notes.push(...notes.map(n => n.slice()));
            selection.clear();
            hover = null;
            extendRange();
            updateExtent();
            syncScroller();
            selectionChanged();
        },
        setVisible(key, visible) {
            const tr = trackOf(key);
            if (!tr) return;
            tr.visible = visible;
            if (!visible) for (const [n, t] of selection) if (t === tr) selection.delete(n);
            selectionChanged();
        },
        setColor(key, color) { const tr = trackOf(key); if (tr) { tr.color = color; request(); } },
        setTempo(bpm) { data.bpm = bpm; request(); },
        setTool, get tool() { return tool; },
        get drawTrack() { return drawTarget()?.key ?? null; },
        setDrawTrack(key) { if (trackOf(key)) activeKey = key; },
        get selectionSize() { return selection.size; },
        /** Seçili notalar ve izleri: [[nota, izAnahtarı], …] (kopyalar). */
        selectedNotes() { return [...selection].map(([n, tr]) => [n.slice(), tr.key]); },
        setPlayhead(sec, follow) {
            playhead = sec;
            // Çalarken çizgi görünümün sağına yaklaşırsa sayfa çevir.
            if (follow && followPlayhead && !fitted && (sec > scroll + visibleSec() * 0.92 || sec < scroll)) {
                scroll = clamp(sec - visibleSec() * 0.08, 0, maxScroll());
                syncScroller();
                stale = true;
            }
            requestFrame();
        },
        setFollow(on) { followPlayhead = Boolean(on); },
        redraw: request,
        /** Tema değişince: renkleri yeniden okuyup çizer. */
        recolor() { readColors(); request(); },
        zoom, zoomTo, fitNotes, scrollBy, transpose, setVelocity, adjustVelocity, averageVelocity, transform, pitchedTargets, setLoop, loopSelection,
        get loop() { return loop; },
        get end() { return data.duration; },
        get contentEnd() { return contentEnd; },
        get playhead() { return playhead; },
        removeSelected, selectAll, selectTrack, clearSelection,
        applyNoteFx, endNoteFx, selectionNotes, openExpression: () => openExpression(),
        copy: copySelection, cut, paste: () => pasteAt(playhead), pasteAt: sec => pasteAt(sec ?? playhead), duplicate, legato, selectionInfo, editSelection,
        get hasClipboard() { return Boolean(clipboard?.length); },
        setVelocityLane(on) { velLane = Boolean(on); request(); },
        get velocityLane() { return velLane; },
        focus() { canvas.focus({ preventScroll: true }); },
        destroy() { resize.disconnect(); view.cancelAnimationFrame(raf); }
    };
}
