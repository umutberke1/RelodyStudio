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

/* ---------- Ton ve akor ---------- */

const mod12 = n => ((n % 12) + 12) % 12;
// Krumhansl–Kessler ton profilleri.
const PROFILES = {
    major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
};

/** Notaların süre ağırlıklı perde dağılımına en çok uyan majör/minör ton. */
export function detectKey(notes) {
    const hist = Array(12).fill(0);
    for (const n of notes) hist[n[0] % 12] += n[2] - n[1];
    // Majör ile ilgili minör aynı sesleri kullanır: ilk ve son akorun kökü tonik ipucu sayılır.
    const total = hist.reduce((s, v) => s + v, 0);
    const starts = notes.map(n => n[1]);
    if (notes.length) for (const at of [starts.reduce((a, b) => Math.min(a, b)), starts.reduce((a, b) => Math.max(a, b))]) {
        hist[chordRoot(notes.filter(n => Math.abs(n[1] - at) < 0.06))] += total * 0.1;
    }
    const mean = list => list.reduce((s, v) => s + v, 0) / list.length;
    const h = mean(hist);
    let best = { root: 0, type: "major" }, top = -Infinity;
    for (const [type, profile] of Object.entries(PROFILES)) {
        const p = mean(profile), norm = Math.hypot(...profile.map(v => v - p));
        for (let root = 0; root < 12; root++) {
            const score = profile.reduce((s, v, i) => s + (v - p) * (hist[(root + i) % 12] - h), 0) / norm;
            if (score > top) { top = score; best = { root, type }; }
        }
    }
    return best;
}

/** Her nota dizideki derecesini korur (from → to, 7 sesli diziler); dizi dışı sesler aynı farkla taşınır. */
export function changeKey(notes, from, to) {
    const shift = mod12(to.root - from.root + 6) - 6;   // en yakın yöne aktarır
    for (const n of notes) {
        const rel = mod12(n[0] - from.root);
        const degree = SCALES[from.type].findLastIndex(step => step <= rel);
        n[0] = clamp(n[0] + shift + SCALES[to.type][degree] - SCALES[from.type][degree], 0, 127);
    }
}

/** Akor türü → kökten üçlü ve beşli aralığı (yarım ton). */
export const CHORDS = { major: [4, 7], minor: [3, 7], dim: [3, 6], aug: [4, 8], sus2: [2, 7], sus4: [5, 7] };

/** Üçlü/beşli dizilişine en çok uyan ses kök sayılır (eşitlikte en pes olan), böylece çevrimler de tanınır. */
function chordRoot(chord) {
    const pcs = new Set(chord.map(n => n[0] % 12));
    const score = root => {
        const has = i => pcs.has((root + i) % 12);
        return (has(3) || has(4) ? 4 : has(2) || has(5) ? 1 : 0) + (has(7) ? 4 : has(6) || has(8) ? 2 : 0);
    };
    const low = [...chord].sort((a, b) => a[0] - b[0]).map(n => n[0] % 12);
    return low.reduce((best, pc) => (score(pc) > score(best) ? pc : best));
}

/**
 * Aynı anda başlayan notaları bir akor sayıp üçlüsünü ve beşlisini istenen türe taşır (yedili vb. kalır).
 * Hiç eşzamanlı nota yoksa (arpej) seçimin tamamı tek akordur.
 */
export function changeChord(notes, type) {
    let chords = [];
    for (const n of [...notes].sort((a, b) => a[1] - b[1])) {
        const last = chords.at(-1);
        if (last && n[1] - last[0][1] < 0.06) last.push(n);
        else chords.push([n]);
    }
    if (chords.every(c => c.length === 1)) chords = [notes];
    const [third, fifth] = CHORDS[type];
    for (const chord of chords) {
        if (new Set(chord.map(n => n[0] % 12)).size < 2) continue;
        const root = chordRoot(chord), ivs = new Set(chord.map(n => mod12(n[0] - root)));
        const thirds = ivs.has(3) || ivs.has(4) ? [3, 4] : [2, 5];
        const fifths = ivs.has(7) ? [7] : [6, 8];
        for (const n of chord) {
            const iv = mod12(n[0] - root);
            const to = thirds.includes(iv) ? third : fifths.includes(iv) ? fifth : iv;
            n[0] = clamp(n[0] + to - iv, 0, 127);
        }
    }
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

/** Ayarların notanın [a, b] oranındaki parçaya düşen kısmı: fade-in başta, fade-out sonda kalır. */
function splitFx(fx, a, b) {
    const out = { ...fx }, size = b - a;
    delete out.fadeIn; delete out.fadeOut;
    if (fx.fadeIn && a === 0) out.fadeIn = +Math.min(1, fx.fadeIn / size).toFixed(3);
    if (fx.fadeOut && b === 1) out.fadeOut = +Math.min(1, fx.fadeOut / size).toFixed(3);
    for (const k of ["pan", "vib", "tune"]) {
        const at = fx[`${k}At`];
        if (!at) continue;
        const from = clamp((at[0] - a) / size, 0, 1), to = clamp((at[1] - a) / size, 0, 1);
        delete out[`${k}At`];
        if (to <= from) delete out[k];
        else if (from > 0 || to < 1) out[`${k}At`] = [+from.toFixed(3), +to.toFixed(3)];
    }
    return Object.keys(out).length ? out : null;
}

/** Notayı "at" saniyesinden ikiye böler; parçalardan biri çok kısa kalacaksa null. */
export function split(note, at) {
    if (at - note[1] < MIN_LEN || note[2] - at < MIN_LEN) return null;
    const cut = (at - note[1]) / (note[2] - note[1]);
    const second = [note[0], round(at), note[2], note[3]];
    const fx = note[4];
    note[2] = round(at);
    if (fx) {
        const first = splitFx(fx, 0, cut), rest = splitFx(fx, cut, 1);
        if (first) note[4] = first; else note.length = 4;
        if (rest) second.push(rest);
    }
    return second;
}

/** Notayı aynı perdedeki bir sonraki notayla birleştirir; birleşen (silinecek) notayı döndürür. */
export function glue(note, all) {
    let next = null;
    for (const n of all) if (n !== note && n[0] === note[0] && n[1] >= note[1] && (!next || n[1] < next[1])) next = n;
    if (next) note[2] = Math.max(note[2], next[2]);
    return next;
}
