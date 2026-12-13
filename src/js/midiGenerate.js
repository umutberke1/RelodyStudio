// MIDI oluşturma: seçilen tarz, ton ve enstrümana göre kural tabanlı melodi ya da akor üretir.
// Saf modül (DOM yok): notalar [perde, başlangıç sn, bitiş sn, velocity] biçiminde döner.

import { changeKey } from "./midiOps.js";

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
function rng(seed) {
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
function voice(tones, center, prev) {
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

/** Dizinin d. derecesindeki üçlü majör mü minör mü (eksik beşlide null). */
function triadMode(scale, d) {
    const [third, fifth] = [2, 4].map(s => degreeSemis(scale, d + s) - degreeSemis(scale, d));
    return fifth !== 7 ? null : third === 4 ? "major" : "minor";
}

/**
 * Ölçü tonlarını tarza uygun biçimde otomatik seçer: her 4 ölçüde tarzın yürüyüşlerinden biri, ana tonun
 * akorlarıyla. Dönüş: ölçü başına { key: 0–11, mode }.
 */
export function autoTones({ style, key = 0, mode, bars, seed }) {
    const st = STYLES[style] || STYLES.pop;
    const rand = rng(Number.isFinite(seed) ? seed : Math.floor(Math.random() * 2 ** 31));
    const scale = (mode || st.mode) === "minor" ? MINOR : MAJOR;
    let prog;
    return Array.from({ length: bars }, (_, i) => {
        if (i % 4 === 0) prog = pick(rand, st.progressions);
        let d = i === bars - 1 && bars >= 4 && bars % 4 === 0 ? 0 : prog[i % 4];
        if (!triadMode(scale, d)) d = 3;   // eksik akorun tonu olmaz: yerine dördüncü derece
        return { key: mod12(key + scale[d]), mode: triadMode(scale, d) };
    });
}

/**
 * opts: { kind: "melody"|"chords", style, instrument, key (0–11), mode ("major"|"minor"), bars, bpm, start (sn), seed,
 *         texture: "mono" (tek ses) | "poly" (melodinin altına armoni sesleri; yalnızca melodide),
 *         expression: true → melodiye tarza ve enstrümana uygun ince ayar (vibrato, fade, perde kaydırma),
 *         tones: ölçü başına [{ key, mode }] — verilirse akor yürüyüşü yerine her ölçü kendi tonunda çalar }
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
    // Ölçü tonu ana tonun akorlarından biriyse o derece çalınır (ezgi ana dizide kalır); değilse ölçü, o tonun
    // birinci derecesi olarak yazılıp "shift" kadar aktarılır.
    const tones = opts.tones?.length ? degrees.map((_, i) => opts.tones[i % opts.tones.length]) : null;
    const plan = degrees.map((deg, i) => {
        if (!tones) return { deg, scale, shift: 0 };
        const rel = mod12(tones[i].key - key), d = scale.indexOf(rel);
        if (d >= 0 && triadMode(scale, d) === tones[i].mode) return { deg: d, scale, shift: 0 };
        return { deg: 0, scale: tones[i].mode === "minor" ? MINOR : MAJOR, shift: mod12(rel + 6) - 6, to: tones[i] };
    });
    plan.forEach((p, i) => { degrees[i] = p.deg; });
    const swing = b => (style.swing && Math.abs((b % 1) - 0.5) < 1e-6 ? b + style.swing : b);
    const time = b => +(start + swing(b) * beat).toFixed(4);
    const vel = (accent, spread = 8) => clamp(Math.round(style.vel + (accent ? 10 : 0) + (rand() - 0.5) * spread), 1, 127);
    const out = [];
    const push = (p, b0, len, v) => {
        // Bitiş de swing'li ızgaraya göre (uzun-kısa), %95'te: art arda gelen notalar üst üste binmesin.
        const s = time(b0), e = +(s + (start + swing(b0 + len) * beat - s) * 0.95).toFixed(4);
        if (p >= 0 && p <= 127 && e > s) out.push([p, s, e, v]);
    };

    if (opts.kind === "chords") {
        if (bass) bassLine();
        else chordPart();
    } else {
        melodyPart();
        // Ana dizi dışındaki ölçüler: notalar o ölçünün tonuna taşınır (öne çekilen senkop sonraki ölçüye sayılır).
        const home = { root: key, type: scale === MINOR ? "minor" : "major" };
        const barOf = n => clamp(Math.floor(((n[1] - start) / beat + 0.55) / 4), 0, bars - 1);
        plan.forEach((p, i) => {
            if (p.to) changeKey(out.filter(n => barOf(n) === i), home, { root: p.to.key, type: p.to.mode });
        });
    }
    return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);

    function chordPart() {
        const root = rootIn(key, 48);
        const center = opts.instrument === "guitar" ? 58 : opts.instrument === "bell" ? 72 : 62;
        let prev = null;
        degrees.forEach((deg, bar) => {
            const tones = chordTones(plan[bar].scale, root + plan[bar].shift, deg, style.seventh);
            const notes = voice(tones, center, prev);
            prev = notes;
            const b0 = bar * 4;
            if (style.chords === "arp") {
                // Arpın altında akorun kökü (en alt sesin altındaki ilk kök): klasik "Alberti" duygusu.
                const low = notes[0] - 1 - ((notes[0] - 1 - tones[0]) % 12 + 12) % 12;
                const seq = [low, ...notes];
                for (let i = 0, b = 0; b < 4 - 1e-6; i++, b += style.step) {
                    const idx = i === 0 ? 0 : 1 + (style.arp[i % style.arp.length] % notes.length);
                    push(seq[idx], b0 + b, style.step, vel(b === 0, 6));
                }
                return;
            }
            for (const [b, len] of style.rhythm) {
                const accent = b % 2 === 0;
                notes.forEach((p, i) => {
                    // Gitar vuruşu: notalar 12 ms arayla, aşağı/yukarı vuruşa göre sırayla gelir.
                    const order = style.chords === "strum" && b % 1 ? notes.length - 1 - i : i;
                    const off = style.chords === "strum" || opts.instrument === "guitar" ? order * 0.012 / beat : 0;
                    push(p, b0 + b + off, len - off, vel(accent));
                });
            }
        });
    }

    function bassLine() {
        const root = rootIn(key, 36);
        degrees.forEach((deg, bar) => {
            const r = root + plan[bar].shift + degreeSemis(plan[bar].scale, deg);
            const p = r > 47 ? r - 12 : r;
            const b0 = bar * 4;
            const rhythm = style.chords === "block" && style.rhythm.length <= 2 ? [[0, 2], [2, 1.5], [3.5, 0.5]] : style.rhythm || [[0, 1], [1, 1], [2, 1], [3, 1]];
            rhythm.forEach(([b, len], i) => {
                // Arada beşli ya da oktav: düz kök tekrarından daha canlı.
                const alt = i > 0 && rand() < 0.3 ? (rand() < 0.5 ? 7 : 12) : 0;
                push(p + alt, b0 + b, len, vel(i === 0));
            });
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
                    // Ölçü tonları seçildiyse kapanış o ölçünün köküne iner.
                    if (mod7(prev + k) === (tones ? c : 0)) { target = prev + k; break; }
                    if (mod7(prev - k) === (tones ? c : 0)) { target = prev - k; break; }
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
