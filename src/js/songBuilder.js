// MIDI Stüdyo düzenlemesi: bölümler (giriş, kıta, nakarat…), akor yazısı ve bölümlerden nota üretimi.
// Saf modül (DOM yok). Ölçü 4/4; zamanlar saniye, notalar [perde, başlangıç, bitiş, velocity, fx?].
import { STYLES, KEY_NAMES, MODES, autoChart, generate, parseChord, enrichChart, diatonicChords } from "./midiGenerate.js";
import { INSTRUMENTS, DRUM_KIT_KEYS } from "./midiPreview.js";

/** Dört temel parça (eski çalışmalar ve varsayılan kanallar); her temel parçanın anahtarı aynı zamanda rolüdür. */
export const PARTS = ["drums", "bass", "chords", "melody"];
export const ROLES = PARTS;
/** Bir çalışmada en çok 16 kanal (MIDI'nin 16 kanalı); ek kanalların anahtarı p5…p20 (kanal sayısı yine 16 ile sınırlı). */
export const MAX_PARTS = 16;
export const EXTRA_KEYS = Array.from({ length: MAX_PARTS }, (_, i) => `p${i + PARTS.length + 1}`);
/** Parçaların anahtarları (üretim ve iz sırası). Arayüzde bunun tersi gösterilir: melodi üstte, davul altta. */
export const partKeys = arr => Object.keys(arr.parts);
export const displayParts = arr => partKeys(arr).reverse();
/** Parçanın rolü: hangi üreticinin çalıştığını belirler (eski kayıtlarda anahtarın kendisi). */
export const roleOf = (arr, part) => (ROLES.includes(arr.parts[part]?.role) ? arr.parts[part].role : part);
/** Verilen rollerdeki parçaların anahtarları. */
export const partsByRole = (arr, ...roles) => partKeys(arr).filter(k => roles.includes(roleOf(arr, k)));
const partIndex = part => (PARTS.includes(part) ? PARTS.indexOf(part) : Number(part.slice(1)) - 1);
export const SECTION_BARS = [1, 2, 4, 8, 12, 16, 32];
const ENERGY_GAIN = [0.8, 1, 1.12];
/** Tarzın davul kiti (yoksa standart). */
export const DRUM_KIT_FOR = Object.fromEntries(Object.entries(STYLES).filter(([, st]) => st.kit).map(([k, st]) => [k, st.kit]));

/** Şarkı geneli çalış ayarları ve varsayılanları (eski kayıtlarda alan yoksa bunlar geçerli). */
export const GROOVE_DEFAULTS = { swing: -1, humanize: 50, density: 2, harmony: "auto", fills: true, creativity: 60 };
export const grooveOf = arr => ({ ...GROOVE_DEFAULTS, ...arr?.groove });
export const OCTAVES = [-2, -1, 0, 1, 2];
/** Parçanın ayarları: kalıp ("style" = tarzınki) ve oktav kayması. */
export const partOpts = (arr, part) => ({ pattern: arr.parts[part]?.pattern || "style", octave: arr.parts[part]?.octave || 0 });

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
    solo: { bars: 8, energy: 3, parts: ALL },
    interlude: { bars: 4, energy: 1, parts: { ...ALL, melody: false, drums: false } },
    outro: { bars: 4, energy: 1, parts: { ...ALL, melody: false } }
};

/**
 * Hazır şarkı yapıları. Öğe "tür" ya da "tür:ölçü" (ölçü yoksa türün varsayılanı). "blank" boş başlar: notalar elle yazılır
 * ya da sonradan üretilir. Gruplar giriş ekranındaki süzgeç sekmeleridir.
 */
export const TEMPLATES = {
    song: ["intro", "verse", "chorus", "verse", "chorus", "bridge", "chorus", "outro"],
    short: ["intro", "verse", "chorus", "verse", "chorus", "outro"],
    ballad: ["intro", "verse", "pre", "chorus", "verse", "pre", "chorus", "bridge", "chorus", "outro"],
    rock: ["intro", "verse", "pre", "chorus", "verse", "pre", "chorus", "solo", "chorus", "outro"],
    hookfirst: ["chorus", "verse", "chorus", "verse", "pre", "chorus", "bridge", "chorus", "outro"],
    epic: ["intro", "verse", "pre", "chorus", "verse", "pre", "chorus", "bridge", "solo", "chorus", "chorus", "outro"],
    folk: ["intro", "verse", "interlude", "verse", "interlude", "verse", "outro"],
    aaba: ["verse", "verse", "bridge", "verse"],
    hiphop: ["intro", "verse", "chorus", "verse", "chorus", "verse", "chorus", "outro"],
    trap: ["intro:4", "chorus:8", "verse:16", "chorus:8", "verse:16", "chorus:8", "outro:4"],
    club: ["intro", "build", "drop", "break", "build", "drop", "outro"],
    house: ["intro:16", "build:8", "drop:16", "break:16", "build:8", "drop:16", "outro:16"],
    techno: ["intro:16", "drop:32", "break:16", "build:8", "drop:32", "outro:16"],
    dnb: ["intro:8", "build:8", "drop:32", "break:16", "build:8", "drop:32", "outro:8"],
    lofi: ["intro", "verse", "interlude", "verse", "interlude", "outro"],
    jam: ["intro", "verse", "solo", "interlude", "verse", "solo", "outro"],
    blues: ["intro:4", "verse:12", "verse:12", "solo:12", "verse:12", "outro:4"],
    cinematic: ["intro:8", "build:16", "drop:16", "break:8", "build:8", "drop:16", "outro:8"],
    ambient: ["intro:8", "break:16", "build:16", "break:16", "outro:8"],
    gameloop: ["intro:4", "verse:16", "build:8", "chorus:16"],
    jingle: ["verse:4", "chorus:4", "outro:2"],
    loop: ["verse"],
    blank: ["verse"]
};
export const TEMPLATE_GROUPS = {
    song: ["song", "short", "ballad", "rock", "hookfirst", "epic", "folk", "aaba"],
    dance: ["hiphop", "trap", "club", "house", "techno", "dnb", "lofi"],
    free: ["jam", "blues", "cinematic", "ambient", "gameloop", "jingle", "loop", "blank"]
};
/** Şablonu [{ type, bars }] listesine açar. */
export const templateSections = key => (TEMPLATES[key] || TEMPLATES.song).map(item => {
    const [type, bars] = item.split(":");
    return { type, bars: Number(bars) || SECTION_TYPES[type].bars };
});
export const MAX_PLAN = 32;

/**
 * Kanal türleri: bir rol (hangi üretici çalışır) ile varsayılan enstrüman, kalıp ve oktav. instrument yoksa
 * tarzın o role seçtiği enstrüman kullanılır.
 */
export const CHANNEL_KINDS = {
    melody: { role: "melody", group: "lead" },
    lead: { role: "melody", group: "lead", instrument: "lead", octave: 1 },
    counter: { role: "melody", group: "lead", instrument: "flute", octave: 1 },
    lowline: { role: "melody", group: "lead", instrument: "cello", octave: -1 },
    vocal: { role: "melody", group: "lead", instrument: "synthvoice" },
    chords: { role: "chords", group: "harmony" },
    keys: { role: "chords", group: "harmony", instrument: "epiano", pattern: "half" },
    pad: { role: "chords", group: "harmony", instrument: "pad", pattern: "whole" },
    strings: { role: "chords", group: "harmony", instrument: "strings", pattern: "whole" },
    choir: { role: "chords", group: "harmony", instrument: "choir", pattern: "whole" },
    strum: { role: "chords", group: "harmony", instrument: "nylon", pattern: "strum" },
    arp: { role: "chords", group: "harmony", instrument: "pluck", pattern: "arpup", octave: 1 },
    stabs: { role: "chords", group: "harmony", instrument: "synthbrass", pattern: "offbeat" },
    bass: { role: "bass", group: "low" },
    subbass: { role: "bass", group: "low", instrument: "subbass", pattern: "whole" },
    drums: { role: "drums", group: "rhythm" },
    perc: { role: "drums", group: "rhythm", pattern: "minimal" }
};
export const KIND_GROUPS = ["lead", "harmony", "low", "rhythm"];
/** Hazır kanal dizilimleri (üstten alta; en çok 16 kanal). */
export const CHANNEL_PRESETS = {
    quartet: ["melody", "chords", "bass", "drums"],
    trio: ["melody", "bass", "drums"],
    duo: ["melody", "chords"],
    band: ["vocal", "keys", "strum", "pad", "bass", "drums"],
    rock: ["lead", "strum", "keys", "bass", "drums"],
    lofi: ["melody", "keys", "pad", "bass", "drums"],
    electronic: ["lead", "arp", "stabs", "pad", "subbass", "bass", "drums", "perc"],
    orchestra: ["melody", "counter", "lowline", "strings", "choir", "arp", "stabs", "keys", "chords", "bass", "subbass", "drums"],
    full: ["melody", "vocal", "lead", "counter", "lowline", "choir", "keys", "pad", "strings", "strum", "arp", "stabs", "bass", "subbass", "drums", "perc"]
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
export const autoChords = (arr, bars, seed, section) =>
    joinChart(autoChart({ style: arr.style, key: arr.key, mode: arr.mode, bars, seed, harmony: grooveOf(arr).harmony, section, creativity: grooveOf(arr).creativity }));

/** Bütün bölümlerin akorlarını yeni zenginliğe çevirir (yürüyüş aynı kalır). */
export const enrichAll = (arr, harmony) => { for (const s of arr.sections) s.chords = enrichChart(s.chords, harmony, arr.key); };

/** Aynı türdeki bölümler aynı tohumu ve akorları paylaşır: nakarat her gelişinde aynı duyulur. */
export function makeSection(arr, type, like, length) {
    const def = SECTION_TYPES[type] || SECTION_TYPES.verse;
    // Uzunluk verilmişse yalnız aynı uzunluktaki eş bölüm ortak alınır (akor yazısı ölçü sayısına bağlı).
    const twin = like || arr.sections.find(x => x.type === type && (!length || x.bars === length));
    const bars = twin?.bars ?? length ?? def.bars;
    const seed = twin?.seed ?? randomSeed();
    return {
        id: newSectionId(), type, bars, energy: twin?.energy ?? def.energy, seed,
        parts: Object.fromEntries(partKeys(arr).map(k => [k, twin?.parts?.[k] ?? def.parts[roleOf(arr, k)] ?? false])),
        chords: twin?.chords ?? autoChords(arr, bars, seed, type)
    };
}

/** Tarzın bir role seçtiği enstrüman. */
export function defaultInstrument(style, role) {
    const st = STYLES[style] || STYLES.pop;
    const comp = st.instruments.filter(k => INSTRUMENTS[k] && INSTRUMENTS[k].family !== "bass");
    return { drums: DRUM_KIT_FOR[style] ?? "standard", bass: st.bassInst || "bass", chords: comp[1] ?? comp[0], melody: comp[0] }[role];
}

/** Varsayılan kanallar: dört temel parça (üstten alta). */
export const DEFAULT_CHANNELS = [{ kind: "melody" }, { kind: "chords" }, { kind: "bass" }, { kind: "drums" }];

/**
 * Kanal listesinden (üstten alta; { kind, name?, instrument? }) parça tablosu kurar. Temel türlerin ilk kanalı kendi
 * anahtarını (drums, bass…) alır, diğerleri p5…p16. Tablo iz sırasına göre (alttan üste) dizilir.
 */
export function buildParts(style, channels) {
    const list = (channels?.length ? channels : DEFAULT_CHANNELS).filter(c => CHANNEL_KINDS[c?.kind]).slice(0, MAX_PARTS);
    const extra = [...EXTRA_KEYS];
    const taken = new Set();
    const keyed = list.map(c => {
        const key = PARTS.includes(c.kind) && !taken.has(c.kind) ? c.kind : extra.shift();
        taken.add(key);
        return [key, c];
    });
    return Object.fromEntries(keyed.reverse().map(([key, c]) => {
        const kind = CHANNEL_KINDS[c.kind];
        const name = String(c.name ?? "").trim().slice(0, 40);
        return [key, {
            instrument: (kind.role === "drums" ? DRUM_KIT_KEYS : Object.keys(INSTRUMENTS)).includes(c.instrument) ? c.instrument
                : kind.instrument || defaultInstrument(style, kind.role),
            ...(PARTS.includes(key) ? {} : { role: kind.role }),
            ...(kind.pattern ? { pattern: kind.pattern } : {}), ...(kind.octave ? { octave: kind.octave } : {}),
            ...(name ? { name } : {})
        }];
    }));
}

/**
 * Yeni düzenlemenin başlangıç hâli. sections: [{ type, bars }] verilirse şablonun yerine geçer;
 * channels: kanal listesi (yoksa dört temel parça).
 */
export function createArrangement({ template = "song", style = "pop", key = 0, mode, sections, channels, creativity, stereo = true } = {}) {
    const st = STYLES[style] || STYLES.pop;
    const arr = {
        style, key, mode: MODES[mode] ? mode : st.mode, texture: "mono", stereo: stereo !== false, expression: true, groove: { ...GROOVE_DEFAULTS, ...(Number.isFinite(creativity) ? { creativity: Math.min(100, Math.max(0, Math.round(creativity))) } : {}) },
        parts: buildParts(style, channels),
        sections: []
    };
    for (const { type, bars } of sections?.length ? sections : templateSections(template)) arr.sections.push(makeSection(arr, type, null, bars));
    // Giriş ve çıkış çoğu şarkıda nakaratın akorlarını çalar: şarkı baştan sona tek bir bütün gibi duyulur.
    const hook = arr.sections.find(s => s.type === "chorus" || s.type === "drop");
    if (hook) for (const s of arr.sections) {
        if (s.type !== "intro" && s.type !== "outro") continue;
        const bars = splitChart(hook.chords);
        // Çıkış nakaratın son ölçüleriyle biter (tonikte kapanır).
        const from = s.type === "outro" ? bars.length - (s.bars % bars.length || bars.length) : 0;
        s.chords = joinChart(Array.from({ length: s.bars }, (_, i) => bars[(from + i) % bars.length]));
    }
    return arr;
}

/** Bir bölümün tek parçasını üretir (parça bu bölümde kapalıysa boş). */
export function buildPart(arr, index, part, bpm) {
    const sec = arr.sections[index];
    if (!sec.parts[part]) return [];
    const role = roleOf(arr, part);
    const { start, end } = sectionRange(arr.sections, index, bpm);
    const chart = splitChart(sec.chords).map(bar => bar.replace(/%/g, "").trim());
    const kind = role === "drums" ? "drums" : role === "melody" ? "melody" : "chords";
    const instrument = arr.parts[part].instrument;
    const g = grooveOf(arr), { pattern, octave } = partOpts(arr, part);
    // 0. saniyede üretilip sonra kaydırılır: üreticinin eşik hesapları başlangıca göre değişmesin, eş bölümler aynı çıksın.
    const notes = generate({
        kind, instrument, style: arr.style, key: arr.key, mode: arr.mode, bars: sec.bars, bpm, start: 0,
        seed: sec.seeds?.[part] ?? (sec.seed + partIndex(part) * 101) % 2 ** 31,
        chords: chart.length ? chart : splitChart(autoChords(arr, sec.bars, sec.seed, sec.type)),
        texture: arr.texture, stereo: arr.stereo === true, expression: arr.expression, role, pattern, section: sec.type,
        swing: g.swing, humanize: g.humanize, density: g.density, fills: g.fills, energy: sec.energy, creativity: g.creativity
    });
    const gain = ENERGY_GAIN[sec.energy - 1] ?? 1;
    const shift = role === "drums" ? 0 : octave * 12;
    return notes.filter(n => n[1] + start < end - 0.001 && n[0] + shift >= 0 && n[0] + shift <= 127).map(n => {
        const out = [n[0] + shift, +(n[1] + start).toFixed(4), +Math.min(n[2] + start, end).toFixed(4), Math.min(127, Math.max(1, Math.round(n[3] * gain)))];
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

/**
 * Bir melodiye uyan akor yürüyüşü: ölçü başına, tonun dizisel üçlülerinden melodinin en çok vurguladığı
 * seslere oturanı seçer (ilk vuruştaki ve uzun sesler daha ağır basar). Melodi susan ölçüde önceki akor sürer.
 * notes 0. saniyeden ölçüye hizalı; dönüş: ölçü başına bir akor adı.
 */
export function harmonize(notes, { key = 0, mode = "major", bars, bpm }) {
    const scale = MODES[mode] || MODES.major, bar = barSeconds(bpm), beat = bar / 4;
    const chords = diatonicChords(key, mode).map(c => {
        const root = parseChord(c.triad).root;
        const d = scale.findIndex(x => (key + x) % 12 === root);
        return { name: c.triad, root, tones: [0, 2, 4].map(i => (key + scale[(d + i) % 7]) % 12) };
    });
    const tonic = chords[0]?.name ?? KEY_NAMES[key];
    const out = [];
    for (let b = 0; b < bars; b++) {
        const from = b * bar, to = from + bar, w = Array(12).fill(0);
        for (const n of notes) {
            const len = Math.min(n[2], to) - Math.max(n[1], from);
            if (len <= 0) continue;
            const at = n[1] - from;
            const strong = at > -0.02 && at < beat ? 1.5 : at > 2 * beat - 0.02 && at < 3 * beat ? 1.2 : 1;
            w[n[0] % 12] += len * strong;
        }
        const total = w.reduce((a, v) => a + v, 0);
        const prev = out[b - 1];
        if (!total || !chords.length) { out.push(prev ?? tonic); continue; }
        let best = tonic, top = -Infinity;
        for (const c of chords) {
            let score = 0;
            for (let pc = 0; pc < 12; pc++) score += c.tones.includes(pc) ? w[pc] * (pc === c.root ? 1.3 : 1) : -0.5 * w[pc];
            if (c.name === prev) score += total * 0.15;
            if (c.name === tonic) score += total * 0.05;
            if (score > top) { top = score; best = c.name; }
        }
        out.push(best);
    }
    return out;
}
