// MIDI oluşturma: seçilen tarz, ton ve enstrümana göre kural tabanlı melodi ya da akor üretir.
// Saf modül (DOM yok): notalar [perde, başlangıç sn, bitiş sn, velocity] biçiminde döner.

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
export const KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const BAR_OPTIONS = [1, 2, 4, 8, 12, 16, 32];
export const DEFAULT_BARS = 4;

// Ritimler vuruş (dörtlük) cinsinden [başlangıç, uzunluk]; ölçü 4/4.
// chords: "block" (aynı anda basılan akor, rhythm ile) | "arp" (arp dizisi, step uzunluğunda) | "strum" (gitar vuruşu).
// progressions: dizi derecesi (0 = I), her ölçüye bir akor. seventh: dörtlü akor. swing: ara sekizlikleri geciktirir.
// melody: motif ritimleri (bir ölçü), cadence: cümle sonu ritimleri. feel: legato (nota uzunluğu oranı), push (senkop/öne
// çekme olasılığı), human (ms zamanlama sapması), rest (nefes için nota atlama), repeat (aynı notayı yineleme), chromatic (caz yaklaşma notası).
export const STYLES = {
    pop: {
        mode: "major", instruments: ["piano", "guitar", "strings", "lead", "bell", "bass"],
        progressions: [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4]],
        chords: "block", rhythm: [[0, 1.5], [1.5, 1.5], [3, 1]],
        melody: [[[0, 1], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]], [[1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 1], [3.5, 0.5]]],
        cadence: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 3]], [[0, 1.5], [1.5, 0.5], [2, 2]]],
        feel: { legato: 0.92, push: 0.35, human: 10, rest: 0.15, repeat: 0.1 },
        vel: 88, range: [60, 79]
    },
    rock: {
        mode: "major", instruments: ["guitar", "organ", "piano", "bass"],
        progressions: [[0, 3, 4, 3], [0, 4, 3, 0], [5, 3, 0, 4]],
        chords: "strum", rhythm: [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]],
        melody: [[[0, 1], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 2]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 1], [3, 1]], [[0, 1], [1.5, 0.5], [2, 1.5], [3.5, 0.5]]],
        cadence: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]]],
        feel: { legato: 0.85, push: 0.2, human: 9, rest: 0.15, repeat: 0.15 },
        vel: 100, range: [57, 76]
    },
    jazz: {
        mode: "major", seventh: true, swing: 0.16, instruments: ["piano", "epiano", "guitar", "organ", "bass"],
        progressions: [[1, 4, 0, 0], [0, 5, 1, 4], [2, 5, 1, 4]],
        chords: "block", rhythm: [[0, 1.5], [2.5, 1.5]],
        melody: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]], [[0.5, 1], [1.5, 0.5], [2, 0.5], [2.5, 1.5]], [[0, 1.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0.5, 0.5], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]]],
        cadence: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]], [[0, 1], [1, 0.5], [1.5, 2.5]]],
        feel: { legato: 0.9, push: 0.25, human: 12, rest: 0.2, repeat: 0.05, chromatic: 0.35 },
        vel: 80, range: [62, 81]
    },
    lofi: {
        mode: "major", seventh: true, swing: 0.12, instruments: ["epiano", "piano", "guitar", "bell", "bass"],
        progressions: [[3, 2, 1, 0], [1, 4, 0, 5], [0, 5, 1, 4]],
        chords: "block", rhythm: [[0, 2.5], [2.5, 1.5]],
        melody: [[[0, 1.5], [2, 0.5], [2.5, 1.5]], [[0.5, 1], [1.5, 1], [3, 1]], [[0, 0.5], [0.5, 1.5], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 2], [3.5, 0.5]], [[0.5, 1.5], [2, 0.5], [2.5, 0.5], [3, 1]]],
        cadence: [[[0, 1.5], [1.5, 2.5]], [[0, 0.5], [0.5, 0.5], [1, 3]]],
        feel: { legato: 0.95, push: 0.3, human: 14, rest: 0.2, repeat: 0.1 },
        vel: 70, range: [62, 79]
    },
    trap: {
        mode: "minor", instruments: ["bell", "lead", "piano", "strings", "bass"],
        progressions: [[0, 5, 6, 4], [0, 3, 5, 4], [0, 0, 5, 6]],
        chords: "block", rhythm: [[0, 4]],
        melody: [[[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 0.75], [2.75, 0.75], [3.5, 0.5]], [[0, 0.25], [0.25, 0.25], [0.5, 1], [2, 0.5], [2.5, 1.5]], [[0, 1], [1.5, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 1.5]], [[0, 1 / 3], [1 / 3, 1 / 3], [2 / 3, 1 / 3], [1, 1], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 0.5], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2, 2]]],
        cadence: [[[0, 0.5], [0.5, 0.5], [1, 3]], [[0, 0.25], [0.25, 0.25], [0.5, 3.5]]],
        feel: { legato: 0.8, push: 0.3, human: 4, rest: 0.15, repeat: 0.25 },
        vel: 92, range: [60, 79]
    },
    edm: {
        mode: "minor", instruments: ["lead", "piano", "strings", "bass"],
        progressions: [[0, 5, 2, 6], [5, 6, 0, 0], [0, 6, 5, 6]],
        chords: "block", rhythm: [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5], [3.5, 0.5]],
        melody: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0, 0.75], [0.75, 0.75], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 2]], [[0, 0.5], [0.5, 0.25], [0.75, 0.75], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 1.5], [1.5, 1], [2.5, 1.5]]],
        cadence: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]], [[0, 2], [2, 2]]],
        feel: { legato: 0.8, push: 0.4, human: 4, rest: 0.1, repeat: 0.2 },
        vel: 100, range: [62, 81]
    },
    classical: {
        mode: "major", instruments: ["strings", "piano", "flute"],
        progressions: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 1, 4, 0]],
        chords: "arp", step: 0.5, arp: [0, 2, 1, 2],
        melody: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 2]], [[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0, 2], [2, 1], [3, 1]]],
        cadence: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 2]]],
        feel: { legato: 0.98, push: 0, human: 7, rest: 0.05, repeat: 0.05 },
        vel: 76, range: [62, 84]
    },
    ambient: {
        mode: "major", seventh: true, instruments: ["strings", "bell", "epiano", "flute", "lead"],
        progressions: [[0, 3, 0, 3], [0, 2, 5, 3], [3, 0, 4, 5]],
        chords: "block", rhythm: [[0, 4]],
        melody: [[[0, 3], [3, 1]], [[0, 2], [2, 2]], [[1, 3]], [[0, 1], [1, 3]], [[0, 2.5], [2.5, 0.5], [3, 1]]],
        cadence: [[[0, 4]], [[0, 2], [2, 2]]],
        feel: { legato: 1, push: 0, human: 15, rest: 0.1, repeat: 0.05 },
        vel: 62, range: [64, 84]
    }
};
export const STYLE_KEYS = Object.keys(STYLES);

/** Tekrarlanabilir sonuç için tohumlu rastgele sayı üreticisi (mulberry32). */
export function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Dizi derecesindeki (0 tabanlı, oktavı aşabilir) notanın tonun köküne göre yarım ton farkı. */
const degreeSemis = (scale, d) => scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);

/** Akorun perde sınıfları: kök, üçlü, beşli (ve istenirse yedili), kök perdeden yukarı. */
function chordTones(scale, root, degree, seventh) {
    const steps = seventh ? [0, 2, 4, 6] : [0, 2, 4];
    return steps.map(s => root + degreeSemis(scale, degree + s));
}

/** Akoru hedef ortalamaya en yakın çevrime yerleştirir; önceki akordan en az hareketle (ses yürütme). */
export function voice(tones, center, prev) {
    let best = null, bestCost = Infinity;
    for (let inv = 0; inv < tones.length; inv++) {
        const v = tones.map((p, i) => p + (i < inv ? 12 : 0));
        for (let oct = -3; oct <= 3; oct++) {
            const notes = v.map(p => p + oct * 12).sort((a, b) => a - b);
            const mean = notes.reduce((s, p) => s + p, 0) / notes.length;
            const cost = Math.abs(mean - center) + (prev ? notes.reduce((s, p, i) => s + Math.abs(p - (prev[i] ?? prev[prev.length - 1])), 0) * 0.5 : 0);
            if (cost < bestCost) { bestCost = cost; best = notes; }
        }
    }
    return best;
}

const EXPRESSION = {
    pop: { vib: 0.22, rate: 5.5, scoop: 0.2 }, rock: { vib: 0.3, rate: 6, scoop: 0.3 }, jazz: { vib: 0.15, rate: 5, scoop: 0.3 },
    lofi: { vib: 0.12, rate: 5, scoop: 0.1, wow: true }, trap: { vib: 0.2, rate: 6, scoop: 0.25 }, edm: { vib: 0.18, rate: 6, scoop: 0.1 },
    classical: { vib: 0.35, rate: 5.5, scoop: 0, swell: 0.15 }, ambient: { vib: 0.25, rate: 4.5, scoop: 0, swell: 0.35 }
};
/** Tarz + enstrümana göre ifade özellikleri (üretici kullanır; pencere neyin ekleneceğini buradan anlatır). */
export function expressionTraits(style, instrument) {
    const x = EXPRESSION[style] || { vib: 0.2, rate: 5.5, scoop: 0.15 };
    const sustained = ["strings", "flute", "lead", "guitar", "organ"].includes(instrument);
    const bends = sustained && instrument !== "organ";
    // features: pencerede gösterilecek kısa liste
    const features = [
        ...(bends ? ["vibrato"] : []),
        ...(x.wow ? ["wow"] : []),
        ...(bends && x.scoop && !x.wow ? ["scoop"] : []),
        ...(sustained && x.swell ? ["swell"] : []),
        "release"
    ];
    return { ...x, sustained, features };
}

/** Tonun kök perdesini istenen bölgeye (lo..lo+11) taşır. */
const rootIn = (key, lo) => lo + ((key - lo) % 12 + 12) % 12;

const mod12 = n => ((n % 12) + 12) % 12;

/* ---------- Akor şeması ---------- */

/** Akor eki → kökten aralıklar (yarım ton). */
const QUALITIES = {
    "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9],
    9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], dim: [0, 3, 6], dim7: [0, 3, 6, 9],
    m7b5: [0, 3, 6, 10], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], "7sus4": [0, 5, 7, 10], 5: [0, 7]
};
const ALIASES = { maj: "", M: "", min: "m", "-": "m", M7: "maj7", "Δ": "maj7", min7: "m7", "-7": "m7", "°": "dim", "°7": "dim7", "ø": "m7b5", "+": "aug", sus: "sus4", j: "maj7", j7: "maj7", h: "m7b5", o: "dim", o7: "dim7" };
const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const notePc = text => mod12(NOTE_PC[text[0].toUpperCase()] + (text[1] === "#" ? 1 : text[1] === "b" ? -1 : 0));

/** "Am7", "F#", "Bb/D" → { root, quality, bass } (perde sınıfları); tanınmazsa null. */
export function parseChord(text) {
    const m = /^([A-Ga-g][#b]?)([^/]*)(?:\/([A-Ga-g][#b]?))?$/.exec(text);
    if (!m) return null;
    const quality = Object.hasOwn(ALIASES, m[2]) ? ALIASES[m[2]] : m[2];
    if (!Object.hasOwn(QUALITIES, quality)) return null;
    return { root: notePc(m[1]), quality, bass: notePc(m[3] || m[1]) };
}

/** Bir ölçünün yazısı ("C" ya da "Dm7 G7", en çok 4 akor) → akor listesi; boşsa [], hatalıysa null. */
export function parseBar(text) {
    const chords = String(text ?? "").trim().split(/\s+/).filter(Boolean).map(parseChord);
    return chords.length > 4 || chords.includes(null) ? null : chords;
}

/** Yazımı düzeltir: "bbj" → "Bbmaj7", "f#h" → "F#m7b5"; tanınmazsa null. */
export function formatChord(text) {
    const chord = parseChord(text);
    if (!chord) return null;
    const [head, bass] = text.split("/"), root = /^[A-Ga-g][#b]?/.exec(head)[0];
    const cap = note => note[0].toUpperCase() + note.slice(1);
    return cap(root) + chord.quality + (bass ? `/${cap(bass)}` : "");
}

/* Şema penceresi her ölçüyü iki yarıya böler (1. ve 3. vuruş); bir yarıya virgülle iki akor yazılabilir. */
export const halfChords = text => String(text ?? "").split(/[\s,]+/).filter(Boolean);

/** Bir hücre en çok iki tanınan akor alır (boş da olur). */
export function validCell(text) {
    const list = halfChords(text);
    return list.length <= 2 && list.every(parseChord);
}

/** "cm7 g7" → "Cm7,G7": yazım düzeltilir; tanınmayan olduğu gibi kalır. */
export const tidyCell = text => halfChords(text).map(x => formatChord(x) ?? x).join(",");

/** Ölçü yazısı → [ilk yarı, ikinci yarı]. */
export function barToHalves(text) {
    const c = halfChords(text);
    const pair = (a, b) => (a === b ? a : `${a},${b}`);
    if (c.length < 3) return [c[0] ?? "", c[1] ?? ""];
    return c.length === 3 ? [c[0], pair(c[1], c[2])] : [pair(c[0], c[1]), pair(c[2], c[3])];
}

/** Yarılar → ölçü yazıları. Boş yarı önceki akoru sürdürür; en baştaki boşluk tonik akorudur. */
export function halvesToBars(halves, tonic) {
    let held = tonic;
    return halves.map(([first, second]) => {
        const a = halfChords(first), b = halfChords(second);
        if (!a.length && !b.length) return "";
        const beats = a.length ? [a[0], a[1] ?? a[0]] : [held, held];
        beats.push(b[0] ?? beats[1], b[1] ?? b[0] ?? beats[1]);
        held = beats[3];
        const [w, x, y, z] = beats;
        if (w !== x || y !== z) return beats.join(" ");
        return w === y ? w : `${w} ${y}`;
    });
}

/** Akor sayısına göre ölçünün vuruş paylaşımı. */
const SPLITS = [[4], [2, 2], [2, 1, 1], [1, 1, 1, 1]];

/**
 * Tarza uygun akor şeması: her 4 ölçüde tarzın yürüyüşlerinden biri, ana tonun akorlarıyla (yedili tarzlarda
 * yedili), cümle sonlarında ara sıra dönüş akoru. Dönüş: ölçü başına yazı.
 */
export function autoChart({ style, key = 0, mode, bars, seed }) {
    const st = STYLES[style] || STYLES.pop;
    const rand = rng(Number.isFinite(seed) ? seed : Math.floor(Math.random() * 2 ** 31));
    const scale = (mode || st.mode) === "minor" ? MINOR : MAJOR;
    const name = (d, seventh) => {
        const iv = (seventh ? [0, 2, 4, 6] : [0, 2, 4]).map(s => degreeSemis(scale, d + s) - degreeSemis(scale, d)).join();
        const quality = Object.keys(QUALITIES).find(q => QUALITIES[q].join() === iv) ?? "";
        return KEY_NAMES[mod12(key + degreeSemis(scale, d))] + quality;
    };
    const turnaround = KEY_NAMES[mod12(key + 7)] + "7";
    let prog;
    return Array.from({ length: bars }, (_, i) => {
        if (i % 4 === 0) prog = pick(rand, st.progressions);
        const last = i === bars - 1;
        const d = last && bars >= 4 && bars % 4 === 0 ? 0 : prog[i % 4];
        const text = name(d, st.seventh);
        return i % 4 === 3 && !last && d !== 4 && rand() < 0.4 ? `${text} ${turnaround}` : text;
    });
}

/** Akor ana dizinin dışındaysa o akorun üstünde kullanılacak dizi (kökten aralıklar). */
function chordScale(quality) {
    const iv = QUALITIES[quality];
    if (quality === "dim7") return [0, 2, 3, 5, 6, 8, 9, 11];
    if (quality === "aug") return [0, 2, 4, 6, 8, 10];
    if (iv.includes(6)) return [0, 1, 3, 5, 6, 8, 10];                                   // lokriyen
    if (iv.includes(3)) return [0, 2, 3, 5, 7, 9, 10];                                   // dorian
    return iv.includes(10) || iv.includes(5) ? [0, 2, 4, 5, 7, 9, 10] : MAJOR;            // miksolidyen / majör
}

/** Perdeye en yakın, sınıfı kümede olan perde. */
function snapPc(pitch, pcs) {
    for (let d = 0; d < 7; d++) {
        if (pcs.has(mod12(pitch - d))) return pitch - d;
        if (pcs.has(mod12(pitch + d))) return pitch + d;
    }
    return pitch;
}

/* ---------- Davul ---------- */

const EIGHTHS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
const SIXTEENTHS = Array.from({ length: 16 }, (_, i) => i / 4);
/** Tarz başına bir ölçülük davul kalıbı: [GM perdesi, vuruşlar, şiddet]. */
const DRUMS = {
    pop: [[36, [0, 2, 2.5], 100], [38, [1, 3], 96], [42, EIGHTHS, 66]],
    rock: [[36, [0, 1.5, 2], 112], [38, [1, 3], 110], [42, EIGHTHS, 82]],
    jazz: [[51, [0, 1, 1.5, 2, 3, 3.5], 72], [44, [1, 3], 70], [36, [0], 45]],
    lofi: [[36, [0, 1.75, 2.5], 86], [37, [1, 3], 80], [42, EIGHTHS, 52]],
    trap: [[36, [0, 0.75, 2.5], 110], [39, [2], 104], [42, SIXTEENTHS, 62]],
    edm: [[36, [0, 1, 2, 3], 115], [39, [1, 3], 100], [46, [0.5, 1.5, 2.5, 3.5], 80]],
    classical: [[36, [0], 60], [51, [0, 2], 45]],
    ambient: [[36, [0], 55], [51, [0, 1, 2, 3], 42]]
};

/**
 * opts: { kind: "melody"|"chords", style, instrument, key (0–11), mode ("major"|"minor"), bars, bpm, start (sn), seed,
 *         texture: "mono" (tek ses) | "poly" (melodinin altına armoni sesleri; yalnızca melodide),
 *         expression: true → melodiye tarza ve enstrümana uygun ince ayar (vibrato, fade, perde kaydırma),
 *         chords: ölçü başına akor yazısı ["C", "Dm7 G7"] — verilirse tarzın yürüyüşü yerine bu şema çalınır
 *         (boş ölçü önceki akoru sürdürür) }
 * kind "drums": tarzın davul kalıbı (enstrüman, ton ve akorlardan bağımsız).
 * İnce ayarlı notalarda 5. öğe: { vib, rate, vibAt, fadeIn, fadeOut, tune, tuneAt } (library.cleanFx sınırlarında).
 * Dönüş: notalar [[perde, başlangıç, bitiş, velocity]] (başlangıca göre sıralı).
 */
export function generate(opts) {
    const style = STYLES[opts.style] || STYLES.pop;
    const rand = rng(Number.isFinite(opts.seed) ? opts.seed : Math.floor(Math.random() * 2 ** 31));
    const bars = clamp(Math.round(opts.bars) || DEFAULT_BARS, 1, 64);
    const beat = 60 / clamp(opts.bpm || 120, 40, 240);
    const start = Math.max(0, opts.start || 0);
    const scale = (opts.mode || style.mode) === "minor" ? MINOR : MAJOR;
    const key = ((Math.round(opts.key) || 0) % 12 + 12) % 12;
    const bass = opts.instrument === "bass";
    const prog = pick(rand, style.progressions);
    const degrees = Array.from({ length: bars }, (_, i) => prog[i % prog.length]);
    // Son ölçü (4 ve üzeri ölçüde) tonikte bitsin: dinleyene "kapandı" hissi verir.
    if (bars >= 4 && bars % 4 === 0) degrees[bars - 1] = degrees[bars - 1] === 4 ? 4 : 0;
    // Akor şeması verildiyse çalınacak akorlar ondan gelir; boş ölçü öncekini sürdürür.
    let held = [parseChord(KEY_NAMES[key] + (scale === MINOR ? "m" : ""))];
    const chart = opts.chords?.length ? degrees.map((_, i) => {
        const bar = parseBar(opts.chords[i % opts.chords.length]);
        if (!bar?.length) return [held[held.length - 1]];
        return (held = bar);
    }) : null;
    // Ezgi dizi dereceleriyle yazılır: şemadaki ilk akorun köküne en yakın derece.
    if (chart) chart.forEach(([chord], i) => { degrees[i] = Math.max(0, scale.findLastIndex(s => s <= mod12(chord.root - key))); });
    /** Ölçüler akor dilimlerine bölünür: { bar, from (ölçü içi vuruş), len, tones (perdeler), bass, fifth, pcs, scale }. */
    const segments = degrees.flatMap((deg, bar) => {
        if (!chart) {
            const r = rootIn(key, 36) + degreeSemis(scale, deg);
            return [{ bar, from: 0, len: 4, tones: chordTones(scale, rootIn(key, 48), deg, style.seventh), bass: r > 47 ? r - 12 : r, fifth: 7 }];
        }
        let from = 0;
        return chart[bar].map((chord, i, all) => {
            const len = SPLITS[all.length - 1][i], iv = QUALITIES[chord.quality];
            const pcs = new Set(iv.map(x => mod12(chord.root + x)));
            const homePcs = new Set(scale.map(x => mod12(key + x)));
            const seg = {
                bar, from, len, pcs, tones: iv.map(x => 48 + chord.root + x), bass: 36 + chord.bass,
                fifth: iv.find(x => x >= 6 && x <= 8) ?? 12,
                scale: [...pcs].every(p => homePcs.has(p)) ? homePcs : new Set(chordScale(chord.quality).map(x => mod12(chord.root + x)))
            };
            from += len;
            return seg;
        });
    });
    /** Bir dilime düşen ritim vuruşları; akor değiştiği anda her zaman bir vuruş vardır. */
    const hitsIn = (rhythm, { from, len }) => {
        const hits = rhythm.filter(([b]) => b >= from && b < from + len).map(([b, l]) => [b, Math.min(l, from + len - b)]);
        if (!hits.length || (from && !hits.some(([b]) => b === from))) hits.unshift([from, (hits[0]?.[0] ?? from + len) - from]);
        return hits;
    };
    const swing = b => (style.swing && Math.abs((b % 1) - 0.5) < 1e-6 ? b + style.swing : b);
    const time = b => +(start + swing(b) * beat).toFixed(4);
    const vel = (accent, spread = 8) => clamp(Math.round(style.vel + (accent ? 10 : 0) + (rand() - 0.5) * spread), 1, 127);
    const out = [];
    const push = (p, b0, len, v) => {
        // Bitiş de swing'li ızgaraya göre (uzun-kısa), %95'te: art arda gelen notalar üst üste binmesin.
        const s = time(b0), e = +(s + (start + swing(b0 + len) * beat - s) * 0.95).toFixed(4);
        if (p >= 0 && p <= 127 && e > s) out.push([p, s, e, v]);
    };

    // Çalış biçimi parça başına bir kez seçilir (bölüm boyunca tutarlı): aynı akorlarda bile her seed başka bir çeşit verir.
    const groove = opts.kind === "melody" ? 0 : rand();   // melodinin rastgele dizisi değişmesin

    if (opts.kind === "drums") drumPart();
    else if (opts.kind === "chords") {
        if (bass) bassLine();
        else chordPart();
    } else {
        melodyPart();
        if (chart) fitToChart();
    }
    return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);

    function chordPart() {
        // Çevrim (akorun hangi sesi üstte) ve ritim çeşidi seed'den gelir.
        const center = (opts.instrument === "guitar" ? 58 : opts.instrument === "bell" ? 72 : 62) + pick(rand, [-4, -2, 0, 2, 4]);
        const rhythm = style.rhythm && varyRhythm(style.rhythm);
        const arp = style.arp && pick(rand, [style.arp, [...style.arp].reverse(), [0, 1, 2, 1], [0, 2, 1, 0]]);
        let prev = null;
        for (const seg of segments) {
            const tones = seg.tones;
            const notes = voice(tones, center, prev);
            prev = notes;
            const b0 = seg.bar * 4;
            if (style.chords === "arp") {
                // Arpın altında akorun kökü (en alt sesin altındaki ilk kök): klasik "Alberti" duygusu.
                const low = notes[0] - 1 - ((notes[0] - 1 - tones[0]) % 12 + 12) % 12;
                const seq = [low, ...notes];
                for (let i = 0, b = seg.from; b < seg.from + seg.len - 1e-6; i++, b += style.step) {
                    const idx = i === 0 ? 0 : 1 + (arp[i % arp.length] % notes.length);
                    push(seq[idx], b0 + b, style.step, vel(b === 0, 6));
                }
                continue;
            }
            for (const [b, len] of hitsIn(rhythm, seg)) {
                const accent = b % 2 === 0;
                notes.forEach((p, i) => {
                    // Gitar vuruşu: notalar 12 ms arayla, aşağı/yukarı vuruşa göre sırayla gelir.
                    const order = style.chords === "strum" && b % 1 ? notes.length - 1 - i : i;
                    const off = style.chords === "strum" || opts.instrument === "guitar" ? order * 0.012 / beat : 0;
                    push(p, b0 + b + off, len - off, vel(accent));
                });
            }
        }
    }

    function bassLine() {
        // Caz şemasında yürüyen bas: kök, akor sesleri, sonraki akora yarım tondan yaklaşma.
        if (chart && style === STYLES.jazz) {
            segments.forEach((seg, i) => {
                const next = segments[i + 1];
                for (let k = 0; k < seg.len; k++) {
                    let p = seg.bass;
                    if (k && k === seg.len - 1 && next) p = next.bass + (rand() < 0.5 ? 1 : -1);
                    else if (k) p = seg.bass + seg.tones[k % seg.tones.length] - seg.tones[0];
                    push(p, seg.bar * 4 + seg.from + k, 1, vel(k === 0));
                }
            });
            return;
        }
        const rhythm = varyRhythm(style.chords === "block" && style.rhythm.length <= 2 ? [[0, 2], [2, 1.5], [3.5, 0.5]] : style.rhythm || [[0, 1], [1, 1], [2, 1], [3, 1]]);
        for (const seg of segments) {
            hitsIn(rhythm, seg).forEach(([b, len], i) => {
                // Arada beşli ya da oktav: düz kök tekrarından daha canlı.
                const alt = i > 0 && rand() < 0.3 ? (rand() < 0.5 ? seg.fifth : 12) : 0;
                push(seg.bass + alt, seg.bar * 4 + b, len, vel(i === 0));
            });
        }
    }

    /** Tarzın kalıbı; 8 ölçüde bir ve sonda tom geçişi, yeni bölümün başında zil. */
    function drumPart() {
        const soft = style === STYLES.ambient || style === STYLES.classical;
        const pattern = varyDrums(DRUMS[opts.style] || DRUMS.pop, soft);
        // Geçiş: trampet/tom inişi, trampet yuvarlanması ya da kısa tom çifti.
        const fillHits = pick(rand, [
            [[38, 3, 84], [47, 3.25, 92], [45, 3.5, 100], [43, 3.75, 108]],
            [[38, 3, 70], [38, 3.25, 78], [38, 3.5, 88], [38, 3.75, 100]],
            [[38, 3, 90], [45, 3.5, 96], [43, 3.75, 104]]
        ]);
        for (let bar = 0; bar < bars; bar++) {
            const fill = !soft && bars >= 4 && (bar % 8 === 7 || bar === bars - 1);
            const hit = (p, b, v) => push(p, bar * 4 + b, 0.2, clamp(Math.round(v + (rand() - 0.5) * 10), 1, 127));
            for (const [p, beats, v] of pattern) for (const b of beats) if (!fill || b < 3) hit(p, b, b % 1 ? v - 12 : v);
            if (fill) fillHits.forEach(([p, b, v]) => hit(p, b, v));
            if (!soft && bar % 8 === 0) hit(49, 0, 92);
        }
    }

    /** Davul kalıbının seed'e göre çeşidi: ek kick, trampet hayalet vuruşu, açık hi-hat ya da yoğun hi-hat. */
    function varyDrums(base, soft) {
        const p = base.map(([n, beats, v]) => [n, [...beats], v]);
        if (soft) {
            if (groove < 0.5) p.forEach(row => { if (row[0] === 51 && row[1].length < 8) row[1] = [...new Set([...row[1], ...row[1].map(b => b + 0.5).filter(b => b < 4)])].sort((a, b) => a - b); });
            return p;
        }
        const row = n => p.find(r => r[0] === n);
        const kick = row(36), hat = row(42), snare = row(38) || row(37) || row(39);
        const add = (r, b) => { if (r && b !== undefined && !r[1].includes(b)) r[1].push(b); };
        const r2 = rand(), r3 = rand(), r4 = rand();
        if (kick && kick[1].length < 4 && r2 < 0.6) add(kick, pick(rand, [1.5, 2.75, 3.5, 0.75].filter(b => !kick[1].includes(b))));
        if (snare && r3 < 0.5) p.push([snare[0], [pick(rand, [1.75, 2.75, 3.75])], Math.round(snare[2] * 0.45)]);   // hayalet vuruş
        if (hat) {
            if (r4 < 0.3 && hat[1].length === 8) hat[1].push(...[0.25, 1.25, 2.25, 3.25].filter(() => rand() < 0.6));
            else if (r4 < 0.6) { hat[1] = hat[1].filter(b => b !== 3.5); p.push([46, [3.5], hat[2] + 6]); }   // açık hi-hat
        }
        return p;
    }

    /** Ritmin seed'e göre çeşidi: olduğu gibi, son vuruşu öne çekme, uzun vuruşu bölme ya da araya vuruş ekleme. */
    function varyRhythm(base) {
        const r = base.map(h => h.slice());
        const kind = Math.floor(groove * 4);
        if (kind === 1 && r.length > 1) {
            const last = r[r.length - 1], prev = r[r.length - 2];
            if (last[0] - 0.5 > prev[0] + 0.25) { last[0] -= 0.5; last[1] += 0.5; prev[1] = Math.min(prev[1], last[0] - prev[0]); }
        } else if (kind === 2) {
            const i = r.reduce((m, h, k) => (h[1] > r[m][1] ? k : m), 0);
            if (r[i][1] >= 2) { const half = r[i][1] / 2; r.splice(i, 1, [r[i][0], half], [r[i][0] + half, half]); }
        } else if (kind === 3) {
            const gap = r.findIndex(h => h[1] >= 1.5);
            if (gap >= 0) { const h = r[gap]; r.splice(gap, 1, [h[0], h[1] - 0.5], [h[0] + h[1] - 0.5, 0.5]); }
        }
        return r;
    }

    /** Şemalı melodide güçlü ve uzun notalar akor sesine, diğerleri akorun dizisine oturur. */
    function fitToChart() {
        const seen = new Set();
        const sorted = out.splice(0).sort((a, b) => a[1] - b[1] || b[0] - a[0]);
        sorted.forEach((n, i) => {
            const at = (n[1] - start) / beat;
            // Öne çekilen senkop (yarım vuruş) sonraki akora sayılır.
            const pos = clamp(at + 0.55, 0, bars * 4 - 0.01);
            const seg = segments.findLast(s => s.bar * 4 + s.from <= pos);
            const strong = Math.abs(at - Math.round(at / 2) * 2) < 0.15 || (n[2] - n[1]) / beat >= 0.9;
            // Yarım ton üstüne çözülen kısa yaklaşma notasına dokunulmaz.
            const approach = !strong && sorted[i + 1]?.[0] === n[0] + 1 && sorted[i + 1][1] - n[2] < 0.05;
            if (!approach) n[0] = clamp(snapPc(n[0], strong ? seg.pcs : seg.scale), 0, 127);
            const id = `${n[0]}:${n[1]}`;
            if (!seen.has(id)) { seen.add(id); out.push(n); }
        });
    }

    /*
     * Melodi: insanların yazdığı ezgilere benzesin diye müzik kuramındaki temel kalıplarla kurulur.
     * - Motif: bir ölçülük ritim + ezgi çizgisi (dizi basamağı farkları) bir kez üretilir, sonra tekrarlanır,
     *   yukarı taşınır ve süslenir. Kulak tekrarı "bilinçli" bulur; her ölçüsü rastgele bir ezgi dağınık gelir.
     * - Cümle: 4 ölçü = soru (A, B, A yükselen, yarım kapanış) / cevap (A, B, doruk, tam kapanış).
     * - Armoni: güçlü vuruşlar akor notasına oturur; aradakiler geçiş ve komşu notalardır. Sıçramadan sonra
     *   ters yöne adımla dönülür (boşluğu doldurma).
     * - Çalış: senkop (bir sonraki ölçünün notasını öne çekme), cümle sonunda nefes, vuruş gücünde ezgiyi izleyen
     *   dinamik ve küçük zamanlama sapmaları.
     */
    function melodyPart() {
        const feel = style.feel || {};
        const [lo0, hi0] = style.range;
        const shift = bass ? -24 : opts.instrument === "bell" ? 12 : 0;
        const lo = lo0 + shift, hi = hi0 + shift;
        const root = rootIn(key, lo - 12);
        const pitchOf = d => root + degreeSemis(scale, d);
        let degLo = 0, degHi = 0;
        for (let d = -7; d < 7 * 5; d++) {
            const p = pitchOf(d);
            if (p < lo) degLo = d + 1;
            if (p <= hi) degHi = d;
        }
        const mid = Math.round((degLo + degHi) / 2);
        const mod7 = n => ((n % 7) + 7) % 7;
        const colors = style.seventh ? [0, 2, 4, 6] : [0, 2, 4];
        const isChordTone = (d, c) => colors.includes(mod7(d - c));
        const isStrong = ([b, len]) => Number.isInteger(b) && (b % 2 === 0 || len >= 1);
        /** Hedefe en yakın akor notası (eşitlikte yön tercihiyle). */
        const nearestTone = (anchor, c, dir = 1) => {
            for (let k = 0; k < 7; k++) {
                if (isChordTone(anchor + dir * k, c)) return anchor + dir * k;
                if (isChordTone(anchor - dir * k, c)) return anchor - dir * k;
            }
            return anchor;
        };

        /** Bir motif ritmi seçer; restScale > 0 ise bazı zayıf notalar nefes için atlanır (ana motifte hiç atlanmaz). */
        const pickRhythm = (list, avoid, restScale = 0.5) => {
            let r = pick(rand, list);
            if (avoid && list.length > 1) for (let i = 0; i < 4 && r === avoid; i++) r = pick(rand, list);
            return r.filter((n, i) => i === 0 || isStrong(n) || rand() >= (feel.rest || 0) * restScale).map(n => n.slice());
        };

        /** Ezgi çizgisi: shape "arch" (çık-in), "fall" (cevap gibi inen), "rise" (doruğa tırmanan). */
        const contour = (rhythm, shape) => {
            const offs = [0];
            let cur = 0, lastLeap = 0;
            for (let i = 1; i < rhythm.length; i++) {
                const t = i / Math.max(1, rhythm.length - 1);
                let dir = shape === "rise" ? (t < 0.8 ? 1 : -1) : shape === "fall" ? (t < 0.25 ? 1 : -1) : t < 0.55 ? 1 : -1;
                if (rand() < 0.22) dir = -dir;                 // komşu nota / küçük kıvrım
                let size;
                if (lastLeap) { size = 1; dir = -Math.sign(lastLeap); lastLeap = 0; }   // sıçramadan sonra geri adım
                else {
                    const r = rand();
                    size = r < (feel.repeat || 0) ? 0 : r < 0.62 ? 1 : r < 0.84 ? 2 : r < 0.95 ? 3 : 4;
                    if (i === rhythm.length - 1) size = Math.min(size, 2);   // motif sıçramayla bitmesin (geri dönüşü olmaz)
                    if (size >= 3) lastLeap = dir * size;
                }
                cur = clamp(cur + dir * size, -5, 6);
                offs.push(cur);
            }
            return offs;
        };
        const motif = (rhythm, shape) => ({ rhythm, offs: contour(rhythm, shape) });

        /** Motifi bir akora uyarlar: başlangıç akor notasına, güçlü vuruşlar akor notalarına oturur; aralığa sığdırılır. */
        const realize = (m, c, anchor, prevDeg) => {
            // Motifin tamamı aralığa sığacak şekilde başlangıcı ayarla (yoksa oktav kayması büyük sıçrama yapar).
            const minO = Math.min(...m.offs), maxO = Math.max(...m.offs);
            anchor = clamp(anchor, degLo - minO, Math.max(degLo - minO, degHi - maxO));
            const first = nearestTone(anchor, c, rand() < 0.5 ? 1 : -1);
            const degs = m.offs.map(o => first + o);
            for (let i = 1; i < degs.length; i++) {
                if (!isStrong(m.rhythm[i]) || isChordTone(degs[i], c)) continue;
                const up = degs[i] + 1, down = degs[i] - 1;
                const goingUp = up > degHi ? false : down < degLo ? true : degs[i] >= degs[i - 1];
                degs[i] = isChordTone(goingUp ? up : down, c) ? (goingUp ? up : down) : isChordTone(goingUp ? down : up, c) ? (goingUp ? down : up) : nearestTone(degs[i], c);
            }
            const out = fit(degs);
            // Ölçü içinde ve önceki ölçüden geçişte beşliden büyük sıçramayı oktav katlayarak yumuşat.
            const smooth = (d, ref) => {
                while (d - ref > 5 && d - 7 >= degLo) d -= 7;
                while (ref - d > 5 && d + 7 <= degHi) d += 7;
                return d;
            };
            if (prevDeg !== undefined) {
                const moved = smooth(out[0], prevDeg) - out[0];
                if (moved && out.every(d => d + moved >= degLo && d + moved <= degHi)) for (let i = 0; i < out.length; i++) out[i] += moved;
            }
            for (let i = 1; i < out.length; i++) out[i] = smooth(out[i], out[i - 1]);
            return out;
        };
        /**
         * Aralığa sığdırır. Notaların çoğu taşıyorsa ölçü bütün olarak oktav kayar; yalnız birkaçı taşıyorsa
         * sadece onlar katlanır (bir notanın bir basamak taşması yüzünden tüm motif başka oktava gitmesin).
         */
        const fit = degs => {
            let out = degs;
            const outside = degs.filter(d => d < degLo || d > degHi).length;
            if (outside * 3 <= degs.length) return out.map(d => { while (d > degHi) d -= 7; while (d < degLo) d += 7; return d; });
            for (let i = 0; i < 3 && Math.max(...out) > degHi; i++) out = out.map(d => d - 7);
            for (let i = 0; i < 3 && Math.min(...out) < degLo; i++) out = out.map(d => d + 7);
            return out.map(d => { while (d > degHi) d -= 7; while (d < degLo) d += 7; return d; });
        };

        /** Kapanış ölçüsü: hedefe adım adım yaklaşıp uzun bir notada durur. */
        const cadence = (c, prev, full, finalBar) => {
            const rhythm = pick(rand, style.cadence || [[[0, 1], [1, 1], [2, 2]]]).map(n => n.slice());
            let target;
            if (full) {
                target = prev;
                for (let k = 0; k < 7; k++) {
                    // Akor şeması varsa kapanış son akorun köküne iner.
                    if (mod7(prev + k) === (chart ? c : 0)) { target = prev + k; break; }
                    if (mod7(prev - k) === (chart ? c : 0)) { target = prev - k; break; }
                }
            } else {
                target = prev;   // yarım kapanış: tonik dışında bir akor notasında "soru" gibi asılı kalır
                for (let k = 1; k < 7; k++) {
                    const a = prev - k, b = prev + k;
                    if (isChordTone(a, c) && mod7(a) !== 0) { target = a; break; }
                    if (isChordTone(b, c) && mod7(b) !== 0) { target = b; break; }
                }
            }
            const dir = rand() < 0.7 ? 1 : -1;   // çoğunlukla yukarıdan inerek oturur
            const n = rhythm.length;
            const degs = fit(rhythm.map((_, i) => target + (n - 1 - i) * dir));
            const last = rhythm[n - 1];
            // Son ölçüde nota ölçü sonuna kadar sürer. Ara cümlelerde en az bir vuruş bırakılır: o boşluğa sonraki
            // cümleye bağlayan geçiş notaları (pickup) yerleşir, melodi "durup beklemez".
            last[1] = finalBar ? 4 - last[0] : Math.max(1, 3 - last[0]);
            return { rhythm, degs };
        };

        /**
         * Motif çeşitlemesi: müzisyenler bir motifi aynen tekrarlamaz; her dönüşte küçük bir şey değişir.
         * split: uzun notayı ikiye böl (komşu/geçiş notası), merge: iki notayı birleştir, shift: güçlü notayı
         * yarım vuruş öne al (senkop), tail: motifin kuyruğunu başka bir yöne çevir. 1–2 işlem uygulanır.
         */
        const vary = (m, contourToo = true) => {
            let rhythm = m.rhythm.map(n => n.slice()), offs = m.offs.slice();
            const ops = {
                split() {
                    const c = rhythm.map((n, i) => i).filter(i => i < rhythm.length - 1 && rhythm[i][1] >= 1);
                    if (!c.length) return false;
                    const i = pick(rand, c), [b, len] = rhythm[i];
                    const dir = Math.sign(offs[i + 1] - offs[i]) || (rand() < 0.5 ? 1 : -1);
                    rhythm.splice(i, 1, [b, len / 2], [b + len / 2, len / 2]);
                    offs.splice(i + 1, 0, offs[i] + dir);
                    return true;
                },
                merge() {
                    const c = rhythm.map((n, i) => i).filter(i => i >= 1 && i < rhythm.length - 1 && rhythm[i][1] <= 0.5);
                    if (rhythm.length < 4 || !c.length) return false;
                    const i = pick(rand, c);
                    rhythm[i][1] = rhythm[i + 1][0] + rhythm[i + 1][1] - rhythm[i][0];
                    rhythm.splice(i + 1, 1);
                    offs.splice(i + 1, 1);
                    return true;
                },
                shift() {
                    const c = rhythm.map((n, i) => i).filter(i => i >= 1 && Number.isInteger(rhythm[i][0]) && rhythm[i - 1][1] >= 1);
                    if (!c.length) return false;
                    const i = pick(rand, c);
                    rhythm[i - 1][1] -= 0.5;
                    rhythm[i][0] -= 0.5;
                    rhythm[i][1] += 0.5;
                    return true;
                },
                tail() {
                    if (!contourToo || offs.length < 3) return false;
                    const from = Math.ceil(offs.length * 0.6), d = pick(rand, [-2, -1, 1, 2]);
                    for (let i = from; i < offs.length; i++) offs[i] = clamp(offs[i] + d, -5, 6);
                    return true;
                }
            };
            const order = Object.keys(ops).sort(() => rand() - 0.5);
            let done = 0;
            const want = rand() < 0.45 ? 2 : 1;
            for (const k of order) if (done < want && ops[k]()) done++;
            return { rhythm, offs };
        };

        // Cümle planı: 8 ölçülük dönem (soru + cevap); kısa seçimlerde 4 ölçü. Son ölçü her zaman tam kapanış.
        const plan8 = ["A", "B", "A2", "half", "A", "B", "D", "full"];
        const plan4 = ["A", "B", "A2", "full"];
        const roleOf = i => (i === bars - 1 ? (bars === 1 ? "solo" : "full") : bars >= 8 ? plan8[i % 8] : plan4[i % 4]);
        const rA = pickRhythm(style.melody, null, 0);
        const A = motif(rA, "arch");
        const B = motif(pickRhythm(style.melody, rA), "fall");
        const D = motif(pickRhythm(style.melody), "rise");
        // Her 4 ölçülük cümle motifleri yeniden kullanır ama hiçbir zaman birebir değil: ilk cümle asıl hâli, tek
        // sıradaki cümleler çeşitlemesi, 3. cümleden itibaren çift sıradakiler yepyeni cevap ve doruk alır.
        const fresh = new Map();
        const motifFor = (role, phrase) => {
            // Cevap cümlesinde A tanınır kalsın diye yalnız ritmi değişir; sonraki cümlelerde ezgisi de değişebilir.
            if (role === "A" || role === "solo") return phrase === 0 ? A : vary(A, phrase > 1);
            if (role === "A2") return vary(A, false);   // yükselen tekrar: ezgi aynı, ritim biraz farklı
            const base = role === "B" ? B : D;
            if (phrase === 0 || (role === "D" && phrase === 1)) return base;
            if (phrase % 2) return vary(base);
            const k = `${role}${phrase}`;
            if (!fresh.has(k)) fresh.set(k, motif(pickRhythm(style.melody), role === "B" ? "fall" : "rise"));
            return fresh.get(k);
        };

        /**
         * İfade (ince ayar): bir müzisyenin çalarken yaptıklarını taklit eder; tarz ve enstrümana göre.
         * - Sürdürülen sesler (yaylı, flüt, synth, gitar, org): uzun notalarda geç başlayan vibrato.
         * - Vurmalı sesler (piyano, e-piyano, çan): vibrato yok; yalnızca cümle sonunda doğal sönüş (fade out).
         * - Kaydırma (scoop): caz/pop/rock/trap'te bazı güçlü notalara aşağıdan kayarak giriş (notanın başında eksi akort).
         * - Lo-fi: her enstrümanda hafif kaset dalgalanması (yavaş, sığ vibrato ve birkaç cent kayma).
         * - Ambient/klasik yaylılar: uzun notalar yavaşça açılır (fade in).
         */
        const inst = opts.instrument;
        const X = expressionTraits(opts.style, inst);
        const sustained = X.sustained;
        const round3 = v => Math.round(v * 1000) / 1000;
        const expression = e => {
            const fx = {};
            const beats = e.len;
            const vibOk = sustained && inst !== "organ";   // org vibratosuz (Leslie ayrı bir efekt)
            if (vibOk && beats >= 0.9) {
                fx.vib = round3(clamp(X.vib * (0.8 + rand() * 0.4) * (beats >= 2 ? 1.15 : 1), 0.05, 0.6));
                fx.rate = Math.round(clamp(X.rate + (rand() - 0.5), 3, 8) * 2) / 2;
                const from = round3(clamp(0.6 / beats * (0.25 + rand() * 0.2) + 0.15, 0.1, 0.6));   // ses oturunca başlar
                if (from > 0) fx.vibAt = [from, 1];
            } else if (X.wow) {
                fx.vib = round3(0.06 + rand() * 0.05);
                fx.rate = 3;
            }
            if (X.wow) fx.tune = Math.round((rand() - 0.5) * 16) || 4;   // kaset kayması: birkaç cent
            else if (X.scoop && sustained && inst !== "organ" && e.strong && beats >= 0.5 && rand() < X.scoop) {
                fx.tune = -Math.round(30 + rand() * 30);                   // aşağıdan kayarak gir
                fx.tuneAt = [0, round3(clamp(0.12 / beats, 0.04, 0.15))];
            }
            if (X.swell && sustained && beats >= 1.5) fx.fadeIn = round3(X.swell * (0.8 + rand() * 0.4));
            if (e.end) fx.fadeOut = round3(sustained ? 0.3 + rand() * 0.15 : 0.2 + rand() * 0.1);   // cümle sonunda doğal sönüş
            return Object.keys(fx).length ? fx : null;
        };

        const events = [];   // { b (mutlak vuruş), len, deg, strong, role }
        let prev = mid - 1, startA = null;
        const phraseGain = { A: 0, B: -2, A2: 4, D: 7, half: -3, full: -4, solo: 0 };
        degrees.forEach((c, bar) => {
            const role = roleOf(bar);
            let rhythm, degs;
            if (role === "half" || role === "full") ({ rhythm, degs } = cadence(c, prev, role === "full", bar === bars - 1));
            else {
                const m = motifFor(role, Math.floor(bar / 4));
                // A her dönemde aynı yerden başlar (tanıdık tekrar); A2 üçlü yukarı, doruk (D) daha da yukarı.
                const anchor = role === "A" || role === "solo" ? (startA ?? prev) : role === "A2" ? (startA ?? prev) + 2 : role === "D" ? (startA ?? prev) + 3 : prev;
                rhythm = m.rhythm;
                // A cümle başında yeniden başlar (sıçrama serbest); diğerleri önceki notadan akar.
                degs = realize(m, c, anchor, role === "A" && bar > 0 ? undefined : prev);
                if (role === "A" && startA === null) startA = degs[0];
                if (role === "solo") rhythm = rhythm.map((n, i) => (i === rhythm.length - 1 ? [n[0], 4 - n[0]] : n));
            }
            rhythm.forEach(([b, len], i) => events.push({ b: bar * 4 + b, len, deg: degs[i], strong: isStrong([b, len]), gain: phraseGain[role], c,
                end: i === rhythm.length - 1 && (role === "half" || role === "full" || role === "solo") }));
            prev = degs[degs.length - 1];
        });

        // Boşlukları doldur: bir vuruştan uzun sessizlikte ya önceki nota uzatılır (legato) ya da sonraki notaya adım
        // adım çıkan/inen geçiş notaları boşluğun sonuna yerleşir. Cümle sonlarında yarım vuruş nefes korunur.
        for (let i = 0; i < events.length - 1; i++) {
            const e = events[i], next = events[i + 1];
            const gap = next.b - (e.b + e.len);
            if (gap < 0.99 || e.pickup) continue;
            if (!e.end && rand() < 0.35) { e.len += gap; continue; }
            const avail = gap - (e.end ? 0.5 : 0);
            const step = avail >= 2 && rand() < 0.35 ? 1 : 0.5;
            const n = Math.min(3, Math.floor(avail / step + 1e-6));
            if (n < 1) continue;
            let dir = Math.sign(next.deg - e.deg) || (rand() < 0.5 ? 1 : -1);
            if (next.deg - dir * n < degLo || next.deg - dir * n > degHi) dir = -dir;
            const add = [];
            for (let k = n; k >= 1; k--) {
                const b = next.b - k * step;
                add.push({ b, len: step, deg: clamp(next.deg - dir * k, degLo, degHi), strong: false, gain: next.gain - 3,
                    c: degrees[Math.min(bars - 1, Math.floor(b / 4))], end: false, pickup: true });
            }
            events.splice(i + 1, 0, ...add);
            i += add.length;
        }

        // Senkop: ölçü başındaki notayı yarım vuruş öne çekip ölçü çizgisinin üstüne bağlar (pop/EDM/lo-fi'nin "itişi").
        for (let i = 1; i < events.length; i++) {
            const e = events[i], p = events[i - 1];
            if (e.b % 4 === 0 && p.b < e.b - 0.75 && rand() < (feel.push || 0)) { e.b -= 0.5; e.len += 0.5; }
        }
        // Tek ses: her nota bir sonrakinin başında biter.
        for (let i = 0; i < events.length - 1; i++) events[i].len = Math.min(events[i].len, events[i + 1].b - events[i].b);

        const pitches = events.map(e => pitchOf(e.deg));
        // Caz: güçlü vuruştaki notaya kısa bir notayla yarım ton alttan kromatik yaklaşma.
        const chromatic = new Set();
        if (feel.chromatic) {
            for (let i = 1; i < events.length; i++) {
                if (events[i].strong && events[i - 1].len <= 0.5 && !events[i - 1].strong && rand() < feel.chromatic) {
                    pitches[i - 1] = pitches[i] - 1;
                    chromatic.add(i - 1);
                }
            }
        }

        const centerPitch = pitchOf(mid);
        const human = (feel.human ?? 8) / 1000;
        const legato = feel.legato ?? 0.92;
        const line = events.map((e, i) => {
            const s0 = time(e.b);
            const s = Math.max(start, s0 + (rand() - 0.5) * 2 * human);
            const end = s0 + (start + swing(e.b + e.len) * beat - s0) * legato + (rand() - 0.5) * human;
            // Dinamik: tepe notalar biraz daha güçlü, güçlü vuruşlar vurgulu, cümle içinde doruğa doğru kabarır.
            const v = clamp(Math.round(style.vel + (pitches[i] - centerPitch) * 0.7 + (e.strong ? 6 : -2) + e.gain + (rand() - 0.5) * 10), 30, 120);
            return [pitches[i], s, end, v];
        });
        for (let i = 0; i < line.length - 1; i++) line[i][2] = Math.min(line[i][2], line[i + 1][1] - 0.004);
        const fxs = opts.expression ? events.map((e, i) => (chromatic.has(i) ? null : expression(e))) : [];
        line.forEach((n, i) => {
            if (!(n[2] > n[1] && n[0] >= 0 && n[0] <= 127)) return;
            const note = [n[0], +n[1].toFixed(4), +n[2].toFixed(4), n[3]];
            if (fxs[i]) note.push(fxs[i]);
            out.push(note);
        });

        if (opts.texture === "poly") {
            const inKey = new Set(scale.map(x => (root + x) % 12));
            /** Perdeden dizi içinde n basamak aşağısı (üçlü için 2). */
            const scaleBelow = (p, n) => {
                let q = p;
                for (let i = 0; i < n; i++) do q--; while (!inKey.has(((q % 12) + 12) % 12));
                return q;
            };
            events.forEach((e, i) => {
                if (chromatic.has(i)) return;   // kromatik geçiş notası armonilenmez
                const [p, s, en, v] = line[i];
                if (!(en > s)) return;
                // Altına dizi içinde üçlü; güçlü vuruşta ayrıca daha alttan bir akor notası.
                const third = scaleBelow(p, 2);
                // Armoni sesleri melodiyle birlikte açılıp kapanır (fade), ama vibrato/kaydırma yalnızca üst seste.
                const f = fxs[i] && (fxs[i].fadeIn || fxs[i].fadeOut) ? { ...(fxs[i].fadeIn ? { fadeIn: fxs[i].fadeIn } : {}), ...(fxs[i].fadeOut ? { fadeOut: fxs[i].fadeOut } : {}) } : null;
                const withFx = n => (f ? [...n, { ...f }] : n);
                out.push(withFx([third, +s.toFixed(4), +en.toFixed(4), clamp(v - 14, 1, 127)]));
                if (e.strong) {
                    const tones = chordTones(scale, root, e.c, false).map(x => ((x % 12) + 12) % 12);
                    let low = third - 3;
                    while (low > third - 15 && !tones.includes(((low % 12) + 12) % 12)) low--;
                    if (low > third - 15) out.push(withFx([low, +s.toFixed(4), +en.toFixed(4), clamp(v - 20, 1, 127)]));
                }
            });
        }
    }
}
