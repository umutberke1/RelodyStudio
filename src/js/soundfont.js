// "Gerçekçi ses": enstrümanların gerçek kayıtları (soundfont). Dosyalar ana süreçte indirilir ve doğrulanır;
// burada yalnız çalınacak notalar çözülür. Hazır olmayan nota önizleme senteziyle çalınır.
const PREF = "midi.realistic";
const SEMITONE = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };

export const isRealistic = () => globalThis.localStorage?.getItem(PREF) === "1";
export const setRealistic = on => globalThis.localStorage?.setItem(PREF, on ? "1" : "0");

let failed = err => console.warn("Soundfont:", err);
export const onSampleError = fn => { failed = fn; };
export const reportSampleError = err => failed(err);

const banks = new Map();   // program → Promise<{ data: Map(perde → base64), buffers: Map(perde → Promise|{ buffer, loop }) }>
const ready = new Map();   // "program:perde" → { buffer, loop }
let decoder = null;

/** MIDI.js soundfont metnini perde → base64 eşlemesine çevirir. */
export function parseSoundfont(text) {
    const notes = new Map();
    for (const [, name, octave, data] of text.matchAll(/"([A-G]b?)(\d)"\s*:\s*"data:audio\/mp3;base64,([^"]+)"/g)) {
        notes.set((Number(octave) + 1) * 12 + SEMITONE[name], data);
    }
    return notes;
}

/** İstenen perdeye en yakın kayıtlı perde (kayıt aralığı dışındakiler hız değiştirerek çalınır). */
const nearest = (notes, pitch) => [...notes.keys()].reduce((a, b) => (Math.abs(b - pitch) < Math.abs(a - pitch) ? b : a));

/** Sürdürülen sesler için döngü bölgesi: sonu başına çapraz geçişle bağlanır, ek yeri tıklamasın. */
function makeLoop(buffer) {
    const rate = buffer.sampleRate;
    const start = Math.floor(buffer.length * 0.3), end = Math.floor(buffer.length * 0.65);
    const fade = Math.min(Math.floor(rate * 0.15), start, end - start);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const d = buffer.getChannelData(ch);
        for (let i = 0; i < fade; i++) {
            const w = i / fade;
            d[end - fade + i] = d[end - fade + i] * (1 - w) + d[start - fade + i] * w;
        }
    }
    return { start: start / rate, end: end / rate };
}

function bank(program) {
    if (!banks.has(program)) {
        const promise = window.studio.soundfont.get(program).then(res => {
            const data = res.data ? parseSoundfont(res.data) : new Map();
            if (!data.size) throw new Error(res.message || "empty soundfont");
            return { data, decoding: new Map() };
        });
        promise.catch(() => banks.delete(program));   // sonraki çalmada yeniden denenir
        banks.set(program, promise);
    }
    return banks.get(program);
}

/**
 * Kayıtlar kısık ve birbirinden farklı düzeyde (tepe ≈ 0,05–0,15): her nota, en gür 100 ms'si
 * aynı RMS'ye gelecek kadar yükseltilir. Sessiz bir kayıt gürültüye dönmesin diye kazanç sınırlı.
 */
export function levelGain(buffer) {
    const d = buffer.getChannelData(0), w = Math.floor(buffer.sampleRate / 10);
    let loudest = 0;
    for (let s = 0; s + w <= d.length; s += w) {
        let sum = 0;
        for (let i = s; i < s + w; i++) sum += d[i] * d[i];
        loudest = Math.max(loudest, Math.sqrt(sum / w));
    }
    return loudest ? Math.min(12, 0.2 / loudest) : 1;
}

/** Bu notaların hepsi çözülmüş mü? */
export const hasSamples = items => items.every(({ program, pitches }) => pitches.every(p => ready.has(`${program}:${p}`)));

/** items: [{ program, pitches, sustain }]. Gerekli dosyaları getirir ve notaları çözer. */
export async function loadSamples(items) {
    await Promise.all(items.map(async ({ program, pitches, sustain }) => {
        const b = await bank(program);
        await Promise.all([...new Set(pitches)].filter(p => !ready.has(`${program}:${p}`)).map(async pitch => {
            const root = nearest(b.data, pitch);
            if (!b.decoding.has(root)) {
                decoder ||= new OfflineAudioContext(2, 1, 44100);
                const bytes = Uint8Array.from(atob(b.data.get(root)), c => c.charCodeAt(0));
                b.decoding.set(root, decoder.decodeAudioData(bytes.buffer)
                    .then(buffer => ({ buffer, gain: levelGain(buffer), loop: sustain ? makeLoop(buffer) : null })));
            }
            ready.set(`${program}:${pitch}`, { ...(await b.decoding.get(root)), rate: 2 ** ((pitch - root) / 12) });
        }));
    }));
}

export const sample = (program, pitch) => ready.get(`${program}:${pitch}`) || null;
