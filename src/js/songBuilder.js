// MIDI Stüdyo düzenlemesi: bölümler (giriş, kıta, nakarat…), akor yazısı ve bölümlerden nota üretimi.
// Saf modül (DOM yok). Ölçü 4/4; zamanlar saniye, notalar [perde, başlangıç, bitiş, velocity, fx?].
import { STYLES, KEY_NAMES, MODES, autoChart, generate, rng, parseChord, enrichChart, diatonicChords } from "./midiGenerate.js";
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
export const GROOVE_DEFAULTS = { swing: -1, humanize: 0, density: 2, harmony: "auto", fills: true, creativity: 60 };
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
    blank: ["verse"],
    sad: ["intro:8", "verse", "verse", "chorus", "verse", "bridge", "chorus", "outro:8"],
    happy: ["intro", "verse", "pre", "chorus", "verse", "pre", "chorus", "chorus", "outro"],
    cheerful: ["chorus", "verse", "chorus", "verse", "chorus", "solo", "chorus", "outro"],
    rhythmic: ["intro", "verse", "chorus", "break:4", "verse", "chorus", "solo", "break:4", "chorus", "outro"],
    romantic: ["intro", "verse", "pre", "chorus", "verse", "chorus", "bridge", "chorus", "outro:8"],
    calm: ["intro:8", "verse", "interlude:8", "verse", "bridge", "verse", "outro:8"],
    energetic: ["intro:8", "build", "drop", "verse", "build", "drop", "break:4", "drop", "outro"],
    mysterious: ["intro:8", "verse", "interlude:8", "build", "drop", "break", "verse", "outro:8"]
};
/** Duygu yapıları: seçilince yapıyla birlikte dizi (akorlar) ve tempo da bu duyguya ayarlanır; tarz değişmez. */
export const MOODS = {
    sad: { mode: "minor", bpm: 70 },
    happy: { mode: "major", bpm: 112 },
    cheerful: { mode: "major", bpm: 124 },
    rhythmic: { mode: "dorian", bpm: 108 },
    romantic: { mode: "major", bpm: 76 },
    calm: { mode: "major", bpm: 84 },
    energetic: { mode: "minor", bpm: 128 },
    mysterious: { mode: "phrygian", bpm: 80 }
};
export const TEMPLATE_GROUPS = {
    song: ["song", "short", "ballad", "rock", "hookfirst", "epic", "folk", "aaba"],
    dance: ["hiphop", "trap", "club", "house", "techno", "dnb", "lofi"],
    free: ["jam", "blues", "cinematic", "ambient", "gameloop", "jingle", "loop", "blank"],
    mood: Object.keys(MOODS)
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
    winds: { role: "chords", group: "harmony", instrument: "clarinet", pattern: "half" },
    brass: { role: "chords", group: "harmony", instrument: "horn", pattern: "whole" },
    strum: { role: "chords", group: "harmony", instrument: "nylon", pattern: "strum" },
    arp: { role: "chords", group: "harmony", instrument: "pluck", pattern: "arpup", octave: 1 },
    stabs: { role: "chords", group: "harmony", instrument: "synthbrass", pattern: "offbeat" },
    bass: { role: "bass", group: "low" },
    subbass: { role: "bass", group: "low", instrument: "subbass", pattern: "whole" },
    drums: { role: "drums", group: "rhythm" },
    perc: { role: "drums", group: "rhythm", pattern: "minimal" }
};
/** Ek kanal türlerinin tarz ailesindeki enstrümanı: senfonide arpej arpla, türküde kanunla çalar (synth ile değil). */
const FAMILY_KINDS = {
    soul: { lead: "sax", stabs: "brass", pad: "organ", arp: "epiano", strum: "jazzguitar", subbass: "fretless" },
    turkish: { lead: "zurna", counter: "ney", keys: "kanun", pad: "slowstrings", arp: "kanun", strum: "baglama", stabs: "strings", vocal: "choir", subbass: "bass" },
    world: { lead: "panflute", keys: "piano", pad: "strings", arp: "nylon", stabs: "brass", vocal: "choir", subbass: "bass" },
    orchestral: {
        lead: "violin", counter: "flute", vocal: "choir", keys: "piano", pad: "slowstrings", strum: "pizzicato", arp: "harp", stabs: "brass", subbass: "contrabass"
    }
};
const ACOUSTIC = { lead: "violin", pad: "slowstrings", arp: "nylon", strum: "guitar", stabs: "piano", keys: "piano", vocal: "choir", subbass: "upright" };
const BAND = { lead: "electric", pad: "rockorgan", arp: "electric", stabs: "brass", subbass: "pickbass" };
/** Ailesinden ayrılan tarzlar. */
const STYLE_KINDS = {
    ballad: { pad: "slowstrings", arp: "harp", lead: "violin", strum: "guitar", stabs: "strings", keys: "piano", subbass: "bass" },
    country: ACOUSTIC, folk: ACOUSTIC, celtic: { ...ACOUSTIC, lead: "whistle", arp: "harp" },
    rock: { ...BAND, lead: "overdrive", strum: "overdrive" }, punk: { ...BAND, lead: "overdrive", strum: "overdrive" },
    metal: { ...BAND, lead: "distortion", strum: "distortion" }, indie: { ...BAND, strum: "guitar" },
    jazz: { pad: "vibes", keys: "piano", subbass: "upright" }, blues: { lead: "electric", strum: "electric", subbass: "upright" },
    bossa: { pad: "slowstrings", strum: "nylon", arp: "nylon", lead: "flute", subbass: "upright" },
    disco: { pad: "strings", arp: "clav" }, funk: { arp: "clav" }, afrobeat: { arp: "kalimba", stabs: "brass" },
    reggae: { pad: "organ", arp: "muted" }, ambient: { arp: "bell", stabs: "softlead" }, chillout: { arp: "kalimba", stabs: "epiano" },
    baroque: { winds: "oboe" },
    chiptune: { pad: "polysynthpad", arp: "chiplead", stabs: "chiplead", lead: "chiplead" }
};
/** Kanal türünün tarzdaki varsayılan enstrümanı. */
export function kindInstrument(style, kind) {
    const family = (STYLES[style] || STYLES.pop).family;
    return STYLE_KINDS[style]?.[kind] ?? FAMILY_KINDS[family]?.[kind] ?? CHANNEL_KINDS[kind].instrument ?? defaultInstrument(style, CHANNEL_KINDS[kind].role);
}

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
    orchestra: ["melody", "counter", "lowline", "strings", "winds", "brass", "choir", "arp", "stabs", "bass", "drums"],
    full: ["melody", "vocal", "lead", "counter", "lowline", "choir", "keys", "pad", "strings", "strum", "arp", "stabs", "bass", "subbass", "drums", "perc"]
};
/** Hazır dizilimin kanalları. "Orkestra" pop gibi bir tarzda da orkestra çalgılarıyla gelir. */
export const presetChannels = (preset, style) => CHANNEL_PRESETS[preset].map(kind => ({
    kind, name: "", instrument: preset === "orchestra" && STYLES[style]?.family !== "orchestral" ? kindInstrument("symphonic", kind) : ""
}));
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

export const MAX_SEED = 2 ** 31 - 1;
export const randomSeed = () => Math.floor(Math.random() * 2 ** 31);
/** Şarkı seed'inden bölümün seed'i: aynı tür ve uzunluktaki bölümler ortaktır, seed aynı kaldıkça hiç değişmez. */
export const sectionSeed = (seed, type, bars) => {
    let h = seed ^ 0x9e3779b9;
    for (const c of `${type}:${bars}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    return Math.floor(rng(h)() * 2 ** 31);
};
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

/** Aynı türdeki bölümler aynı tohumu ve akorları paylaşır: nakarat her gelişinde aynı duyulur. */
export function makeSection(arr, type, like, length) {
    const def = SECTION_TYPES[type] || SECTION_TYPES.verse;
    // Uzunluk verilmişse yalnız aynı uzunluktaki eş bölüm ortak alınır (akor yazısı ölçü sayısına bağlı).
    const twin = like || arr.sections.find(x => x.type === type && (!length || x.bars === length));
    const bars = twin?.bars ?? length ?? def.bars;
    const seed = twin?.seed ?? (Number.isFinite(arr.seed) ? sectionSeed(arr.seed, type, bars) : randomSeed());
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

/** Bas kanalında bas ailesinin yanında sunulan alçak çalgılar. */
export const BASS_EXTRA = ["contrabass", "cello", "trombone", "piano", "organ", "synthbrass"];

/** Kanalın çalacağı enstrüman: seçilen, yoksa türünki, yoksa tarzınki. */
export const channelInstrument = (style, { kind, instrument }) => instrument || kindInstrument(style, kind);

const ORCHESTRA = ["strings", "slowstrings", "tremolo", "pizzicato", "violin", "viola", "cello", "contrabass", "choir", "horn", "brass", "trumpet", "trombone", "tuba",
    "flute", "piccolo", "oboe", "englishhorn", "clarinet", "bassoon", "harp", "piano", "harpsichord", "celesta", "glockenspiel", "tubularbell", "xylophone", "marimba"];

/**
 * Kanala şimdikinden farklı bir enstrüman seçer. anything: bütün çalgılardan; yoksa tarza uyanlardan (davul ve
 * basta aynı tarz ailesinin kit ve basları, sabit çalgılı türlerde — pad, yaylı… — aynı çalgı ailesi).
 */
export function shuffleInstrument(style, channel, anything = false, random = Math.random) {
    const st = STYLES[style] || STYLES.pop, kind = CHANNEL_KINDS[channel.kind], now = channelInstrument(style, channel);
    const all = Object.keys(INSTRUMENTS), inFamily = f => all.filter(k => INSTRUMENTS[k].family === f);
    const kin = Object.entries(STYLES).filter(([, x]) => x.family === st.family);
    let pool;
    if (kind.role === "drums") pool = anything ? DRUM_KIT_KEYS : kin.map(([k]) => DRUM_KIT_FOR[k] ?? "standard");
    else if (kind.role === "bass") pool = anything ? [...inFamily("bass"), ...BASS_EXTRA] : kin.map(([, x]) => x.bassInst || "bass");
    else if (anything) pool = all.filter(k => INSTRUMENTS[k].family !== "bass");
    else {
        const fits = st.instruments.filter(k => INSTRUMENTS[k] && INSTRUMENTS[k].family !== "bass");
        const family = kind.instrument && INSTRUMENTS[kindInstrument(style, channel.kind)].family;
        // Orkestrada seçim orkestra çalgılarıyla sınırlı kalır (arpın yerine elektro gitar gelmesin).
        const allowed = st.family === "orchestral" ? ORCHESTRA : all;
        const same = family ? fits.filter(k => INSTRUMENTS[k].family === family) : fits;
        const kinFamily = inFamily(family).filter(k => allowed.includes(k));
        pool = same.some(k => k !== now) ? same : kinFamily.some(k => k !== now) ? kinFamily : fits;
    }
    const others = [...new Set(pool)].filter(k => k !== now);
    return others.length ? others[Math.floor(random() * others.length)] : now;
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
                : kindInstrument(style, c.kind),
            ...(PARTS.includes(key) ? {} : { role: kind.role, kind: c.kind }),
            ...(kind.pattern ? { pattern: kind.pattern } : {}), ...(kind.octave ? { octave: kind.octave } : {}),
            ...(name ? { name } : {})
        }];
    }));
}

/** Kanal sınırları: en çok 16 kanal, en çok 15'i davul dışı (MIDI'nin 16 kanalından biri davula ayrılır). */
export const fitsChannels = roles => roles.length <= MAX_PARTS && roles.filter(r => r !== "drums").length <= MAX_PARTS - 1;

/**
 * Var olan düzenlemeye listenin altına bir kanal ekler; bölümlerde türünün varsayılanına göre açılır.
 * Yeni parçanın anahtarını döndürür; sınır doluysa null.
 */
export function addChannel(arr, kind, name = "") {
    const role = CHANNEL_KINDS[kind].role;
    if (!fitsChannels([...partKeys(arr).map(k => roleOf(arr, k)), role])) return null;
    const key = PARTS.includes(kind) && !arr.parts[kind] ? kind : EXTRA_KEYS.find(k => !arr.parts[k]);
    const [config] = Object.values(buildParts(arr.style, [{ kind, name }]));
    // buildParts tek kanalda temel anahtarı verir ve rol yazmaz: ek anahtarda rol ve tür gerekir.
    arr.parts = { [key]: PARTS.includes(key) ? config : { ...config, role, kind }, ...arr.parts };
    for (const s of arr.sections) s.parts[key] = (SECTION_TYPES[s.type] || SECTION_TYPES.verse).parts[role];
    return key;
}

/** Parçanın kanal türü. Türü yazılmamış eski kayıtlarda rol, enstrüman ve kalıptan bulunur; bulunamazsa null. */
export function kindOf(arr, part) {
    const p = arr.parts[part];
    if (CHANNEL_KINDS[p.kind]) return p.kind;
    if (PARTS.includes(part)) return part;
    const role = roleOf(arr, part);
    if (role === "drums") return role;
    return Object.keys(CHANNEL_KINDS).find(k => CHANNEL_KINDS[k].role === role && (CHANNEL_KINDS[k].pattern ?? "style") === (p.pattern || "style")
        && [CHANNEL_KINDS[k].instrument, kindInstrument(arr.style, k)].includes(p.instrument)) ?? null;
}

/** Tarz değişince bütün kanallar yeni tarzın enstrümanlarını alır (türü bilinmeyen kanala dokunulmaz). */
export function restyle(arr, style) {
    for (const part of partKeys(arr)) {
        const kind = kindOf(arr, part);
        if (!kind) continue;
        arr.parts[part].instrument = kindInstrument(style, kind);
        if (PARTS.includes(part)) Object.assign(arr.parts[part], { pattern: "style", octave: 0 });
    }
    arr.style = style;
}

/** Kanalı düzenlemeden çıkarır (son kanal kalır). */
export function removeChannel(arr, key) {
    if (!arr.parts[key] || partKeys(arr).length < 2) return false;
    delete arr.parts[key];
    for (const s of arr.sections) { delete s.parts[key]; if (s.seeds) delete s.seeds[key]; }
    return true;
}

/* Tarza göre kadro: temel dörtlüye eklenen katmanlar ve çaldıkları bölümler (in). */
const BIG = ["chorus", "drop", "solo"];
const AIRY = ["intro", "pre", "chorus", "bridge", "drop", "break", "interlude", "outro"];
const LIFT = ["pre", "build", "chorus", "drop"];
const layer = (kind, sections) => ({ kind, in: sections, instrument: "" });   // enstrümanı kindInstrument seçer
const FAMILY_LAYERS = {
    popRock: [layer("pad", AIRY), layer("arp", LIFT), layer("drums", BIG)],
    urban: [layer("pad", AIRY), layer("arp", LIFT), layer("drums", BIG)],
    soul: [layer("stabs", BIG), layer("pad", AIRY), layer("drums", BIG)],
    electronic: [layer("arp", LIFT), layer("pad", AIRY), layer("stabs", ["chorus", "drop"]), layer("drums", BIG)],
    turkish: [layer("strings", AIRY), layer("arp", BIG), layer("drums", BIG)],
    world: [layer("pad", AIRY), layer("arp", LIFT), layer("drums", BIG)],
    orchestral: [layer("strings", AIRY), layer("choir", BIG), layer("arp", LIFT)]
};
const STYLE_LAYERS = {
    symphonic: [
        layer("winds", ["verse", "pre", "bridge", "break", "interlude", "outro"]), layer("brass", ["intro", "build", ...BIG]),
        layer("stabs", BIG), layer("arp", ["bridge", ...LIFT])
    ],
    classical: [layer("strings", AIRY), layer("winds", ["bridge", "interlude", ...BIG]), layer("arp", LIFT)],
    baroque: [layer("strings", AIRY), layer("winds", ["bridge", "interlude", ...BIG])],
    cinematic: [layer("strings", AIRY), layer("brass", ["build", ...BIG]), layer("choir", BIG), layer("arp", LIFT)],
    epic: [layer("strings", AIRY), layer("brass", ["pre", "build", ...BIG]), layer("choir", BIG), layer("stabs", BIG), layer("arp", LIFT)],
    rock: [layer("strum", ["verse", ...BIG, "pre"]), layer("pad", ["chorus", "bridge", "outro"]), layer("drums", BIG)],
    punk: [layer("strum", BIG), layer("drums", BIG)],
    metal: [layer("strum", ["verse", ...BIG, "pre"]), layer("choir", ["chorus", "bridge", "outro"])],
    jazz: [layer("pad", ["chorus", "bridge", "outro"])],
    blues: [layer("stabs", BIG), layer("pad", ["chorus", "solo", "outro"])],
    ambient: [layer("strings", AIRY), layer("choir", ["chorus", "bridge", "build"]), layer("arp", ["build", "chorus"])]
};
/** "Tarza göre" kanal dizilimi: melodi, akor, tarzın katmanları, bas ve davul. */
export const styleChannels = style => [
    { kind: "melody" }, { kind: "chords" },
    ...(STYLE_LAYERS[style] ?? FAMILY_LAYERS[STYLES[style]?.family] ?? FAMILY_LAYERS.popRock),
    { kind: "bass" }, { kind: "drums" }
].map(c => ({ name: "", instrument: "", ...c }));

/* Aranje dengesi (kanal ses düzeyi, %): ezgi ve vokal önde, bas ve davul temel, eşlik ve katmanlar geride. */
const MIX = {
    melody: 100, vocal: 108, lead: 88, counter: 64, lowline: 62,
    chords: 70, keys: 66, pad: 46, strings: 55, choir: 50, winds: 56, brass: 54, strum: 62, arp: 48, stabs: 60,
    bass: 92, subbass: 78, drums: 88, perc: 52
};
/** Tarz ailesine, sonra tarza göre dengeden sapmalar. */
const FAMILY_MIX = {
    popRock: {},
    urban: { drums: 106, bass: 104, subbass: 96, chords: 60, keys: 58, melody: 94 },
    soul: { drums: 80, bass: 98, chords: 72, keys: 70, stabs: 66 },
    electronic: { drums: 108, bass: 100, subbass: 90, pad: 52, arp: 56, chords: 66, lead: 92 },
    turkish: { melody: 110, drums: 82, chords: 54, strings: 50, arp: 60, bass: 80 },
    world: { drums: 92, bass: 96, chords: 68 },
    orchestral: { melody: 104, strings: 80, winds: 70, brass: 72, stabs: 58, choir: 64, chords: 72, drums: 62, bass: 84, arp: 56, lowline: 76, counter: 72 }
};
const STYLE_MIX = {
    ballad: { drums: 60, chords: 82, bass: 76, pad: 48, melody: 108 },
    rock: { drums: 100, strum: 80, bass: 94, chords: 68, pad: 42 },
    punk: { drums: 104, strum: 84, bass: 96 },
    metal: { drums: 104, strum: 90, bass: 94, choir: 44 },
    jazz: { drums: 58, bass: 94, chords: 68, pad: 44 },
    bossa: { drums: 56, chords: 76, bass: 86 },
    lofi: { drums: 84, chords: 76, keys: 72, melody: 86, pad: 40 },
    ambient: { drums: 36, pad: 74, strings: 70, choir: 60, melody: 82, bass: 66, arp: 50 },
    reggae: { bass: 112, drums: 90, chords: 62 },
    dubstep: { subbass: 108, bass: 110, drums: 112 }
};
/** Kanal türünün tarzdaki ses düzeyi (0–150). */
export function mixLevel(style, kind) {
    const family = (STYLES[style] || STYLES.pop).family;
    return STYLE_MIX[style]?.[kind] ?? FAMILY_MIX[family]?.[kind] ?? MIX[kind] ?? 100;
}
/** Kanal listesinin (üstten alta) ses düzeyleri; aynı türün ikinci, üçüncü kanalı biraz daha geride durur. */
export function mixLevels(style, channels) {
    const seen = new Map();
    return (channels?.length ? channels : DEFAULT_CHANNELS).filter(c => CHANNEL_KINDS[c?.kind]).slice(0, MAX_PARTS).map(c => {
        const rank = seen.get(c.kind) || 0;
        seen.set(c.kind, rank + 1);
        return Math.round(mixLevel(style, c.kind) * Math.max(0.55, 1 - 0.18 * rank));
    });
}

/**
 * Yeni düzenlemenin başlangıç hâli. sections: [{ type, bars }] verilirse şablonun yerine geçer;
 * channels: kanal listesi (yoksa dört temel parça).
 */
export function createArrangement({ template = "song", style = "pop", key = 0, mode, sections, channels, creativity, stereo = true, seed = randomSeed() } = {}) {
    const st = STYLES[style] || STYLES.pop;
    const arr = {
        seed, style, key, mode: MODES[mode] ? mode : st.mode, texture: "mono", stereo: stereo !== false, expression: true, groove: { ...GROOVE_DEFAULTS, ...(Number.isFinite(creativity) ? { creativity: Math.min(100, Math.max(0, Math.round(creativity))) } : {}) },
        parts: buildParts(style, channels),
        sections: []
    };
    for (const { type, bars } of sections?.length ? sections : templateSections(template)) arr.sections.push(makeSection(arr, type, null, bars));
    // Katman kanalları yalnız kendi bölümlerinde çalar; yapıda o bölümlerden hiçbiri yoksa hep açık kalır.
    const keys = partKeys(arr).reverse();
    (channels ?? []).filter(c => CHANNEL_KINDS[c?.kind]).slice(0, MAX_PARTS).forEach((c, i) => {
        if (!c.in || !arr.sections.some(s => c.in.includes(s.type))) return;
        for (const s of arr.sections) if (!c.in.includes(s.type)) s.parts[keys[i]] = false;
    });
    for (const s of arr.sections) s.chords = hookChart(arr, s) ?? s.chords;
    return arr;
}

/**
 * Giriş ve çıkış çoğu şarkıda nakaratın akorlarını çalar: şarkı baştan sona tek bir bütün gibi duyulur.
 * Diğer bölümlerde ya da nakarat yoksa null.
 */
function hookChart(arr, s) {
    if (s.type !== "intro" && s.type !== "outro") return null;
    const bars = splitChart(arr.sections.find(x => x.type === "chorus" || x.type === "drop")?.chords);
    if (!bars.length) return null;
    // Çıkış nakaratın son ölçüleriyle biter (tonikte kapanır).
    const from = s.type === "outro" ? bars.length - (s.bars % bars.length || bars.length) : 0;
    return joinChart(Array.from({ length: s.bars }, (_, i) => bars[(from + i) % bars.length]));
}

const GROOVE_FIELDS = Object.keys(GROOVE_DEFAULTS);
const SONG_FIELDS = ["style", "key", "mode", "texture", "stereo", "expression", "seed"];
/** Şarkı geneli ayarlar tek düz tabloda (Şarkı sekmesindeki alanlar). */
export const songSettings = arr => ({ ...grooveOf(arr), ...Object.fromEntries(SONG_FIELDS.map(k => [k, arr[k]])) });

/**
 * Şarkı geneli ayarları (songSettings alanlarından değişenler) düzenlemeye işler. Aynı yapı, ayarlar ve seed her zaman
 * aynı şarkıyı verir: elle yazılmamış akorlar yeni ayar ve seed'le baştan kurulur. Elle yazılanlar korunur (ton değişince
 * taşınır, zenginlik değişince çevrilir); yalnız tarz ya da mod değişince hepsi yeniden yazılır. Kliplere tek tek verilmiş
 * seed'ler şarkının seed'i değişince silinir.
 */
export function applySong(arr, patch) {
    const next = { ...songSettings(arr), ...patch };
    const rewrite = next.style !== arr.style || next.mode !== arr.mode;
    const auto = new Set(arr.sections.filter(s => rewrite || s.chords === hookChart(arr, s) || s.chords === autoChords(arr, s.bars, s.seed, s.type)));
    const shift = next.key - arr.key, enrich = next.harmony !== grooveOf(arr).harmony, reseed = next.seed !== arr.seed;
    if (next.style !== arr.style) restyle(arr, next.style);
    for (const k of SONG_FIELDS) if (next[k] !== undefined) arr[k] = next[k];
    arr.groove = Object.fromEntries(GROOVE_FIELDS.map(k => [k, next[k]]));
    for (const s of arr.sections) {
        if (Number.isFinite(arr.seed)) s.seed = sectionSeed(arr.seed, s.type, s.bars);   // eski çalışmalarda şarkı seed'i yok: bölümünki kalır
        if (reseed) delete s.seeds;
        if (auto.has(s)) s.chords = autoChords(arr, s.bars, s.seed, s.type);
        else {
            if (shift) s.chords = transposeChart(s.chords, shift);
            if (enrich) s.chords = enrichChart(s.chords, next.harmony, arr.key);
        }
    }
    for (const s of auto) s.chords = hookChart(arr, s) ?? s.chords;
}

/** Kalıbın gerçekte çaldığı ritim: "style" seçiliyse tarzınki adıyla karşılaştırılabilsin. */
function playedPattern(arr, part) {
    const { pattern } = partOpts(arr, part), st = STYLES[arr.style] || STYLES.pop, role = roleOf(arr, part);
    if (pattern !== "style") return pattern;
    if (role === "bass") return st.bass ?? pattern;
    const beats = role === "chords" && st.chords === "block" ? st.rhythm?.map(h => h[1]).join() : "";
    return beats === "4" ? "whole" : beats === "2,2" ? "half" : pattern;
}

/** Aynı rol ve kalıbı paylaşan kanallar içinde bu kanalın sırası (0: asıl kanal). */
function twinRank(arr, part) {
    const role = roleOf(arr, part), pattern = playedPattern(arr, part);
    return partsByRole(arr, role).filter(k => playedPattern(arr, k) === pattern && partIndex(k) < partIndex(part)).length;
}

/**
 * İkiz kanallar aynı notaları üst üste çalmasın: her biri aynı akorların üstünde ayrı bir görev alır.
 * Akor: üst ses çizgisi → sırayla giren arpej → kalın alt sesler. Bas: notanın ikinci yarısında oktavdan cevap.
 * Davul: yalnız vurmalı eşlik (shaker, tef). Melodiler zaten kendi seed'iyle farklı.
 */
function diverge(notes, role, rank, take) {
    if (!rank || role === "melody") return notes;
    const rand = Number.isFinite(take) ? rng(take) : () => 0;
    const move = (n, pitch, start = n[1], end = n[2]) => [pitch > 127 ? pitch - 12 : pitch < 0 ? pitch + 12 : pitch, +start.toFixed(4), +end.toFixed(4), ...n.slice(3)];
    if (role === "drums") {
        const shaker = rank % 2 ? 70 : 54;
        // Yeniden üretimde vuruşların bir kısmı susar: zil kalıbı düz olan tarzda da ritim değişsin.
        return notes.filter(n => [42, 46, 51, 54, 70].includes(n[0]) && rand() < 0.8).map(n => move(n, shaker));
    }
    if (role === "bass") return notes.map(n => move(n, n[0] + 12, (n[1] + n[2]) / 2));
    // Birlikte başlayan notalar bir akordur (gitar vuruşundaki küçük gecikmeler dahil).
    const chords = [];
    for (const n of notes) {
        const last = chords[chords.length - 1];
        if (last && n[1] - last[0][1] < 0.1) last.push(n);
        else chords.push([n]);
    }
    const kind = (rank - 1) % 3;
    return chords.flatMap(chord => {
        const c = [...chord].sort((a, b) => a[0] - b[0]);
        if (kind === 0) {
            // Tek sesli çizgi akorun üst sesidir; yeniden üretimde bazı akorlarda başka bir akor sesine geçer.
            const n = c[rand() > 0.6 ? Math.floor(rand() * c.length) : c.length - 1];
            return [move(n, n[0] + 12)];
        }
        if (kind === 2) return c.slice(0, 2).map(n => move(n, n[0] - 12));
        const start = c[0][1], step = (Math.max(...c.map(n => n[2])) - start) / c.length;
        return c.map((n, i) => move(n, n[0], start + i * step, start + (i + 1) * step));
    });
}

/** Belli bir tarzın adını taşıyan hazır yapı ve dizilimler: tarzı henüz seçmemiş kullanıcıda tarzı da belirler. */
export const TEMPLATE_STYLES = { rock: "rock", ballad: "ballad", hiphop: "hiphop", trap: "trap", club: "edm", house: "house", techno: "techno", dnb: "dnb", lofi: "lofi",
    blues: "blues", cinematic: "cinematic", ambient: "ambient", folk: "folk" };
export const PRESET_STYLES = { rock: "rock", lofi: "lofi", electronic: "edm", orchestra: "symphonic" };

const isHook = s => s?.type === "chorus" || s?.type === "drop";

/**
 * Bölümler arası aranje hamleleri (notalar 0. saniyeye göre):
 * - giriş katman katman açılır: bas ikinci yarıda girer,
 * - nakarat ya da drop öncesi hazırlığın son vuruşunda bas ve akor susar,
 * - son bölüm çıkışsa son ölçü uzun tutulan bir kapanış akorudur.
 */
function arrangeMoves(notes, arr, index, role, bpm) {
    const sec = arr.sections[index];
    const bar = barSeconds(bpm), beat = bar / 4, len = sec.bars * bar;
    if (sec.type === "intro" && sec.bars >= 4 && role === "bass") return notes.filter(n => n[1] >= len / 2 - 0.05);
    if (["pre", "build"].includes(sec.type) && isHook(arr.sections[index + 1]) && (role === "bass" || role === "chords")) {
        const stop = len - beat;
        return notes.filter(n => n[1] < stop - 0.02).map(n => (n[2] > stop ? [n[0], n[1], +stop.toFixed(4), ...n.slice(3)] : n));
    }
    if (sec.type !== "outro" || index !== arr.sections.length - 1 || !index) return notes;
    const last = len - bar;
    const before = notes.filter(n => n[1] < last - 0.02).map(n => (n[2] > last ? [n[0], n[1], +last.toFixed(4), ...n.slice(3)] : n));
    const tail = notes.filter(n => n[1] >= last - 0.02);
    if (role === "drums") return tail.length ? [...before, [36, last, last + 0.2, 100], [49, last, last + 0.2, 96]] : before;
    const first = tail.filter(n => n[1] < (role === "chords" ? last + bar / 2 : tail[0][1] + 0.02));
    const held = new Map(first.map(n => [n[0], [n[0], n[1], +(len - 0.02).toFixed(4), ...n.slice(3)]]));
    return [...before, ...held.values()];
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
    // Son nakarat büyür: ezgi armonili çalar.
    const finale = isHook(sec) && !arr.sections.slice(index + 1).some(s => s.type === sec.type) && arr.sections.slice(0, index).some(s => s.type === sec.type);
    // 0. saniyede üretilip sonra kaydırılır: üreticinin eşik hesapları başlangıca göre değişmesin, eş bölümler aynı çıksın.
    const notes = generate({
        kind, instrument, style: arr.style, key: arr.key, mode: arr.mode, bars: sec.bars, bpm, start: 0,
        seed: sec.seeds?.[part] ?? (sec.seed + partIndex(part) * 101) % 2 ** 31,
        chords: chart.length ? chart : splitChart(autoChords(arr, sec.bars, sec.seed, sec.type)),
        take: sec.seeds?.[part],   // yalnız yeniden üretilmiş kliplerde
        texture: finale ? "poly" : arr.texture, stereo: arr.stereo === true, expression: arr.expression, role, pattern, section: sec.type,
        swing: g.swing, humanize: g.humanize, density: g.density, fills: g.fills, energy: sec.energy, creativity: g.creativity
    });
    const gain = ENERGY_GAIN[sec.energy - 1] ?? 1;
    const shift = role === "drums" ? 0 : octave * 12;
    return arrangeMoves(diverge(notes, role, twinRank(arr, part), sec.seeds?.[part]), arr, index, role, bpm).filter(n => n[1] + start < end - 0.001 && n[0] + shift >= 0 && n[0] + shift <= 127).map(n => {
        const out = [n[0] + shift, +(n[1] + start).toFixed(4), +Math.min(n[2] + start, end).toFixed(4), Math.min(127, Math.max(1, Math.round(n[3] * gain)))];
        if (n[4]) out.push(n[4]);
        return out;
    });
}

/** Notaların duyulur kimliği: perde ve zaman (şiddet farkı yeni bir üretim sayılmaz). */
const signature = notes => notes.map(n => `${n[0]}:${n[1].toFixed(2)}:${n[2].toFixed(1)}`).join();
const seen = new Map();   // "bölüm:parça" → bu oturumda duyulmuş sonuçlar

/**
 * Bölümün verilen parçalarına yeni seed verir; diğer parça ve bölümlere dokunmaz. Sonuç şimdikinden farklıdır ve
 * mümkünse bu klip için daha önce de üretilmemiştir: "yeniden üret" her basışta başka bir şey çalar.
 */
export function reroll(arr, index, parts, random = randomSeed) {
    const sec = arr.sections[index];
    for (const part of parts) {
        if (!sec.parts[part]) continue;
        const key = `${sec.id}:${part}`;
        const take = () => signature(buildPart(arr, index, part, 120));
        const now = take(), heard = seen.get(key) ?? new Set();
        heard.add(now);
        let fallback = null, seed = null;
        for (let i = 0; i < 16 && seed === null; i++) {
            const s = random();
            sec.seeds = { ...sec.seeds, [part]: s };
            const sign = take();
            if (!heard.has(sign)) seed = s;
            else if (sign !== now) fallback ??= s;
        }
        if (seed === null) heard.clear();   // çeşitler tükendi: baştan başlanır
        sec.seeds[part] = seed ?? fallback ?? random();
        heard.add(take());
        seen.set(key, heard);
    }
}

/** Şarkının verilen parçalarını yeniler; eş bölümler (ör. bütün nakaratlar) yine birbirinin aynısı kalır. */
export function rerollSong(arr, parts) {
    const twins = new Map();
    arr.sections.forEach((sec, i) => {
        const id = `${sec.type}:${sec.bars}:${sec.chords}`;
        for (const part of parts) {
            const key = `${id}:${part}`;
            if (!twins.has(key)) {
                if (!sec.parts[part]) continue;
                reroll(arr, i, [part]);
                twins.set(key, sec.seeds[part]);
            } else sec.seeds = { ...sec.seeds, [part]: twins.get(key) };
        }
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
