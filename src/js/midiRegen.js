// Seçili notaları yeniden oluşturma: ton, armoni ve çalış biçimi diğer notalardan (ya da seçilen tarzdan) alınır.
// Saf modül (DOM yok). Nota: [perde, başlangıç sn, bitiş sn, velocity, ayarlar?]
import { STYLES, rng, voice } from "./midiGenerate.js";
import { SCALES, detectKey } from "./midiOps.js";

const mod12 = n => ((n % 12) + 12) % 12;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mean = list => list.reduce((s, v) => s + v, 0) / list.length;

/** Diğer notalardan tahmin edilen ton; yeterli nota yoksa seçimin kendisi de sayılır. */
export const contextKey = (context, selected) => detectKey(context.length >= 4 ? context : [...context, ...selected]);

/** Aynı anda başlayan notalar (tek nota ya da akor), zamana göre sıralı; her grup pesten tize. */
function slotsOf(notes) {
    const slots = [];
    for (const n of [...notes].sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
        const last = slots.at(-1);
        if (last && n[1] - last[0][1] < 0.06) last.push(n);
        else slots.push([n]);
    }
    return slots.map(s => s.sort((a, b) => a[0] - b[0]));
}

/** Ölçü başına [vuruş, uzunluk] kalıpları. En az iki notalı ölçüler sayılır. */
function barRhythms(notes, beatOf) {
    const bars = new Map();
    for (const slot of slotsOf(notes)) {
        const at = Math.round(beatOf(slot[0][1]) * 4) / 4;
        const bar = Math.floor(at / 4);
        const len = Math.max(0.25, Math.round((beatOf(slot[0][2]) - beatOf(slot[0][1])) * 4) / 4);
        if (!bars.has(bar)) bars.set(bar, []);
        bars.get(bar).push([at - bar * 4, len]);
    }
    return [...bars.values()].filter(r => r.length > 1);
}

/**
 * selected: yeniden yazılacak notalar (tek iz). own: aynı izin diğer notaları. context: tüm davul dışı diğer notalar.
 * opts: { key: {root,type}|null (null: algıla), style: tarz anahtarı|"auto", rhythm: "keep"|"new", bpm, firstBeat, seed }
 * Dönüş: yeni notalar. Seçim değiştirilmez.
 */
export function regenerate(selected, { own = [], context = own, key, style = "auto", rhythm = "keep", bpm = 120, firstBeat = 0, seed } = {}) {
    if (!selected.length) return [];
    const rand = rng(Number.isFinite(seed) ? seed : Math.floor(Math.random() * 2 ** 31));
    const pick = list => list[Math.floor(rand() * list.length)];
    const st = STYLES[style];
    const beat = 60 / (bpm || 120);
    const beatOf = sec => (sec - firstBeat) / beat;
    const secOf = b => +(firstBeat + b * beat).toFixed(4);
    const tone = key || contextKey(context, selected);
    const scale = SCALES[tone.type];
    const scalePcs = scale.map(x => mod12(tone.root + x));
    const original = slotsOf(selected);

    /* ---- Ritim ---- */
    let slots = original.map(s => ({ start: s[0][1], end: s[0][2], size: s.length, like: s }));
    if (rhythm === "new") {
        const from = Math.min(...selected.map(n => n[1])), to = Math.max(...selected.map(n => n[2]));
        const size = Math.round(mean(original.map(s => s.length)));
        const learned = barRhythms(own.length ? own : selected, beatOf);
        const patterns = st ? (size > 1 && st.rhythm ? [st.rhythm] : st.melody) : learned.length ? learned : STYLES.pop.melody;
        const made = [];
        for (let bar = Math.floor(beatOf(from) / 4 + 1e-3); secOf(bar * 4) < to - 0.02; bar++) {
            for (const [b, len] of pick(patterns)) {
                const start = secOf(bar * 4 + b), end = Math.min(to, secOf(bar * 4 + b + len * 0.95));
                if (start < from - 0.02 || start >= to - 0.05) continue;
                // Ayar ve şiddet, zamanda en yakın eski notadan.
                const like = original.reduce((a, s) => (Math.abs(s[0][1] - start) < Math.abs(a[0][1] - start) ? s : a));
                made.push({ start: Math.max(from, start), end, size, like });
            }
        }
        for (let i = 0; i < made.length - 1; i++) made[i].end = Math.min(made[i].end, made[i + 1].start);
        if (made.length) slots = made;
    }

    /* ---- Armoni: her ölçüde diğer notalara en uyan dizi akoru; o ölçü boşsa tarzın yürüyüşü ---- */
    const progression = pick((st || STYLES.pop).progressions);
    const chords = new Map();
    const chordAt = sec => {
        const bar = Math.floor(beatOf(sec) / 4 + 1e-3);
        if (chords.has(bar)) return chords.get(bar);
        const a = secOf(bar * 4), b = secOf(bar * 4 + 4);
        const weight = Array(12).fill(0);
        let low = null;
        for (const n of context) {
            const overlap = Math.min(b, n[2]) - Math.max(a, n[1]);
            if (overlap <= 0.02) continue;
            weight[n[0] % 12] += overlap;
            if (low === null || n[0] < low) low = n[0];
        }
        const triad = d => [0, 2, 4].map(s => scalePcs[(d + s) % 7]);
        let degree = progression[mod12(bar) % progression.length];
        if (low !== null) {
            const score = d => triad(d).reduce((s, pc) => s + weight[pc], 0) + (low % 12 === scalePcs[d] ? 0.5 * beat : 0) - (d === 6 ? 0.1 * beat : 0);
            degree = [0, 3, 4, 5, 1, 2, 6].reduce((best, d) => (score(d) > score(best) ? d : best));
        }
        const pcs = triad(degree);
        if (st?.seventh) pcs.push(scalePcs[(degree + 6) % 7]);
        chords.set(bar, pcs);
        return pcs;
    };

    /* ---- Ezgi: seçimin ses bölgesinde, diğer notaların aralık alışkanlığıyla ---- */
    const pitches = selected.map(n => n[0]);
    let lo = Math.min(...pitches) - 4, hi = Math.max(...pitches) + 4;
    if (hi - lo < 12) { const mid = Math.round((lo + hi) / 2); lo = mid - 6; hi = mid + 6; }
    lo = clamp(lo, 0, 115); hi = clamp(hi, lo + 12, 127);
    const ladder = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter(p => scalePcs.includes(p % 12));
    const nearest = (p, list) => list.reduce((best, i) => (Math.abs(ladder[i] - p) < Math.abs(ladder[best] - p) ? i : best), list[0]);
    const all = ladder.map((_, i) => i);
    const line = slotsOf(own).map(s => s.at(-1)[0]);
    let steps = line.slice(1).map((p, i) => Math.round(Math.abs(p - line[i]) * 7 / 12)).filter(s => s <= 5);
    if (st || steps.length < 6) steps = [0, 1, 1, 1, 1, 2, 2, 3];

    const firstStart = slots[0].start;
    const before = [...own].filter(n => n[1] < firstStart).sort((a, b) => a[1] - b[1]).at(-1);
    const center = mean(pitches);
    const bass = center < 48;

    const build = () => {
        let prev = nearest(before ? before[0] : original[0].at(-1)[0], all), prevVoicing = null;
        return slots.flatMap((slot, i) => {
            const chord = chordAt(slot.start);
            const at = beatOf(slot.start);
            const strong = (Math.abs(at - Math.round(at / 2) * 2) < 0.15) || beatOf(slot.end) - at >= 0.9;
            const note = (p, src) => {
                const n = [p, +slot.start.toFixed(4), +slot.end.toFixed(4), src[3]];
                if (rhythm !== "new" && src[4]) n.push({ ...src[4] });
                if (rhythm !== "new") { n[1] = src[1]; n[2] = src[2]; }
                return n;
            };
            if (slot.size > 1) {
                const root = 48 + chord[0];
                const tones = chord.map(pc => root + mod12(pc - chord[0]));
                prevVoicing = voice(tones, mean(slot.like.map(n => n[0])), prevVoicing);
                return Array.from({ length: slot.size }, (_, k) => {
                    const p = prevVoicing[k % prevVoicing.length] + 12 * Math.floor(k / prevVoicing.length);
                    return note(clamp(p, 0, 127), slot.like[k % slot.like.length]);
                });
            }
            const size = pick(steps);
            // Bölgenin kenarına yaklaşınca ortaya dön; diğer durumda yön serbest.
            const pull = (ladder[prev] - center) / Math.max(1, (hi - lo) / 2);
            let idx = clamp(prev + (rand() < 0.5 - pull * 0.6 ? 1 : -1) * size, 0, ladder.length - 1);
            const last = i === slots.length - 1;
            if (strong || last) {
                const wanted = bass || last ? [chord[0]] : chord;
                const inChord = all.filter(j => wanted.includes(ladder[j] % 12));
                if (inChord.length) idx = nearest(ladder[idx], inChord);
            }
            prev = idx;
            return [note(ladder[idx], slot.like.at(-1))];
        });
    };

    // Eskisiyle birebir aynı çıkarsa (kısa seçimlerde olur) yeniden dene.
    const signature = list => list.map(n => `${n[0]}:${n[1]}`).sort().join();
    let out = build();
    for (let i = 0; i < 8 && signature(out) === signature(selected); i++) out = build();
    return out;
}
