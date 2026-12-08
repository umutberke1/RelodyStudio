// Dışa aktarma: hedef seçimi (Windows iletişim kutuları), dosya adları, kodlama süreci.
// Arayüz yalnızca ana sürecin verdiği hedef jetonunu kullanır; rastgele bir yola yazdıramaz.
const { dialog, utilityProcess, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { FORMATS } = require("./engine/encoders");

const targets = new Map();   // jeton → { kind: "dir"|"file", path }
const written = new Set();   // gösterilebilecek dosyalar
let current = null;

/** Windows dosya adı için güvenli hâle getirir. */
function safeName(name) {
    const s = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim().slice(0, 150);
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) || !s ? `_${s}` : s;
}

function uniquePath(dir, base, ext) {
    let p = path.join(dir, `${base}.${ext}`);
    for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i}).${ext}`);
    return p;
}

async function pickTarget(win, { mode, suggestedName, format }) {
    const fmt = FORMATS[format];
    if (!fmt) throw new Error("Unknown format");
    let picked;
    const testDir = process.env.RELODY_CAPTURE && process.env.RELODY_EXPORT_DIR;   // yalnızca otomatik testte
    if (testDir) {
        picked = mode === "mix"
            ? { kind: "file", path: path.join(testDir, `${safeName(suggestedName)}.${fmt.ext}`) }
            : { kind: "dir", path: testDir };
    } else if (mode === "mix") {
        const res = await dialog.showSaveDialog(win, {
            defaultPath: `${safeName(suggestedName)}.${fmt.ext}`,
            filters: [{ name: fmt.label, extensions: [fmt.ext] }]
        });
        if (res.canceled || !res.filePath) return null;
        let file = res.filePath;
        if (path.extname(file).toLowerCase() !== `.${fmt.ext}`) file += `.${fmt.ext}`;
        picked = { kind: "file", path: file };
    } else {
        const res = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
        if (res.canceled || !res.filePaths[0]) return null;
        picked = { kind: "dir", path: res.filePaths[0] };
    }
    const token = crypto.randomUUID();
    targets.set(token, picked);
    return { token, display: picked.path };
}

/**
 * job: { token, format, baseName, sampleRate, items: [{ label, channels: Float32Array[] }] }
 * mix modunda tek öğe gelir. send(channel, payload) arayüze olay yollar.
 */
function start(job, send) {
    if (current) throw Object.assign(new Error("An export is running"), { code: "BUSY" });
    const target = targets.get(job.token);
    if (!target) throw Object.assign(new Error("Unknown export target"), { code: "NO_TARGET" });
    const fmt = FORMATS[job.format];
    if (!fmt) throw new Error("Unknown format");
    if (!Array.isArray(job.items) || !job.items.length || job.items.length > 16) throw new Error("Invalid items");
    if (target.kind === "file" && job.items.length !== 1) throw new Error("A file target takes one item");
    if (!Number.isInteger(job.sampleRate) || job.sampleRate < 8000 || job.sampleRate > 384000) throw new Error("Invalid sample rate");
    for (const item of job.items) {
        if (!Array.isArray(item.channels) || !item.channels.length || item.channels.length > 2
            || !item.channels.every(c => c instanceof Float32Array && c.length === item.channels[0].length)) {
            throw new Error("Invalid audio");
        }
    }
    targets.delete(job.token);

    const items = job.items.map(item => ({
        file: target.kind === "file" ? target.path : uniquePath(target.path, safeName(`${job.baseName} - ${item.label}`), fmt.ext),
        channels: item.channels
    }));
    const id = crypto.randomUUID();
    const child = utilityProcess.fork(path.join(__dirname, "engine", "exportProcess.js"), [], { serviceName: "Relody export" });
    const exp = current = { id, child, files: items.map(i => i.file), finished: false, cancelled: false };
    const emit = (type, payload) => send("export:event", { type, jobId: id, ...payload });

    const finish = (type, payload) => {
        if (exp.finished) return;
        exp.finished = true;
        if (current === exp) current = null;
        if (type !== "done") {
            // Yalnızca bu işin oluşturduğu, tamamlanmamış dosyaları sil.
            const done = new Set((payload.results || []).map(r => r.file));
            for (const f of exp.files) if (!done.has(f)) fs.rmSync(f, { force: true });
        }
        for (const r of payload.results || []) written.add(r.file);
        emit(type, payload);
        child.kill();
    };
    child.on("message", msg => {
        if (msg.type === "progress") emit("progress", { fraction: msg.fraction, index: msg.index });
        else if (msg.type === "done") finish("done", { results: msg.results });
        else if (msg.type === "error") finish(exp.cancelled ? "cancelled" : "error", { code: msg.code, message: msg.message, results: msg.results });
    });
    child.on("exit", () => finish(exp.cancelled ? "cancelled" : "error", { code: "CRASHED", results: [] }));
    child.postMessage({ type: "start", job: { items, sampleRate: job.sampleRate, format: job.format } });
    return { jobId: id, files: items.map(i => i.file) };
}

function cancel(jobId) {
    if (!current || current.id !== jobId) return false;
    current.cancelled = true;
    current.child.kill();
    return true;
}

function reveal(file) {
    if (written.has(file)) shell.showItemInFolder(file);
}

module.exports = { pickTarget, start, cancel, reveal, safeName };
