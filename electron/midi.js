// Ses → MIDI işleri, kayıtlı notalar ve .mid dışa aktarma.
// Dönüştürme ayrı bir utilityProcess'te çalışır; aynı anda tek iş.
const { utilityProcess, dialog, shell } = require("electron");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const library = require("./library");
const { writeMidi, cropSong } = require("./engine/midiFile");
const { parseMidi } = require("./engine/midiRead");
const { safeName } = require("./fsNames");

const SR = 22050;
const MAX_SAMPLES = 20 * 60 * SR;
const SOURCE_KEYS = ["mix", "vocals", "drums", "bass", "other", "accompaniment", "instruments", "remaining"];
// General MIDI program (0 tabanlı): vokal → Voice Oohs, bas → Fingered Bass, diğerleri → piyano.
const PROGRAMS = { vocals: 53, bass: 33 };
// Önizlemede seçilen enstrüman → General MIDI programı (dışa aktarmada).
// Davul kitleri: GS kit program numaraları (davul kanalında program değişikliği kiti seçer).
const DRUM_KIT_PROGRAMS = { standard: 0, rock: 16, electronic: 24, analog: 25, jazz: 32, trap: 25, house: 24, lofi: 8, brush: 40, orchestra: 48,
    darbuka: 0, riq: 0, davul: 0, bendir: 0 };   // GS'de karşılığı yok: standart kit
// src/js/midiPreview.js INSTRUMENTS[k].gm ile aynı tutulur.
const INSTRUMENT_PROGRAMS = {
    piano: 0, brightpiano: 1, epiano: 4, fmpiano: 5, clav: 7, harpsichord: 6, organ: 16, rockorgan: 18, churchorgan: 19, accordion: 21,
    bell: 14, celesta: 8, musicbox: 10, vibes: 11, marimba: 12, kalimba: 108, steeldrum: 114,
    guitar: 25, nylon: 24, electric: 27, muted: 28, overdrive: 29, distortion: 30, harp: 46, banjo: 105,
    strings: 48, pizzicato: 45, violin: 40, cello: 42, choir: 52, brass: 61, trumpet: 56, trombone: 57, horn: 60, synthbrass: 62,
    sax: 65, flute: 73, clarinet: 71, oboe: 68, panflute: 75, lead: 80, sawlead: 81, pluck: 84, supersaw: 81, chiplead: 80,
    pad: 89, airpad: 91, sweeppad: 95, bass: 33, pickbass: 34, slapbass: 36, upright: 32, fretless: 35, synthbass: 38, subbass: 39,
    sitar: 104, baglama: 106, kanun: 107, oud: 24, ney: 77,
    honkytonk: 3, bandoneon: 23, xylophone: 13, glockenspiel: 9, tubularbell: 14, jazzguitar: 26, ukulele: 24, mandolin: 25, viola: 41,
    contrabass: 43, tremolo: 44, synthstrings: 50, slowstrings: 49, synthvoice: 54, tuba: 58, mutedtrumpet: 59, brassstab: 61, tenorsax: 66,
    barisax: 67, bassoon: 70, englishhorn: 69, piccolo: 72, recorder: 74, whistle: 78, ocarina: 79, harmonica: 22, calliope: 82, fifthslead: 86,
    acidlead: 87, voicelead: 85, softlead: 80, newagepad: 88, polysynthpad: 90, bowedpad: 92, halopad: 94, crystalpad: 98, atmosphere: 99,
    acidbass: 38, reesebass: 39, wobblebass: 39, santur: 15, kemence: 110, zurna: 111, cumbus: 105, tulum: 109, shamisen: 106, koto: 107, duduk: 68
};
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_TRACKS = 15;   // dışa aktarmada davul dışında 15 MIDI kanalı var
const MONO_KEYS =new Set(["vocals", "bass"]);
// Kaynağa göre perde aralığı (Hz): ilgisiz bölgedeki sızıntı nota üretmesin.
const RANGES = { vocals: [75, 1100], bass: [30, 600] };
// Ayrılmış stem'deki sızıntıyı ayıklayan enerji kapısı ve kaynak başına eşik sıkılaştırması.
// Vokalde güven alt sınırı 0,3: armonili/efektli vokalde (MFÖ) model notaları 0,3–0,4 güvenle görüyor;
// 0,4 söylenen bölümlerin üçte birini notasız bırakıyordu (perde doğruluğu 0,3'te aynı).
const GATES = { vocals: { db: -22, minAmp: 0.3 }, bass: { db: -30, minAmp: 0.28 } };
// Diğer stem'ler için yalnızca sessiz bölüm kapısı: duyulmayan sızıntı nota üretmesin, kısık çalınan parça kalsın.
const QUIET_GATE = { db: -45, minAmp: 0 };
// Mutlak alt sınır (dBFS, nota ortalaması): gerçek notalar ≈ -40…-15 dBFS; davulsuz/bassız şarkıda
// boş kalan stem'in ayırma artığı ≈ -80 dBFS ve stem kendi tepesine göre ölçeklenince nota üretiyordu.
const ABS_GATE_DB = -55;
// Vuruş cinsinden: kapalı, 1/8, 1/16, 1/32, 1/4, 1/2, 1/1. Dizin arayüzde saklanır; yenileri sona ekleyin.
const QUANTIZE = [0, 1 / 2, 1 / 4, 1 / 8, 1, 2, 4];

let current = null;
const written = new Set();

const fail = (code, message = code) => Object.assign(new Error(message), { code });
const active = () => (current ? { jobId: current.id, projectId: current.projectId } : null);

/** Arayüzün seçtiği ayarlardan kaynak başına Basic Pitch seçenekleri (doğrulanmış). */
function sourceOptions(key, settings) {
    // Davul: perde modeli yerine vuruş algılama (kick, snare, hi-hat, zil → General MIDI davul notaları).
    if (key === "drums") return { drums: true, sensitivity: Math.min(100, Math.max(0, Number(settings?.sensitivity ?? 50))) };
    const s = Math.min(100, Math.max(0, Number(settings?.sensitivity ?? 50))) / 100;
    const minNoteMs = Math.min(500, Math.max(30, Number(settings?.minNoteMs ?? 80)));
    const [minFreq, maxFreq] = RANGES[key] || [null, null];
    return {
        onsetThresh: 0.7 - 0.4 * s,       // %50 → 0,5 (başvuru varsayılanı)
        frameThresh: 0.4 - 0.2 * s,       // %50 → 0,3
        minNoteMs: key === "vocals" ? Math.max(minNoteMs, 60) : minNoteMs, minFreq, maxFreq,
        // Tam şarkıda kapı yok: orada her ses kasıtlı.
        gate: key === "mix" ? null : { ...(GATES[key] || QUIET_GATE), absDb: ABS_GATE_DB },
        mono: settings?.mono !== false && MONO_KEYS.has(key),
        cleanHarmonics: settings?.cleanHarmonics !== false,
        velocityFromLevel: settings?.velocityFromLevel !== false
    };
}

const validSamples = a => a instanceof Float32Array && a.length > SR && a.length <= MAX_SAMPLES;

/**
 * payload: { sources: [{ key, samples }], tempoSamples, settings }
 * send(channel, payload): arayüze olay gönderir.
 */
async function start(projectId, payload, send) {
    library.assertId(projectId);
    if (current) throw fail("MIDI_BUSY");
    const project = await library.get(projectId);
    const sources = Array.isArray(payload?.sources) ? payload.sources : [];
    if (!sources.length || sources.length > 6) throw fail("NO_AUDIO");
    const seen = new Set();
    for (const src of sources) {
        const ok = SOURCE_KEYS.includes(src?.key) && !seen.has(src.key)
            && (src.key === "mix" || project.stems?.order.includes(src.key));
        if (!ok) throw fail("NO_AUDIO", "Invalid source");
        if (!validSamples(src.samples)) throw fail("NO_AUDIO");
        seen.add(src.key);
    }
    const tempoSamples = validSamples(payload.tempoSamples) ? payload.tempoSamples : null;
    const settings = payload.settings || {};

    const id = crypto.randomUUID();
    const child = utilityProcess.fork(path.join(__dirname, "engine", "midiProcess.js"), [], {
        serviceName: "Relody audio to MIDI", stdio: "pipe"
    });
    const job = current = { id, projectId, child, cancelled: false, finished: false };
    const emit = (type, data) => send("midi:event", { type, jobId: id, projectId, ...data });
    child.stdout?.on("data", d => process.stdout.write(`[midi] ${d}`));
    child.stderr?.on("data", d => process.stderr.write(`[midi] ${d}`));

    const finish = (type, data) => {
        if (job.finished) return;
        job.finished = true;
        if (current === job) current = null;
        emit(type, data);
        child.kill();
    };
    child.on("message", async msg => {
        if (msg.type === "progress") emit("progress", msg);
        else if (msg.type === "error") finish(job.cancelled ? "cancelled" : "error", { code: msg.code, message: msg.message });
        else if (msg.type === "done") {
            try {
                const r = msg.result;
                const data = {
                    version: 1,
                    createdAt: new Date().toISOString(),
                    bpm: r.tempo?.bpm ?? null,
                    detectedBpm: r.tempo?.bpm ?? null,
                    firstBeat: r.tempo?.firstBeat ?? 0,
                    region: library.cleanRegion(payload.region),   // not zamanları bu bölgenin başına göre
                    settings: {
                        sensitivity: Number(settings.sensitivity ?? 50), minNoteMs: Number(settings.minNoteMs ?? 80),
                        mono: settings.mono !== false, cleanHarmonics: settings.cleanHarmonics !== false,
                        velocityFromLevel: settings.velocityFromLevel !== false
                    },
                    seconds: r.seconds,
                    tracks: r.tracks.map(t => ({ key: t.key, program: PROGRAMS[t.key] ?? 0, ...(t.key === "drums" ? { drum: true } : {}), notes: t.notes }))
                };
                finish("done", { project: await library.setMidi(projectId, data) });
            } catch (err) {
                finish("error", { code: "SAVE_FAILED", message: err.message });
            }
        }
    });
    child.on("exit", code => {
        if (!job.finished) finish(job.cancelled ? "cancelled" : "error", { code: "CRASHED", message: `Engine exited (${code})` });
    });

    child.postMessage({
        type: "start",
        job: { sources: sources.map(s => ({ key: s.key, samples: s.samples, options: sourceOptions(s.key, settings) })), tempoSamples }
    });
    emit("started", {});
    return { jobId: id };
}

function cancel(jobId) {
    if (!current || current.id !== jobId) return false;
    const job = current;
    job.cancelled = true;
    job.child.postMessage({ type: "cancel" });
    setTimeout(() => { if (!job.finished) job.child.kill(); }, 1500);
    return true;
}

function shutdown() {
    current?.child.kill();
}

/** Arayüzden gelen bölüm işaretleri: en çok 256, zamanı sonlu ve negatif olmayan, adı boş olmayan kısa metin. */
function validMarkers(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 256)
        .filter(m => Number.isFinite(m?.time) && m.time >= 0 && typeof m.name === "string" && m.name.trim())
        .map(m => ({ time: m.time, name: m.name.trim().slice(0, 60) }));
}

/**
 * .mid dosyası yazar. options: { keys (izler), quantize (QUANTIZE dizini), labels { key: ad },
 *                                 volumes { key: 0..1.5 } (iz ses düzeyi),
 *                                 range? { start, end } saniye: yalnızca döngü bölümü,
 *                                 markers? [{ time sn, name }]: bölüm işaretleri }
 * Kullanıcı kaydetme penceresini kapatırsa null döner.
 */
async function exportFile(win, projectId, options) {
    const project = await library.get(projectId);
    const data = await library.readMidi(projectId);
    const keys = Array.isArray(options?.keys) ? options.keys : [];
    const tracks = data.tracks.filter(t => keys.includes(t.key));
    if (!tracks.length) throw fail("NO_TRACKS");
    const quantize = QUANTIZE[options?.quantize] ?? 0;
    const label = key => String(options?.labels?.[key] ?? key).slice(0, 60);
    let song = { name: project.name, bpm: data.bpm || 120, firstBeat: data.firstBeat, quantize, tracks, markers: validMarkers(options?.markers) };
    const arr = project.arrangement;   // MIDI Stüdyo çalışması: ton anahtar işareti olarak yazılır
    if (Number.isInteger(arr?.key) && arr.key >= 0 && arr.key < 12) song.key = { key: arr.key, mode: arr.mode === "minor" ? "minor" : "major" };
    const { start, end } = options?.range || {};
    if (start >= 0 && end > start) {
        song = cropSong(song, { start, end });
        if (!song.tracks.length) throw fail("LOOP_EMPTY");
    }

    let file;
    const testDir = process.env.RELODY_CAPTURE && process.env.RELODY_EXPORT_DIR;   // yalnızca otomatik testte
    if (testDir) file = path.join(testDir, `${safeName(project.name)}.mid`);
    else {
        const res = await dialog.showSaveDialog(win, {
            defaultPath: path.join(await library.exportsDir(projectId), `${safeName(project.name)}.mid`),
            filters: [{ name: "MIDI", extensions: ["mid"] }]
        });
        if (res.canceled || !res.filePath) return null;
        file = res.filePath;
        if (!/\.midi?$/i.test(file)) file += ".mid";
    }
    const bytes = writeMidi({
        ...song,
        tracks: song.tracks.map(t => {
            const out = { name: label(t.key), volume: Number(options?.volumes?.[t.key] ?? 1), notes: t.notes };
            return t.drum || t.key === "drums"
                ? { ...out, program: DRUM_KIT_PROGRAMS[t.instrument] ?? t.program ?? 0, drum: true }
                : { ...out, program: INSTRUMENT_PROGRAMS[t.instrument] ?? t.program, drum: false };
        })
    });
    await fs.writeFile(file, bytes);
    written.add(file);
    return { file, tracks: song.tracks.length, notes: song.tracks.reduce((s, t) => s + t.notes.length, 0) };
}

/**
 * .mid dosyasını projenin notaları olarak yükler (varsa mevcut notaların yerini alır).
 * Kullanıcı açma penceresini kapatırsa null döner.
 */
async function importFile(win, projectId) {
    library.assertId(projectId);
    if (current?.projectId === projectId) throw fail("MIDI_BUSY");
    const res = await dialog.showOpenDialog(win, {
        properties: ["openFile"], filters: [{ name: "MIDI", extensions: ["mid", "midi"] }]
    });
    const file = res.filePaths?.[0];
    if (res.canceled || !file) return null;
    if ((await fs.stat(file)).size > MAX_IMPORT_BYTES) throw fail("MIDI_TOO_BIG");
    const { data, skipped } = importData(await fs.readFile(file), path.basename(file));
    return { project: await library.setMidi(projectId, data), skipped };
}

/** .mid içeriği → proje nota verisi (notes.json biçimi). */
function importData(bytes, fileName) {
    const song = parseMidi(bytes);
    if (!song.tracks.length) throw fail("MIDI_NO_NOTES");
    return {
        skipped: Math.max(0, song.tracks.length - MAX_IMPORT_TRACKS),
        data: {
            version: 1,
            createdAt: new Date().toISOString(),
            imported: String(fileName).slice(0, 120),
            bpm: song.bpm,
            detectedBpm: song.bpm,
            firstBeat: 0,
            region: null,
            seconds: 0,
            tracks: song.tracks.slice(0, MAX_IMPORT_TRACKS).map((t, i) => ({
                key: `t${i + 1}`, name: t.name, program: t.program, ...(t.drum ? { drum: true } : {}), notes: t.notes
            }))
        }
    };
}

function reveal(file) {
    if (written.has(file)) shell.showItemInFolder(file);
}

module.exports = { start, cancel, active, shutdown, exportFile, importFile, importData, reveal, sourceOptions, QUANTIZE };
