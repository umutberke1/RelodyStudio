// Nota işlemleri (kuantize, insanlaştırma, gam, böl/birleştir…). DOM'a dokunmaz; testlerden de çağrılır.
// Nota: [perde, başlangıç sn, bitiş sn, şiddet, ayarlar?]

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = v => +v.toFixed(4);
const MIN_LEN = 0.02;

/* ---------- Gam ---------- */

export const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    majorPenta: [0, 2, 4, 7, 9],
    minorPenta: [0, 3, 5, 7, 10],
    blues: [0, 3, 5, 6, 7, 10]
};

/** scale: { root: 0–11, type: SCALES anahtarı }. Gam yoksa her perde gamdadır. */
export const inScale = (pitch, scale) => !scale || SCALES[scale.type].includes((pitch - scale.root + 120) % 12);

/** Gamdaki en yakın perde (eşit uzaklıkta alttaki). */
export function toScale(pitch, scale) {
    for (let d = 0; d < 12; d++) {
        if (pitch - d >= 0 && inScale(pitch - d, scale)) return pitch - d;
        if (pitch + d <= 127 && inScale(pitch + d, scale)) return pitch + d;
    }
    return pitch;
}

/* ---------- Konum ---------- */

/** Cubase gibi "ölçü.vuruş.onaltılık.tik" (4/4, vuruşta 480 tik). İlk vuruştan öncesi 1. ölçünün başı sayılır. */
export function formatPosition(sec, bpm, firstBeat = 0) {
    const ticks = Math.max(0, Math.round((sec - firstBeat) * ((bpm || 120) / 60) * 480));
    return `${Math.floor(ticks / 1920) + 1}.${Math.floor(ticks / 480) % 4 + 1}.${Math.floor(ticks / 120) % 4 + 1}.${String(ticks % 120).padStart(3, "0")}`;
}

/* ---------- İşlemler ----------
 * Her işlem (seçili notalar, izin tüm notaları, ayarlar) alır, notaları yerinde değiştirir
 * ve gerekirse { remove: [nota], add: [nota] } döndürür.
 */

/** Izgaradaki en yakın çizgi; swing (0–1) tek sıradaki çizgileri üçlemeye doğru geciktirir. */
export function gridLine(sec, grid, firstBeat = 0, swing = 0) {
    const base = Math.floor((sec - firstBeat) / grid);
    let best = 0, dist = Infinity;
    for (let i = base - 1; i <= base + 2; i++) {
        const at = firstBeat + i * grid + (Math.abs(i % 2) === 1 ? swing * grid / 3 : 0);
        if (Math.abs(at - sec) < dist) { best = at; dist = Math.abs(at - sec); }
    }
    return best;
}

/** strength 0–1; ends kapalıysa uzunluk korunur, yalnızca başlangıç oturur. */
export function quantize(notes, { grid, firstBeat = 0, strength = 1, swing = 0, ends = false, duration = Infinity }) {
    if (!(grid > 0)) return;
    const pull = v => v + (gridLine(v, grid, firstBeat, swing) - v) * strength;
    for (const n of notes) {
        const len = n[2] - n[1];
        const start = round(clamp(pull(n[1]), 0, Math.max(0, duration - MIN_LEN)));
        const end = ends ? Math.max(pull(n[2]), start + Math.max(MIN_LEN, grid * strength)) : start + len;
        n[1] = start;
        n[2] = round(clamp(end, start + 0.01, duration));
    }
}

/** Zamanlamayı (±time sn) ve şiddeti (±velocity) rastgele oynatır. */
export function humanize(notes, { time = 0.012, velocity = 8, duration = Infinity, random = Math.random }) {
    const jitter = amount => (random() * 2 - 1) * amount;
    for (const n of notes) {
        const len = n[2] - n[1];
        n[1] = round(clamp(n[1] + jitter(time), 0, Math.max(0, duration - len)));
        n[2] = round(Math.min(duration, n[1] + len));
        n[3] = clamp(Math.round(n[3] + jitter(velocity)), 1, 127);
    }
}

export function fixedLength(notes, { length, duration = Infinity }) {
    for (const n of notes) n[2] = round(Math.min(duration, n[1] + Math.max(MIN_LEN, length)));
}

/** Aynı perdedeki üst üste binmeleri giderir: öndeki nota kısalır, aynı anda başlayan kopya silinir. */
export function removeOverlaps(notes, all) {
    const picked = new Set(notes), remove = [], last = new Map();
    for (const n of [...all].sort((a, b) => a[1] - b[1] || b[2] - a[2])) {
        const prev = last.get(n[0]);
        if (prev && n[1] < prev[2] - 1e-4 && (picked.has(n) || picked.has(prev))) {
            if (n[1] - prev[1] < MIN_LEN) {
                prev[2] = Math.max(prev[2], n[2]);
                remove.push(n);
                continue;
            }
            prev[2] = n[1];
        }
        last.set(n[0], n);
    }
    return { remove };
}

export const removeShort = (notes, _all, { min }) => ({ remove: notes.filter(n => n[2] - n[1] < min) });

/** factor < 1 dinamiği sıkıştırır, > 1 genişletir (ortalama şiddet sabit kalır). */
export function scaleDynamics(notes, factor) {
    if (!notes.length) return;
    const mean = notes.reduce((s, n) => s + n[3], 0) / notes.length;
    for (const n of notes) n[3] = clamp(Math.round(mean + (n[3] - mean) * factor), 1, 127);
}

/** Şiddeti ilk notadan son notaya doğrusal olarak from → to yapar (crescendo / decrescendo). */
export function velocityRamp(notes, from, to) {
    if (!notes.length) return;
    const starts = notes.map(n => n[1]);
    const a = starts.reduce((m, v) => Math.min(m, v)), b = starts.reduce((m, v) => Math.max(m, v));
    for (const n of notes) n[3] = clamp(Math.round(from + (to - from) * (b > a ? (n[1] - a) / (b - a) : 1)), 1, 127);
}

/** Seçimi zamanda tersine çevirir. */
export function reverse(notes) {
    if (!notes.length) return;
    const a = notes.reduce((m, n) => Math.min(m, n[1]), Infinity), b = notes.reduce((m, n) => Math.max(m, n[2]), 0);
    for (const n of notes) [n[1], n[2]] = [round(a + b - n[2]), round(a + b - n[1])];
}

/** İlk notanın başı sabit kalacak şekilde zamanı factor ile çarpar; süreyi aşan notalar silinir. */
export function stretch(notes, factor, { duration = Infinity } = {}) {
    if (!notes.length) return {};
    const a = notes.reduce((m, n) => Math.min(m, n[1]), Infinity);
    const remove = [];
    for (const n of notes) {
        const start = a + (n[1] - a) * factor, end = a + (n[2] - a) * factor;
        if (start > duration - 0.01) { remove.push(n); continue; }
        n[1] = round(start);
        n[2] = round(Math.min(duration, Math.max(end, start + 0.01)));
    }
    return { remove };
}

export function snapToScale(notes, scale) {
    if (scale) for (const n of notes) n[0] = toScale(n[0], scale);
}

/** Notayı "at" saniyesinden ikiye böler; parçalardan biri çok kısa kalacaksa null. */
export function split(note, at) {
    if (at - note[1] < MIN_LEN || note[2] - at < MIN_LEN) return null;
    const second = [note[0], round(at), note[2], note[3], ...(note[4] ? [note[4]] : [])];
    note[2] = round(at);
    return second;
}

/** Notayı aynı perdedeki bir sonraki notayla birleştirir; birleşen (silinecek) notayı döndürür. */
export function glue(note, all) {
    let next = null;
    for (const n of all) if (n !== note && n[0] === note[0] && n[1] >= note[1] && (!next || n[1] < next[1])) next = n;
    if (next) note[2] = Math.max(note[2], next[2]);
    return next;
}
