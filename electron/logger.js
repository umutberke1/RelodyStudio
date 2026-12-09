// Uygulama kaydı: ana sürecin console çıktısı, iş süreçlerinin çıktısı ([stems], [midi]) ve arayüz hataları
// tek bir metin dosyasına yazılır. Dosya 5 MB'ı geçince main.old.log olur (en fazla ~10 MB yer).
const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_BYTES = 5 * 1024 * 1024;
let dir = null;
let file = null;
let size = 0;
let stream = null;
const recent = [];   // tanılama bilgisi için son satırlar
const RECENT_MAX = 300;

/** Kullanıcı adını içeren yolları kısaltır (tanılama paylaşılırken gizlilik). */
const redact = text => String(text).split(os.homedir()).join("%USERPROFILE%");

function open() {
    stream = fs.createWriteStream(file, { flags: "a" });
    stream.on("error", () => { stream = null; });
}

function rotate() {
    stream?.end();
    try { fs.renameSync(file, path.join(dir, "main.old.log")); } catch { /* ilk dosya */ }
    size = 0;
    open();
}

function write(level, args) {
    const text = args.map(a => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : safeJson(a))).join(" ");
    const line = `${new Date().toISOString()} [${level}] ${text}\n`;
    recent.push(redact(line.trimEnd()));
    if (recent.length > RECENT_MAX) recent.shift();
    if (!stream) return;
    size += Buffer.byteLength(line);
    stream.write(line);
    if (size > MAX_BYTES) rotate();
}

function safeJson(v) {
    try { return JSON.stringify(v); } catch { return String(v); }
}

/** console.log/info/warn/error çağrılarını dosyaya da yazar. */
function init(logDir) {
    dir = logDir;
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, "main.log");
    try { size = fs.statSync(file).size; } catch { size = 0; }
    open();
    if (size > MAX_BYTES) rotate();
    for (const [method, level] of [["log", "info"], ["info", "info"], ["warn", "warn"], ["error", "error"]]) {
        const original = console[method].bind(console);
        console[method] = (...args) => { original(...args); write(level, args); };
    }
    process.on("uncaughtException", err => console.error("Uncaught exception:", err));
    process.on("unhandledRejection", err => console.error("Unhandled rejection:", err));
    write("info", [`--- Session start, pid ${process.pid} ---`]);
}

const getDir = () => dir;
const recentLines = () => [...recent];

module.exports = { init, write, getDir, recentLines, redact };
