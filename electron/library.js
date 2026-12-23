// Proje kitaplığı. Diskteki düzen (varsayılan kök: Belgeler\Relody Studio):
//
//   Projects\<Şarkı adı>\Project.relody     proje bilgisi (JSON)
//                       \Source\<dosya>     yalnızca "kopyala" modunda; "bağla" modunda orijinal yerinde kalır
//                       \Stems\Vocals.flac  ayrılan stem'ler (24 bit FLAC)
//                       \MIDI\notes.json    çıkarılan notalar
//                       \.notes-backup.json notaların yedeği (MIDI klasörü silinirse geri yüklemek için)
//                       \Exports\           dışa aktarma pencerelerinin varsayılan klasörü
//
// Klasör adları okunabilir; uygulama projeleri Project.relody içindeki kimlikle tanır, klasör adı
// yalnızca görünüştür (yeniden adlandırma başarısız olsa da proje çalışır).
const fs = require("fs/promises");
const fsSync = require("fs");
const path = require("path");
const crypto = require("crypto");
const { safeName, stemFileName } = require("./fsNames");

const AUDIO_EXTENSIONS = [".mp3", ".wav", ".flac", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".webm"];
const SCHEMA_VERSION = 2;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_NAME = 200;
const PROJECTS = "Projects";
const PROJECT_FILE = "Project.relody";
const SOURCE_DIR = "Source";
const STEMS_DIR = "Stems";
const MIDI_DIR = "MIDI";
const MIDI_FILE = "notes.json";
const MIDI_BACKUP = ".notes-backup.json";
const EXPORTS_DIR = "Exports";
const MAX_IMPORT = 500;

let root = null;
let trash = null;
let importMode = () => "link";
let isBusy = () => false;
const index = new Map();     // proje id → klasör adı (Projects altında)
const queues = new Map();

// MIDI Stüdyo çalışmaları Projects'in yanındaki kendi klasöründe durur; index değerleri Projects'e göre yoldur.
const STUDIO_DIR = path.join("..", "MIDI Studio");
const OLD_STUDIO_DIR = "MIDI Studio";   // kısa süre Projects'in içindeydi

async function init(dir, options = {}) {
    root = path.resolve(dir);
    trash = options.trash || require("electron").shell.trashItem;
    if (options.importMode) importMode = options.importMode;
    if (options.isBusy) isBusy = options.isBusy;
    await fs.mkdir(path.join(root, PROJECTS), { recursive: true });
    await scan();
    await moveCompositions();
}

/** Projects altında (ya da eski Projects\MIDI Studio'da) duran stüdyo çalışmalarını yeni klasörlerine taşır. */
async function moveCompositions() {
    for (const [id, folder] of [...index]) {
        if (path.dirname(folder) === STUDIO_DIR) continue;
        try {
            const project = JSON.parse(await fs.readFile(path.join(projectsRoot(), folder, PROJECT_FILE), "utf8"));
            if (project.kind !== "composition") continue;
            await fs.mkdir(path.join(projectsRoot(), STUDIO_DIR), { recursive: true });
            const next = path.join(STUDIO_DIR, uniqueFolder(project.name, null, STUDIO_DIR));
            await fs.rename(path.join(projectsRoot(), folder), path.join(projectsRoot(), next));
            index.set(id, next);
        } catch (err) {
            // Klasör açıksa yerinde kalır, yine çalışır; sonraki açılışta yeniden denenir.
            console.warn("Composition move skipped:", err.code || err.message);
        }
    }
    await fs.rmdir(path.join(projectsRoot(), OLD_STUDIO_DIR)).catch(() => {});   // yalnızca boşsa silinir
}

const getRoot = () => root;
const projectsRoot = () => path.join(root, PROJECTS);
const isValidId = id => typeof id === "string" && ID_RE.test(id);

function assertId(id) {
    if (!isValidId(id)) throw new Error("Invalid project id");
    return id;
}

/** Projects klasörünü tarar, kimlik → klasör eşlemesini yeniler. */
async function scan() {
    index.clear();
    for (const parent of ["", STUDIO_DIR, OLD_STUDIO_DIR]) {
        const entries = await fs.readdir(path.join(projectsRoot(), parent), { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
            if (!e.isDirectory()) continue;
            const folder = path.join(parent, e.name);
            try {
                const p = JSON.parse(await fs.readFile(path.join(projectsRoot(), folder, PROJECT_FILE), "utf8"));
                if (isValidId(p.id) && !index.has(p.id)) index.set(p.id, folder);
            } catch { /* proje dosyası olmayan klasörler yok sayılır */ }
        }
    }
}

function projectDir(id) {
    const folder = index.get(assertId(id));
    if (!folder) throw Object.assign(new Error("Project not found"), { code: "NOT_FOUND" });
    return path.join(projectsRoot(), folder);
}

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
    if (!index.has(assertId(id))) await scan();
    return JSON.parse(await fs.readFile(path.join(projectDir(id), PROJECT_FILE), "utf8"));
}

/**
 * Geçici dosyayı asıl dosyanın yerine koyar. Windows, hedef o anda okunuyorsa (arayüz ya da virüs tarayıcı)
 * değiştirmeye izin vermez: kısa aralıklarla yeniden denenir.
 */
async function replaceFile(tmp, file) {
    for (let wait = 5; ; wait *= 2) {
        try { return await fs.rename(tmp, file); }
        catch (err) {
            if (!["EPERM", "EACCES", "EBUSY"].includes(err.code) || wait > 700) throw err;
            await new Promise(resolve => setTimeout(resolve, wait));
        }
    }
}

async function writeProject(project, dir = projectDir(project.id)) {
    const tmp = path.join(dir, `${PROJECT_FILE}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(project, null, 2), "utf8");
    await replaceFile(tmp, path.join(dir, PROJECT_FILE));
}

/** Kaynak sesin diskteki yolu: bağlıysa orijinal, kopyaysa proje klasöründeki. */
function sourcePath(project) {
    return project.source.mode === "copied" ? path.join(projectDir(project.id), project.source.path) : project.source.path;
}

/** Arayüze giden proje: kaynağın şu an erişilebilir olup olmadığı eklenir (kaydedilmez). */
async function withStatus(project) {
    const location = sourcePath(project);
    let available = false;
    try { available = (await fs.stat(location)).isFile(); } catch { /* bulunamadı */ }
    // folder: kitaplıkta gruplama için orijinal klasör (kopyalanmış eski projelerde bilinmiyorsa null).
    const folder = project.source.mode === "copied" ? project.source.originDir || null : path.dirname(location);
    const out = { ...project, source: { ...project.source, location, available, folder } };
    // Stem ya da notalar dosyası elle silinmiş/taşınmış olabilir: arayüz kurtarma seçeneklerini göstersin.
    const exists = f => fs.stat(f).then(st => st.isFile(), () => false);
    if (project.stems && index.has(project.id)) {
        const dir = path.join(projectDir(project.id), project.stems.dir || STEMS_DIR);
        const ok = await Promise.all(project.stems.order.map(k => project.stems.parts?.[k]?.file
            ? exists(path.join(dir, project.stems.parts[k].file)) : false));
        out.stems = { ...project.stems, missing: project.stems.order.filter((_, i) => !ok[i]) };
    }
    if (project.midi && index.has(project.id)) {
        const dir = projectDir(project.id);
        const [fileOk, backup] = await Promise.all([exists(path.join(dir, MIDI_DIR, MIDI_FILE)), exists(path.join(dir, MIDI_BACKUP))]);
        out.midi = { ...project.midi, available: fileOk, backup };
    }
    return out;
}

async function list() {
    await scan();
    const projects = await Promise.all([...index.keys()].map(id => readProject(id).then(withStatus).catch(() => null)));
    return projects.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const get = async id => withStatus(await readProject(assertId(id)));

function cleanName(name) {
    const s = String(name ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, MAX_NAME);
    if (!s) throw new Error("Name is empty");
    return s;
}

/** `parent` (Projects ya da stüdyo klasörü) altında boş bir klasör adı: "Şarkı", varsa "Şarkı (2)" ... */
function uniqueFolder(name, except = null, parent = "") {
    const base = safeName(name);
    const taken = n => n.toLowerCase() !== except?.toLowerCase() && fsSync.existsSync(path.join(projectsRoot(), parent, n));
    let folder = base;
    for (let i = 2; taken(folder); i++) folder = `${base} (${i})`;
    return folder;
}

/** Klasör veya dosyayı taşır; farklı sürücüler arasında kopyalayıp siler. */
async function move(from, to) {
    try {
        await fs.rename(from, to);
    } catch (err) {
        if (err.code !== "EXDEV") throw err;
        await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false });
        await fs.rm(from, { recursive: true, force: true });
    }
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function importOne(src, mode) {
    const ext = path.extname(src).toLowerCase();
    if (!AUDIO_EXTENSIONS.includes(ext)) return { error: "unsupported" };
    let stat;
    try { stat = await fs.stat(src); } catch { return { error: "unreadable" }; }
    if (!stat.isFile()) return { error: "unreadable" };
    if (stat.size === 0) return { error: "empty" };
    if (mode === "link") {
        for (const id of index.keys()) {
            const p = await readProject(id).catch(() => null);
            if (p?.source.mode === "linked" && samePath(p.source.path, src)) return { error: "duplicate" };
        }
    }

    const id = crypto.randomUUID();
    const name = cleanName(path.basename(src, path.extname(src)));
    const folder = uniqueFolder(name);
    const dir = path.join(projectsRoot(), folder);
    await fs.mkdir(dir);
    try {
        let rel = src;
        if (mode === "copy") {
            await fs.mkdir(path.join(dir, SOURCE_DIR));
            rel = path.join(SOURCE_DIR, path.basename(src));
            await fs.copyFile(src, path.join(dir, rel));
        }
        const now = new Date().toISOString();
        const project = {
            schema: SCHEMA_VERSION, id, name,
            source: {
                mode: mode === "copy" ? "copied" : "linked", path: rel, originalName: path.basename(src),
                originDir: path.dirname(path.resolve(src)),
                size: stat.size, mtimeMs: stat.mtimeMs, format: ext.slice(1)
            },
            durationSec: null, sampleRate: null, channels: null,
            region: null, stems: null, midi: null, mix: null,
            createdAt: now, updatedAt: now
        };
        await writeProject(project, dir);
        index.set(id, folder);
        return { project: await withStatus(project) };
    } catch (err) {
        await fs.rm(dir, { recursive: true, force: true });
        return { error: err.code === "ENOSPC" ? "disk-full" : "copy-failed" };
    }
}

/** Bırakılan klasörlerin içindeki ses dosyalarını bulur (3 kat derinliğe kadar, gizli klasörler hariç). */
async function expand(p, depth = 0, out = []) {
    let st;
    try { st = await fs.stat(p); } catch { out.push(p); return out; }
    if (!st.isDirectory()) { out.push(p); return out; }
    if (depth > 3) return out;
    const entries = await fs.readdir(p, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of entries) {
        if (out.length >= MAX_IMPORT || e.name.startsWith(".")) continue;
        const child = path.join(p, e.name);
        if (e.isDirectory()) await expand(child, depth + 1, out);
        else if (AUDIO_EXTENSIONS.includes(path.extname(e.name).toLowerCase())) out.push(child);
    }
    return out;
}

async function importFiles(paths) {
    if (!Array.isArray(paths)) throw new Error("paths must be an array");
    await scan();
    const files = [];
    for (const p of paths.slice(0, MAX_IMPORT)) {
        if (typeof p === "string" && path.isAbsolute(p)) await expand(p, 0, files);
    }
    const mode = importMode() === "copy" ? "copy" : "link";
    const added = [], rejected = [];
    for (const f of files.slice(0, MAX_IMPORT)) {
        const res = await importOne(f, mode);
        if (res.project) added.push(res.project);
        else rejected.push({ name: path.basename(f), reason: res.error });
    }
    return { added, rejected };
}

/** Adı değiştirir; iş çalışmıyorsa proje klasörünü de yeni adla yeniden adlandırır. */
const rename = (id, name) => serialize(id, async () => {
    const project = await readProject(id);
    project.name = cleanName(name);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    const current = index.get(id);
    const parent = path.dirname(current) === "." ? "" : path.dirname(current);
    const folder = path.join(parent, uniqueFolder(project.name, path.basename(current), parent));
    if (folder !== current && !isBusy(id)) {
        try {
            await fs.rename(path.join(projectsRoot(), current), path.join(projectsRoot(), folder));
            index.set(id, folder);
        } catch (err) {
            // Explorer'da açık bir dosya varsa Windows izin vermez; ad yine de değişmiş olur.
            console.warn("Project folder rename skipped:", err.code || err.message);
        }
    }
    return withStatus(project);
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
    // Kaynağın tempo analizi (vuruş ızgarası). bpm null: analiz edildi ama belirgin bir tempo yok.
    if (meta?.tempo && typeof meta.tempo === "object") {
        const bpm = num(meta.tempo.bpm, 40, 240);
        project.tempo = bpm === undefined ? { bpm: null, firstBeat: 0 } : { bpm, firstBeat: num(meta.tempo.firstBeat, 0, 60) ?? 0 };
    }
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/** İşlenecek bölge { start, end } (sn) ya da null (tüm şarkı). En az 1 sn; şarkı süresine kırpılır. */
function cleanRegion(region, duration = Infinity) {
    if (!region) return null;
    const start = Math.max(0, Number(region.start)), end = Math.min(Number(region.end), duration || Infinity);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 1) return null;
    return { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 };
}

const updateRegion = (id, region) => serialize(id, async () => {
    const project = await readProject(id);
    project.region = cleanRegion(region, project.durationSec || Infinity);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/**
 * Stem'lerin kendi zaman çizelgesindeki kırpma bölgesi (stem başından sn) ya da null. Stem'ler yeniden
 * ayrılınca ya da unutulunca stems kaydıyla birlikte silinir.
 */
const updateStemRegion = (id, region) => serialize(id, async () => {
    const project = await readProject(id);
    if (!project.stems) throw Object.assign(new Error("Project has no stems"), { code: "NO_STEMS" });
    const first = project.stems.parts?.[project.stems.order[0]];
    const duration = first?.length && project.stems.sampleRate ? first.length / project.stems.sampleRate : Infinity;
    project.stems.crop = cleanRegion(region, duration);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/** Taşınmış ya da yeniden adlandırılmış orijinal dosyayı yeniden bağlar. */
const relink = (id, file) => serialize(id, async () => {
    const ext = path.extname(String(file)).toLowerCase();
    if (!path.isAbsolute(String(file)) || !AUDIO_EXTENSIONS.includes(ext)) throw Object.assign(new Error("Unsupported"), { code: "unsupported" });
    const stat = await fs.stat(file);
    if (!stat.isFile() || !stat.size) throw Object.assign(new Error("Unreadable"), { code: "unreadable" });
    const project = await readProject(id);
    project.source = { mode: "linked", path: file, originalName: path.basename(file), size: stat.size, mtimeMs: stat.mtimeMs, format: ext.slice(1) };
    project.durationSec = null;
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

const isTempStems = name => /^Stems\.[0-9a-f-]{36}\.tmp$/.test(name);
const tempStemsName = jobId => `Stems.${jobId}.tmp`;

/** Ayırma bitince geçici klasörü Stems yapar; varsa eski stem'lerin yerini alır. */
const setStems = (id, tmpName, result, region = null) => serialize(id, async () => {
    if (!isTempStems(tmpName)) throw new Error("Invalid stems folder");
    const dir = projectDir(id);
    const project = await readProject(id);
    await fs.rm(path.join(dir, STEMS_DIR), { recursive: true, force: true });
    await fs.rename(path.join(dir, tmpName), path.join(dir, STEMS_DIR));
    project.stems = { ...result, dir: STEMS_DIR, region: cleanRegion(region), createdAt: new Date().toISOString() };
    project.mix = null;   // eski mikser ayarları yeni stem düzenine uymayabilir
    project.updatedAt = project.stems.createdAt;
    await writeProject(project);
    return withStatus(project);
});

/** Diski bulunamayan stem'leri projeden çıkarır; kalanlarla devam edilir. */
const dropMissingStems = id => serialize(id, async () => {
    const project = await readProject(id);
    if (!project.stems) throw Object.assign(new Error("Project has no stems"), { code: "NO_STEMS" });
    const { missing } = (await withStatus(project)).stems;
    const keep = project.stems.order.filter(k => !missing.includes(k));
    if (!keep.length) throw Object.assign(new Error("No stems left"), { code: "NO_STEMS_LEFT" });
    project.stems.order = keep;
    project.stems.parts = Object.fromEntries(keep.map(k => [k, project.stems.parts[k]]));
    if (project.mix) for (const k of Object.keys(project.mix)) if (!keep.includes(k)) delete project.mix[k];
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/** Stem kaydını kaldırır; klasörde kalan stem dosyaları Geri Dönüşüm Kutusu'na gider. */
const forgetStems = id => serialize(id, async () => {
    const project = await readProject(id);
    const dir = path.join(projectDir(id), project.stems?.dir || STEMS_DIR);
    project.stems = null;
    project.mix = null;
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    if (fsSync.existsSync(dir)) await trash(dir).catch(err => console.warn("Stems folder not trashed:", err.message));
    return withStatus(project);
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
    return withStatus(project);
});

/** Notalar ayrı dosyada; Project.relody'de yalnızca özet tutulur (kitaplık listesi hafif kalsın). */
function midiSummary(data) {
    return {
        file: `${MIDI_DIR}/${MIDI_FILE}`, createdAt: data.createdAt, bpm: data.bpm, detectedBpm: data.detectedBpm, region: data.region ?? null,
        tracks: data.tracks.map(t => ({ key: t.key, count: t.notes.length }))
    };
}

async function writeMidiData(id, data) {
    const dir = path.join(projectDir(id), MIDI_DIR);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${MIDI_FILE}.tmp`);
    await fs.writeFile(tmp, JSON.stringify(data), "utf8");
    await replaceFile(tmp, path.join(dir, MIDI_FILE));
    // Yedek: kullanıcı MIDI klasörünü yanlışlıkla silerse notalar buradan geri yüklenebilir.
    await fs.copyFile(path.join(dir, MIDI_FILE), path.join(projectDir(id), MIDI_BACKUP))
        .catch(err => console.warn("MIDI backup skipped:", err.code || err.message));
}

const setMidi = (id, data) => serialize(id, async () => {
    const project = await readProject(id);
    await writeMidiData(id, data);
    project.midi = midiSummary(data);
    project.updatedAt = data.createdAt;
    await writeProject(project);
    return withStatus(project);
});

async function readMidi(id) {
    const project = await readProject(assertId(id));
    if (!project.midi) throw Object.assign(new Error("Project has no MIDI"), { code: "NO_MIDI" });
    let text;
    try { text = await fs.readFile(path.join(projectDir(id), MIDI_DIR, MIDI_FILE), "utf8"); }
    catch (err) { throw Object.assign(new Error("MIDI notes file is missing"), { code: err.code === "ENOENT" ? "MIDI_MISSING" : err.code }); }
    try { return JSON.parse(text); }
    catch { throw Object.assign(new Error("MIDI notes file is damaged"), { code: "MIDI_DAMAGED" }); }
}

const isNotes = d => d && Array.isArray(d.tracks) && d.tracks.every(t => t && typeof t.key === "string" && Array.isArray(t.notes));

/** Silinen ya da bozulan notalar dosyasını proje klasöründeki yedekten geri yükler. */
const restoreMidi = id => serialize(id, async () => {
    const project = await readProject(id);
    if (!project.midi) throw Object.assign(new Error("Project has no MIDI"), { code: "NO_MIDI" });
    let data;
    try { data = JSON.parse(await fs.readFile(path.join(projectDir(id), MIDI_BACKUP), "utf8")); }
    catch { data = null; }
    if (!isNotes(data)) throw Object.assign(new Error("No usable MIDI backup"), { code: "NO_BACKUP" });
    await writeMidiData(id, data);
    project.midi = midiSummary(data);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/** Kayıp notaların kaydını projeden kaldırır (stem'ler ve diğer her şey yerinde kalır). */
const forgetMidi = id => serialize(id, async () => {
    const project = await readProject(id);
    project.midi = null;
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    await fs.rm(path.join(projectDir(id), MIDI_BACKUP), { force: true });
    return withStatus(project);
});

/**
 * Nota ayarları (isteğe bağlı 5. öğe): pan -1..1, vibrato derinliği 0..1, hızı 2–10 Hz, akort ±100 cent,
 * fadeIn/fadeOut ve panAt/vibAt/tuneAt = [başı, sonu] nota uzunluğunun oranı (0..1).
 */
const FX_LIMITS = { pan: [-1, 1], vib: [0, 1], rate: [2, 10], tune: [-100, 100], fadeIn: [0, 1], fadeOut: [0, 1] };
function cleanFx(fx) {
    if (!fx || typeof fx !== "object") return null;
    const out = {};
    for (const [k, [a, b]] of Object.entries(FX_LIMITS)) {
        const v = Number(fx[k]);
        if (Number.isFinite(v)) out[k] = +Math.min(b, Math.max(a, v)).toFixed(3);
    }
    for (const k of ["pan", "vib", "tune"]) {
        const at = fx[`${k}At`];
        if (!out[k] || !Array.isArray(at)) continue;
        const [a, b] = [0, 1].map(i => +Math.min(1, Math.max(0, Number(at[i]))).toFixed(3));
        if (b > a && (a > 0 || b < 1)) out[`${k}At`] = [a, b];
    }
    return Object.keys(out).length ? out : null;
}

/** Arayüzden gelen notaları doğrular: perde 0–127, süre > 0, hız 1–127; başlangıca göre sıralı. */
function cleanNotes(list) {
    const out = [];
    for (const n of list.slice(0, 200000)) {
        if (!Array.isArray(n)) continue;
        const p = Math.round(Number(n[0])), s = Number(n[1]), e = Number(n[2]), v = Math.round(Number(n[3]));
        if (!(p >= 0 && p <= 127) || !(s >= 0) || !(e > s) || !Number.isFinite(e)) continue;
        const note = [p, +s.toFixed(4), +e.toFixed(4), Math.min(127, Math.max(1, v || 80))];
        const fx = cleanFx(n[4]);
        if (fx) note.push(fx);
        out.push(note);
    }
    return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/**
 * Kanal sırası ve grupları: [{ key } | { id, name, collapsed, keys }]. İzler bu sıraya dizilir;
 * düzende adı geçmeyen iz silinmez, grupsuz olarak sona eklenir.
 */
function applyLayout(data, layout) {
    const left = new Map(data.tracks.map(t => [t.key, t]));
    const tracks = [], groups = [];
    const take = (key, group) => {
        const track = left.get(key);
        if (!track) return;
        left.delete(key);
        if (group) track.group = group; else delete track.group;
        tracks.push(track);
    };
    for (const item of layout) {
        if (!Array.isArray(item?.keys)) take(item?.key);
        else if (/^c\d{1,6}$/.test(item.id) && !groups.some(g => g.id === item.id)) {
            groups.push({ id: item.id, name: String(item.name ?? "").slice(0, 40), collapsed: item.collapsed === true, ...(/^[a-z]{1,12}$/.test(item.color) ? { color: item.color } : {}) });
            for (const key of item.keys) take(key, item.id);
        }
    }
    for (const key of [...left.keys()]) take(key);
    data.tracks = tracks;
    data.groups = groups;
}

/** Kullanıcının düzelttiği tempo (40–240 BPM), nota düzenlemeleri ve iz enstrümanları. */
const updateMidi = (id, patch) => serialize(id, async () => {
    const data = await readMidi(id);
    const bpm = Number(patch?.bpm);
    if (Number.isFinite(bpm)) data.bpm = Math.min(240, Math.max(40, Math.round(bpm * 100) / 100));
    // İz düzenlemeleri: { key: { notes?: [[pitch, start, end, vel]], instrument?: string } }
    const edits = patch?.tracks && typeof patch.tracks === "object" ? patch.tracks : {};
    // Oluşturulan izler silinebilir (son iz kalırsa silinmez: düzenleyici boş kalmasın).
    if (Array.isArray(patch?.removeTracks)) {
        const left = data.tracks.filter(t => !(/^g\d+$/.test(t.key) && patch.removeTracks.includes(t.key)));
        if (left.length) data.tracks = left;
    }
    for (const tr of data.tracks) {
        const ed = edits[tr.key];
        if (!ed) continue;
        if (Array.isArray(ed.notes)) tr.notes = cleanNotes(ed.notes);
        if (typeof ed.instrument === "string" && /^[a-z]{1,16}$/.test(ed.instrument)) tr.instrument = ed.instrument;
    }
    if (Array.isArray(patch?.layout)) applyLayout(data, patch.layout);
    if (data.groups) data.groups = data.groups.filter(g => data.tracks.some(t => t.group === g.id));
    await writeMidiData(id, data);
    const project = await readProject(id);
    project.midi = midiSummary(data);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

const MAX_TRACKS = 15;   // dışa aktarmada davul dışında 15 MIDI kanalı var

/**
 * "MIDI oluştur" ile üretilen notaları yeni bir iz olarak ekler; projede henüz nota yoksa
 * verilen tempoyla yeni bir nota verisi başlatır. track: { name, instrument, drum?, notes, empty? }
 * empty: elle eklenen boş kanal ("+" düğmesi); notaları sonradan kalemle çizilir.
 * opts.group: { name } yeni grup açar (kimliği sonuçta döner), { id } var olan gruba katar.
 * opts.key: silinen izi geri getirirken eski anahtarı (boştaysa) kullanılır; geri al geçmişi ona bağlıdır.
 */
const addMidiTrack = (id, track, opts = {}) => serialize(id, async () => {
    const project = await readProject(assertId(id));
    const now = new Date().toISOString();
    const bpm = Number(opts.bpm);
    const data = project.midi ? await readMidi(id) : {
        version: 1, createdAt: now, generated: true,
        bpm: Number.isFinite(bpm) ? Math.min(240, Math.max(40, Math.round(bpm * 100) / 100)) : 120,
        detectedBpm: null, firstBeat: 0, region: null, seconds: 0, tracks: []
    };
    const drum = track?.drum === true;
    if (!drum && data.tracks.filter(t => !t.drum && t.key !== "drums").length >= MAX_TRACKS) {
        throw Object.assign(new Error("Too many MIDI tracks"), { code: "MIDI_TOO_MANY_TRACKS" });
    }
    const notes = cleanNotes(Array.isArray(track?.notes) ? track.notes : []);
    if (!notes.length && track?.empty !== true) throw Object.assign(new Error("No notes to add"), { code: "MIDI_NO_NOTES" });
    const n = 1 + Math.max(0, ...data.tracks.map(t => Number(/^g(\d+)$/.exec(t.key)?.[1] ?? 0)));
    const key = /^g\d{1,4}$/.test(opts.key) && !data.tracks.some(t => t.key === opts.key) ? opts.key : `g${n}`;
    const instrument = typeof track.instrument === "string" && /^[a-z]{1,16}$/.test(track.instrument) ? track.instrument : undefined;
    let group = data.groups?.find(g => g.id === opts.group?.id)?.id;
    if (!group && typeof opts.group?.name === "string") {
        group = `c${1 + Math.max(0, ...(data.groups ?? []).map(g => Number(g.id.slice(1))))}`;
        const base = opts.group.name.slice(0, 36), taken = new Set((data.groups ?? []).map(g => g.name));
        let name = base;
        for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;   // aynı tarzdan ikinci üretim: "Pop 2"
        data.groups = [...(data.groups ?? []), { id: group, name, collapsed: false }];
    }
    data.tracks.push({ key, name: String(track.name ?? "").slice(0, 60), ...(instrument ? { instrument } : {}), ...(drum ? { drum } : {}), ...(group ? { group } : {}), notes });
    await writeMidiData(id, data);
    project.midi = midiSummary(data);
    project.updatedAt = now;
    await writeProject(project);
    return { project: await withStatus(project), key, group };
});

/* ---------- MIDI Stüdyo çalışmaları ---------- */

const BASE_PARTS = ["drums", "bass", "chords", "melody"];
/** Parça anahtarları: dört temel parça ve ek kanallar p5…p20 (toplamda en çok 16 kanal). */
const isPartKey = k => BASE_PARTS.includes(k) || (/^p\d{1,2}$/.test(k) && Number(k.slice(1)) >= 5 && Number(k.slice(1)) <= 20);
/** Gelen parça tablosunun anahtarları (sırası korunur); hiç geçerli parça yoksa dört temel parça. */
function partKeysOf(parts) {
    const keys = Object.keys(parts && typeof parts === "object" ? parts : {}).filter(isPartKey).slice(0, 16);
    return keys.length ? keys : BASE_PARTS;
}
const roleOfPart = (key, p) => (BASE_PARTS.includes(key) ? key : BASE_PARTS.includes(p?.role) ? p.role : "melody");
const word = (v, fallback) => (typeof v === "string" && /^[a-z]{1,16}$/.test(v) ? v : fallback);
const int = (v, min, max, fallback) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : fallback);

/** Parçaya özel seed'ler ("Klibi yeniden üret" verir): yalnızca geçerli olanlar kalır. */
function cleanSeeds(seeds, keys) {
    const out = Object.fromEntries(keys.filter(k => Number.isFinite(Number(seeds?.[k]))).map(k => [k, int(seeds[k], 0, 2 ** 31 - 1, 1)]));
    return Object.keys(out).length ? { seeds: out } : {};
}

const MODE_KEYS = ["major", "minor", "dorian", "mixolydian", "lydian", "phrygian", "harmonic", "hicaz", "melodic", "dorian4", "neapolitan",
    "harmonicMajor", "mixolydianb6", "lydianDominant", "lydianAug", "persian", "locrian", "locrian2", "dorianb2", "neapolitanMajor", "hungarian",
    "rast", "ussak", "huseyni", "nihavend", "kurdi", "uzzal", "hicazkar", "segah", "huzzam", "saba", "nikriz", "neveser", "karcigar", "suzinak",
    "bayati", "arabicRast"];
const HARMONY_KEYS = ["auto", "triad", "seventh", "ninth"];
/** Şarkı geneli çalış ayarları (swing -1 = tarzınki). */
const cleanGroove = g => ({
    swing: int(g?.swing, -1, 100, -1), humanize: int(g?.humanize, 0, 100, 0), density: int(g?.density, 1, 3, 2), creativity: int(g?.creativity, 0, 100, 60),
    harmony: HARMONY_KEYS.includes(g?.harmony) ? g.harmony : "auto", fills: g?.fills !== false
});

/** Arayüzden gelen düzenlemeyi (bölümler, akorlar, parçalar) bilinen alanlara ve sınırlara indirger. */
function cleanArrangement(a) {
    const keys = partKeysOf(a?.parts);
    const sections = (Array.isArray(a?.sections) ? a.sections : []).slice(0, 64).map(s => ({
        id: /^[a-z0-9]{1,24}$/.test(s?.id) ? s.id : `s${crypto.randomBytes(6).toString("hex")}`,
        type: word(s?.type, "verse"), bars: int(s?.bars, 1, 32, 8), energy: int(s?.energy, 1, 3, 2),
        seed: int(s?.seed, 0, 2 ** 31 - 1, 1), chords: String(s?.chords ?? "").slice(0, 600),
        parts: Object.fromEntries(keys.map(k => [k, s?.parts?.[k] === true])),
        ...cleanSeeds(s?.seeds, keys)
    }));
    if (!sections.length) throw Object.assign(new Error("Arrangement has no sections"), { code: "BAD_ARRANGEMENT" });
    return {
        ...(Number.isFinite(a.seed) ? { seed: int(a.seed, 0, 2 ** 31 - 1, 1) } : {}),   // eski çalışmalarda yok
        style: word(a.style, "pop"), key: int(a.key, 0, 11, 0), mode: MODE_KEYS.includes(a.mode) ? a.mode : "major",
        texture: a.texture === "poly" ? "poly" : "mono", stereo: a.stereo === true, expression: a.expression === true, groove: cleanGroove(a.groove),
        parts: Object.fromEntries(keys.map(k => [k, {
            instrument: word(a.parts?.[k]?.instrument, "piano"),
            ...(BASE_PARTS.includes(k) ? {} : { role: roleOfPart(k, a.parts?.[k]) }),
            ...(!BASE_PARTS.includes(k) && word(a.parts?.[k]?.kind, "") ? { kind: a.parts[k].kind } : {}),
            ...(typeof a.parts?.[k]?.name === "string" && a.parts[k].name.trim() ? { name: a.parts[k].name.trim().slice(0, 40) } : {}),
            pattern: word(a.parts?.[k]?.pattern, "style"), octave: int(a.parts?.[k]?.octave, -2, 2, 0),
            ...(/^g\d{1,4}$/.test(a.parts?.[k]?.track) ? { track: a.parts[k].track } : {})
        }])),
        sections
    };
}

/**
 * Sesi olmayan, sıfırdan yazılan proje. Dört parçanın boş izleriyle açılır; notalar, düzenleyici ve
 * dışa aktarma sesli projelerle aynı yoldan çalışır.
 * options: { name, bpm, arrangement, trackNames: { [parça anahtarı]: iz adı }, groupName? }
 * Düzenlemedeki her parça (en çok 16) için boş bir iz açılır. groupName verilirse bütün izler tek grupta açılır.
 */
async function createComposition(options = {}) {
    const id = crypto.randomUUID();
    const name = cleanName(options.name);
    const arrangement = cleanArrangement(options.arrangement);
    const bpm = Math.min(240, Math.max(40, Math.round(Number(options.bpm) * 100) / 100 || 120));
    const tracks = Object.keys(arrangement.parts).map((part, i) => {
        const key = `g${i + 1}`;
        arrangement.parts[part].track = key;
        return {
            key, name: String(options.trackNames?.[part] ?? part).slice(0, 60),
            instrument: arrangement.parts[part].instrument, ...(roleOfPart(part, arrangement.parts[part]) === "drums" ? { drum: true } : {}), notes: []
        };
    });
    const groupName = String(options.groupName ?? "").slice(0, 40);
    const groups = groupName ? [{ id: "c1", name: groupName, collapsed: false }] : [];
    if (groupName) for (const track of tracks) track.group = "c1";
    await fs.mkdir(path.join(projectsRoot(), STUDIO_DIR), { recursive: true });
    const folder = path.join(STUDIO_DIR, uniqueFolder(name, null, STUDIO_DIR));
    const dir = path.join(projectsRoot(), folder);
    await fs.mkdir(dir);
    const now = new Date().toISOString();
    const project = {
        schema: SCHEMA_VERSION, id, name, kind: "composition",
        source: { mode: "none", path: "", originalName: "", size: 0, mtimeMs: 0, format: "midi" },
        durationSec: null, sampleRate: null, channels: null,
        region: null, stems: null, midi: null, mix: null, arrangement,
        createdAt: now, updatedAt: now
    };
    try {
        await writeProject(project, dir);
        index.set(id, folder);
        return await setMidi(id, { version: 1, createdAt: now, generated: true, bpm, detectedBpm: null, firstBeat: 0, region: null, seconds: 0, tracks, groups });
    } catch (err) {
        index.delete(id);
        await fs.rm(dir, { recursive: true, force: true });
        throw err;
    }
}

const updateArrangement = (id, arrangement) => serialize(id, async () => {
    const project = await readProject(id);
    if (project.kind !== "composition") throw Object.assign(new Error("Not a composition"), { code: "BAD_ARRANGEMENT" });
    project.arrangement = cleanArrangement(arrangement);
    project.updatedAt = new Date().toISOString();
    await writeProject(project);
    return withStatus(project);
});

/** Dışa aktarma pencerelerinin başlayacağı klasör (yoksa oluşturulur). */
async function exportsDir(id) {
    const dir = path.join(projectDir(id), EXPORTS_DIR);
    await fs.mkdir(dir, { recursive: true });
    return dir;
}

/** Yarım kalmış ayırmaların geçici klasörlerini temizler (uygulama ayırma sırasında kapanmışsa). */
async function cleanupTemp() {
    for (const folder of index.values()) {
        const dir = path.join(projectsRoot(), folder);
        const inner = await fs.readdir(dir).catch(() => []);
        for (const name of inner.filter(n => isTempStems(n) || n.endsWith(".tmp"))) {
            await fs.rm(path.join(dir, name), { recursive: true, force: true });
        }
    }
}

/** Proje klasörünü Geri Dönüşüm Kutusu'na taşır; bağlı orijinal dosyaya dokunmaz. */
const remove = id => serialize(id, async () => {
    await trash(projectDir(id));
    index.delete(id);
    return true;
});

/**
 * Kitaplığı başka bir klasöre taşır. Hedefte zaten bir kitaplık varsa ona geçer (bu kitaplık yerinde kalır).
 * Döner: { root, mode: "moved"|"opened", moved }
 */
async function relocate(target) {
    const next = path.resolve(target);
    if (samePath(next, root)) return { root, mode: "opened", moved: 0 };
    if (next.toLowerCase().startsWith(root.toLowerCase() + path.sep)) throw Object.assign(new Error("Inside current library"), { code: "INSIDE" });
    const nextProjects = path.join(next, PROJECTS);
    const existing = await fs.readdir(nextProjects).catch(() => []);
    const compositions = await fs.readdir(path.join(nextProjects, STUDIO_DIR)).catch(() => []);
    if (existing.length || compositions.length) {
        await fs.mkdir(nextProjects, { recursive: true });
        root = next;
        await scan();
        return { root, mode: "opened", moved: 0 };
    }
    await fs.mkdir(nextProjects, { recursive: true });
    await scan();
    let moved = 0;
    for (const folder of index.values()) {
        await fs.mkdir(path.dirname(path.join(nextProjects, folder)), { recursive: true });
        await move(path.join(projectsRoot(), folder), path.join(nextProjects, folder));
        moved++;
    }
    await fs.rmdir(path.join(projectsRoot(), STUDIO_DIR)).catch(() => {});
    await fs.rmdir(projectsRoot()).catch(() => {});
    await fs.rmdir(root).catch(() => {});
    root = next;
    await scan();
    return { root, mode: "moved", moved };
}

/**
 * Eski düzeni (<veri>/library/<uuid>/project.json + source.ext + stems/ + midi.json) yeni düzene taşır.
 * Eski kopya kaynaklar "kopyalanmış" kaynak olarak Source klasörüne gider. Başarıyla taşınan eski klasör silinir.
 */
async function migrateLegacy(oldDir) {
    const entries = await fs.readdir(oldDir, { withFileTypes: true }).catch(() => []);
    let migrated = 0;
    for (const e of entries) {
        if (!e.isDirectory() || !isValidId(e.name)) continue;
        const from = path.join(oldDir, e.name);
        let old;
        try { old = JSON.parse(await fs.readFile(path.join(from, "project.json"), "utf8")); } catch { continue; }
        if (index.has(old.id)) continue;
        const folder = uniqueFolder(old.name || "Untitled");
        const dir = path.join(projectsRoot(), folder);
        await fs.mkdir(dir);
        const moves = [];   // geri alma için [eski, yeni]
        const mv = async (a, b) => { await move(a, b); moves.push([a, b]); };
        try {
            const srcName = old.source.originalName || old.source.file;
            await fs.mkdir(path.join(dir, SOURCE_DIR));
            await mv(path.join(from, old.source.file), path.join(dir, SOURCE_DIR, srcName));
            const st = await fs.stat(path.join(dir, SOURCE_DIR, srcName));
            const project = {
                ...old, schema: SCHEMA_VERSION,
                source: {
                    mode: "copied", path: path.join(SOURCE_DIR, srcName), originalName: srcName,
                    size: st.size, mtimeMs: st.mtimeMs, format: old.source.format
                }
            };
            if (old.stems && fsSync.existsSync(path.join(from, old.stems.dir || "stems"))) {
                // Önce dosya adlarını eski klasörde değiştir, sonra klasörü taşı: geri alma tek adım kalır.
                const oldStems = path.join(from, old.stems.dir || "stems");
                const parts = {};
                for (const [key, part] of Object.entries(old.stems.parts)) {
                    const file = stemFileName(key);
                    if (part.file !== file && fsSync.existsSync(path.join(oldStems, part.file))) await fs.rename(path.join(oldStems, part.file), path.join(oldStems, file));
                    parts[key] = { ...part, file };
                }
                await mv(oldStems, path.join(dir, STEMS_DIR));
                project.stems = { ...old.stems, dir: STEMS_DIR, parts };
            } else project.stems = null;
            if (old.midi && fsSync.existsSync(path.join(from, "midi.json"))) {
                await fs.mkdir(path.join(dir, MIDI_DIR));
                await mv(path.join(from, "midi.json"), path.join(dir, MIDI_DIR, MIDI_FILE));
                project.midi = { ...old.midi, file: `${MIDI_DIR}/${MIDI_FILE}` };
            } else project.midi = null;
            delete project.source.file;
            await writeProject(project, dir);
            index.set(project.id, folder);
            await fs.rm(from, { recursive: true, force: true });
            migrated++;
        } catch (err) {
            console.error(`Migration of ${e.name} failed:`, err);
            // Taşınanları eski yerine geri koy; eski proje bir sonraki açılışta yeniden denenir.
            for (const [a, b] of moves.reverse()) await move(b, a).catch(() => {});
            await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
    }
    const left = await fs.readdir(oldDir).catch(() => null);
    if (left && !left.some(n => isValidId(n))) await fs.rm(oldDir, { recursive: true, force: true });
    return migrated;
}

module.exports = {
    AUDIO_EXTENSIONS, PROJECT_FILE, init, getRoot, isValidId, assertId, projectDir, sourcePath, list, get, readProject,
    cleanRegion, importFiles, rename, updateMeta, updateRegion, updateStemRegion, relink, remove, setStems, tempStemsName, updateMix, dropMissingStems, forgetStems, setMidi, readMidi, updateMidi, addMidiTrack, restoreMidi, forgetMidi,
    createComposition, updateArrangement, exportsDir, cleanupTemp, relocate, migrateLegacy, serialize
};
