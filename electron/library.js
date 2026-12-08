// Proje kitaplığı: her şarkı <kitaplık>/<uuid>/ klasöründe, project.json + kaynak ses dosyası.
// Stem'ler (M1) ve MIDI çıktıları (M3) aynı klasöre eklenecek.
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const AUDIO_EXTENSIONS = [".mp3", ".wav", ".flac", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".webm"];
const SCHEMA_VERSION = 1;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_NAME = 200;

let root = null;
let trash = null;
const queues = new Map();

async function init(dir, options = {}) {
    root = path.resolve(dir);
    trash = options.trash || require("electron").shell.trashItem;
    await fs.mkdir(root, { recursive: true });
}

const isValidId = id => typeof id === "string" && ID_RE.test(id);

function assertId(id) {
    if (!isValidId(id)) throw new Error("Invalid project id");
    return id;
}

const projectDir = id => path.join(root, assertId(id));

/** Aynı projeye yapılan yazmaları sıraya koyar, böylece eşzamanlı güncellemeler birbirini ezmez. */
async function serialize(id, fn) {
    assertId(id);
    const prev = queues.get(id) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    queues.set(id, next);
    next.finally(() => { if (queues.get(id) === next) queues.delete(id); }).catch(() => {});
    return next;
}

async function readProject(id) {
    const raw = await fs.readFile(path.join(projectDir(id), "project.json"), "utf8");
    return JSON.parse(raw);
}

async function writeProject(project) {
    const dir = projectDir(project.id);
    const tmp = path.join(dir, "project.json.tmp");
    await fs.writeFile(tmp, JSON.stringify(project, null, 2), "utf8");
    await fs.rename(tmp, path.join(dir, "project.json"));
}

async function list() {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const projects = await Promise.all(entries
        .filter(e => e.isDirectory() && isValidId(e.name))
        .map(e => readProject(e.name).catch(() => null)));
    return projects.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const get = async id => readProject(assertId(id));

function cleanName(name) {
    const s = String(name ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, MAX_NAME);
    if (!s) throw new Error("Name is empty");
    return s;
}

async function importOne(src) {
    const ext = path.extname(src).toLowerCase();
    if (!AUDIO_EXTENSIONS.includes(ext)) return { error: "unsupported" };
    let stat;
    try { stat = await fs.stat(src); } catch { return { error: "unreadable" }; }
    if (!stat.isFile()) return { error: "unreadable" };
    if (stat.size === 0) return { error: "empty" };

    const id = crypto.randomUUID();
    const dir = projectDir(id);
    const sourceFile = "source" + ext;
    await fs.mkdir(dir);
    try {
        await fs.copyFile(src, path.join(dir, sourceFile));
        const now = new Date().toISOString();
        const project = {
            schema: SCHEMA_VERSION, id,
            name: cleanName(path.basename(src, path.extname(src))),
            source: { file: sourceFile, originalName: path.basename(src), size: stat.size, format: ext.slice(1) },
            durationSec: null, sampleRate: null, channels: null,
            stems: null, midi: null,
            createdAt: now, updatedAt: now
        };
        await writeProject(project);
        return { project };
    } catch (err) {
        await fs.rm(dir, { recursive: true, force: true });
        return { error: err.code === "ENOSPC" ? "disk-full" : "copy-failed" };
    }
}

async function importFiles(paths) {
    if (!Array.isArray(paths)) throw new Error("paths must be an array");
    const added = [], rejected = [];
    for (const p of paths.slice(0, 200)) {
        if (typeof p !== "string" || !path.isAbsolute(p)) continue;
        const res = await importOne(p);
        if (res.project) added.push(res.project);
        else rejected.push({ name: path.basename(p), reason: res.error });
    }
    return { added, rejected };
}

const rename = (id, name) => serialize(id, async () => {
    const project = await readProject(id);
    project.name = cleanName(name);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return project;
});

/** Arayüzün ses dosyasını çözünce öğrendiği bilgiler. Yalnızca bilinen alanlar, makul aralıkta kabul edilir. */
const updateMeta = (id, meta) => serialize(id, async () => {
    const project = await readProject(id);
    const num = (v, min, max) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined);
    const durationSec = num(meta?.durationSec, 0, 24 * 3600);
    const sampleRate = num(meta?.sampleRate, 8000, 384000);
    const channels = num(meta?.channels, 1, 32);
    if (durationSec !== undefined) project.durationSec = durationSec;
    if (sampleRate !== undefined) project.sampleRate = sampleRate;
    if (channels !== undefined) project.channels = channels;
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return project;
});

const STEMS_DIR = "stems";
const isTempStems = name => /^stems\.[0-9a-f-]{36}\.tmp$/.test(name);

/** Ayırma bitince geçici klasörü `stems/` yapar; varsa eski stem'lerin yerini alır. */
const setStems = (id, tmpName, result) => serialize(id, async () => {
    if (!isTempStems(tmpName)) throw new Error("Invalid stems folder");
    const dir = projectDir(id);
    const project = await readProject(id);
    await fs.rm(path.join(dir, STEMS_DIR), { recursive: true, force: true });
    await fs.rename(path.join(dir, tmpName), path.join(dir, STEMS_DIR));
    project.stems = { ...result, dir: STEMS_DIR, createdAt: new Date().toISOString() };
    project.mix = null;   // eski mikser ayarları yeni stem düzenine uymayabilir
    project.updatedAt = project.stems.createdAt;
    await writeProject(project);
    return project;
});

/** Mikser ayarları: stem başına { gain (dB), pan, mute, solo }. Yalnızca var olan stem'ler kabul edilir. */
const updateMix = (id, mix) => serialize(id, async () => {
    const project = await readProject(id);
    if (!project.stems) throw new Error("Project has no stems");
    const clean = {};
    for (const key of project.stems.order) {
        const m = mix?.[key];
        if (!m) continue;
        const gain = Number.isFinite(m.gain) ? Math.min(12, Math.max(-60, m.gain)) : 0;
        const pan = Number.isFinite(m.pan) ? Math.min(1, Math.max(-1, m.pan)) : 0;
        clean[key] = { gain, pan, mute: m.mute === true, solo: m.solo === true };
    }
    project.mix = clean;
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return project;
});

const MIDI_FILE = "midi.json";

/** Notalar ayrı dosyada; project.json'da yalnızca özet tutulur (kitaplık listesi hafif kalsın). */
function midiSummary(data) {
    return {
        file: MIDI_FILE, createdAt: data.createdAt, bpm: data.bpm, detectedBpm: data.detectedBpm,
        tracks: data.tracks.map(t => ({ key: t.key, count: t.notes.length }))
    };
}

const setMidi = (id, data) => serialize(id, async () => {
    const dir = projectDir(id);
    const project = await readProject(id);
    const tmp = path.join(dir, `${MIDI_FILE}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(data), "utf8");
    await fs.rename(tmp, path.join(dir, MIDI_FILE));
    project.midi = midiSummary(data);
    project.updatedAt = data.createdAt;
    await writeProject(project);
    return project;
});

async function readMidi(id) {
    const project = await readProject(assertId(id));
    if (!project.midi) throw Object.assign(new Error("Project has no MIDI"), { code: "NO_MIDI" });
    return JSON.parse(await fs.readFile(path.join(projectDir(id), MIDI_FILE), "utf8"));
}

/** Kullanıcının düzelttiği tempo (40–240 BPM). */
const updateMidi = (id, patch) => serialize(id, async () => {
    const data = await readMidi(id);
    const bpm = Number(patch?.bpm);
    if (Number.isFinite(bpm)) data.bpm = Math.min(240, Math.max(40, Math.round(bpm * 100) / 100));
    const dir = projectDir(id);
    const tmp = path.join(dir, `${MIDI_FILE}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(data), "utf8");
    await fs.rename(tmp, path.join(dir, MIDI_FILE));
    const project = await readProject(id);
    project.midi = midiSummary(data);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return project;
});

/** Yarım kalmış ayırmaların geçici klasörlerini temizler (uygulama ayırma sırasında kapanmışsa). */
async function cleanupTemp() {
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const e of entries) {
        if (!e.isDirectory() || !isValidId(e.name)) continue;
        const inner = await fs.readdir(path.join(root, e.name)).catch(() => []);
        for (const name of inner.filter(isTempStems)) {
            await fs.rm(path.join(root, e.name, name), { recursive: true, force: true });
        }
    }
}

/** Klasörü Geri Dönüşüm Kutusu'na taşır; kalıcı silme yapmaz. */
const remove = id => serialize(id, async () => {
    await trash(projectDir(id));
    return true;
});

module.exports = {
    AUDIO_EXTENSIONS, init, isValidId, assertId, projectDir, list, get, importFiles, rename, updateMeta, remove,
    setStems, updateMix, setMidi, readMidi, updateMidi, cleanupTemp, serialize
};
