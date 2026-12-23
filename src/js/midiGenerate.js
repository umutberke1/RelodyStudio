// MIDI oluşturma: seçilen tarz, ton ve enstrümana göre kural tabanlı melodi ya da akor üretir.
// Saf modül (DOM yok): notalar [perde, başlangıç sn, bitiş sn, velocity] biçiminde döner.
import { INSTRUMENTS } from "./midiPreview.js";

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
/**
 * Diziler (modlar). Hepsi yedi seslidir: üretici dizi dereceleriyle çalışır. Makamlar durak sesinden başlayarak
 * en yakın yarım tonlara yuvarlanmıştır; koma ve çeyrek sesler MICROTONES ile eklenir.
 */
export const MODES = {
    // Majör üçlülüler
    major: MAJOR, mixolydian: [0, 2, 4, 5, 7, 9, 10], lydian: [0, 2, 4, 6, 7, 9, 11], hicaz: [0, 1, 4, 5, 7, 8, 10],
    // Minör üçlülüler
    minor: MINOR, harmonic: [0, 2, 3, 5, 7, 8, 11], melodic: [0, 2, 3, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], dorian4: [0, 2, 3, 6, 7, 9, 10], neapolitan: [0, 1, 3, 5, 7, 8, 11],
    // Diğer batı dizileri
    harmonicMajor: [0, 2, 4, 5, 7, 8, 11], mixolydianb6: [0, 2, 4, 5, 7, 8, 10], lydianDominant: [0, 2, 4, 6, 7, 9, 10], lydianAug: [0, 2, 4, 6, 8, 9, 11],
    persian: [0, 1, 4, 5, 6, 8, 11], locrian: [0, 1, 3, 5, 6, 8, 10], locrian2: [0, 2, 3, 5, 6, 8, 10], dorianb2: [0, 1, 3, 5, 7, 9, 10],
    neapolitanMajor: [0, 1, 3, 5, 7, 9, 11], hungarian: [0, 2, 3, 6, 7, 8, 11],
    // Makamlar (hicaz yukarıda)
    rast: MAJOR, ussak: MINOR, huseyni: [0, 2, 3, 5, 7, 9, 10], nihavend: [0, 2, 3, 5, 7, 8, 11], kurdi: [0, 1, 3, 5, 7, 8, 10],
    uzzal: [0, 1, 4, 5, 7, 9, 10], hicazkar: [0, 1, 4, 5, 7, 8, 11], segah: [0, 1, 3, 5, 7, 8, 10], huzzam: [0, 1, 3, 4, 7, 8, 10],
    saba: [0, 2, 3, 4, 7, 8, 10], nikriz: [0, 2, 3, 6, 7, 9, 10], neveser: [0, 2, 3, 6, 7, 8, 11], karcigar: [0, 2, 3, 5, 6, 9, 10],
    suzinak: [0, 2, 4, 5, 7, 8, 11],
    // Arap makamları (çeyrek sesli)
    bayati: [0, 2, 3, 5, 7, 8, 10], arabicRast: [0, 2, 4, 5, 7, 9, 11]
};
/**
 * Derece başına yarım tondan sapma (cent): Türk makamlarında koma (1 koma ≈ 22,6 cent; uşşak, hüseyni, saba ve
 * karcığarın ikinci sesi icradaki gibi daha pes), Arap makamlarında çeyrek ses. Yalnız turkish ailesindeki tarzlarda.
 */
const MICROTONES = {
    rast: [0, 4, -15, -2, 2, 6, -13], ussak: [0, -40, -6, -2, 2, -8, -4], huseyni: [0, -40, -6, -2, 2, -17, -4],
    nihavend: [0, 4, -6, -2, 2, -8, -13], kurdi: [0, -10, -6, -2, 2, -8, -4], hicaz: [0, 13, -15, -2, 2, -8, -4],
    uzzal: [0, 13, -15, -2, 2, -17, -4], hicazkar: [0, 13, -15, -2, 2, 15, -13], segah: [0, 13, 17, -2, 2, 15, -13],
    huzzam: [0, 13, 17, 30, 2, 15, 0], saba: [0, -40, -6, 8, 2, -8, -4], nikriz: [0, 4, 17, -11, 2, -17, -4],
    neveser: [0, 4, 17, -11, 2, 15, -13], karcigar: [0, -40, -6, -2, 11, -17, -4], suzinak: [0, 4, -15, -2, 2, 15, -13],
    bayati: [0, -50, 0, 0, 0, 0, 0], arabicRast: [0, 0, -50, 0, 0, 0, -50]
};
/** Bu kadar (ve fazla) sapan ses 12 perdelik akora karışmaz: akorda atlanır, ezgi ve bas komalı çalar. */
const CLASH_CENTS = 30;
const MAKAMS = ["rast", "ussak", "huseyni", "nihavend", "kurdi", "hicaz", "uzzal", "hicazkar", "segah", "huzzam", "saba", "nikriz", "neveser", "karcigar", "suzinak", "bayati", "arabicRast"];
export const MODE_KEYS = Object.keys(MODES);
const scaleOf = mode => MODES[mode] || MAJOR;
/** Dizinin üçlüsü küçük mü (tonik akoru minör)? */
export const isMinorMode = mode => scaleOf(mode)[2] === 3;
/** Dizi seçimi üç gruptur: majör, minör ve makamlar. */
export const MODE_GROUPS = {
    major: MODE_KEYS.filter(m => !isMinorMode(m) && !MAKAMS.includes(m)),
    minor: MODE_KEYS.filter(m => isMinorMode(m) && !MAKAMS.includes(m)),
    makam: MAKAMS
};
/** Tarza uygun diziler (dizi menüsünde yalnız bunlar görünür). */
export const STYLE_MODES = Object.fromEntries(Object.entries({
    pop: "major minor mixolydian lydian dorian harmonic",
    ballad: "major minor harmonic melodic lydian harmonicMajor",
    rock: "major minor mixolydian dorian phrygian",
    metal: "minor phrygian harmonic locrian hicaz hungarian hicazkar",
    country: "major mixolydian minor dorian",
    punk: "major minor mixolydian",
    indie: "major minor mixolydian lydian dorian",
    folk: "major mixolydian dorian minor",
    kpop: "major minor lydian harmonic dorian",
    hiphop: "minor dorian phrygian harmonic major",
    trap: "minor phrygian harmonic hicaz locrian hungarian",
    rnb: "major minor dorian mixolydian lydian melodic",
    lofi: "major dorian minor lydian mixolydian",
    reggaeton: "minor harmonic phrygian hicaz major",
    afrobeat: "major minor mixolydian dorian lydian",
    drill: "minor phrygian harmonic locrian hungarian",
    dancehall: "minor major harmonic phrygian",
    funk: "dorian mixolydian minor lydianDominant",
    gospel: "major mixolydian minor dorian harmonicMajor",
    jazz: "major minor dorian mixolydian lydian melodic harmonic lydianDominant lydianAug locrian locrian2 dorianb2",
    blues: "mixolydian dorian minor major dorian4",
    bossa: "major minor melodic dorian lydian harmonic",
    disco: "major minor dorian mixolydian",
    soul: "major minor dorian mixolydian",
    neosoul: "major dorian minor lydian melodic mixolydian",
    edm: "minor major phrygian dorian harmonic lydian",
    house: "minor dorian mixolydian major",
    techno: "minor phrygian locrian dorian harmonic",
    dnb: "minor dorian phrygian harmonic",
    synthwave: "minor dorian mixolydian major lydian",
    ambient: "major minor lydian dorian lydianAug mixolydianb6 harmonicMajor",
    trance: "minor harmonic major phrygian dorian",
    dubstep: "minor phrygian harmonic locrian hicaz",
    chillout: "major lydian dorian minor mixolydian",
    chiptune: "major minor mixolydian lydian harmonic",
    turkpop: "minor harmonic major dorian nihavend kurdi hicaz",
    turkish: "hicaz uzzal hicazkar neveser suzinak",
    thm: "huseyni ussak kurdi hicaz rast segah huzzam saba nikriz karcigar",
    tsm: "nihavend rast ussak huseyni kurdi hicaz uzzal hicazkar segah huzzam saba nikriz neveser karcigar suzinak",
    arabesque: "hicaz kurdi nihavend hicazkar segah huzzam saba harmonic minor",
    arabic: "bayati arabicRast hicaz hicazkar saba segah kurdi nihavend",
    latin: "minor harmonic major dorian mixolydian hicaz",
    reggae: "major minor mixolydian dorian",
    amapiano: "minor dorian major",
    cumbia: "minor harmonic major dorian",
    bachata: "major minor harmonic",
    flamenco: "phrygian hicaz harmonic hicazkar minor",
    celtic: "dorian mixolydian major minor",
    bollywood: "harmonic hicaz hicazkar persian dorian major",
    symphonic: "minor major harmonic melodic harmonicMajor dorian neapolitan",
    cinematic: "minor harmonic phrygian lydian major mixolydianb6 hungarian neapolitan lydianAug",
    classical: "major minor harmonic melodic neapolitan neapolitanMajor harmonicMajor",
    baroque: "major minor harmonic melodic neapolitan",
    epic: "minor harmonic phrygian lydian mixolydianb6 hungarian"
}).map(([style, list]) => [style, list.split(" ")]));
/** Tarzın dizileri, gruplarıyla: [[grup, diziler]]. keep: tarza uymasa da listede kalacak (kayıtlı) dizi. */
export function modeGroups(style, keep) {
    const fits = new Set([...(STYLE_MODES[style] ?? MODE_KEYS), keep]);
    return Object.entries(MODE_GROUPS).map(([group, list]) => [group, list.filter(m => fits.has(m))]).filter(([, list]) => list.length);
}
export const KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const BAR_OPTIONS = [1, 2, 4, 8, 12, 16, 32];
export const DEFAULT_BARS = 4;

/* Ortak ritim havuzları (vuruş cinsinden [başlangıç, uzunluk], bir ölçü 4/4). */
const EIGHTHS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
const SIXTEENTHS = Array.from({ length: 16 }, (_, i) => i / 4);
const TRIPLETS = Array.from({ length: 12 }, (_, i) => +(i / 3).toFixed(4));
const OFFBEATS = [0.5, 1.5, 2.5, 3.5];
const hits = (beats, len) => beats.map(b => [b, len]);
const R = {
    pop: [[[0, 1], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]], [[1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 1], [3.5, 0.5]]],
    rock: [[[0, 1], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 2]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 1], [3, 1]], [[0, 1], [1.5, 0.5], [2, 1.5], [3.5, 0.5]]],
    jazz: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]], [[0.5, 1], [1.5, 0.5], [2, 0.5], [2.5, 1.5]], [[0, 1.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0.5, 0.5], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]]],
    lofi: [[[0, 1.5], [2, 0.5], [2.5, 1.5]], [[0.5, 1], [1.5, 1], [3, 1]], [[0, 0.5], [0.5, 1.5], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 2], [3.5, 0.5]], [[0.5, 1.5], [2, 0.5], [2.5, 0.5], [3, 1]]],
    trap: [[[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 0.75], [2.75, 0.75], [3.5, 0.5]], [[0, 0.25], [0.25, 0.25], [0.5, 1], [2, 0.5], [2.5, 1.5]], [[0, 1], [1.5, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 1.5]], [[0, 1 / 3], [1 / 3, 1 / 3], [2 / 3, 1 / 3], [1, 1], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 0.5], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2, 2]]],
    edm: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0, 0.75], [0.75, 0.75], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 2]], [[0, 0.5], [0.5, 0.25], [0.75, 0.75], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 1.5], [1.5, 1], [2.5, 1.5]]],
    classical: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 2]], [[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0, 2], [2, 1], [3, 1]]],
    ambient: [[[0, 3], [3, 1]], [[0, 2], [2, 2]], [[1, 3]], [[0, 1], [1, 3]], [[0, 2.5], [2.5, 0.5], [3, 1]]],
    funk: [[[0, 0.25], [0.25, 0.25], [0.75, 0.25], [1, 0.5], [1.75, 0.25], [2, 0.5], [2.75, 0.75], [3.5, 0.5]], [[0, 0.5], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2.25, 0.75], [3, 0.5], [3.5, 0.5]], [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 0.25], [2.25, 0.25], [2.5, 1.5]], [[0.5, 0.5], [1, 0.25], [1.25, 0.75], [2, 1], [3, 0.25], [3.25, 0.75]]],
    latin: [[[0, 1.5], [1.5, 1], [2.5, 1.5]], [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 1], [3, 1]], [[0.5, 0.5], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 1], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]]],
    reggae: [[[0, 1], [1, 0.5], [1.5, 1.5], [3, 1]], [[0.5, 0.5], [1, 1], [2, 1], [3, 0.5], [3.5, 0.5]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 1.5], [3, 1]]],
    blues: [[[0, 2 / 3], [2 / 3, 1 / 3], [1, 1], [2, 2 / 3], [8 / 3, 1 / 3], [3, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 2]], [[0.5, 0.5], [1, 1.5], [2.5, 0.5], [3, 1]], [[0, 2 / 3], [2 / 3, 1 / 3], [1, 2 / 3], [5 / 3, 1 / 3], [2, 2]]],
    cinematic: [[[0, 2], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0, 1], [1, 1], [2, 2]], [[0, 3], [3, 0.5], [3.5, 0.5]], [[0, 0.75], [0.75, 0.25], [1, 3]]],
    turkish: [[[0, 0.5], [0.5, 0.25], [0.75, 0.25], [1, 1], [2, 0.5], [2.5, 0.5], [3, 1]], [[0, 1.5], [1.5, 0.25], [1.75, 0.25], [2, 2]], [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1]], [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5]]],
    afro: [[[0, 0.75], [0.75, 0.75], [1.5, 1], [2.5, 0.5], [3, 1]], [[0.5, 0.5], [1, 0.25], [1.25, 0.75], [2, 0.5], [2.75, 1.25]], [[0, 0.5], [0.5, 0.5], [1, 0.75], [1.75, 0.75], [2.5, 1.5]]]
};
/* Senkoplu motif ritimleri: tarzın kendi havuzuna eklenir (bağlı notalar, onaltılık öne çekmeler). */
const SYNC = {
    pop: [[[0, 0.75], [0.75, 0.75], [1.5, 1], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0.5, 0.5], [1, 0.75], [1.75, 0.75], [2.5, 0.5], [3, 1]], [[0, 0.5], [0.5, 1], [1.5, 0.25], [1.75, 0.75], [2.5, 1.5]], [[0, 0.75], [0.75, 0.5], [1.25, 0.25], [1.5, 1.25], [2.75, 0.75], [3.5, 0.5]]],
    rock: [[[0, 0.5], [0.5, 1], [1.5, 1], [2.5, 0.5], [3, 1]], [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2.5, 1], [3.5, 0.5]], [[0.5, 0.5], [1, 0.5], [1.5, 1.5], [3, 0.5], [3.5, 0.5]]],
    urban: [[[0, 0.75], [0.75, 0.5], [1.25, 0.75], [2.25, 0.5], [2.75, 0.75], [3.5, 0.5]], [[0.25, 0.5], [0.75, 0.75], [1.5, 0.25], [1.75, 0.75], [2.75, 0.25], [3, 0.75]], [[0, 0.25], [0.25, 0.5], [0.75, 1], [2, 0.25], [2.25, 0.25], [2.5, 1], [3.5, 0.5]]],
    groove: [[[0, 0.25], [0.5, 0.25], [0.75, 0.5], [1.25, 0.25], [1.75, 0.75], [2.5, 0.25], [2.75, 0.75], [3.5, 0.5]], [[0.25, 0.5], [0.75, 0.25], [1, 0.5], [1.75, 0.5], [2.25, 0.25], [2.5, 0.75], [3.25, 0.75]]],
    jazz: [[[0.5, 0.5], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 0.5], [3.5, 0.5]], [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 1 / 3], [7 / 3, 1 / 3], [8 / 3, 1 / 3], [3.5, 0.5]], [[0.5, 1], [1.5, 1], [2.5, 0.5], [3, 0.5], [3.5, 0.5]]],
    latin: [[[0, 0.75], [0.75, 0.75], [1.5, 1], [3, 0.5], [3.5, 0.5]], [[0.5, 0.5], [1, 0.5], [1.5, 0.75], [2.25, 0.75], [3, 0.5], [3.5, 0.5]], [[0, 0.5], [0.75, 0.75], [1.5, 0.5], [2.5, 0.5], [3, 0.75], [3.75, 0.25]]],
    turkish: [[[0, 0.75], [0.75, 0.25], [1, 0.5], [1.5, 0.75], [2.25, 0.25], [2.5, 0.5], [3, 0.25], [3.25, 0.25], [3.5, 0.5]], [[0, 0.25], [0.25, 0.25], [0.5, 1], [1.5, 0.75], [2.25, 0.75], [3, 0.5], [3.5, 0.5]], [[0.5, 0.75], [1.25, 0.25], [1.5, 0.5], [2, 0.75], [2.75, 0.75], [3.5, 0.5]]]
};
/** Tarzın senkop havuzu; yoksa (klasik, sinematik, ambient, ninni gibi sade tarzlar) kendi ritimleri kalır. */
const SYNC_STYLE = {
    ...Object.fromEntries("pop country indie folk kpop synthwave chiptune celtic".split(" ").map(s => [s, "pop"])),
    ...Object.fromEntries("rock metal punk".split(" ").map(s => [s, "rock"])),
    ...Object.fromEntries("hiphop trap drill rnb reggaeton dancehall edm house techno trance dubstep".split(" ").map(s => [s, "urban"])),
    ...Object.fromEntries("funk neosoul soul disco gospel afrobeat amapiano".split(" ").map(s => [s, "groove"])),
    ...Object.fromEntries("jazz blues".split(" ").map(s => [s, "jazz"])),
    ...Object.fromEntries("bossa latin cumbia bachata reggae flamenco".split(" ").map(s => [s, "latin"])),
    ...Object.fromEntries("turkpop thm tsm turkish arabesque arabic bollywood".split(" ").map(s => [s, "turkish"]))
};
/** Ezginin süslü geçiş (onaltılık dönüş) olasılığı. */
const RUNS = { pop: 0.2, rock: 0.15, urban: 0.18, groove: 0.3, jazz: 0.3, latin: 0.22, turkish: 0.35 };
const RUNS_STYLE = { classical: 0.25, baroque: 0.3, ballad: 0.12, lofi: 0.12, chillout: 0.08 };

/** Cümle sonu (kapanış) ritimleri. */
const C = {
    pop: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 3]], [[0, 1.5], [1.5, 0.5], [2, 2]]],
    rock: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]]],
    jazz: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]], [[0, 1], [1, 0.5], [1.5, 2.5]]],
    lofi: [[[0, 1.5], [1.5, 2.5]], [[0, 0.5], [0.5, 0.5], [1, 3]]],
    trap: [[[0, 0.5], [0.5, 0.5], [1, 3]], [[0, 0.25], [0.25, 0.25], [0.5, 3.5]]],
    edm: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 2.5]], [[0, 2], [2, 2]]],
    classical: [[[0, 1], [1, 1], [2, 2]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 2]]],
    ambient: [[[0, 4]], [[0, 2], [2, 2]]],
    blues: [[[0, 2 / 3], [2 / 3, 1 / 3], [1, 3]], [[0, 1], [1, 3]]]
};
const CH = {
    whole: [[0, 4]], half: [[0, 2], [2, 2]], quarter: hits([0, 1, 2, 3], 1), eighths: hits(EIGHTHS, 0.5),
    offbeat: hits(OFFBEATS, 0.5), pop: [[0, 1.5], [1.5, 1.5], [3, 1]], skank: [[1, 0.5], [3, 0.5]],
    dembow: [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2, 0.75], [2.75, 0.75], [3.5, 0.5]], stab: hits(OFFBEATS, 0.25),
    funk: [[0, 0.25], [0.75, 0.25], [1.5, 0.25], [2, 0.25], [2.75, 0.5], [3.5, 0.25]],
    bossa: [[0, 1], [1.5, 1], [3, 0.5], [3.5, 0.5]], gospel: [[0, 1], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]],
    montuno: [[0, 0.5], [1, 0.5], [1.5, 0.5], [2.5, 0.5], [3, 0.5]], afro: [[0, 0.75], [0.75, 0.75], [1.5, 0.5], [2.5, 0.5], [3, 1]],
    charleston: [[0, 1.5], [1.5, 2.5]]
};

/*
 * Tarzlar. family: menüdeki grup. instruments: önerilen enstrümanlar (ilki melodi, ikincisi akor; "bass" bas çalınca),
 * bassInst: varsayılan bas, kit: davul kiti, bpm: önerilen tempo, bass: varsayılan bas kalıbı.
 * chords: "block" (aynı anda basılan akor, rhythm ile) | "arp" (arp dizisi, step uzunluğunda) | "strum" (gitar vuruşu).
 * progressions: dizi derecesi (0 = I), her ölçüye bir akor (4'ten uzun olabilir: 12 ölçülük blues).
 * seventh: dörtlü akor, ninth: dokuzlu, power: yalnız kök ve beşli. swing: ara sekizlikleri geciktirir.
 * melody: motif ritimleri, cadence: cümle sonu ritimleri. feel: legato (nota uzunluğu oranı), push (senkop olasılığı),
 * human (ms zamanlama sapması), rest (nefes), repeat (aynı notayı yineleme), chromatic (yaklaşma notası).
 */
export const STYLES = {
    pop: {
        family: "popRock", bpm: 110, mode: "major", instruments: ["piano", "guitar", "strings", "lead", "bell", "pluck", "epiano", "bass"], bassInst: "bass",
        progressions: [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4]],
        chords: "block", rhythm: CH.pop, melody: R.pop, cadence: C.pop,
        feel: { legato: 0.92, push: 0.35, human: 10, rest: 0.15, repeat: 0.1 }, vel: 88, range: [60, 79]
    },
    ballad: {
        family: "popRock", bpm: 72, mode: "major", instruments: ["piano", "strings", "nylon", "epiano", "choir", "flute", "bass"], bassInst: "bass", kit: "brush", bass: "whole",
        progressions: [[0, 4, 5, 3], [3, 4, 2, 5], [0, 2, 3, 4], [5, 3, 0, 4]],
        chords: "arp", step: 0.5, arp: [0, 1, 2, 1], melody: [...R.pop.slice(0, 3), ...R.classical.slice(5)], cadence: C.pop,
        feel: { legato: 0.97, push: 0.2, human: 14, rest: 0.2, repeat: 0.05 }, vel: 74, range: [60, 79]
    },
    rock: {
        family: "popRock", bpm: 124, mode: "major", kit: "rock", instruments: ["overdrive", "guitar", "rockorgan", "piano", "electric", "bass"], bassInst: "pickbass", bass: "eighths",
        progressions: [[0, 3, 4, 3], [0, 4, 3, 0], [5, 3, 0, 4]],
        chords: "strum", rhythm: CH.eighths, melody: R.rock, cadence: C.rock,
        feel: { legato: 0.85, push: 0.2, human: 9, rest: 0.15, repeat: 0.15 }, vel: 100, range: [57, 76]
    },
    metal: {
        family: "popRock", bpm: 150, mode: "minor", kit: "rock", power: true, instruments: ["distortion", "distortion", "overdrive", "sawlead", "choir", "bass"], bassInst: "pickbass", bass: "eighths",
        progressions: [[0, 5, 6, 0], [0, 6, 5, 4], [0, 0, 5, 6], [0, 1, 0, 6]],
        chords: "strum", rhythm: CH.eighths, melody: R.rock, cadence: C.rock,
        feel: { legato: 0.85, push: 0.1, human: 5, rest: 0.1, repeat: 0.3 }, vel: 108, range: [55, 74]
    },
    country: {
        family: "popRock", bpm: 104, mode: "major", kit: "brush", instruments: ["banjo", "guitar", "nylon", "harp", "piano", "bass"], bassInst: "upright", bass: "rootfifth",
        progressions: [[0, 0, 3, 0], [0, 3, 4, 0], [0, 4, 3, 4], [3, 0, 4, 0]],
        chords: "strum", rhythm: CH.quarter, melody: R.pop, cadence: C.pop,
        feel: { legato: 0.88, push: 0.15, human: 10, rest: 0.15, repeat: 0.15 }, vel: 90, range: [60, 79]
    },
    hiphop: {
        family: "urban", bpm: 90, mode: "minor", swing: 0.1, kit: "lofi", instruments: ["epiano", "piano", "strings", "vibes", "brass", "subbass"], bassInst: "subbass", bass: "half",
        progressions: [[0, 5, 0, 5], [0, 3, 0, 6], [0, 0, 5, 4], [5, 4, 0, 0]],
        chords: "block", rhythm: CH.charleston, melody: R.lofi, cadence: C.lofi,
        feel: { legato: 0.9, push: 0.3, human: 12, rest: 0.25, repeat: 0.2 }, vel: 84, range: [60, 77]
    },
    trap: {
        family: "urban", bpm: 140, mode: "minor", kit: "trap", rolls: true, instruments: ["bell", "lead", "piano", "strings", "pluck", "choir", "bass"], bassInst: "subbass", bass: "slide",
        progressions: [[0, 5, 6, 4], [0, 3, 5, 4], [0, 0, 5, 6]],
        chords: "block", rhythm: CH.whole, melody: R.trap, cadence: C.trap,
        feel: { legato: 0.8, push: 0.3, human: 4, rest: 0.15, repeat: 0.25 }, vel: 92, range: [60, 79]
    },
    rnb: {
        family: "urban", bpm: 84, mode: "major", seventh: true, swing: 0.06, kit: "trap", instruments: ["epiano", "epiano", "pad", "guitar", "vibes", "bass"], bassInst: "synthbass", bass: "syncopated",
        progressions: [[3, 4, 2, 5], [1, 4, 0, 0], [0, 2, 3, 4], [3, 2, 1, 0]],
        chords: "block", rhythm: CH.charleston, melody: R.lofi.concat(R.pop.slice(1, 3)), cadence: C.lofi,
        feel: { legato: 0.95, push: 0.35, human: 14, rest: 0.2, repeat: 0.1, chromatic: 0.15 }, vel: 78, range: [60, 79]
    },
    lofi: {
        family: "urban", bpm: 78, mode: "major", seventh: true, swing: 0.12, kit: "lofi", instruments: ["epiano", "piano", "guitar", "bell", "vibes", "bass"], bassInst: "upright",
        progressions: [[3, 2, 1, 0], [1, 4, 0, 5], [0, 5, 1, 4]],
        chords: "block", rhythm: [[0, 2.5], [2.5, 1.5]], melody: R.lofi, cadence: C.lofi,
        feel: { legato: 0.95, push: 0.3, human: 14, rest: 0.2, repeat: 0.1 }, vel: 70, range: [62, 79]
    },
    reggaeton: {
        family: "urban", bpm: 94, mode: "minor", kit: "house", instruments: ["pluck", "piano", "nylon", "lead", "steeldrum", "bass"], bassInst: "subbass", bass: "dembow",
        progressions: [[0, 5, 2, 6], [0, 3, 6, 5], [5, 3, 0, 6]],
        chords: "block", rhythm: CH.dembow, melody: R.trap.slice(0, 2).concat(R.latin), cadence: C.pop,
        feel: { legato: 0.85, push: 0.35, human: 6, rest: 0.15, repeat: 0.25 }, vel: 92, range: [60, 79]
    },
    afrobeat: {
        family: "urban", bpm: 106, mode: "major", kit: "house", instruments: ["marimba", "guitar", "kalimba", "pluck", "brass", "bass"], bassInst: "bass", bass: "syncopated",
        progressions: [[0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 5, 4], [1, 4, 0, 0]],
        chords: "block", rhythm: CH.afro, melody: R.afro, cadence: C.pop,
        feel: { legato: 0.85, push: 0.4, human: 8, rest: 0.2, repeat: 0.2 }, vel: 88, range: [60, 79]
    },
    funk: {
        family: "soul", bpm: 108, mode: "dorian", seventh: true, kit: "standard", instruments: ["clav", "muted", "brass", "rockorgan", "sax", "bass"], bassInst: "slapbass", bass: "funk",
        progressions: [[0, 3, 0, 3], [0, 0, 3, 3], [0, 6, 3, 0], [0, 3, 6, 4]],
        chords: "block", rhythm: CH.funk, melody: R.funk, cadence: C.rock,
        feel: { legato: 0.7, push: 0.3, human: 6, rest: 0.25, repeat: 0.2, chromatic: 0.1 }, vel: 96, range: [60, 79]
    },
    gospel: {
        family: "soul", bpm: 76, mode: "major", seventh: true, swing: 0.08, kit: "standard", instruments: ["piano", "churchorgan", "choir", "epiano", "brass", "bass"], bassInst: "bass",
        progressions: [[0, 5, 1, 4], [3, 4, 2, 5], [0, 3, 0, 4], [3, 3, 0, 5]],
        chords: "block", rhythm: CH.gospel, melody: R.pop, cadence: C.jazz,
        feel: { legato: 0.95, push: 0.25, human: 12, rest: 0.15, repeat: 0.1, chromatic: 0.15 }, vel: 82, range: [60, 79]
    },
    jazz: {
        family: "soul", bpm: 120, mode: "major", seventh: true, swing: 0.16, kit: "jazz", instruments: ["piano", "epiano", "guitar", "organ", "sax", "vibes", "trumpet", "bass"], bassInst: "upright", bass: "walking",
        progressions: [[1, 4, 0, 0], [0, 5, 1, 4], [2, 5, 1, 4]],
        chords: "block", rhythm: [[0, 1.5], [2.5, 1.5]], melody: R.jazz, cadence: C.jazz,
        feel: { legato: 0.9, push: 0.25, human: 12, rest: 0.2, repeat: 0.05, chromatic: 0.35 }, vel: 80, range: [62, 81]
    },
    blues: {
        family: "soul", bpm: 92, mode: "mixolydian", seventh: true, swing: 0.16, kit: "brush", instruments: ["electric", "piano", "rockorgan", "sax", "trumpet", "bass"], bassInst: "upright", bass: "walking",
        progressions: [[0, 3, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4], [0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 0]],
        chords: "block", rhythm: [[0, 1], [1.5, 0.5], [2, 1], [3.5, 0.5]], melody: R.blues, cadence: C.blues,
        feel: { legato: 0.85, push: 0.2, human: 12, rest: 0.25, repeat: 0.15, chromatic: 0.2 }, vel: 86, range: [58, 77]
    },
    bossa: {
        family: "soul", bpm: 128, mode: "major", seventh: true, kit: "brush", instruments: ["nylon", "nylon", "flute", "epiano", "sax", "bass"], bassInst: "upright", bass: "rootfifth",
        progressions: [[1, 4, 0, 0], [0, 5, 1, 4], [0, 1, 2, 5], [3, 6, 2, 5]],
        chords: "block", rhythm: CH.bossa, melody: R.latin, cadence: C.jazz,
        feel: { legato: 0.92, push: 0.35, human: 10, rest: 0.2, repeat: 0.1, chromatic: 0.15 }, vel: 76, range: [62, 81]
    },
    edm: {
        family: "electronic", bpm: 126, mode: "minor", kit: "electronic", instruments: ["supersaw", "supersaw", "lead", "piano", "pluck", "strings", "bass"], bassInst: "synthbass", bass: "offbeat",
        progressions: [[0, 5, 2, 6], [5, 6, 0, 0], [0, 6, 5, 6]],
        chords: "block", rhythm: CH.offbeat, melody: R.edm, cadence: C.edm,
        feel: { legato: 0.8, push: 0.4, human: 4, rest: 0.1, repeat: 0.2 }, vel: 100, range: [62, 81]
    },
    house: {
        family: "electronic", bpm: 124, mode: "minor", seventh: true, kit: "house", instruments: ["pluck", "piano", "epiano", "airpad", "sawlead", "bass"], bassInst: "synthbass", bass: "offbeat",
        progressions: [[0, 6, 5, 6], [0, 3, 5, 4], [5, 6, 0, 0], [1, 4, 0, 5]],
        chords: "block", rhythm: CH.stab, melody: R.edm, cadence: C.edm,
        feel: { legato: 0.75, push: 0.4, human: 3, rest: 0.15, repeat: 0.25 }, vel: 98, range: [62, 81]
    },
    techno: {
        family: "electronic", bpm: 132, mode: "minor", kit: "house", instruments: ["pluck", "sweeppad", "sawlead", "chiplead", "lead", "bass"], bassInst: "synthbass", bass: "eighths",
        progressions: [[0, 0, 5, 5], [0, 6, 0, 6], [0, 0, 3, 3]],
        chords: "block", rhythm: CH.stab, melody: R.edm.slice(0, 2).concat(R.trap.slice(0, 1)), cadence: C.edm,
        feel: { legato: 0.7, push: 0.3, human: 2, rest: 0.2, repeat: 0.45 }, vel: 100, range: [60, 76]
    },
    dnb: {
        family: "electronic", bpm: 172, mode: "minor", kit: "electronic", instruments: ["sawlead", "airpad", "pluck", "piano", "strings", "bass"], bassInst: "subbass", bass: "half",
        progressions: [[0, 5, 3, 4], [0, 6, 5, 6], [5, 3, 0, 6]],
        chords: "block", rhythm: CH.whole, melody: R.ambient.concat(R.cinematic.slice(0, 2)), cadence: C.ambient,
        feel: { legato: 0.95, push: 0.2, human: 4, rest: 0.1, repeat: 0.1 }, vel: 92, range: [62, 81]
    },
    synthwave: {
        family: "electronic", bpm: 100, mode: "minor", kit: "electronic", instruments: ["sawlead", "sweeppad", "pluck", "fmpiano", "synthbrass", "bass"], bassInst: "synthbass", bass: "eighths",
        progressions: [[0, 5, 2, 6], [5, 3, 0, 6], [0, 3, 5, 6]],
        chords: "arp", step: 0.25, arp: [0, 1, 2, 3, 2, 1], melody: R.pop.concat(R.edm.slice(1, 3)), cadence: C.pop,
        feel: { legato: 0.9, push: 0.3, human: 3, rest: 0.15, repeat: 0.1 }, vel: 92, range: [62, 81]
    },
    ambient: {
        family: "electronic", bpm: 72, mode: "major", seventh: true, soft: true, instruments: ["strings", "airpad", "bell", "epiano", "flute", "lead", "bass"], bassInst: "fretless", bass: "whole",
        progressions: [[0, 3, 0, 3], [0, 2, 5, 3], [3, 0, 4, 5]],
        chords: "block", rhythm: CH.whole, melody: R.ambient, cadence: C.ambient,
        feel: { legato: 1, push: 0, human: 15, rest: 0.1, repeat: 0.05 }, vel: 62, range: [64, 84]
    },
    latin: {
        family: "world", bpm: 180, mode: "minor", kit: "standard", latin: true, instruments: ["trumpet", "piano", "brass", "flute", "vibes", "bass"], bassInst: "bass", bass: "tumbao",
        progressions: [[0, 3, 4, 0], [0, 6, 5, 4], [0, 3, 6, 4]],
        chords: "block", rhythm: CH.montuno, melody: R.latin, cadence: C.pop,
        feel: { legato: 0.8, push: 0.4, human: 8, rest: 0.2, repeat: 0.15 }, vel: 94, range: [62, 81]
    },
    reggae: {
        family: "world", bpm: 76, mode: "major", swing: 0.08, kit: "standard", instruments: ["rockorgan", "muted", "piano", "brass", "accordion", "bass"], bassInst: "bass", bass: "syncopated",
        progressions: [[0, 3, 4, 3], [0, 5, 3, 4], [0, 3, 0, 4]],
        chords: "block", rhythm: CH.skank, melody: R.reggae, cadence: C.pop,
        feel: { legato: 0.85, push: 0.3, human: 10, rest: 0.25, repeat: 0.15 }, vel: 84, range: [60, 79]
    },
    turkpop: {
        family: "turkish", bpm: 104, mode: "minor", kit: "standard", instruments: ["clarinet", "piano", "strings", "baglama", "guitar", "kanun", "bass"], bassInst: "bass", bass: "syncopated",
        progressions: [[0, 5, 6, 0], [0, 3, 6, 2], [0, 6, 5, 4], [0, 3, 4, 0]],
        chords: "block", rhythm: CH.pop, melody: R.pop.concat(R.turkish), cadence: C.pop,
        feel: { legato: 0.9, push: 0.3, human: 9, rest: 0.15, repeat: 0.15 }, vel: 90, range: [60, 79]
    },
    thm: {
        family: "turkish", bpm: 100, mode: "huseyni", kit: "davul", instruments: ["baglama", "cumbus", "kemence", "zurna", "ney", "bass"], bassInst: "bass", bass: "half",
        progressions: [[0, 0, 6, 0], [0, 6, 0, 0], [0, 3, 6, 0]],
        chords: "strum", rhythm: CH.eighths, melody: R.turkish, cadence: C.pop,
        feel: { legato: 0.85, push: 0.2, human: 11, rest: 0.12, repeat: 0.3 }, vel: 92, range: [60, 79]
    },
    tsm: {
        family: "turkish", bpm: 76, mode: "nihavend", soft: true, kit: "bendir", instruments: ["ney", "kanun", "oud", "kemence", "violin", "bass"], bassInst: "bass", bass: "whole",
        progressions: [[0, 3, 0, 0], [0, 6, 0, 0], [0, 3, 6, 0], [3, 6, 0, 0]],
        chords: "block", rhythm: CH.half, melody: R.turkish.concat(R.classical.slice(0, 2)), cadence: C.classical,
        feel: { legato: 0.97, push: 0.15, human: 12, rest: 0.15, repeat: 0.1 }, vel: 78, range: [62, 81]
    },
    turkish: {
        family: "turkish", bpm: 100, mode: "hicaz", kit: "darbuka", instruments: ["kanun", "baglama", "strings", "ney", "oud", "bass"], bassInst: "bass",
        progressions: [[0, 1, 0, 0], [0, 3, 1, 0], [0, 6, 1, 0], [3, 1, 0, 0]],
        chords: "block", rhythm: [[0, 1.5], [1.5, 1], [2.5, 1.5]], melody: R.turkish, cadence: C.pop,
        feel: { legato: 0.9, push: 0.2, human: 10, rest: 0.15, repeat: 0.15 }, vel: 88, range: [62, 81]
    },
    symphonic: {
        family: "orchestral", bpm: 104, mode: "minor", kit: "orchestra", instruments: ["strings", "slowstrings", "violin", "flute", "oboe", "clarinet", "horn", "trumpet", "cello", "harp"], bassInst: "contrabass",
        progressions: [[0, 5, 3, 4], [0, 3, 4, 0], [0, 5, 2, 6], [0, 3, 6, 2]],
        chords: "block", rhythm: CH.half, melody: R.cinematic.concat(R.classical.slice(0, 3)), cadence: C.classical,
        feel: { legato: 0.98, push: 0, human: 8, rest: 0.08, repeat: 0.05 }, vel: 84, range: [62, 84]
    },
    cinematic: {
        family: "orchestral", bpm: 90, mode: "minor", kit: "orchestra", instruments: ["strings", "strings", "horn", "choir", "piano", "cello", "bass"], bassInst: "cello", bass: "whole",
        progressions: [[0, 5, 2, 6], [0, 3, 5, 4], [5, 3, 0, 4], [0, 6, 5, 6]],
        chords: "block", rhythm: CH.whole, melody: R.cinematic, cadence: C.ambient,
        feel: { legato: 1, push: 0.05, human: 10, rest: 0.1, repeat: 0.05 }, vel: 84, range: [62, 81]
    },
    classical: {
        family: "orchestral", bpm: 96, mode: "major", soft: true, kit: "orchestra", instruments: ["strings", "piano", "flute", "violin", "harpsichord", "oboe"], bassInst: "cello",
        progressions: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 1, 4, 0]],
        chords: "arp", step: 0.5, arp: [0, 2, 1, 2], melody: R.classical, cadence: C.classical,
        feel: { legato: 0.98, push: 0, human: 7, rest: 0.05, repeat: 0.05 }, vel: 76, range: [62, 84]
    },
    punk: {
        family: "popRock", bpm: 172, mode: "major", kit: "rock", instruments: ["distortion", "overdrive", "electric", "rockorgan", "pickbass"], bassInst: "pickbass", bass: "eighths",
        progressions: [[0, 3, 4, 4], [0, 4, 5, 3], [0, 5, 3, 4]],
        chords: "strum", rhythm: CH.eighths, melody: R.rock, cadence: C.rock,
        feel: { legato: 0.8, push: 0.1, human: 6, rest: 0.1, repeat: 0.35 }, vel: 106, range: [57, 76]
    },
    indie: {
        family: "popRock", bpm: 118, mode: "major", instruments: ["electric", "guitar", "piano", "vibes", "bell", "bass"], bassInst: "pickbass", bass: "quarter",
        progressions: [[0, 5, 3, 4], [0, 3, 5, 4], [3, 0, 4, 5], [0, 2, 3, 5]],
        chords: "strum", rhythm: CH.pop, melody: R.pop.concat(R.rock.slice(1, 3)), cadence: C.pop,
        feel: { legato: 0.9, push: 0.3, human: 11, rest: 0.2, repeat: 0.1 }, vel: 88, range: [58, 77]
    },
    folk: {
        family: "popRock", bpm: 100, mode: "major", kit: "brush", drums: "country", instruments: ["nylon", "guitar", "banjo", "flute", "harp", "mandolin", "upright"], bassInst: "upright", bass: "rootfifth",
        progressions: [[0, 3, 4, 0], [0, 4, 5, 3], [0, 0, 3, 4], [0, 5, 3, 4]],
        chords: "arp", step: 0.5, arp: [0, 2, 1, 2], melody: R.pop, cadence: C.pop,
        feel: { legato: 0.93, push: 0.2, human: 11, rest: 0.2, repeat: 0.1 }, vel: 80, range: [60, 79]
    },
    kpop: {
        family: "popRock", bpm: 120, mode: "major", kit: "electronic", drums: "pop", instruments: ["lead", "piano", "pluck", "supersaw", "strings", "bell", "bass"], bassInst: "synthbass", bass: "syncopated",
        progressions: [[0, 4, 5, 3], [5, 3, 0, 4], [3, 4, 2, 5], [0, 5, 3, 4]],
        chords: "block", rhythm: CH.pop, melody: R.pop.concat(R.edm.slice(1, 3)), cadence: C.pop,
        feel: { legato: 0.88, push: 0.4, human: 5, rest: 0.12, repeat: 0.2 }, vel: 96, range: [62, 81]
    },
    drill: {
        family: "urban", bpm: 142, mode: "minor", kit: "trap", rolls: true, instruments: ["bell", "pluck", "strings", "piano", "choir", "subbass"], bassInst: "subbass", bass: "slide",
        progressions: [[0, 5, 6, 4], [0, 3, 5, 6], [0, 6, 5, 0]],
        chords: "block", rhythm: CH.whole, melody: R.trap, cadence: C.trap,
        feel: { legato: 0.8, push: 0.3, human: 3, rest: 0.2, repeat: 0.3 }, vel: 94, range: [60, 77]
    },
    dancehall: {
        family: "urban", bpm: 98, mode: "minor", kit: "house", drums: "reggaeton", instruments: ["pluck", "steeldrum", "lead", "piano", "brass", "subbass"], bassInst: "subbass", bass: "dembow",
        progressions: [[0, 5, 2, 6], [0, 3, 6, 5], [0, 6, 0, 6]],
        chords: "block", rhythm: CH.dembow, melody: R.reggae.concat(R.trap.slice(0, 2)), cadence: C.pop,
        feel: { legato: 0.85, push: 0.35, human: 6, rest: 0.2, repeat: 0.25 }, vel: 94, range: [60, 79]
    },
    disco: {
        family: "soul", bpm: 118, mode: "major", seventh: true, instruments: ["brass", "strings", "clav", "electric", "piano", "bass"], bassInst: "pickbass", bass: "octave",
        progressions: [[1, 4, 0, 0], [0, 5, 1, 4], [5, 1, 4, 0], [3, 4, 0, 5]],
        chords: "block", rhythm: CH.offbeat, melody: R.pop.concat(R.funk.slice(1, 3)), cadence: C.pop,
        feel: { legato: 0.85, push: 0.4, human: 6, rest: 0.15, repeat: 0.2 }, vel: 98, range: [60, 79]
    },
    soul: {
        family: "soul", bpm: 98, mode: "major", seventh: true, swing: 0.08, instruments: ["sax", "epiano", "rockorgan", "trumpet", "electric", "bass"], bassInst: "pickbass", bass: "syncopated",
        progressions: [[0, 5, 3, 4], [0, 2, 3, 4], [1, 4, 0, 5], [0, 3, 1, 4]],
        chords: "block", rhythm: CH.gospel, melody: R.pop.concat(R.blues.slice(1, 3)), cadence: C.pop,
        feel: { legato: 0.92, push: 0.35, human: 12, rest: 0.2, repeat: 0.1, chromatic: 0.1 }, vel: 86, range: [58, 77]
    },
    neosoul: {
        family: "soul", bpm: 86, mode: "major", seventh: true, swing: 0.1, kit: "lofi", drums: "lofi", instruments: ["epiano", "guitar", "vibes", "airpad", "sax", "fretless"], bassInst: "fretless", bass: "syncopated",
        progressions: [[3, 2, 1, 0], [1, 4, 0, 5], [0, 5, 1, 4], [2, 5, 1, 4]],
        chords: "block", rhythm: CH.charleston, melody: R.lofi, cadence: C.lofi,
        feel: { legato: 0.95, push: 0.3, human: 14, rest: 0.2, repeat: 0.1, chromatic: 0.12 }, vel: 76, range: [60, 79]
    },
    trance: {
        family: "electronic", bpm: 138, mode: "minor", kit: "house", instruments: ["supersaw", "pluck", "airpad", "lead", "strings", "bass"], bassInst: "synthbass", bass: "offbeat",
        progressions: [[0, 5, 2, 6], [0, 6, 5, 6], [5, 6, 0, 0], [0, 3, 5, 6]],
        chords: "arp", step: 0.25, arp: [0, 1, 2, 1], melody: R.edm.concat(R.ambient.slice(0, 2)), cadence: C.edm,
        feel: { legato: 0.85, push: 0.3, human: 2, rest: 0.1, repeat: 0.25 }, vel: 100, range: [62, 83]
    },
    dubstep: {
        family: "electronic", bpm: 140, mode: "minor", kit: "electronic", instruments: ["sawlead", "lead", "sweeppad", "pluck", "synthbrass", "wobblebass"], bassInst: "wobblebass", bass: "half",
        progressions: [[0, 5, 3, 6], [0, 0, 5, 6], [0, 3, 0, 6]],
        chords: "block", rhythm: CH.whole, melody: R.trap.slice(0, 2).concat(R.edm.slice(0, 1)), cadence: C.trap,
        feel: { legato: 0.85, push: 0.25, human: 2, rest: 0.2, repeat: 0.35 }, vel: 102, range: [58, 77]
    },
    chillout: {
        family: "electronic", bpm: 100, mode: "major", seventh: true, soft: true, kit: "lofi", drums: "lofi", instruments: ["flute", "epiano", "guitar", "vibes", "airpad", "bell", "fretless"], bassInst: "fretless", bass: "half",
        progressions: [[0, 3, 0, 3], [3, 0, 4, 5], [0, 5, 3, 4], [1, 4, 0, 5]],
        chords: "arp", step: 0.5, arp: [0, 1, 2, 1], melody: R.ambient.concat(R.lofi.slice(0, 2)), cadence: C.lofi,
        feel: { legato: 0.97, push: 0.15, human: 12, rest: 0.2, repeat: 0.05 }, vel: 66, range: [62, 83]
    },
    chiptune: {
        family: "electronic", bpm: 140, mode: "major", kit: "electronic", drums: "synthwave", instruments: ["chiplead", "chiplead", "pluck", "lead", "bell", "synthbass"], bassInst: "synthbass", bass: "eighths",
        progressions: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 4], [5, 3, 0, 4]],
        chords: "arp", step: 0.25, arp: [0, 1, 2, 1], melody: R.edm.concat(R.pop.slice(1, 3)), cadence: C.edm,
        feel: { legato: 0.75, push: 0.3, human: 0, rest: 0.1, repeat: 0.3 }, vel: 96, range: [64, 84]
    },
    amapiano: {
        family: "world", bpm: 112, mode: "minor", seventh: true, kit: "house", instruments: ["piano", "pluck", "flute", "airpad", "kalimba", "subbass"], bassInst: "subbass", bass: "syncopated",
        progressions: [[0, 3, 5, 6], [1, 4, 0, 5], [0, 5, 3, 4]],
        chords: "block", rhythm: CH.afro, melody: R.afro, cadence: C.pop,
        feel: { legato: 0.85, push: 0.4, human: 8, rest: 0.25, repeat: 0.2 }, vel: 88, range: [60, 79]
    },
    cumbia: {
        family: "world", bpm: 92, mode: "minor", kit: "standard", instruments: ["accordion", "trumpet", "piano", "flute", "guitar", "bass"], bassInst: "bass", bass: "tumbao",
        progressions: [[0, 3, 4, 0], [0, 6, 5, 4], [0, 3, 0, 4]],
        chords: "block", rhythm: CH.montuno, melody: R.latin, cadence: C.pop,
        feel: { legato: 0.82, push: 0.3, human: 8, rest: 0.2, repeat: 0.2 }, vel: 90, range: [60, 79]
    },
    bachata: {
        family: "world", bpm: 130, mode: "major", seventh: true, kit: "standard", instruments: ["electric", "nylon", "piano", "guitar", "brass", "bass"], bassInst: "bass", bass: "syncopated",
        progressions: [[0, 5, 3, 4], [0, 3, 4, 0], [5, 3, 0, 4]],
        chords: "arp", step: 0.5, arp: [0, 2, 1, 2], melody: R.latin.concat(R.pop.slice(0, 2)), cadence: C.pop,
        feel: { legato: 0.9, push: 0.3, human: 10, rest: 0.15, repeat: 0.15 }, vel: 84, range: [62, 81]
    },
    flamenco: {
        family: "world", bpm: 110, mode: "phrygian", kit: "standard", instruments: ["nylon", "nylon", "violin", "oud", "upright"], bassInst: "upright", bass: "syncopated",
        progressions: [[0, 1, 0, 1], [0, 6, 5, 1], [0, 1, 6, 0]],
        chords: "strum", rhythm: CH.eighths, melody: R.turkish, cadence: C.pop,
        feel: { legato: 0.85, push: 0.35, human: 9, rest: 0.15, repeat: 0.2, chromatic: 0.1 }, vel: 94, range: [60, 79]
    },
    arabesque: {
        family: "turkish", bpm: 96, mode: "hicaz", kit: "darbuka", instruments: ["oud", "kanun", "violin", "ney", "strings", "bass"], bassInst: "bass", bass: "half",
        progressions: [[0, 1, 0, 0], [0, 6, 1, 0], [0, 3, 1, 0]],
        chords: "block", rhythm: [[0, 1.5], [1.5, 1], [2.5, 1.5]], melody: R.turkish, cadence: C.pop,
        feel: { legato: 0.9, push: 0.2, human: 10, rest: 0.15, repeat: 0.15, chromatic: 0.1 }, vel: 90, range: [60, 79]
    },
    arabic: {
        family: "turkish", bpm: 92, mode: "bayati", kit: "darbuka", instruments: ["oud", "kanun", "violin", "ney", "strings", "bass"], bassInst: "bass", bass: "half",
        progressions: [[0, 0, 3, 0], [0, 6, 0, 0], [0, 3, 6, 0]],
        chords: "block", rhythm: [[0, 1.5], [1.5, 1], [2.5, 1.5]], melody: R.turkish, cadence: C.pop,
        feel: { legato: 0.92, push: 0.2, human: 10, rest: 0.15, repeat: 0.2 }, vel: 90, range: [60, 79]
    },
    celtic: {
        family: "world", bpm: 120, mode: "dorian", kit: "brush", drums: "country", instruments: ["flute", "harp", "violin", "nylon", "mandolin", "upright"], bassInst: "upright", bass: "rootfifth",
        progressions: [[0, 6, 0, 6], [0, 5, 6, 0], [0, 3, 6, 0]],
        chords: "arp", step: 0.5, arp: [0, 1, 2, 1], melody: R.pop.concat(R.reggae.slice(0, 2)), cadence: C.pop,
        feel: { legato: 0.9, push: 0.3, human: 9, rest: 0.15, repeat: 0.1 }, vel: 84, range: [64, 83]
    },
    bollywood: {
        family: "world", bpm: 100, mode: "harmonic", kit: "standard", instruments: ["violin", "strings", "sitar", "flute", "accordion", "bass"], bassInst: "bass", bass: "half",
        progressions: [[0, 5, 3, 0], [0, 3, 4, 0], [0, 1, 0, 0]],
        chords: "block", rhythm: CH.pop, melody: R.turkish.concat(R.pop.slice(0, 2)), cadence: C.pop,
        feel: { legato: 0.92, push: 0.25, human: 10, rest: 0.15, repeat: 0.1, chromatic: 0.1 }, vel: 88, range: [60, 81]
    },
    baroque: {
        family: "orchestral", bpm: 100, mode: "major", soft: true, kit: "orchestra", drums: "classical", instruments: ["harpsichord", "harpsichord", "violin", "flute", "oboe", "cello"], bassInst: "cello",
        progressions: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 1, 4, 0], [0, 3, 1, 4]],
        chords: "arp", step: 0.25, arp: [0, 2, 1, 2], melody: R.classical, cadence: C.classical,
        feel: { legato: 0.9, push: 0, human: 5, rest: 0.05, repeat: 0.05 }, vel: 76, range: [62, 84]
    },
    epic: {
        family: "orchestral", bpm: 120, mode: "minor", kit: "orchestra", drums: "cinematic", instruments: ["strings", "strings", "horn", "choir", "brass", "piano", "cello"], bassInst: "cello", bass: "eighths",
        progressions: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 4], [5, 6, 0, 0]],
        chords: "block", rhythm: CH.whole, melody: R.cinematic.concat(R.rock.slice(0, 2)), cadence: C.rock,
        feel: { legato: 0.98, push: 0.1, human: 6, rest: 0.1, repeat: 0.1 }, vel: 98, range: [58, 79]
    }
};
export const STYLE_KEYS = Object.keys(STYLES);
/** Tarz grupları (menülerde bu sırayla). */
export const STYLE_FAMILIES = ["popRock", "urban", "soul", "electronic", "turkish", "world", "orchestral"];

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
/** Yaratıcılık 0–100 (yok ya da 50 = tarzın olağan hâli) → -1 (sade, tanıdık) … +1 (cesur, sürprizli). */
export const creativeK = c => clamp((Number.isFinite(c) ? c : 50) / 50 - 1, -1, 1);
/** Stereo yerleşim, davulda: GM perdesi → -1..1 (davulcunun karşısından bakış: hi-hat sağda, ride sağda, crash solda, tomlar soldan sağa). */
const DRUM_PAN = { 42: 0.3, 44: 0.3, 46: 0.35, 51: 0.4, 59: 0.4, 53: 0.4, 49: -0.35, 57: 0.35, 52: -0.3, 55: -0.4, 41: -0.4, 43: -0.25, 45: -0.1, 47: 0.1, 48: 0.25, 50: 0.4, 37: -0.15, 39: 0.2, 54: 0.25, 56: -0.3, 70: 0.3 };
/** Yaratıcılığın kendi rastgele akışı: ana akışın tükettiği sayılar kaymaz, 50'de sonuç eskisiyle aynı kalır. */
const creativeRand = seed => rng(((Number.isFinite(seed) ? seed : Math.floor(Math.random() * 2 ** 31)) ^ 0x7f4a7c15) >>> 0);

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
    classical: { vib: 0.35, rate: 5.5, scoop: 0, swell: 0.15 }, ambient: { vib: 0.25, rate: 4.5, scoop: 0, swell: 0.35 },
    ballad: { vib: 0.25, rate: 5, scoop: 0.15, swell: 0.15 }, metal: { vib: 0.35, rate: 6.5, scoop: 0.2 }, country: { vib: 0.2, rate: 5.5, scoop: 0.35 },
    hiphop: { vib: 0.12, rate: 5, scoop: 0.15, wow: true }, rnb: { vib: 0.25, rate: 5, scoop: 0.35 }, reggaeton: { vib: 0.18, rate: 6, scoop: 0.2 },
    afrobeat: { vib: 0.15, rate: 5.5, scoop: 0.2 }, funk: { vib: 0.15, rate: 6, scoop: 0.3 }, gospel: { vib: 0.3, rate: 5.5, scoop: 0.35, swell: 0.1 },
    blues: { vib: 0.35, rate: 5.5, scoop: 0.45 }, bossa: { vib: 0.15, rate: 5, scoop: 0.15 }, house: { vib: 0.15, rate: 6, scoop: 0.1 },
    techno: { vib: 0.1, rate: 6, scoop: 0 }, dnb: { vib: 0.2, rate: 5.5, scoop: 0.05, swell: 0.25 }, synthwave: { vib: 0.2, rate: 5.5, scoop: 0.05 },
    latin: { vib: 0.2, rate: 6, scoop: 0.2 }, reggae: { vib: 0.15, rate: 5.5, scoop: 0.2 }, turkish: { vib: 0.35, rate: 6, scoop: 0.3 },
    turkpop: { vib: 0.25, rate: 5.5, scoop: 0.25 }, thm: { vib: 0.3, rate: 6, scoop: 0.3 }, tsm: { vib: 0.35, rate: 5.5, scoop: 0.35, swell: 0.15 },
    cinematic: { vib: 0.3, rate: 5, scoop: 0, swell: 0.35 }, symphonic: { vib: 0.35, rate: 5.5, scoop: 0, swell: 0.3 }
};
/** Sürdürülen ses mi (vibrato ve kaydırma uygun)? Enstrüman kataloğundan; eski kayıtlarda bilinmeyenler vurmalı sayılır. */
const isSustained = k => INSTRUMENTS[k]?.sus === true;
/** Tarz + enstrümana göre ifade özellikleri (üretici kullanır; pencere neyin ekleneceğini buradan anlatır). */
export function expressionTraits(style, instrument) {
    const x = EXPRESSION[style] || { vib: 0.2, rate: 5.5, scoop: 0.15 };
    const sustained = isSustained(instrument);
    const bends = sustained && INSTRUMENTS[instrument].family !== "keys";   // org ve akordeon vibratosuz
    // features: pencerede gösterilecek kısa liste
    const features = [
        ...(bends ? ["vibrato"] : []),
        ...(x.wow ? ["wow"] : []),
        ...(bends && x.scoop && !x.wow ? ["scoop"] : []),
        ...(sustained && x.swell ? ["swell"] : []),
        "release"
    ];
    return { ...x, sustained, bends, features };
}

/** Tonun kök perdesini istenen bölgeye (lo..lo+11) taşır. */
const rootIn = (key, lo) => lo + ((key - lo) % 12 + 12) % 12;

const mod12 = n => ((n % 12) + 12) % 12;

/* ---------- Akor şeması ---------- */

/** Akor eki → kökten aralıklar (yarım ton). */
const QUALITIES = {
    "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9],
    9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], dim: [0, 3, 6], dim7: [0, 3, 6, 9],
    m7b5: [0, 3, 6, 10], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], "7sus4": [0, 5, 7, 10], 5: [0, 7],
    mmaj7: [0, 3, 7, 11], 13: [0, 4, 7, 10, 14, 21], m11: [0, 3, 7, 10, 14, 17], "7b9": [0, 4, 7, 10, 13],
    // Daha zengin akorlar
    69: [0, 4, 7, 9, 14], m69: [0, 3, 7, 9, 14], madd9: [0, 3, 7, 14], add11: [0, 4, 7, 17], maj13: [0, 4, 7, 11, 14, 21], m13: [0, 3, 7, 10, 14, 21],
    "maj7#11": [0, 4, 7, 11, 18], maj7sus2: [0, 2, 7, 11], maj7sus4: [0, 5, 7, 11], mmaj9: [0, 3, 7, 11, 14],
    11: [0, 4, 7, 10, 14, 17], "9sus4": [0, 5, 7, 10, 14], "13sus4": [0, 5, 7, 10, 14, 21],
    "7#9": [0, 4, 7, 10, 15], "7b5": [0, 4, 6, 10], "7#5": [0, 4, 8, 10], "7#11": [0, 4, 7, 10, 18], "9#5": [0, 4, 8, 10, 14], "9b5": [0, 4, 6, 10, 14],
    "maj7#5": [0, 4, 8, 11], "m7#5": [0, 3, 8, 10], m9b5: [0, 3, 6, 10, 14]
};
const ALIASES = { maj: "", M: "", min: "m", "-": "m", M7: "maj7", "Δ": "maj7", min7: "m7", "-7": "m7", "°": "dim", "°7": "dim7", "ø": "m7b5", "+": "aug", sus: "sus4", j: "maj7", j7: "maj7", h: "m7b5", o: "dim", o7: "dim7", mM7: "mmaj7", "maj7(#11)": "maj7#11", "+7": "7#5", aug7: "7#5", "ø9": "m9b5", "m(add9)": "madd9", add2: "add9", "M9": "maj9", "M13": "maj13", "7+": "7#5", "9+": "9#5", "7alt": "7#9" };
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

/** Tonun (key: 0-11) dizisindeki akorlar: derece başına üçlü, 6'lı, 7'li, 9'lu, add9, zengin (11'li/13'lü), sus2 ve sus4 ("Am", "Am7", "Am9"…); olmayan null. Üçlüsü tanınmayan derece atlanır. */
export function diatonicChords(key, mode) {
    const s = scaleOf(mode), shape = (d, n) => Array.from({ length: n }, (_, i) => mod12(s[(d + 2 * i) % 7] - s[d])).join();
    const qualityOf = (d, n) => Object.keys(QUALITIES).find(k => QUALITIES[k].length === n && QUALITIES[k].map(mod12).join() === shape(d, n));
    const out = [];
    for (let d = 0; d < 7; d++) {
        const root = KEY_NAMES[mod12(key + s[d])], q3 = qualityOf(d, 3), q7 = qualityOf(d, 4);
        if (q3 === undefined) continue;
        const plain = q3 === "" || q3 === "m";
        out.push({
            triad: root + q3,
            seventh: q7 === undefined ? null : root + q7,
            ninth: { maj7: "maj9", m7: "m9", 7: "9" }[q7] ? root + { maj7: "maj9", m7: "m9", 7: "9" }[q7] : null,
            sixth: plain ? root + (q3 === "m" ? "m6" : "6") : null,
            add9: plain ? root + (q3 === "m" ? "madd9" : "add9") : null,
            rich: { maj7: "maj7#11", m7: "m11", 7: "13" }[q7] ? root + { maj7: "maj7#11", m7: "m11", 7: "13" }[q7] : null,
            sus2: plain ? root + "sus2" : null,
            sus4: plain ? root + "sus4" : null
        });
    }
    return out;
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

/* Stüdyo akor penceresi: ölçü 1-4 hücreye bölünür, hücreler yukarıdaki paylaşımın vuruşlarında başlar. */
const startsOf = count => SPLITS[count - 1].map((_, i, list) => list.slice(0, i).reduce((a, b) => a + b, 0));
/** Ölçü yazısı → 4 vuruşun akorları (boş ölçüde hepsi boş). */
const toBeats = text => {
    const c = halfChords(text).filter(x => x !== "%").slice(0, 4);
    return c.length ? SPLITS[c.length - 1].flatMap((n, i) => Array(n).fill(c[i])) : ["", "", "", ""];
};
/** Vuruş akorlarını en az akorla yazar ("C C C C" → "C"). */
const fromBeats = beats => {
    for (let count = 1; count < 4; count++) {
        const list = startsOf(count).map(i => beats[i]);
        if (toBeats(list.join(" ")).every((x, i) => x === beats[i])) return list.join(" ");
    }
    return beats.join(" ");
};
/** Ölçünün yazısını kayıpsız göstermek için gereken en az hücre sayısı. */
export const barCells = text => halfChords(fromBeats(toBeats(text))).length || 1;
/** Ölçü yazısı → `count` hücre; öncekini sürdüren hücre boş gösterilir. */
export function barToCells(text, count) {
    const beats = toBeats(text), list = startsOf(count).map(i => beats[i]);
    return list.map((x, i) => (i && x === list[i - 1] ? "" : x));
}
/** Hücreler → ölçü yazısı. Boş hücre öncekini (ilki `held` akorunu) sürdürür; hepsi boşsa "". */
export function cellsToBar(cells, held) {
    if (!cells.some(x => halfChords(x).length)) return "";
    let last = held;
    const list = cells.map(x => (last = halfChords(x)[0] ?? last));
    return fromBeats(SPLITS[list.length - 1].flatMap((n, i) => Array(n).fill(list[i])));
}

/** Bölüm türünün düzenlemedeki rolü: alçak (kıta), yüksek (nakarat), karşıtlık (köprü), yükseliş (hazırlık). */
const SECTION_ROLE = { verse: "low", intro: "low", outro: "low", break: "low", interlude: "low", chorus: "high", drop: "high", solo: "high", bridge: "contrast", pre: "build", build: "build" };

/** Akor zenginliği seçenekleri: "auto" tarzın kendi seçimi. */
export const HARMONY_KEYS = ["auto", "triad", "seventh", "ninth"];

/** Aralık dizisine uyan akor eki (yoksa null). */
const qualityOf = iv => Object.keys(QUALITIES).find(q => QUALITIES[q].join() === iv.join()) ?? null;

/** Pek çok tarzda ortak, kulağa tanıdık gelen yürüyüşler (tarzın kendi yürüyüşlerine karıştırılır). */
const COMMON = {
    major: [[0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 4, 4], [0, 3, 5, 4], [3, 0, 4, 5], [0, 2, 3, 4], [0, 4, 3, 4], [3, 4, 0, 5], [0, 5, 1, 4], [0, 3, 1, 4], [5, 4, 3, 4], [0, 0, 3, 4], [1, 4, 0, 5]],
    minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 6], [0, 5, 3, 4], [0, 3, 6, 2], [5, 6, 0, 0], [0, 6, 5, 4], [0, 2, 5, 6], [3, 4, 0, 0], [0, 4, 5, 3], [0, 0, 5, 6], [5, 3, 0, 6]]
};
/** Yüksek yaratıcılıkta havuza katılan, daha az duyulmuş (ama diziye uyan) yürüyüşler. */
const BOLD = {
    major: [[5, 2, 3, 4], [0, 2, 5, 3], [3, 0, 2, 4], [0, 4, 5, 2], [1, 3, 0, 5], [0, 2, 1, 4], [3, 5, 0, 4]],
    minor: [[0, 6, 3, 2], [0, 2, 6, 5], [5, 2, 6, 0], [0, 3, 5, 6], [0, 6, 2, 4], [0, 5, 6, 3]]
};
/** Bir akorun yerine geçebilen komşu dereceler (ortak sesleri paylaşır: ör. I → vi ya da iii). */
const SUBS = { 0: [5, 2], 1: [3, 5], 2: [5, 0], 3: [1, 5], 4: [2, 6], 5: [0, 3], 6: [4, 2] };
/**
 * Armonik ritim (akorların ne sıklıkla değiştiği), bölüm türüne göre olasılıklar. normal: ölçüde bir akor,
 * slow: iki ölçüde bir, fast: ölçüde iki akor, split: cümle sonunda ölçüde iki akor (hareket katar).
 */
const HARMONIC_RHYTHM = {
    verse: ["normal", "normal", "slow", "split"], chorus: ["normal", "normal", "split", "fast"], drop: ["normal", "split", "fast"],
    pre: ["normal", "fast", "split"], build: ["normal", "fast"], bridge: ["normal", "slow", "split"], solo: ["normal", "split"],
    intro: ["normal", "slow"], outro: ["normal", "slow"], break: ["slow", "normal"], interlude: ["slow", "normal"]
};
/** Batı tonal tarzlarında geçiş akorları, ödünç akorlar ve ortak yürüyüşler; diğerleri yalnız kendi yürüyüşlerini kullanır. */
const STRICT = new Set(["jazz", "blues", "turkish", "thm", "tsm", "bossa", "classical", "metal", "baroque", "flamenco", "arabesque", "arabic", "bollywood"]);

/* Tarzın ezgi dili: beş sesli (pentatonik) çizgi, kanca tekrarı, süsleme ve akor dizilişi. */
const tags = list => new Set(list.split(" "));
/** Ara notaları yarım ton gerilimlerinden kaçınır (beş sesli ezgi). */
const PENTATONIC = tags("country folk blues rock punk hiphop trap drill kpop reggae amapiano afrobeat lofi celtic");
/** Kısa bir riff'i ısrarla tekrarlar (nakarat, drop ve serbest bölümde). */
const RIFF = tags("edm house techno trance dubstep dnb trap drill amapiano reggaeton dancehall funk synthwave chiptune");
/** Süsleme: güçlü notaya kısa bir çarpma. up: dizide bir üst ses, slide: bir alttan (çekiç). */
const ORNAMENTS = Object.fromEntries(Object.entries({
    up: ["turkpop:0.2 thm:0.45 tsm:0.4 turkish:0.35 arabesque:0.45 arabic:0.45 bollywood:0.4 flamenco:0.35 celtic:0.35 baroque:0.3 classical:0.12"],
    slide: ["blues:0.4 gospel:0.25 soul:0.25 rnb:0.2 neosoul:0.2 country:0.25 jazz:0.15 funk:0.15"]
}).flatMap(([type, [list]]) => list.split(" ").map(x => { const [style, p] = x.split(":"); return [style, { type, p: Number(p) }]; })));
/** Kök basta olduğu için akorda atlanır (yedili ve üstü). */
const ROOTLESS = tags("jazz neosoul rnb bossa lofi");
/** Geniş diziliş: ikinci en tiz ses bir oktav aşağı (drop 2). */
const OPEN = tags("symphonic cinematic classical ambient epic ballad chillout");

/**
 * Tarza uygun akor şeması. Yürüyüş tarzın (ve ortak havuzun) yürüyüşlerinden seçilir; bölüm türü verilirse
 * akorların değişme sıklığı, köprünün başka bir akordan açılması, geçiş akorları (C – G/B – Am) ve ödünç
 * akorlar (IV → iv, bVII) şarkıyı bölüm bölüm farklılaştırır. Zenginlik (harmony) üçlü, yedili ya da dokuzlu
 * akor seçer. Dönüş: ölçü başına yazı.
 */
export function autoChart({ style, key = 0, mode, bars, seed, harmony = "auto", section, creativity }) {
    const st = STYLES[style] || STYLES.pop;
    const rand = rng(Number.isFinite(seed) ? seed : Math.floor(Math.random() * 2 ** 31));
    const cv = creativeK(creativity), crand = creativeRand(seed), odds = 1 + cv;   // odds: ara ve ödünç akor olasılığı çarpanı (0 … 2)
    const m = MODES[mode] ? mode : st.mode;
    const scale = scaleOf(m);
    const size = harmony === "triad" ? 3 : harmony === "seventh" ? 4 : harmony === "ninth" ? 5 : st.ninth ? 5 : st.seventh ? 4 : 3;
    const tonal = ["major", "minor"].includes(m) && !STRICT.has(style) && !st.power;
    const note = d => KEY_NAMES[mod12(key + degreeSemis(scale, d))];
    const name = d => {
        const root = note(d);
        if (st.power && harmony === "auto") return `${root}5`;
        // İstenen genişlikten başlayıp tanınan ilk akora iner (ör. dokuzlusu olmayan m7b5 yedili kalır).
        for (let n = size; n >= 3; n--) {
            const q = qualityOf([0, 2, 4, 6, 8].slice(0, n).map(s => degreeSemis(scale, d + s) - degreeSemis(scale, d)));
            if (q !== null) return root + q;
        }
        // Üçlüsü akor oluşturmayan derece (ör. makamlarda): dizide kalan sus ya da beşli akor.
        const inScale = q => QUALITIES[q].every(i => scale.includes(mod12(degreeSemis(scale, d) + i)));
        return root + (["sus4", "sus2", "5"].find(inScale) ?? (isMinorMode(m) && d === 0 ? "m" : ""));
    };
    /** Çevrim: akorun üçlüsü ya da başka bir sesi basta (C/E). */
    const slash = (d, bassDeg) => `${name(d)}/${note(bassDeg)}`;
    // Dominant dönüşü yalnız batı tonal dizilerinde (hicaz ve frigyende yabancı duyulur).
    const turnaround = ["major", "minor", "harmonic", "melodic", "dorian"].includes(m) && !st.power ? KEY_NAMES[mod12(key + 7)] + "7" : null;
    const pool = tonal ? [...st.progressions, ...COMMON[isMinorMode(m) ? "minor" : "major"], ...(cv > 0.3 ? BOLD[isMinorMode(m) ? "minor" : "major"] : [])] : st.progressions;
    const pickProg = () => {
        // Çoğunlukla tarzın kendi yürüyüşü; ara sıra ortak havuzdan (şarkılar birbirine benzemesin).
        let p = rand() < 0.6 - 0.35 * cv ? pick(rand, st.progressions) : pick(rand, pool);
        // Köprü tonikten açılmasın: yürüyüşü tonik olmayan ilk akordan başlat.
        if (section === "bridge" && p[0] === 0) { const k = p.findIndex(d => d !== 0); if (k > 0) p = [...p.slice(k), ...p.slice(0, k)]; }
        return p;
    };
    const flow = section ? pick(rand, HARMONIC_RHYTHM[section] || ["normal"]) : "normal";
    // Önce ölçü başına derece listesi (her ölçüde 1 ya da 2 derece).
    let prog = null, pos = 0;
    const nextDeg = () => {
        if (!prog || pos >= prog.length) { prog = pickProg(); pos = 0; }
        return prog[pos++];
    };
    const plan = [];
    let held = null;
    for (let i = 0; i < bars; i++) {
        if (flow === "slow") { if (i % 2 === 0) held = nextDeg(); plan.push([held]); }
        else if (flow === "fast") plan.push([nextDeg(), nextDeg()]);
        else if (flow === "split" && i % 4 === 3 && i < bars - 1) plan.push([nextDeg(), nextDeg()]);
        else plan.push([nextDeg()]);
    }
    if (bars >= 4 && bars % 4 === 0) plan[bars - 1] = [0];   // son ölçü tonikte: "kapandı" hissi
    // Yaratıcı: bazı ölçüler komşu akorla değişir (ilk ve son ölçü yerinde kalır).
    if (cv > 0) for (let i = 1; i < bars - 1; i++) if (plan[i].length === 1 && crand() < 0.3 * cv) plan[i] = [pick(crand, SUBS[plan[i][0]] || [plan[i][0]])];
    const borrow = tonal && !isMinorMode(m) && (["pop", "ballad", "rock", "gospel", "country", "rnb"].includes(style) || cv > 0.4);
    return plan.map((degs, i) => {
        const last = i === bars - 1;
        const next = plan[i + 1]?.[0];
        if (degs.length === 2) return degs[0] === degs[1] ? name(degs[0]) : `${name(degs[0])} ${name(degs[1])}`;
        const d = degs[0], text = name(d);
        if (tonal && !last && next !== undefined && next !== d && rand() < 0.35 * odds) {
            const step = ((next - d) % 7 + 7) % 7;
            // Bas basamak basamak yürüsün: C – C/E – F (dördüncü yukarı), C – G/B – Am (üçlü aşağı).
            if (step === 3) return `${text} ${slash(d, d + 2)}`;
            if (step === 5) return `${text} ${slash(d + 4, d + 6)}`;
        }
        // Ödünç akorlar: IV'ten toniğe dönerken minör iv, ya da V yerine bVII (rock, pop).
        if (borrow && !last && d === 3 && next === 0 && rand() < 0.3 * odds) return `${text} ${note(3)}m`;
        if (borrow && !last && d === 4 && rand() < 0.15 * odds) return `${KEY_NAMES[mod12(key + 10)]}`;
        // Yaratıcı: sıradaki akorun dominantı araya girer (ikincil dominant: Dm – E7 – Am gibi).
        if (tonal && cv > 0.25 && !last && next !== undefined && next !== d && next !== 0 && crand() < 0.35 * cv) return `${text} ${KEY_NAMES[mod12(key + degreeSemis(scale, next) + 7)]}7`;
        return turnaround && i % 4 === 3 && !last && d !== 4 && rand() < 0.3 * odds ? `${text} ${turnaround}` : text;
    });
}

/**
 * Yazılı akorların zenginliğini değiştirir (yürüyüş aynı kalır): üçlü → "Am", yedili → "Am7", dokuzlu → "Am9".
 * Majör akorlar dominant görevindeyse (tonun V'si ya da zaten 7/9) dominant, değilse maj7/maj9 olur.
 */
export function enrichChart(text, harmony, key = 0) {
    if (!HARMONY_KEYS.includes(harmony) || harmony === "auto") return text;
    return String(text ?? "").replace(/(^|[\s|])([A-G][#b]?)([^\s|/]*)(\/[A-G][#b]?)?(?=$|[\s|])/g, (all, lead, root, q, bass = "") => {
        const chord = parseChord(root + q);
        if (!chord) return all;
        const iv = QUALITIES[chord.quality];
        const minor = iv.includes(3) && iv.includes(7), dim = iv.includes(3) && iv.includes(6), major = iv.includes(4) && iv.includes(7);
        const dominant = major && (iv.includes(10) || mod12(chord.root - key) === 7);
        let out = chord.quality;
        if (harmony === "triad") out = minor ? "m" : dim ? "dim" : major ? "" : out;
        else if (harmony === "seventh") out = minor ? "m7" : dim ? (chord.quality === "dim7" ? "dim7" : "m7b5") : major ? (dominant ? "7" : "maj7") : out;
        else out = minor ? "m9" : dim ? (chord.quality === "dim7" ? "dim7" : "m7b5") : major ? (dominant ? "9" : "maj9") : out;
        return lead + root + out + bass;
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

/** Zaman tutan davul sesleri (hi-hat, ride, tef, shaker): şiddetleri ölçüdeki yere göre dalgalanır. */
const TIMEKEEPERS = new Set([42, 44, 51, 54, 70]);

/** Tarz başına bir ölçülük davul kalıbı: [GM perdesi, vuruşlar, şiddet]. */
const DRUMS = {
    pop: [[36, [0, 2, 2.5], 100], [38, [1, 3], 96], [42, EIGHTHS, 66]],
    ballad: [[36, [0, 2.5], 84], [37, [1, 3], 70], [42, EIGHTHS, 46]],
    rock: [[36, [0, 1.5, 2], 112], [38, [1, 3], 110], [42, EIGHTHS, 82]],
    metal: [[36, EIGHTHS, 112], [38, [1, 3], 115], [51, [0, 1, 2, 3], 84]],
    country: [[36, [0, 2], 96], [38, [1, 3], 92], [42, EIGHTHS, 62], [54, [1, 3], 60]],
    hiphop: [[36, [0, 1.75, 2.5], 104], [38, [1, 3], 100], [42, EIGHTHS, 62]],
    jazz: [[51, [0, 1, 1.5, 2, 3, 3.5], 72], [44, [1, 3], 70], [36, [0], 45]],
    lofi: [[36, [0, 1.75, 2.5], 86], [37, [1, 3], 80], [42, EIGHTHS, 52]],
    trap: [[36, [0, 0.75, 2.5], 110], [39, [2], 104], [42, SIXTEENTHS, 62]],
    rnb: [[36, [0, 1.75, 2.5], 98], [39, [1, 3], 92], [42, SIXTEENTHS, 48], [37, [3.75], 60]],
    reggaeton: [[36, [0, 1, 2, 3], 108], [38, [0.75, 1.5, 2.75, 3.5], 92], [42, EIGHTHS, 58]],
    afrobeat: [[36, [0, 1.5, 2, 3.5], 102], [37, [0.75, 1.5, 3], 78], [70, SIXTEENTHS, 52], [63, [1.5, 3.75], 74], [64, [2.5], 70]],
    funk: [[36, [0, 0.75, 2.5], 108], [38, [1, 3], 106], [38, [1.75, 2.25, 3.75], 46], [42, SIXTEENTHS, 60]],
    gospel: [[36, [0, 1.5, 2.5], 98], [38, [1, 3], 100], [42, EIGHTHS, 60], [54, [1, 3], 66]],
    blues: [[36, [0, 2], 92], [38, [1, 3], 94], [42, TRIPLETS.filter((b, i) => i % 3 !== 1), 66]],
    bossa: [[36, [0, 1.5, 2, 3.5], 76], [37, [0, 1, 2.5], 66], [42, EIGHTHS, 46]],
    edm: [[36, [0, 1, 2, 3], 115], [39, [1, 3], 100], [46, OFFBEATS, 80]],
    house: [[36, [0, 1, 2, 3], 114], [39, [1, 3], 96], [46, OFFBEATS, 78], [42, [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75], 50]],
    techno: [[36, [0, 1, 2, 3], 118], [39, [1, 3], 84], [42, OFFBEATS, 76], [51, EIGHTHS, 46]],
    dnb: [[36, [0, 2.5], 112], [38, [1, 3], 110], [42, EIGHTHS, 66], [38, [2.75], 52]],
    synthwave: [[36, [0, 2], 108], [38, [1, 3], 112], [42, EIGHTHS, 64]],
    latin: [[36, [0, 1.5, 2, 3.5], 74], [75, [0, 1.5, 3], 82], [56, [0, 1, 2, 3], 64], [63, [1, 3.5], 78], [64, [2, 2.5], 80], [62, [0.5, 3], 60]],
    reggae: [[36, [2], 104], [37, [2], 88], [42, EIGHTHS, 58], [46, [3.5], 62]],
    turkpop: [[36, [0, 1.5, 2], 104], [38, [1, 3], 96], [42, EIGHTHS, 60], [64, [0.75, 2.75], 66]],
    thm: [[36, [0, 2.5], 108], [37, [1, 1.5, 3, 3.5], 82], [54, EIGHTHS, 40]],
    tsm: [[64, [0, 2], 72], [63, [0.5, 1.5, 3], 60], [54, [1, 3], 36]],
    turkish: [[36, [0, 1.5, 2], 100], [39, [1, 3], 92], [64, [0, 1.5, 2], 82], [63, [1, 2.5, 3, 3.5], 74], [62, [0.75, 3.25], 60], [54, EIGHTHS, 44]],
    cinematic: [[36, [0, 2.5], 104], [41, [0, 1.5, 2, 3], 86], [43, [0.75, 2.75], 72], [38, [3], 88]],
    symphonic: [[36, [0], 84], [41, [0, 2], 80], [43, [3.5], 68]],   // gran cassa ve timpani
    classical: [[36, [0], 60], [51, [0, 2], 45]],
    ambient: [[36, [0], 55], [51, [0, 1, 2, 3], 42]],
    punk: [[36, [0, 1.5, 2, 3.5], 110], [38, [1, 3], 114], [42, EIGHTHS, 92]],
    disco: [[36, [0, 1, 2, 3], 108], [38, [1, 3], 98], [46, OFFBEATS, 84], [42, [0, 1, 2, 3], 50]],
    soul: [[36, [0, 1.5, 2.5], 96], [38, [1, 3], 98], [42, EIGHTHS, 58], [44, [3.5], 40]],
    trance: [[36, [0, 1, 2, 3], 116], [39, [1, 3], 92], [46, OFFBEATS, 82], [42, SIXTEENTHS, 40]],
    dubstep: [[36, [0, 1.75], 112], [38, [2], 116], [42, EIGHTHS, 60]],
    drill: [[36, [0, 2.25, 3.5], 108], [39, [1.5], 104], [42, SIXTEENTHS, 58]],
    amapiano: [[36, [0, 1, 2, 3], 106], [39, [1, 3], 90], [42, SIXTEENTHS.filter((_, i) => i % 2), 54], [70, [0.5, 1.75, 2.5, 3.75], 60]],
    cumbia: [[36, [0, 2], 98], [38, [1.5, 3.5], 86], [70, EIGHTHS, 60], [64, [0.5, 2.5], 70]],
    bachata: [[36, [0, 2], 80], [64, [1, 3], 84], [63, OFFBEATS, 70], [42, EIGHTHS, 50]],
    flamenco: [[36, [0, 2], 82], [39, [1, 2.5, 3], 92], [54, EIGHTHS, 52]],
    arabesque: [[36, [0, 2], 102], [64, [1, 1.5, 3], 88], [54, EIGHTHS, 46]],
    arabic: [[36, [0, 2], 104], [64, [0.5, 1.5, 3], 88], [54, EIGHTHS, 44]],   // maksum
    bollywood: [[36, [0, 2], 96], [38, [1, 3], 84], [64, OFFBEATS, 70], [54, EIGHTHS, 48]]
};

/** Seçilebilir davul kalıpları (tarzın kendi kalıbı yerine). */
export const DRUM_PATTERNS = {
    basic: DRUMS.pop, rock: DRUMS.rock, four: DRUMS.house,
    half: [[36, [0, 2.5], 106], [38, [2], 104], [42, EIGHTHS, 64]],
    breakbeat: [[36, [0, 1.75, 2.5], 108], [38, [1, 3], 106], [42, EIGHTHS, 66], [38, [2.75, 3.75], 50]],
    shuffle: DRUMS.blues, trap: DRUMS.trap, dembow: DRUMS.reggaeton, onedrop: DRUMS.reggae,
    minimal: [[36, [0, 2], 92], [37, [1, 3], 68], [42, [0, 1, 2, 3], 48]]
};
export const DRUM_PATTERN_KEYS = ["style", ...Object.keys(DRUM_PATTERNS)];

/** Seçilebilir akor kalıpları: chords çalış biçimi, rhythm, arp için step ve sıra. */
const CHORD_PATTERNS = {
    whole: { chords: "block", rhythm: CH.whole }, half: { chords: "block", rhythm: CH.half }, quarter: { chords: "block", rhythm: CH.quarter },
    eighths: { chords: "block", rhythm: CH.eighths }, syncopated: { chords: "block", rhythm: CH.pop }, offbeat: { chords: "block", rhythm: CH.stab },
    skank: { chords: "block", rhythm: CH.skank }, dembow: { chords: "block", rhythm: CH.dembow }, funk: { chords: "block", rhythm: CH.funk },
    strum: { chords: "strum", rhythm: CH.eighths },
    arpup: { chords: "arp", step: 0.5, arp: [0, 1, 2, 3] }, arpdown: { chords: "arp", step: 0.5, arp: [3, 2, 1, 0] },
    arpupdown: { chords: "arp", step: 0.5, arp: [0, 1, 2, 3, 2, 1] }, arpfast: { chords: "arp", step: 0.25, arp: [0, 1, 2, 3, 2, 1] },
    alberti: { chords: "arp", step: 0.5, arp: [0, 2, 1, 2] }
};
export const CHORD_PATTERN_KEYS = ["style", ...Object.keys(CHORD_PATTERNS)];

/** Seçilebilir bas kalıpları: ritim ve süsleme biçimi (alt: "fifth" | "octave" | "random"). */
const BASS_PATTERNS = {
    whole: { rhythm: CH.whole }, half: { rhythm: CH.half }, quarter: { rhythm: CH.quarter }, eighths: { rhythm: CH.eighths },
    rootfifth: { rhythm: CH.quarter, alt: "fifth" }, octave: { rhythm: CH.eighths, alt: "octave" }, offbeat: { rhythm: hits(OFFBEATS, 0.5) },
    syncopated: { rhythm: [[0, 0.75], [0.75, 0.75], [1.5, 1], [2.5, 0.5], [3, 1]], alt: "random" },
    funk: { rhythm: [[0, 0.5], [0.75, 0.25], [1.5, 0.5], [2, 0.25], [2.5, 0.5], [3.25, 0.25], [3.5, 0.5]], alt: "octave" },
    dembow: { rhythm: CH.dembow }, tumbao: { rhythm: [[1.5, 1], [3, 1]], alt: "fifth" },
    slide: { rhythm: [[0, 1.5], [1.5, 1], [2.5, 1.5]], alt: "octave" }, walking: { walk: true }
};
export const BASS_PATTERN_KEYS = ["style", ...Object.keys(BASS_PATTERNS)];
/** Parça başına seçilebilir kalıplar (melodi kalıbı yok: yoğunluk ayarıyla değişir). */
export const PATTERN_KEYS = { drums: DRUM_PATTERN_KEYS, bass: BASS_PATTERN_KEYS, chords: CHORD_PATTERN_KEYS };

/**
 * opts: { kind: "melody"|"chords", style, instrument, key (0–11), mode (MODE_KEYS), bars, bpm, start (sn), seed,
 *         role: "bass" → akor yerine bas hattı (bas ailesinden bir enstrüman seçilince de),
 *         pattern: parçanın kalıbı (PATTERN_KEYS; "style" ya da yoksa tarzın kendi kalıbı),
 *         swing: 0–100 (yoksa tarzınki; 100 = tam üçleme), humanize: 0–100 (50 = tarzın doğal sapması),
 *         density: 1–3 (seyrek / normal / yoğun), energy: 1–3 (bölüm enerjisi; davulu inceltir ya da yoğunlaştırır),
 *         fills: false → davul geçişleri yok,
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
    const cv = creativeK(opts.creativity), crand = creativeRand(opts.seed);
    const stereo = opts.stereo === true;   // stereo: notalara pan yerleşimi; mono: her şey ortada
    const bars = clamp(Math.round(opts.bars) || DEFAULT_BARS, 1, 64);
    const beat = 60 / clamp(opts.bpm || 120, 40, 240);
    const start = Math.max(0, opts.start || 0);
    const mode = MODES[opts.mode] ? opts.mode : style.mode;
    const scale = scaleOf(mode);
    const key = ((Math.round(opts.key) || 0) % 12 + 12) % 12;
    const bass = opts.role === "bass" || INSTRUMENTS[opts.instrument]?.family === "bass";
    const feel0 = style.feel || {};
    const hf = clamp((Number.isFinite(opts.humanize) ? opts.humanize : 50) / 50, 0, 2);   // insanlaştırma çarpanı
    const swingAmt = Number.isFinite(opts.swing) && opts.swing >= 0 ? clamp(opts.swing, 0, 100) / 600 : style.swing || 0;
    const density = clamp(Math.round(opts.density) || 2, 1, 3);
    const energy = clamp(Math.round(opts.energy) || 2, 1, 3);
    const pattern = opts.pattern && opts.pattern !== "style" ? opts.pattern : null;
    // Bölüm rolü: aynı tarzda bile kıta, nakarat, köprü ve hazırlık birbirinden farklı çalınır (düzenleme).
    const section = SECTION_ROLE[opts.section] || null;
    // Yeniden üretimde verilir: kalıbı sabit parçalar (uzun akor, arpej, sakin davul) da duyulur biçimde değişsin.
    const take = Number.isFinite(opts.take) ? rng((opts.take ^ 0x3c6ef35f) >>> 0) : null;
    const prog = pick(rand, style.progressions);
    const degrees = Array.from({ length: bars }, (_, i) => prog[i % prog.length]);
    // Son ölçü (4 ve üzeri ölçüde) tonikte bitsin: dinleyene "kapandı" hissi verir.
    if (bars >= 4 && bars % 4 === 0) degrees[bars - 1] = degrees[bars - 1] === 4 ? 4 : 0;
    // Akor şeması verildiyse çalınacak akorlar ondan gelir; boş ölçü öncekini sürdürür.
    let held = [parseChord(KEY_NAMES[key] + (isMinorMode(mode) ? "m" : ""))];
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
            return [{ bar, from: 0, len: 4, tones: chordTones(scale, rootIn(key, 48), deg, style.seventh), bass: r > 47 ? r - 12 : r, fifth: degreeSemis(scale, deg + 4) - degreeSemis(scale, deg) }];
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
    const swing = b => (swingAmt && Math.abs((b % 1) - 0.5) < 1e-6 ? b + swingAmt : b);
    const time = b => +(start + swing(b) * beat).toFixed(4);
    const vel = (accent, spread = 8) => clamp(Math.round(style.vel + (accent ? 10 : 0) + (rand() - 0.5) * spread * hf), 1, 127);
    // Akor, bas ve davulda küçük gecikme: insan çalışı ızgaranın hep biraz arkasında kalır (hiç önüne geçmez).
    const lag = (feel0.human ?? 8) / 1000 * 0.5 * hf;
    const out = [];
    const micro = style.family === "turkish" && opts.kind !== "drums" ? MICROTONES[mode] : null;
    /** Perdenin koma sapması (cent); dizi dışı seslerde 0. */
    const centsOf = p => (micro ? micro[scale.indexOf(mod12(p - key))] || 0 : 0);
    const push = (p, b0, len, v, gate = 0.95, late = 0) => {
        if (!bass && Math.abs(centsOf(p)) >= CLASH_CENTS) return;
        // Bitiş de swing'li ızgaraya göre (uzun-kısa), en çok %95'te: art arda gelen notalar üst üste binmesin.
        const s0 = time(b0), s = lag ? +(s0 + rand() * lag + late * hf).toFixed(4) : s0;
        const e = +(s0 + (start + swing(b0 + len) * beat - s0) * gate).toFixed(4);
        if (!(p >= 0 && p <= 127 && e > s)) return;
        // Stereo: davul parçaya göre yerleşir, akor sesleri perdeyle (alçak solda, tiz sağda; arpej sağa sola gezer), bas ortada kalır.
        const pan = !stereo || bass ? 0 : opts.kind === "drums" ? DRUM_PAN[p] || 0 : Math.round(clamp((p - 58) / 20, -0.45, 0.45) * 20) / 20;
        out.push(pan ? [p, s, e, v, { pan }] : [p, s, e, v]);
    };

    // Çalış biçimi parça başına bir kez seçilir (bölüm boyunca tutarlı): aynı akorlarda bile her seed başka bir çeşit verir.
    const groove = opts.kind === "melody" ? 0 : rand();   // melodinin rastgele dizisi değişmesin

    if (opts.kind === "drums") drumPart();
    else if (opts.kind === "chords") {
        if (bass) bassLine();
        else { chordPart(); anticipate(); }
    } else {
        melodyPart();
        if (chart) fitToChart();
        ornament();
    }
    if (micro) tuneMicrotones();
    return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);

    /** Tarzın çarpmaları: uzunca bir ezgi notasının başından kısa bir pay alır (tek ses bozulmaz). */
    function ornament() {
        const how = ORNAMENTS[opts.style];
        if (!how) return;
        const own = rng((Number.isFinite(opts.seed) ? opts.seed : 0) ^ 0x5eed);   // asıl rastgele dizi kaymasın
        const top = new Map();   // başlangıç → en tiz nota (armoni sesleri süslenmez)
        for (const n of out) if (!(top.get(n[1])?.[0] > n[0])) top.set(n[1], n);
        const inKey = new Set(scale.map(x => mod12(key + x)));
        for (const n of top.values()) {
            if (n[2] - n[1] < beat * 0.7 || own() >= how.p) continue;
            const step = how.type === "up" ? 1 : -1;
            let p = n[0] + step;
            while (Math.abs(p - n[0]) < 4 && !inKey.has(mod12(p))) p += step;
            if (p < 0 || p > 127) continue;
            const s = n[1], len = +Math.min(0.09, beat / 6).toFixed(4);
            n[1] = +(s + len).toFixed(4);
            out.push([p, s, n[1], Math.max(1, n[3] - 12), ...(n[4]?.pan ? [{ pan: n[4].pan }] : [])]);
        }
    }

    /**
     * Koma sesleri notanın akort ayarına yazılır. Ezgide ve basta her ses komalı çalar; akor ve armoni sesleri
     * düz kalır (.mid dosyasında perde kaydırma bütün kanalı etkiler).
     */
    function tuneMicrotones() {
        if (opts.kind === "chords" && !bass) return;
        const lead = new Map();   // başlangıç → en tiz perde
        for (const n of out) lead.set(n[1], Math.max(n[0], lead.get(n[1]) ?? 0));
        out.splice(0, out.length, ...out.filter(n => n[0] === lead.get(n[1]) || Math.abs(centsOf(n[0])) < CLASH_CENTS));
        for (const n of out) {
            const cents = n[0] === lead.get(n[1]) ? centsOf(n[0]) : 0;
            if (!cents) continue;
            const { tuneAt, tune = 0, ...fx } = n[4] || {};
            // Kaset kayması (tüm nota boyunca) korunur; kaydırarak giriş yerini koma sesine bırakır.
            n[4] = { ...fx, tune: clamp(cents + (tuneAt ? 0 : tune), -100, 100) };
        }
    }

    /**
     * Akor senkobu (anticipation): senkoplu tarzlarda bazı ölçülerin ilk akoru bir sekizlik önce vurulur ve
     * ölçü çizgisinin üstüne bağlanır. Son ölçüye dokunulmaz (kapanış yerinde kalır).
     */
    function anticipate() {
        const p = style.feel.push || 0;
        if (pattern || !section || p < 0.25 || style.chords === "arp") return;
        const own = rng((Number.isFinite(opts.seed) ? opts.seed : 0) ^ 0xa17c);   // asıl rastgele dizi kaymasın
        const early = beat / 2;
        for (let bar = 1; bar < bars - 1; bar++) {
            if (own() >= p * (section === "high" ? 1.3 : 0.9)) continue;
            const at = start + bar * 4 * beat;
            const head = out.filter(n => Math.abs(n[1] - at) < 0.08);
            if (!head.length) continue;
            for (const n of head) n[1] = +(n[1] - early).toFixed(4);
            const from = Math.min(...head.map(n => n[1]));
            for (const n of out) if (!head.includes(n) && n[1] < from && n[2] > from) n[2] = +from.toFixed(4);
        }
        // Öne çekilen vuruşla çakışan kısa vuruşlar kalmasın.
        out.splice(0, out.length, ...out.filter(n => n[2] - n[1] > 0.02));
    }

    function chordPart() {
        // Çevrim (akorun hangi sesi üstte) ve ritim çeşidi seed'den gelir; seçilen kalıp tarzınkini değiştirir.
        const lift = section === "high" ? 3 : section === "low" ? -2 : 0;   // nakarat parlak (yukarıda), kıta koyu
        const center = (INSTRUMENTS[opts.instrument]?.center ?? 62) + pick(rand, [-4, -2, 0, 2, 4]) + lift;
        const shape = take ? Math.floor(take() * 4) : 0;   // akorun dizilişi: olduğu gibi, geniş, üstte ya da çevrilmiş (bazı akorlar ayrıca kendi dizilişini seçer)
        const pat = CHORD_PATTERNS[pattern] || null;
        let how = pat?.chords ?? style.chords;
        const base = pat?.rhythm ?? style.rhythm ?? CH.half;
        let rhythm = pat ? base : varyRhythm(base);
        if (!pat && cv > 0.2 && crand() < cv) rhythm = varyRhythm(rhythm, 1 + Math.floor(crand() * 3));   // yaratıcı: ikinci bir çeşitleme
        // Bölüm düzenlemesi (kalıp seçilmediyse): kıta seyrek, köprü uzun ya da arpejli, hazırlık sekizliklerle iter.
        let rhythmB = rhythm, push8 = false;
        if (!pat && section && how !== "arp") {
            if (section === "low" && rand() < 0.65) rhythm = thin(rhythm);
            else if (section === "contrast") { if (how === "block" && rand() < 0.5) how = "arp"; else rhythm = thin(thin(rhythm)); }
            else if (section === "build") push8 = true;
            // İki ölçülük cümle: ikinci ölçü ritmin bir çeşidi (soru-cevap), tek ölçünün kopyası değil.
            if (how !== "arp" && rand() < 0.6) rhythmB = varyRhythm(rhythm, 1 + Math.floor(rand() * 3));
        }
        const fat = section === "high" && !pat && rand() < 0.6;   // nakaratta üst sesi oktavla kalınlaştır
        const step = pat?.step ?? style.step ?? 0.5;
        const arp0 = pat?.arp ?? style.arp ?? [0, 1, 2, 1];
        const arp = pat ? arp0 : pick(rand, [arp0, [...arp0].reverse(), [0, 1, 2, 1], [0, 2, 1, 0]]);
        // Güç akoru (yalnız kök ve beşli): üstüne oktav eklenir, gitar duvarı gibi.
        const power = tones => (tones.length === 2 ? [...tones, tones[0] + 12] : tones);
        let prev = null;
        for (const seg of segments) {
            const tones = power(seg.tones);
            const rootless = how !== "arp" && ROOTLESS.has(opts.style) && tones.length >= 4;
            const notes0 = voice(rootless ? tones.slice(1) : tones, center, prev);
            prev = notes0;
            const spread = OPEN.has(opts.style) && how === "block" && notes0.length >= 3
                ? notes0.map((p, i) => (i === notes0.length - 2 ? p - 12 : p)).sort((a, b) => a - b) : notes0;
            const notes = reshape(fat && spread.length <= 4 ? [...spread, spread[spread.length - 1] + 12] : spread, take && take() < 0.5 ? Math.floor(take() * 4) : shape);
            const b0 = seg.bar * 4;
            if (how === "arp") {
                // Arpın altında akorun kökü (en alt sesin altındaki ilk kök): klasik "Alberti" duygusu.
                const low = notes[0] - 1 - ((notes[0] - 1 - tones[0]) % 12 + 12) % 12;
                const seq = [low, ...notes];
                for (let i = 0, b = seg.from; b < seg.from + seg.len - 1e-6; i++, b += step) {
                    const idx = i === 0 ? 0 : 1 + (arp[i % arp.length] % notes.length);
                    push(seq[idx], b0 + b, step, vel(b % 1 === 0, 6));
                }
                continue;
            }
            const strum = how === "strum";
            // Hazırlık: son iki ölçüde sekizlik vuruşlar (nakarata doğru gerilim).
            const r0 = push8 && seg.bar >= bars - 2 ? CH.eighths : seg.bar % 2 ? rhythmB : rhythm;
            for (const [b, len] of hitsIn(r0, seg)) {
                const accent = b % 2 === 0;
                notes.forEach((p, i) => {
                    // Gitar vuruşu: notalar 12 ms arayla, aşağı/yukarı vuruşa göre sırayla gelir.
                    const order = strum && b % 1 ? notes.length - 1 - i : i;
                    const off = strum || INSTRUMENTS[opts.instrument]?.family === "guitar" ? order * 0.012 * hf / beat : 0;
                    push(p, b0 + b + off, len - off, vel(accent));
                });
            }
        }
    }

    /** Aynı seslerin başka dizilişi; ses sayısı en çok bir artar. */
    function reshape(notes, shape) {
        if (!shape || notes.length < 3) return notes;
        const [low, ...rest] = notes, n = notes.length;
        const out = shape === 1 ? notes.map((p, i) => (i === n - 2 ? p - 12 : p)) : shape === 2 ? (n > 4 ? notes : [...notes, low + 12]) : [...rest, low + 12];
        return [...new Set(out)].sort((a, b) => a - b);
    }

    function bassLine() {
        const pat = BASS_PATTERNS[pattern ?? style.bass] || null;
        // Şemada yürüyen bas: kök, akor sesleri, sonraki akora yarım tondan yaklaşma.
        if (chart && pat?.walk) {
            segments.forEach((seg, i) => {
                const next = segments[i + 1];
                for (let k = 0; k < seg.len; k++) {
                    let p = seg.bass;
                    if (k && k === seg.len - 1 && next) p = next.bass + (rand() < 0.5 ? 1 : -1);
                    else if (k) p = seg.bass + seg.tones[k % seg.tones.length] - seg.tones[0];
                    pluck(p, seg.bar * 4 + seg.from + k, 1);
                }
            });
            return;
        }
        const own = pat?.rhythm && !pat.walk;
        let rhythm = own ? pat.rhythm : varyRhythm(style.chords === "block" && style.rhythm.length <= 2 ? [[0, 2], [2, 1.5], [3.5, 0.5]] : style.rhythm || CH.quarter);
        let alt = own ? pat.alt : "random";
        // Güçlü bölümde senkoplu tarzların bası davulun kick'iyle aynı yere vurur (ritim bölümü kilitlenir).
        const kick = (DRUMS[style.drums] || DRUMS[opts.style])?.find(r => r[0] === 36)?.[1];
        if (!pattern && section === "high" && (!style.bass || style.bass === "syncopated") && kick?.some(b => b % 1) && rand() < 0.7) {
            rhythm = kick.map((b, i) => [b, (kick[i + 1] ?? 4) - b]);
        }
        // Bölüm düzenlemesi (kalıp seçilmediyse): kıtada sade kökler, köprüde uzun notalar, hazırlıkta sekizlik nabız.
        const user = Boolean(pattern);
        if (!user && section === "low" && rand() < 0.5) { rhythm = thin(rhythm); alt = "none"; }
        if (!user && section === "contrast" && rand() < 0.6) { rhythm = rand() < 0.5 ? CH.whole : CH.half; alt = "none"; }
        const pulse = !user && section === "build";
        for (const seg of segments) {
            const rr = pulse && seg.bar >= bars - 2 ? CH.eighths : rhythm;
            const hits = hitsIn(rr, seg);
            // Akor değişmeden hemen önce sonraki köke adım adım yaklaşma (bas çizgisi "yürür").
            const next = segments[segments.indexOf(seg) + 1];
            const lastHit = hits[hits.length - 1];
            const approach = section && next && next.bass !== seg.bass && lastHit[0] + lastHit[1] >= seg.from + seg.len - 1e-6 && lastHit[1] >= 1 && rand() < 0.4;
            if (approach) { const [b, l] = hits.pop(); hits.push([b, l - 0.5], [b + l - 0.5, 0.5]); }
            hits.forEach(([b, len], i) => {
                if (approach && i === hits.length - 1) {
                    const d = next.bass - seg.bass;
                    pluck(next.bass + (Math.abs(d) > 2 ? -Math.sign(d) * 2 : -Math.sign(d)), seg.bar * 4 + b, len);
                    return;
                }
                let p = seg.bass;
                if (i > 0) {
                    if (alt === "fifth") p += i % 2 ? (seg.bass - 5 >= 28 ? seg.fifth - 12 : seg.fifth) : 0;
                    else if (alt === "octave") p += i % 2 ? 12 : 0;
                    else if (alt === "random" && rand() < 0.3) p += rand() < 0.5 ? seg.fifth : 12;   // arada beşli ya da oktav
                }
                // Cümle içinde cevap: tek sayılı ölçünün son notası arada beşliye ya da oktava kaçar (kalıp seçilmediyse).
                if (!user && i && i === hits.length - 1 && seg.bar % 2 && len <= 1.5 && rand() < 0.45) p = seg.bass + (rand() < 0.6 ? seg.fifth : 12);
                // 4 ölçünün sonunda uzun nota ikiye bölünür: sonraki cümleye kısa bir hazırlık.
                if (!user && section && i === hits.length - 1 && seg.bar % 4 === 3 && len >= 1 && rand() < 0.5) {
                    pluck(p, seg.bar * 4 + b, len - 0.5);
                    pluck(seg.bass + (rand() < 0.5 ? seg.fifth : 12), seg.bar * 4 + b + len - 0.5, 0.5);
                    return;
                }
                pluck(p, seg.bar * 4 + b, len);
            });
        }
    }

    /** Bas notası: şiddet ölçüdeki yerine göre, kısa notalar kesik (staccato), uzunlar bağlı çalınır. */
    function pluck(p, at, len) {
        const b = at % 4;
        const accent = b === 0 ? 11 : b === 2 ? 5 : b % 1 === 0 ? 0 : b % 0.5 === 0 ? -9 : -15;
        const gate = len <= 0.5 ? 0.78 : len <= 1 ? 0.88 : 0.95;
        push(p, at, len, clamp(Math.round(style.vel + accent + (rand() - 0.5) * 12 * hf), 1, 127), Math.min(0.95, gate + (rand() - 0.5) * 0.14 * hf));
    }

    /** Tarzın (ya da seçilen) kalıbı; 8 ölçüde bir ve sonda geçiş, yeni bölümün başında zil. */
    function drumPart() {
        const soft = Boolean(style.soft) && !pattern;
        const base = DRUM_PATTERNS[pattern] || DRUMS[style.drums] || DRUMS[opts.style] || DRUMS.pop;
        // Yoğunluk + enerji: sakin bölümde hi-hat seyrekleşir, güçlü bölümde sıklaşır.
        const busy = clamp(density + energy - 2, 1, 3);
        let pattern1 = varyDrums(base, soft, busy);
        if (!pattern && !soft && section) pattern1 = arrangeDrums(pattern1, section);
        // Sade kalıpta seed'in değiştireceği pek bir şey yok: yeniden üretimde vuruşların yeri de değişir.
        if (take && !pattern && (soft || busy === 1)) {
            const steady = pattern1.find(r => TIMEKEEPERS.has(r[0])), low = pattern1.find(r => r[0] === 36);
            if (low) low[1] = pick(take, [low[1], [0], [0, 2], [0, 2.5], [0, 3], [0, 1.5, 3]]);
            if (steady) steady[1] = pick(take, [steady[1], [0, 1, 2, 3], [0, 2], [1, 3], [0, 2, 3]]);
        }
        // İki ölçülük cümle: ikinci ölçüde kick'in yeri değişir (davul makinesi gibi tek ölçünün kopyası olmasın).
        const pattern2 = soft ? pattern1 : answerBar(pattern1);
        const fills = opts.fills !== false;
        // Geçiş: trampet/tom inişi, trampet yuvarlanması ya da kısa tom çifti.
        const fillHits = pick(rand, [
            [[38, 3, 84], [47, 3.25, 92], [45, 3.5, 100], [43, 3.75, 108]],
            [[38, 3, 70], [38, 3.25, 78], [38, 3.5, 88], [38, 3.75, 100]],
            [[38, 3, 90], [45, 3.5, 96], [43, 3.75, 104]],
            [[48, 3, 88], [48, 3.25, 80], [45, 3.5, 96], [41, 3.75, 108]]
        ]);
        for (let bar = 0; bar < bars; bar++) {
            const fill = fills && !soft && bars >= 4 && (bar % 8 === 7 || bar === bars - 1);
            // Trampet hafif geride, ziller serbest, kick ızgaraya yakın: davulcunun eli.
            const hit = (p, b, v) => push(p, bar * 4 + b, 0.2, clamp(Math.round(v + (rand() - 0.5) * 14 * hf), 1, 127), 0.95,
                p === 38 || p === 39 || p === 37 ? 0.007 : TIMEKEEPERS.has(p) ? rand() * 0.006 : 0);
            const build = !soft && section === "build" && bar >= bars - 2 && fills;
            const pat1 = section && bar % 2 ? pattern2 : pattern1;
            // Her ölçü biraz farklı (seçilen kalıp aynen çalınır): düşen ya da açılan hi-hat, hayalet trampet.
            const alive = !pattern && !soft && busy >= 2;
            const drop = alive && rand() < 0.25 ? pick(rand, [0.5, 1.5, 2.5]) : null;
            const open = alive && !fill && rand() < 0.2;
            for (const [p, beats, v] of pat1) for (const b of beats) {
                if ((fill && b >= 3) || (build && p === 38) || (p === 42 && b === drop)) continue;
                // Zaman tutan seslerde güçlü-zayıf dalgası: vuruş > "ve" > ara onaltılıklar.
                const shaped = TIMEKEEPERS.has(p) ? v * (b % 1 === 0 ? (b % 2 ? 1 : 1.12) : b % 0.5 === 0 ? 0.76 : 0.6)
                    : p === 38 && b === 3 ? v + 5 : b % 1 ? v - 12 : v;
                hit(open && p === 42 && b === 3.5 ? 46 : p, b, shaped);
            }
            if (alive && !build && pat1.some(r => r[0] === 38) && rand() < 0.4) {
                const free = [1.75, 2.25, 3.75].filter(b => !(fill && b >= 3) && !pat1.some(r => r[0] === 38 && r[1].includes(b)));
                if (free.length) hit(38, pick(rand, free), 34);
            }
            if (build) {
                // Hazırlık: trampet sekizlikten onaltılığa sıklaşan, gittikçe güçlenen yükseliş.
                const stepB = bar === bars - 1 ? 0.25 : 0.5;
                for (let b = 0; b < 4 - 1e-6; b += stepB) hit(38, b, 60 + (bar - (bars - 2) + b / 4) * 25);
            } else if (fill) fillHits.forEach(([p, b, v]) => hit(p, b, v));
            // 4 ölçünün sonunda küçük bir süs (tam geçiş değil): cümle sonunu duyurur.
            else if (section && !soft && bar % 4 === 3 && rand() < 0.55) pick(rand, [[[38, 3.75, 70]], [[36, 3.5, 90]], [[38, 3.5, 60], [38, 3.75, 76]], [[46, 3.5, 80]]]).forEach(([p, b, v]) => hit(p, b, v));
            // Trap: tek sayılı ölçülerde ölçü sonuna doğru hızlanan hi-hat yuvarlanması.
            if (style.rolls && !fill && bar % 2 === 1 && rand() < 0.7) {
                const from = pick(rand, [2.5, 3, 3.5]), stepB = pick(rand, [0.125, 1 / 6]);
                for (let b = from; b < 4 - 1e-6; b += stepB) hit(42, +b.toFixed(4), 54 + (b - from) * 20);
            }
            if (!soft && (bar % 8 === 0 || (energy === 3 && bar % 4 === 0))) hit(49, 0, 92);
        }
    }

    /** Bölüm düzenlemesi: nakarat ride ya da açık hi-hat ile genişler, kıta sıkı ve sade, köprü yarım tempo. */
    function arrangeDrums(p0, role) {
        const p = p0.map(([n, beats, v]) => [n, [...beats], v]);
        const hat = p.find(r => r[0] === 42);
        if (role === "high" && hat) {
            const r = rand();
            if (r < 0.35) hat[0] = 51;                                       // ride
            else if (r < 0.7) { hat[1] = hat[1].filter(b => b % 1 === 0); p.push([46, [0.5, 1.5, 2.5, 3.5], hat[2] - 4]); }   // açık hi-hat ara vuruşlarda
        } else if (role === "low" && hat && rand() < 0.5) {
            const snare = p.find(r => r[0] === 38);
            if (snare && rand() < 0.5) snare[0] = 37;                        // kıtada trampet yerine rim
            hat[2] -= 8;
        } else if (role === "contrast" && rand() < 0.6) {
            // Yarım tempo: trampet yalnız 3. vuruşta, kick seyrek; hi-hat yerinde.
            const snare = p.find(r => r[0] === 38 || r[0] === 39);
            const kick = p.find(r => r[0] === 36);
            if (snare) snare[1] = [2];
            if (kick) kick[1] = kick[1].filter(b => b < 2 || b === 2.5 || b === 3.5).filter(b => b !== 1);
            if (kick && !kick[1].length) kick[1] = [0];
        }
        return p;
    }

    /** Bir ölçülük kalıbın "cevap" ölçüsü: kick'lerden biri yer değiştirir ya da bir senkop eklenir. */
    function answerBar(p0) {
        const p = p0.map(([n, beats, v]) => [n, [...beats], v]);
        const kick = p.find(r => r[0] === 36);
        if (!kick || kick[1].length >= 4 && kick[1].every(b => Number.isInteger(b))) return p;   // dört vuruş düz kalır
        const free = [0.5, 1.5, 2.5, 2.75, 3.25, 3.5].filter(b => !kick[1].includes(b));
        const late = kick[1].filter(b => b >= 2);
        if (late.length && rand() < 0.5) kick[1][kick[1].indexOf(pick(rand, late))] = pick(rand, free.filter(b => b >= 2) .concat([3.5]));
        else kick[1].push(pick(rand, free));
        kick[1] = [...new Set(kick[1])].sort((a, b) => a - b);
        return p;
    }

    /** Davul kalıbının seed'e göre çeşidi: ek kick, trampet hayalet vuruşu, açık hi-hat ya da yoğun hi-hat; yoğunluk ayarı. */
    function varyDrums(base, soft, busy = 2) {
        const p = base.map(([n, beats, v]) => [n, [...beats], v]);
        if (soft) {
            if (groove < 0.5) p.forEach(row => { if (row[0] === 51 && row[1].length < 8) row[1] = [...new Set([...row[1], ...row[1].map(b => b + 0.5).filter(b => b < 4)])].sort((a, b) => a - b); });
            return p;
        }
        const row = n => p.find(r => r[0] === n);
        const kick = row(36), hat = row(42), snare = row(38) || row(37) || row(39);
        const add = (r, b) => { if (r && b !== undefined && !r[1].includes(b)) r[1].push(b); };
        const r2 = rand(), r3 = rand(), r4 = rand();
        if (busy === 1) {
            // Seyrek: hi-hat yalnız vuruşlarda, ek süs yok.
            if (hat) hat[1] = hat[1].filter(b => Number.isInteger(b));
            return p;
        }
        if (kick && kick[1].length < 4 && r2 < 0.6 + 0.25 * cv) add(kick, pick(rand, [1.5, 2.75, 3.5, 0.75].filter(b => !kick[1].includes(b))));
        if (snare && r3 < 0.5 + 0.3 * cv) p.push([snare[0], [pick(rand, [1.75, 2.75, 3.75])], Math.round(snare[2] * 0.45)]);   // hayalet vuruş
        if (hat) {
            if ((r4 < 0.3 || busy === 3) && hat[1].length === 8) hat[1].push(...[0.25, 1.25, 2.25, 3.25, 0.75, 1.75, 2.75, 3.75].filter(() => busy === 3 || rand() < 0.6));
            else if (r4 < 0.6) { hat[1] = hat[1].filter(b => b !== 3.5); p.push([46, [3.5], hat[2] + 6]); }   // açık hi-hat
        }
        if (busy === 3 && snare && rand() < 0.5) p.push([snare[0], [3.75], Math.round(snare[2] * 0.5)]);
        return p;
    }

    /** Ritmin seed'e göre çeşidi: olduğu gibi, son vuruşu öne çekme, uzun vuruşu bölme ya da araya vuruş ekleme. */
    function varyRhythm(base, forced) {
        const r = base.map(h => h.slice());
        const kind = forced ?? Math.floor(groove * 4);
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

    /** Seyreltme: yalnız tam vuruşlardaki darbeler kalır, her biri bir sonrakine kadar uzar. */
    function thin(r) {
        const keep = r.filter(([b]) => Number.isInteger(b) && b % 2 === 0);
        const list = keep.length ? keep : [r[0]];
        return list.map(([b], i) => [b, (list[i + 1]?.[0] ?? 4) - b]);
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
        // Yaratıcılık: yüksekte daha çok senkop, nefes, kromatik geçiş ve az nota tekrarı; düşükte sade ve tanıdık.
        const feel = {
            ...feel0, rest: (feel0.rest || 0) * (density === 1 ? 2 : density === 3 ? 0.4 : 1) * (1 + 0.5 * Math.max(0, cv)),
            push: Math.min(0.8, (feel0.push || 0) * (1 + 0.8 * cv) + Math.max(0, cv) * 0.1), repeat: (feel0.repeat || 0) * (1 - 0.7 * cv),
            ...(cv > 0.3 ? { chromatic: Math.max(feel0.chromatic || 0, (cv - 0.3) * 0.2) } : {})
        };
        // Yoğunluk: seyrekte az notalı, yoğunda çok notalı motif ritimleri seçilir.
        const rhythms = style.melody.concat(SYNC[SYNC_STYLE[opts.style]] ?? []);
        const byCount = [...rhythms].sort((a, b) => a.length - b.length);
        const half = Math.ceil(byCount.length / 2);
        // Kıta konuşur gibi (çok notalı, alçak), nakarat şarkı söyler gibi (az notalı, uzun, yüksek).
        const pool = density === 1 || (density === 2 && section === "high") ? byCount.slice(0, half)
            : density === 3 || (density === 2 && section === "low") ? byCount.slice(-half) : rhythms;
        const [lo0, hi0] = style.range;
        const shift = bass ? -24 : INSTRUMENTS[opts.instrument]?.shift ?? 0;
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
                if (rand() < 0.22 + 0.15 * cv) dir = -dir;                 // komşu nota / küçük kıvrım
                let size;
                if (lastLeap) { size = 1; dir = -Math.sign(lastLeap); lastLeap = 0; }   // sıçramadan sonra geri adım
                else {
                    const r = rand();
                    size = r < (feel.repeat || 0) ? 0 : r < 0.62 - 0.2 * cv ? 1 : r < 0.84 - 0.12 * cv ? 2 : r < 0.95 - 0.05 * cv ? 3 : 4;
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
            const want = rand() < 0.45 + 0.3 * cv ? 2 : 1;
            for (const k of order) if (done < want && ops[k]()) done++;
            return { rhythm, offs };
        };

        // Cümle planı: 8 ölçülük dönem (soru + cevap); kısa seçimlerde 4 ölçü. Son ölçü her zaman tam kapanış.
        // Cümle planı bölüme göre: nakarat kanca gibi tekrar eder, köprü başka bir motifle açılır, hazırlık tırmanır.
        const PLANS = {
            low: [["A", "B", "A2", "half", "A", "B", "D", "full"], ["A", "A2", "B", "half", "A", "A2", "D", "full"], ["A", "B", "A", "half", "A", "B", "A2", "full"]],
            high: [["A", "A", "B", "half", "A", "A", "D", "full"], ["A", "B", "A", "B", "A", "B", "D", "full"], ["A", "A2", "A", "half", "A", "A2", "D", "full"]],
            contrast: [["B", "D", "B", "half", "D", "B", "D", "full"], ["D", "B", "A2", "half", "D", "B", "A2", "full"]],
            build: [["A", "A2", "D", "half", "A", "A2", "D", "full"]]
        };
        const [plan8, plan4] = section && PLANS[section] ? (p => [p, [p[0], p[1], p[2], "full"]])(pick(rand, PLANS[section]))
            : [["A", "B", "A2", "half", "A", "B", "D", "full"], ["A", "B", "A2", "full"]];
        // Blues cümlesi AAB'dir; kanca tarzlarında aynı riff dönüp durur.
        if (opts.style === "blues") plan8.splice(0, 8, "A", "B", "A2", "half", "D", "B", "D", "full");
        else if (RIFF.has(opts.style) && (!section || section === "high")) { plan8.splice(0, 8, "A", "A", "A", "half", "A", "A", "A2", "full"); plan4.splice(0, 4, "A", "A", "A", "full"); }
        const roleOf = i => (i === bars - 1 ? (bars === 1 ? "solo" : "full") : bars >= 8 ? plan8[i % 8] : plan4[i % 4]);
        const rA = pickRhythm(pool, null, 0);
        const A = motif(rA, section === "build" ? "rise" : section === "contrast" ? pick(rand, ["fall", "rise"]) : "arch");
        const B = motif(pickRhythm(pool, rA), "fall");
        const D = motif(pickRhythm(pool), "rise");
        // Her 4 ölçülük cümle motifleri yeniden kullanır ama hiçbir zaman birebir değil: ilk cümle asıl hâli, tek
        // sıradaki cümleler çeşitlemesi, 3. cümleden itibaren çift sıradakiler yepyeni cevap ve doruk alır.
        const fresh = new Map();
        const motifFor = (role, phrase) => {
            // Cevap cümlesinde A tanınır kalsın diye yalnız ritmi değişir; sonraki cümlelerde ezgisi de değişebilir.
            if (role === "A" || role === "solo") return phrase === 0 ? A : vary(A, phrase > 1);
            if (role === "A2") return vary(A, false);   // yükselen tekrar: ezgi aynı, ritim biraz farklı
            const base = role === "B" ? B : D;
            if (phrase === 0 || (role === "D" && phrase === 1)) return base;
            // Yaratıcı: çeşitleme yerine yepyeni bir motif gelebilir; sade ayarda tersi (daha çok tekrar).
            if (phrase % 2 ? !(cv > 0 && crand() < 0.4 * cv) : cv < 0 && crand() < -0.6 * cv) return vary(base);
            const k = `${role}${phrase}`;
            if (!fresh.has(k)) fresh.set(k, motif(pickRhythm(pool), role === "B" ? "fall" : "rise"));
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
            const vibOk = X.bends;   // org ve akordeon vibratosuz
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
            else if (X.scoop && X.bends && e.strong && beats >= 0.5 && rand() < X.scoop) {
                fx.tune = -Math.round(30 + rand() * 30);                   // aşağıdan kayarak gir
                fx.tuneAt = [0, round3(clamp(0.12 / beats, 0.04, 0.15))];
            }
            if (X.swell && sustained && beats >= 1.5) fx.fadeIn = round3(X.swell * (0.8 + rand() * 0.4));
            if (e.end) fx.fadeOut = round3(sustained ? 0.3 + rand() * 0.15 : 0.2 + rand() * 0.1);   // cümle sonunda doğal sönüş
            return Object.keys(fx).length ? fx : null;
        };

        const events = [];   // { b (mutlak vuruş), len, deg, strong, role }
        // Bölgeler: kıta alçak, nakarat yüksek, köprü ortada ama farklı bir sesten başlar.
        let prev = mid - 1 + (section === "high" ? 2 : section === "low" ? -2 : section === "contrast" ? 1 : 0), startA = null;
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
        // Yeni senkop ve süslemeler cümle içindeki yere bağlıdır: tekrar eden motif aynı yerde aynı süslemeyle döner.
        const spot = (b, salt) => rng(((Number.isFinite(opts.seed) ? opts.seed : 0) ^ salt) + (b % 16) * 997)();
        // Yarım ölçüye de senkop: 3. vuruştaki nota sekizlik öne çekilir.
        for (let i = 1; i < events.length; i++) {
            const e = events[i], p = events[i - 1];
            if (e.b % 4 === 2 && p.b < e.b - 0.75 && spot(e.b, 0x51) < (feel.push || 0) * 0.5) { e.b -= 0.5; e.len += 0.5; }
        }
        // Süslü geçişler: uzunca bir notanın son yarım vuruşu, sonraki notaya iki onaltılıkla bağlanır (dönüş ya da
        // koşu). Kıtada ve yoğun ayarda daha çok; seyrekte ve sade yaratıcılıkta hiç.
        const runs = (RUNS_STYLE[opts.style] ?? RUNS[SYNC_STYLE[opts.style]] ?? 0)
            * (density === 1 ? 0 : density === 3 ? 1.5 : 1) * Math.max(0, 1 + cv) * (section === "high" ? 0.6 : 1);
        if (runs) {
            for (let i = 0; i < events.length - 1; i++) {
                const e = events[i], next = events[i + 1];
                const len = Math.min(e.len, next.b - e.b);
                // Geniş sıçrama (beşliden büyük) ortasındaki bir geçiş notasıyla köprülenir.
                if (len >= 0.5 && Math.abs(next.deg - e.deg) > 5) {
                    e.len = len - 0.25;
                    events.splice(i + 1, 0, { ...e, b: e.b + e.len, len: 0.25, deg: Math.round((e.deg + next.deg) / 2), strong: false, gain: e.gain - 4, end: false });
                    i++;
                    continue;
                }
                if (e.end || len < 1 || spot(e.b, 0x97) >= runs) continue;
                const dir = Math.sign(next.deg - e.deg) || (rand() < 0.5 ? 1 : -1);
                // Adım yakınsa hedefin çevresinden dönüş (üst/alt komşu), uzaksa hedefe doğru koşu.
                const degs = Math.abs(next.deg - e.deg) < 3 ? [e.deg + dir, e.deg - dir] : [next.deg - 2 * dir, next.deg - dir];
                e.len = len - 0.5;
                const from = e.b + e.len;
                events.splice(i + 1, 0, ...degs.map((d, k) => ({ ...e, b: from + k * 0.25, len: 0.25, deg: clamp(d, degLo, degHi), strong: false, gain: e.gain - 4, end: false })));
                i += 2;
            }
        }
        // Tek ses: her nota bir sonrakinin başında biter.
        for (let i = 0; i < events.length - 1; i++) events[i].len = Math.min(events[i].len, events[i + 1].b - events[i].b);

        // Beş sesli tarzlar: zayıf notalar dizinin yarım ton yapan iki derecesine uğramaz.
        if (PENTATONIC.has(opts.style)) {
            const avoid = isMinorMode(mode) ? [1, 5] : [3, 6];
            events.forEach((e, i) => {
                if (e.strong || !avoid.includes(mod7(e.deg))) return;
                const step = e.deg >= (events[i - 1]?.deg ?? e.deg) ? 1 : -1;
                e.deg += avoid.includes(mod7(e.deg + step)) ? -step : step;
            });
        }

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
        const human = (feel.human ?? 8) / 1000 * hf;
        const legato = feel.legato ?? 0.92;
        const line = events.map((e, i) => {
            const s0 = time(e.b);
            const s = Math.max(start, s0 + (rand() - 0.5) * 2 * human);
            const end = s0 + (start + swing(e.b + e.len) * beat - s0) * legato + (rand() - 0.5) * human;
            // Dinamik: tepe notalar biraz daha güçlü, güçlü vuruşlar vurgulu, cümle içinde doruğa doğru kabarır.
            const v = clamp(Math.round(style.vel + (pitches[i] - centerPitch) * 0.7 + (e.strong ? 6 : -2) + e.gain + (rand() - 0.5) * 10 * hf), 30, 120);
            return [pitches[i], s, end, v];
        });
        for (let i = 0; i < line.length - 1; i++) line[i][2] = Math.min(line[i][2], line[i + 1][1] - 0.004);
        const pans = [];
        const fxs = opts.expression ? events.map((e, i) => (chromatic.has(i) ? null : expression(e))) : [];
        line.forEach((n, i) => {
            if (!(n[2] > n[1] && n[0] >= 0 && n[0] <= 127)) return;
            const note = [n[0], +n[1].toFixed(4), +n[2].toFixed(4), n[3]];
            // Stereo ezgi: lead çok yavaş (8 ölçüde bir tur) ortadan sağa, sola gezinir; tiz notalar biraz sağa, pes notalar sola yatar.
            const pn = stereo ? Math.round(clamp(0.32 * Math.sin((n[1] - start) / beat / 32 * 2 * Math.PI) + clamp((n[0] - centerPitch) / 40, -0.2, 0.2), -0.7, 0.7) * 20) / 20 : 0;
            pans[i] = pn;
            if (fxs[i] || pn) note.push({ ...(fxs[i] || {}), ...(pn ? { pan: pn } : {}) });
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
                // Stereo armoni: üçlü ses lead'in karşı yanına, alt akor sesi aynı yana hafifçe yerleşir (geniş ama dengeli).
                const lead = pans[i] || 0.1;
                const withFx = (n, pan) => { const fx = { ...(f || {}), ...(stereo && pan ? { pan: Math.round(clamp(pan, -0.8, 0.8) * 20) / 20 } : {}) }; return Object.keys(fx).length ? [...n, fx] : n; };
                out.push(withFx([third, +s.toFixed(4), +en.toFixed(4), clamp(v - 14, 1, 127)], -lead * 1.3));
                if (e.strong) {
                    const tones = chordTones(scale, root, e.c, false).map(x => ((x % 12) + 12) % 12);
                    let low = third - 3;
                    while (low > third - 15 && !tones.includes(((low % 12) + 12) % 12)) low--;
                    if (low > third - 15) out.push(withFx([low, +s.toFixed(4), +en.toFixed(4), clamp(v - 20, 1, 127)], lead * 0.6));
                }
            });
        }
    }
}
