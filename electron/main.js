const { app, BrowserWindow, protocol, net, session, shell, ipcMain, dialog, nativeTheme } = require("electron");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { pathToFileURL } = require("url");
const library = require("./library");
const settings = require("./settings");
const stemJobs = require("./stemJobs");
const exporter = require("./exporter");
const midi = require("./midi");
const models = require("./engine/models");

const modelsRoot = () => path.join(app.getPath("userData"), "models");

const UI_ROOT = path.join(__dirname, "..", "src");
const APP_ORIGIN = "app://studio/";
const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm",
    ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".onnx": "application/octet-stream"
};

protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
    // Kitaplıktaki ses dosyaları; <audio> ve fetch için akış ve aralık (Range) isteği gerekir.
    { scheme: "media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

/** `root` altında kalan yolu döndürür, dışarı çıkıyorsa null. Ayraç kontrolü "src-old" gibi kardeş klasörleri engeller. */
function resolveInside(root, rel) {
    const file = path.normalize(path.join(root, rel));
    return file.startsWith(root + path.sep) ? file : null;
}

async function serveFile(file, request, extraHeaders = {}) {
    const res = await net.fetch(pathToFileURL(file).toString(), { headers: request.headers });
    const headers = new Headers(res.headers);
    const type = MIME[path.extname(file).toLowerCase()];
    if (type) headers.set("Content-Type", type);
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function registerProtocols() {
    protocol.handle("app", request => {
        let rel = decodeURIComponent(new URL(request.url).pathname);
        if (rel === "/" || rel === "") rel = "/index.html";
        const file = resolveInside(UI_ROOT, rel);
        if (!file) return new Response("Forbidden", { status: 403 });
        // Çok iş parçacıklı WASM (SharedArrayBuffer) için yalıtım başlıkları.
        return serveFile(file, request, {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
            "Cross-Origin-Resource-Policy": "same-origin"
        });
    });

    // media://lib/<proje id>/<dosya>
    protocol.handle("media", request => {
        const url = new URL(request.url);
        if (url.host !== "lib") return new Response("Not found", { status: 404 });
        const [id, ...rest] = decodeURIComponent(url.pathname).split("/").filter(Boolean);
        const name = rest.join("/");
        if (!library.isValidId(id) || !name || !AUDIO_MIME[path.extname(name).toLowerCase()]) {
            return new Response("Forbidden", { status: 403 });
        }
        const file = resolveInside(library.projectDir(id), name);
        if (!file) return new Response("Forbidden", { status: 403 });
        return serveRange(file, request);
    });
}

const AUDIO_MIME = {
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac", ".ogg": "audio/ogg", ".oga": "audio/ogg",
    ".opus": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".webm": "audio/webm", ".json": "application/json"
};

/** Ses öğesinin süreyi bilip konum atlayabilmesi için Content-Length ve Range (206) desteğiyle dosya sunar. */
async function serveRange(file, request) {
    let size;
    try { size = (await fs.promises.stat(file)).size; } catch { return new Response("Not found", { status: 404 }); }
    const headers = {
        "Content-Type": AUDIO_MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Access-Control-Allow-Origin": APP_ORIGIN.slice(0, -1)
    };
    let start = 0, end = size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
    if (m && (m[1] || m[2])) {
        if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
        else start = Math.max(0, size - Number(m[2]));
        if (start > end || start >= size) {
            return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
        }
        status = 206;
        headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["Content-Length"] = String(end - start + 1);
    const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null;
    return new Response(body, { status, headers });
}

function registerIpc(getWindow) {
    const handle = (channel, fn) => ipcMain.handle(channel, async (event, ...args) => {
        if (!event.senderFrame || !event.senderFrame.url.startsWith(APP_ORIGIN)) throw new Error("Untrusted sender");
        return fn(...args);
    });

    handle("library:list", () => library.list());
    handle("library:get", id => library.get(id));
    handle("library:import", paths => library.importFiles(paths));
    handle("library:pick", async () => {
        const res = await dialog.showOpenDialog(getWindow(), {
            properties: ["openFile", "multiSelections"],
            filters: [{ name: "Audio", extensions: library.AUDIO_EXTENSIONS.map(e => e.slice(1)) }]
        });
        return res.canceled ? { added: [], rejected: [] } : library.importFiles(res.filePaths);
    });
    handle("library:rename", (id, name) => library.rename(id, name));
    handle("library:update-meta", (id, meta) => library.updateMeta(id, meta));
    handle("library:remove", id => library.remove(id));
    handle("library:reveal", id => { shell.openPath(library.projectDir(library.assertId(id))); });

    ipcMain.handle("stems:start", async (event, projectId, options, channels) => {
        if (!event.senderFrame || !event.senderFrame.url.startsWith(APP_ORIGIN)) throw new Error("Untrusted sender");
        const wc = event.sender;
        // Hata kodu IPC'de kaybolmasın diye hata fırlatmak yerine nesne döndürülür.
        try {
            return await stemJobs.start(projectId, options, channels, (ch, payload) => { if (!wc.isDestroyed()) wc.send(ch, payload); });
        } catch (err) {
            return { error: err.code || "FAILED", message: err.message };
        }
    });
    handle("stems:cancel", jobId => stemJobs.cancel(jobId));
    handle("library:update-mix", (id, mix) => library.updateMix(id, mix));

    handle("export:pick", options => exporter.pickTarget(getWindow(), options || {}));
    ipcMain.handle("export:start", (event, job) => {
        if (!event.senderFrame || !event.senderFrame.url.startsWith(APP_ORIGIN)) throw new Error("Untrusted sender");
        const wc = event.sender;
        try {
            return exporter.start(job, (ch, payload) => { if (!wc.isDestroyed()) wc.send(ch, payload); });
        } catch (err) {
            return { error: err.code || "EXPORT_FAILED", message: err.message };
        }
    });
    handle("export:cancel", jobId => exporter.cancel(jobId));
    handle("export:reveal", file => exporter.reveal(file));
    handle("stems:active", () => stemJobs.active());

    ipcMain.handle("midi:start", async (event, projectId, payload) => {
        if (!event.senderFrame || !event.senderFrame.url.startsWith(APP_ORIGIN)) throw new Error("Untrusted sender");
        const wc = event.sender;
        try {
            return await midi.start(projectId, payload, (ch, data) => { if (!wc.isDestroyed()) wc.send(ch, data); });
        } catch (err) {
            return { error: err.code || "MIDI_FAILED", message: err.message };
        }
    });
    handle("midi:cancel", jobId => midi.cancel(jobId));
    handle("midi:active", () => midi.active());
    handle("midi:get", id => library.readMidi(id));
    handle("midi:update", (id, patch) => library.updateMidi(id, patch));
    handle("midi:export", async (id, options) => {
        try { return await midi.exportFile(getWindow(), id, options); }
        catch (err) { return { error: err.code || "MIDI_EXPORT_FAILED", message: err.message }; }
    });
    handle("midi:reveal", file => midi.reveal(file));
    handle("models:status", () => models.status(modelsRoot()));
    handle("models:remove", async id => {
        if (stemJobs.active()) throw Object.assign(new Error("A separation is running"), { code: "BUSY" });
        await models.remove(modelsRoot(), id);
        return models.status(modelsRoot());
    });

    handle("settings:get", () => settings.get());
    handle("settings:set", patch => settings.set(patch));
    handle("app:info", () => ({ version: app.getVersion(), locale: app.getLocale() }));
}

function createWindow() {
    nativeTheme.themeSource = "dark";
    const win = new BrowserWindow({
        width: 1280, height: 820, minWidth: 900, minHeight: 600,
        title: "Relody Studio", backgroundColor: "#121316", show: false,
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#121316", symbolColor: "#a9acb5", height: 40 },
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true, nodeIntegration: false, sandbox: true,
            backgroundThrottling: false, spellcheck: false
        }
    });
    win.setMenu(null);
    win.once("ready-to-show", () => win.show());
    win.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https:/.test(url)) shell.openExternal(url);
        return { action: "deny" };
    });
    // Sürüklenen bir dosya pencereyi o dosyaya götürmesin; sürükle-bırak arayüzde ele alınır.
    win.webContents.on("will-navigate", (event, url) => {
        if (!url.startsWith(APP_ORIGIN)) event.preventDefault();
    });
    win.loadURL(APP_ORIGIN + "index.html");
    if (process.argv.includes("--devtools")) win.webContents.openDevTools({ mode: "detach" });
    return win;
}

// Geliştirme/test: ayrı bir veri klasörüyle çalıştırma.
if (process.env.RELODY_USER_DATA) app.setPath("userData", path.resolve(process.env.RELODY_USER_DATA));

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    let mainWindow = null;
    app.on("second-instance", () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    });

    app.whenReady().then(async () => {
        const root = app.getPath("userData");
        await settings.init(root);
        await library.init(path.join(root, "library"));
        await library.cleanupTemp().catch(err => console.warn("Temp cleanup failed:", err));
        stemJobs.init(modelsRoot());
        registerProtocols();
        session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
            cb(["clipboard-sanitized-write", "fullscreen"].includes(permission)));
        registerIpc(() => mainWindow);
        mainWindow = createWindow();
        mainWindow.on("closed", () => { mainWindow = null; });
        if (process.env.RELODY_CAPTURE) require("./devCapture").run(mainWindow, app);
    });

    app.on("window-all-closed", () => app.quit());
    app.on("will-quit", () => { stemJobs.shutdown(); midi.shutdown(); });
}
