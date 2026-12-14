// MIDI Stüdyo düzenlemesi: bölümler (giriş, kıta, nakarat…), akor yazısı ve bölümlerden nota üretimi.
// Saf modül (DOM yok). Ölçü 4/4; zamanlar saniye, notalar [perde, başlangıç, bitiş, velocity, fx?].
import { STYLES, KEY_NAMES, autoChart, generate, parseChord } from "./midiGenerate.js";

export const PARTS = ["drums", "bass", "chords", "melody"];
export const SECTION_BARS = [1, 2, 4, 8, 12, 16, 32];
const ENERGY_GAIN = [0.8, 1, 1.12];
export const DRUM_KIT_FOR = { rock: "rock", jazz: "jazz", lofi: "analog", trap: "analog", edm: "electronic" };

const ALL = { drums: true, bass: true, chords: true, melody: true };
/** Bölüm türü → varsayılan uzunluk, enerji ve çalan parçalar. */
export const SECTION_TYPES = {
    intro: { bars: 4, energy: 1, parts: { ...ALL, melody: false, drums: false } },
    verse: { bars: 8, energy: 2, parts: ALL },
    pre: { bars: 4, energy: 2, parts: ALL },
    chorus: { bars: 8, energy: 3, parts: ALL },
    bridge: { bars: 8, energy: 2, parts: { ...ALL, drums: false } },
    build: { bars: 8, energy: 2, parts: { ...ALL, melody: false } },
    drop: { bars: 16, energy: 3, parts: ALL },
    break: { bars: 8, energy: 1, parts: { ...ALL, drums: false, bass: false } },
    outro: { bars: 4, energy: 1, parts: { ...ALL, melody: false } }
};

/** Hazır şarkı yapıları. "blank" boş başlar: notalar elle yazılır ya da sonradan üretilir. */
export const TEMPLATES = {
    song: ["intro", "verse", "chorus", "verse", "chorus", "bridge", "chorus", "outro"],
    loop: ["verse"],
    club: ["intro", "build", "drop", "break", "build", "drop", "outro"],
    blank: ["verse"]
};

export const barSeconds = bpm => 240 / (bpm || 120);
export const totalBars = sections => sections.reduce((s, x) => s + x.bars, 0);

/** Bölümün saniye cinsinden aralığı. */
export function sectionRange(sections, index, bpm) {
    const start = totalBars(sections.slice(0, index)) * barSeconds(bpm);
    return { start, end: start + sections[index].bars * barSeconds(bpm) };
}

/** Bölüm adları: aynı türden birden çok varsa sıra numarasıyla ("Nakarat 2"). typeName(type) yerel adı verir. */
export const sectionNames = (sections, typeName) => sections.map((s, i) => {
    const same = sections.filter(x => x.type === s.type).length;
    return same > 1 ? `${typeName(s.type)} ${sections.slice(0, i + 1).filter(x => x.type === s.type).length}` : typeName(s.type);
});

/** Bölüm başlangıçları: .mid dosyasına işaret (marker) olarak yazılır, DAW'da şarkı yapısı görünür. */
export const sectionMarkers = (sections, bpm, typeName) =>
    sectionNames(sections, typeName).map((name, i) => ({ time: sectionRange(sections, i, bpm).start, name }));

const randomSeed =() => Math.floor(Math.random() * 2 ** 31);
export const newSectionId = () => `s${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;

/** Akor yazısı → ölçü başına yazı. Ölçüler "|" ile ayrılır; "|" yoksa her akor bir ölçüdür. */
export function splitChart(text) {
    const s = String(text ?? "").trim().replace(/^\||\|$/g, "");
    if (!s) return [];
    return (s.includes("|") ? s.split("|") : s.split(/\s+/)).map(x => x.trim());
}
export const joinChart = bars => bars.join(" | ");

/** Yazının tüm akorları tanınıyor mu (boş ölçü ve "%" öncekini sürdürür). */
export const chartValid = text => splitChart(text).every(bar => {
    const chords = bar.split(/\s+/).filter(x => x && x !== "%");
    return chords.length <= 4 && chords.every(parseChord);
});

/** Akor adlarını yarım ton kaydırır (ton değiştirilince şema da taşınır). */
export function transposeChart(text, semitones) {
    return String(text ?? "").replace(/(^|[\s|/])([A-G][#b]?)/g, (_, lead, name) => {
        const pc = KEY_NAMES.indexOf(name) >= 0 ? KEY_NAMES.indexOf(name) : parseChord(name).root;
        return lead + KEY_NAMES[(((pc + semitones) % 12) + 12) % 12];
    });
}

/** Tarza uygun akor yazısı. */
export const autoChords = ({ style, key, mode }, bars, seed) => joinChart(autoChart({ style, key, mode, bars, seed }));

/** Aynı türdeki bölümler aynı tohumu ve akorları paylaşır: nakarat her gelişinde aynı duyulur. */
export function makeSection(arr, type, like) {
    const def = SECTION_TYPES[type] || SECTION_TYPES.verse;
    const twin = like || arr.sections.find(x => x.type === type);
    const bars = twin?.bars ?? def.bars;
    const seed = twin?.seed ?? randomSeed();
    return {
        id: newSectionId(), type, bars, energy: twin?.energy ?? def.energy, seed,
        parts: { ...(twin?.parts ?? def.parts) },
        chords: twin?.chords ?? autoChords(arr, bars, seed)
    };
}

/** Yeni düzenlemenin başlangıç hâli. */
export function createArrangement({ template = "song", style = "pop", key = 0, mode } = {}) {
    const st = STYLES[style] || STYLES.pop;
    const comp = st.instruments.filter(k => k !== "bass");
    const arr = {
        style, key, mode: mode || st.mode, texture: "mono", expression: true,
        parts: {
            drums: { instrument: DRUM_KIT_FOR[style] ?? "standard" },
            bass: { instrument: "bass" },
            chords: { instrument: comp[1] ?? comp[0] },
            melody: { instrument: comp[0] }
        },
        sections: []
    };
    for (const type of TEMPLATES[template] || TEMPLATES.song) arr.sections.push(makeSection(arr, type));
    return arr;
}

/** Bir bölümün tek parçasını üretir (parça bu bölümde kapalıysa boş). */
export function buildPart(arr, index, part, bpm) {
    const sec = arr.sections[index];
    if (!sec.parts[part]) return [];
    const { start, end } = sectionRange(arr.sections, index, bpm);
    const chart = splitChart(sec.chords).map(bar => bar.replace(/%/g, "").trim());
    const kind = part === "drums" ? "drums" : part === "melody" ? "melody" : "chords";
    const instrument = part === "bass" ? "bass" : arr.parts[part].instrument;
    // 0. saniyede üretilip sonra kaydırılır: üreticinin eşik hesapları başlangıca göre değişmesin, eş bölümler aynı çıksın.
    const notes = generate({
        kind, instrument, style: arr.style, key: arr.key, mode: arr.mode, bars: sec.bars, bpm, start: 0,
        seed: sec.seeds?.[part] ?? (sec.seed + PARTS.indexOf(part) * 101) % 2 ** 31,
        chords: chart.length ? chart : splitChart(autoChords(arr, sec.bars, sec.seed)),
        texture: arr.texture, expression: arr.expression
    });
    const gain = ENERGY_GAIN[sec.energy - 1] ?? 1;
    return notes.filter(n => n[1] + start < end - 0.001).map(n => {
        const out = [n[0], +(n[1] + start).toFixed(4), +Math.min(n[2] + start, end).toFixed(4), Math.min(127, Math.max(1, Math.round(n[3] * gain)))];
        if (n[4]) out.push(n[4]);
        return out;
    });
}

/** `notes` içinde [start, end) aralığında başlayanları `fresh` ile değiştirir. */
export function replaceRange(notes, { start, end }, fresh) {
    return [...notes.filter(n => n[1] < start - 0.001 || n[1] >= end - 0.001), ...fresh].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/**
 * Bölümler taşınınca, silinince, çoğaltılınca ya da boyu değişince notalar da bölümüyle gider.
 * after öğeleri kimliğini (ya da kopyaysa `from` ile asıl bölümün kimliğini) taşır.
 * Düzenlemenin sonrasına elle yazılmış notalar toplam uzunluk farkı kadar kayar.
 */
export function rearrange(notes, before, after, bpm) {
    const bar = barSeconds(bpm);
    const out = [];
    const put = (n, start, end) => out.push([n[0], +start.toFixed(4), +end.toFixed(4), ...n.slice(3)]);
    let at = 0;
    for (const s of after) {
        const i = before.findIndex(b => b.id === (s.from ?? s.id));
        const limit = at + s.bars * bar;
        if (i >= 0) {
            const src = sectionRange(before, i, bpm);
            for (const n of notes) {
                if (n[1] < src.start - 0.001 || n[1] >= src.end - 0.001) continue;
                const start = Math.max(0, n[1] - src.start + at);
                if (start < limit - 0.001) put(n, start, Math.min(n[2] - src.start + at, limit));
            }
        }
        at = limit;
    }
    const oldEnd = totalBars(before) * bar;
    for (const n of notes) if (n[1] >= oldEnd - 0.001) put(n, n[1] + at - oldEnd, n[2] + at - oldEnd);
    return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** Tempo değişince notalar ölçüdeki yerlerinde kalsın diye zamanları orantılar. */
export const retime = (notes, fromBpm, toBpm) => notes.map(n =>
    [n[0], +(n[1] * fromBpm / toBpm).toFixed(4), +(n[2] * fromBpm / toBpm).toFixed(4), ...n.slice(3)]);
