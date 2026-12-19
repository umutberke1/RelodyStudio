const { app, BrowserWindow, protocol, net, session, shell, ipcMain, dialog, nativeTheme, clipboard, crashReporter } = require("electron");
const os = require("os");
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
const soundfonts = require("./soundfonts");
const logger = require("./logger");
const updater = require("./updater");

// Geliştirme/test kancaları (ekran yakalama, yerel güncelleme sunucusu, dışa aktarma klasörü) dağıtılan
// sürümde ortam değişkeniyle açılamasın: güncelleme kaynağı değiştirilemez, sayfaya kod çalıştırılamaz.
if (app.isPackaged) {
    for (const key of ["RELODY_CAPTURE", "RELODY_CAPTURE_STEPS", "RELODY_UPDATE_FEED", "RELODY_EXPORT_DIR"]) delete process.env[key];
}

// Veri konumları (Windows kuralları):
//   %APPDATA%\Relody Studio\settings.json        dolaşan kullanıcı ayarları (küçük)
//   %LOCALAPPDATA%\Relody Studio\Models          indirilen ayırma modelleri (büyük, makineye özel)
//   %LOCALAPPDATA%\Relody Studio\Soundfonts        indirilen "Gerçekçi ses" kayıtları
//   %LOCALAPPDATA%\Relody Studio\Cache           Chromium önbellekleri
//   Belgeler\Relody Studio\Projects\...           kullanıcının kitaplığı (ayarlardan değiştirilebilir)
// RELODY_USER_DATA verilirse (geliştirme/test) hepsi o klasörün altında toplanır.
const devData = process.env.RELODY_USER_DATA ? path.resolve(process.env.RELODY_USER_DATA) : null;
const localRoot = () => path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "Relody Studio");
const modelsRoot = () => (devData ? path.join(devData, "models") : path.join(localRoot(), "Models"));
const logsRoot = () => (devData ? path.join(devData, "logs") : path.join(localRoot(), "Logs"));
const defaultLibraryRoot = () => (devData ? path.join(devData, "Relody Studio") : path.join(app.getPath("documents"), "Relody Studio"));

const UI_ROOT = path.join(__dirname, "..", "src");
const APP_ORIGIN = "app://studio/";
const MIDI_WINDOW_URL = APP_ORIGIN + "midi-window.html";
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

    // media://lib/<proje id>/source       → kaynak ses (bağlıysa orijinal konumundan)
    // media://lib/<proje id>/<göreli yol>  → proje klasöründeki dosya (Stems/Vocals.flac)
    protocol.handle("media", async request => {
        const url = new URL(request.url);
        if (url.host !== "lib") return new Response("Not found", { status: 404 });
        const [id, ...rest] = decodeURIComponent(url.pathname).split("/").filter(Boolean);
        const name = rest.join("/");
        if (!library.isValidId(id) || !name) return new Response("Forbidden", { status: 403 });
        let file;
        try {
            file = name === "source"
                ? library.sourcePath(await library.readProject(id))
                : resolveInside(library.projectDir(id), name);
        } catch {
            return new Response("Not found", { status: 404 });
        }
        if (!file || !AUDIO_MIME[path.extname(file).toLowerCase()]) return new Response("Forbidden", { status: 403 });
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

function registerIpc(getWindow, onRendererReady) {
    const handle = (channel, fn) => ipcMain.handle(channel, async (event, ...args) => {
        if (!event.senderFrame || !event.senderFrame.url.startsWith(APP_ORIGIN)) throw new Error("Untrusted sender");
        return fn(...args);
    });

    handle("app:ready", () => onRendererReady());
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
    handle("library:reveal-source", async id => {
        // Kopyalanmış projede önce orijinal dosyayı (hâlâ yerindeyse), yoksa kitaplıktaki kopyayı göster.
        const project = await library.readProject(id);
        const origin = project.source.originDir && path.join(project.source.originDir, project.source.originalName || "");
        const exists = origin && await require("fs/promises").stat(origin).then(st => st.isFile(), () => false);
        shell.showItemInFolder(exists ? origin : library.sourcePath(project));
    });
    handle("library:relink", async id => {
        const project = await library.readProject(id);
        const res = await dialog.showOpenDialog(getWindow(), {
            defaultPath: path.dirname(library.sourcePath(project)),
            properties: ["openFile"],
            filters: [{ name: "Audio", extensions: library.AUDIO_EXTENSIONS.map(e => e.slice(1)) }]
        });
        return res.canceled || !res.filePaths[0] ? null : library.relink(id, res.filePaths[0]);
    });
    handle("library:info", () => ({ root: library.getRoot(), isDefault: library.getRoot() === defaultLibraryRoot() }));
    handle("library:open-root", () => shell.openPath(library.getRoot()));
    handle("library:relocate", async () => {
        if (stemJobs.active() || midi.active()) throw Object.assign(new Error("A job is running"), { code: "BUSY" });
        const res = await dialog.showOpenDialog(getWindow(), { defaultPath: library.getRoot(), properties: ["openDirectory", "createDirectory"] });
        if (res.canceled || !res.filePaths[0]) return null;
        const out = await library.relocate(res.filePaths[0]);
        await settings.set({ libraryRoot: out.root === defaultLibraryRoot() ? null : out.root });
        return out;
    });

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
    handle("library:update-region", (id, region) => library.updateRegion(id, region));
    handle("library:update-stem-region", (id, region) => library.updateStemRegion(id, region));
    // Kaynağın temposu: 22 050 Hz tek kanal örnekler (arayüz çözer). Sonuç projeye kaydedilir.
    handle("analysis:tempo", async (id, samples) => {
        if (!(samples instanceof Float32Array) || samples.length > 22050 * 3600) throw new Error("Invalid audio");
        const tempo = await new Promise((resolve, reject) => {
            const { Worker } = require("worker_threads");
            const w = new Worker(path.join(__dirname, "engine", "tempoWorker.js"), { workerData: { samples, sampleRate: 22050 } });
            w.once("message", resolve);
            w.once("error", reject);
        });
        return library.updateMeta(id, { tempo: tempo || { bpm: null } });
    });

    handle("export:pick", async options => {
        const dir = library.isValidId(options?.projectId) ? await library.exportsDir(options.projectId).catch(() => "") : "";
        return exporter.pickTarget(getWindow(), options || {}, dir);
    });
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
    // Notalar dosyası silinmişse: yedekten geri yükle ya da MIDI kaydını kaldır.
    const recover = fn => async id => {
        if (midi.active()?.projectId === id) return { error: "MIDI_BUSY" };
        try { return { project: await fn(id) }; }
        catch (err) { return { error: err.code || "MIDI_FAILED", message: err.message }; }
    };
    handle("midi:restore", recover(library.restoreMidi));
    handle("midi:forget", recover(library.forgetMidi));
    // Stem dosyaları silinmişse: kalanlarla devam et ya da stem kaydını kaldır.
    const recoverStems = fn => async id => {
        if (stemJobs.active()?.projectId === id) return { error: "BUSY" };
        try { return { project: await fn(id) }; }
        catch (err) { return { error: err.code || "FAILED", message: err.message }; }
    };
    handle("stems:drop-missing", recoverStems(library.dropMissingStems));
    handle("stems:forget", recoverStems(library.forgetStems));
    handle("midi:export", async (id, options) => {
        try { return await midi.exportFile(getWindow(), id, options); }
        catch (err) { return { error: err.code || "MIDI_EXPORT_FAILED", message: err.message }; }
    });
    handle("midi:import", async id => {
        try { return await midi.importFile(getWindow(), id); }
        catch (err) { return { error: err.code || "MIDI_IMPORT_FAILED", message: err.message }; }
    });
    const studio = fn => async (...args) => {
        try { return { project: await fn(...args) }; }
        catch (err) { return { error: err.code || "FAILED", message: err.message }; }
    };
    handle("studio:create", studio(library.createComposition));
    handle("studio:save", studio(library.updateArrangement));
    handle("midi:addTrack", async (id, track, opts) => {
        if (midi.active()?.projectId === id) return { error: "MIDI_BUSY" };
        try { return await library.addMidiTrack(id, track, opts); }
        catch (err) { return { error: err.code || "MIDI_FAILED", message: err.message }; }
    });
    handle("midi:reveal", file => midi.reveal(file));
    handle("soundfont:get", async program => {
        const root = devData ? path.join(devData, "soundfonts") : path.join(localRoot(), "Soundfonts");
        try { return { data: await soundfonts.get(root, program) }; }
        catch (err) { console.warn("Soundfont download failed:", err.message); return { message: err.message }; }
    });
    handle("models:status", () => models.status(modelsRoot()));
    handle("models:remove", async id => {
        if (stemJobs.active()) throw Object.assign(new Error("A separation is running"), { code: "BUSY" });
        await models.remove(modelsRoot(), id);
        return models.status(modelsRoot());
    });

    handle("settings:get", () => settings.get());
    handle("settings:set", async patch => {
        const next = await settings.set(patch);
        // Tema Electron'a da bildirilir: prefers-color-scheme, başlık çubuğu ve pencere zemini buna uyar.
        if (nativeTheme.themeSource !== next.theme) nativeTheme.themeSource = next.theme;
        return next;
    });
    handle("app:info", () => ({ version: app.getVersion(), locale: app.getLocale() }));

    // Arayüz hataları kayda yazılır; aşırı yazmayı önlemek için dakikada en fazla 50 satır.
    let rendererLogs = 0;
    setInterval(() => { rendererLogs = 0; }, 60_000).unref();
    handle("log:renderer", (level, message) => {
        if (++rendererLogs > 50) return;
        logger.write(level === "error" ? "error" : "warn", [`[ui] ${String(message).slice(0, 4000)}`]);
    });
    handle("diag:copy", async () => { clipboard.writeText(await diagnostics()); return true; });
    handle("diag:logs", () => shell.openPath(logger.getDir()));

    handle("update:state", () => updater.getState());
    handle("update:check", () => updater.check());
    handle("update:install", () => {
        // Süren bir ayırma ya da dönüştürme yarıda kesilmesin.
        if (stemJobs.active() || midi.active()) return { error: "BUSY" };
        return { ok: updater.install() };
    });
    handle("app:licenses", () => {
        const dir = app.isPackaged ? path.join(process.resourcesPath, "licenses") : path.join(__dirname, "..", "resources", "licenses");
        return shell.openPath(path.join(dir, "THIRD_PARTY_NOTICES.txt"));
    });
}

/** Destek için düz metin tanılama özeti; kullanıcı adı içeren yollar kısaltılır. */
async function diagnostics() {
    const gpu = await app.getGPUInfo("basic").catch(() => null);
    // Yalnızca adı bilinen fiziksel kartlar (Microsoft yazılım işleyicisi hariç).
    const gpus = (gpu?.gpuDevice || [])
        .filter(d => d.deviceString && d.vendorId !== 0x1414)
        .map(d => `${d.deviceString}${d.active ? " (active)" : ""}${d.driverVersion ? `, driver ${d.driverVersion}` : ""}`);
    const s = settings.get();
    const projects = await library.list().catch(() => []);
    const modelStatus = await models.status(modelsRoot()).catch(() => ({}));
    const lines = [
        `Relody Studio ${app.getVersion()}${app.isPackaged ? "" : " (development)"}`,
        `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
        `ONNX Runtime ${require("onnxruntime-node/package.json").version}`,
        `Windows ${os.release()} ${os.arch()} · ${os.cpus()[0]?.model?.trim()} × ${os.availableParallelism()} · RAM ${Math.round(os.totalmem() / 2 ** 30)} GB`,
        `GPU: ${gpus.join("; ") || "unknown"}`,
        `Language ${s.language || "system"} (${app.getLocale()}) · device ${s.device} · import ${s.importMode} · auto-update ${s.autoUpdate}`,
        `Library: ${projects.length} project(s), ${projects.filter(p => p.source.available === false && p.kind !== "composition").length} missing source, ${projects.filter(p => p.stems).length} with stems`,
        `Models: ${Object.entries(modelStatus).map(([id, m]) => `${id} ${m.downloaded ? "ready" : "not downloaded"}`).join(", ")}`,
        `Update: ${JSON.stringify(updater.getState())}`,
        "",
        "Recent log:",
        ...logger.recentLines().slice(-150)
    ];
    return logger.redact(lines.join("\n"));
}

const APP_ICON = path.join(__dirname, "..", "src", "assets", "app-icon.png");
const SPLASH_MIN_MS = 700;      // açılış ekranı bir anlık yanıp sönmesin
const SPLASH_MAX_MS = 15000;    // arayüz hazır sinyali gelmese de pencere açılsın

/** Başlık çubuğu ve pencere zemini; tokens.css'teki --surface-0 ve --text-2 ile aynı. */
function themeColors() {
    return nativeTheme.shouldUseDarkColors
        ? { background: "#1d1b21", overlay: { color: "#1d1b21", symbolColor: "#d1cdd4" } }
        : { background: "#ece8f8", overlay: { color: "#ece8f8", symbolColor: "#5b5680" } };
}

/** Ayarlar ve kütüphane yüklenirken gösterilen çerçevesiz açılış ekranı. */
function createSplash() {
    const splash = new BrowserWindow({
        width: 440, height: 300, frame: false, resizable: false, maximizable: false, fullscreenable: false,
        show: false, center: true, backgroundColor: "#120f1c", title: "Relody Studio", icon: APP_ICON,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    splash.setMenu(null);
    splash.once("ready-to-show", () => splash.show());
    splash.loadFile(path.join(__dirname, "..", "src", "splash.html"), { query: { v: app.getVersion() } });
    return splash;
}

function createWindow() {
    // Tema, açılışta settings.theme'den zaten uygulanır; burada sabit koyu yapılmaz.
    const win = new BrowserWindow({
        width: 1280, height: 820, minWidth: 900, minHeight: 600,
        title: "Relody Studio", backgroundColor: themeColors().background, show: false, icon: APP_ICON,
        titleBarStyle: "hidden",
        titleBarOverlay: { ...themeColors().overlay, height: 40 },
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            contextIsolation: true, nodeIntegration: false, sandbox: true,
            backgroundThrottling: false, spellcheck: false
        }
    });
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(({ url }) => {
        // Ayrılabilir MIDI düzenleyicisi: aynı kökenden açılan ikinci pencere (başka monitöre taşınabilir).
        // Arayüz bu pencerenin belgesini doğrudan doldurur; pencerenin kendi betiği yoktur.
        if (url === MIDI_WINDOW_URL) {
            return {
                action: "allow",
                overrideBrowserWindowOptions: {
                    width: 1280, height: 820, minWidth: 720, minHeight: 480,
                    title: "Relody Studio · MIDI", backgroundColor: themeColors().background, icon: APP_ICON,
                    titleBarStyle: "hidden", titleBarOverlay: { ...themeColors().overlay, height: 40 },
                    autoHideMenuBar: true
                }
            };
        }
        // Yalnızca geçerli https adresleri tarayıcıda açılır; file:, javascript: vb. reddedilir.
        try { if (new URL(url).protocol === "https:") shell.openExternal(url); } catch { /* geçersiz adres */ }
        return { action: "deny" };
    });
    win.webContents.on("did-create-window", child => {
        child.setMenu(null);
        // Pencerenin ilk yüklemesi de gezinme sayılır: yalnızca MIDI sayfasına izin ver.
        child.webContents.on("will-navigate", event => { if (event.url !== MIDI_WINDOW_URL) event.preventDefault(); });
        child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        const sync = () => { if (!child.isDestroyed()) { child.setTitleBarOverlay(themeColors().overlay); child.setBackgroundColor(themeColors().background); } };
        nativeTheme.on("updated", sync);
        child.on("closed", () => nativeTheme.off("updated", sync));
    });
    // Ana pencere kapanınca ayrılmış düzenleyici de kapanır (uygulama açık kalmasın).
    win.on("closed", () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.close(); });
    // Sürüklenen bir dosya pencereyi o dosyaya götürmesin; sürükle-bırak arayüzde ele alınır.
    win.webContents.on("will-navigate", (event, url) => {
        if (!url.startsWith(APP_ORIGIN)) event.preventDefault();
    });
    win.loadURL(APP_ORIGIN + "index.html");
    if (!app.isPackaged && process.argv.includes("--devtools")) win.webContents.openDevTools({ mode: "detach" });
    return win;
}

// Geliştirme/test: ayrı bir veri klasörüyle çalıştırma. Aksi hâlde önbellekler dolaşan profile değil
// makineye özel LOCALAPPDATA'ya yazılır.
if (devData) app.setPath("userData", devData);
else app.setPath("sessionData", path.join(localRoot(), "Cache"));
logger.init(logsRoot());
// Çökme dökümleri yalnızca yerelde tutulur (hiçbir yere gönderilmez).
app.setPath("crashDumps", path.join(devData || localRoot(), "Crashes"));
crashReporter.start({ uploadToServer: false });
app.on("render-process-gone", (_e, _wc, details) => console.error("Renderer gone:", details.reason, details.exitCode));
app.on("child-process-gone", (_e, details) => {
    if (details.reason !== "clean-exit" && details.reason !== "killed") console.error("Child process gone:", details.type, details.name || "", details.reason, details.exitCode);
});

/**
 * 0.1 öncesi düzenden taşıma: %APPDATA%\relody-studio\{settings.json, models, library}
 * (geliştirme verisinde <veri>\library). Her açılışta güvenle tekrar çalışabilir.
 */
async function migrateLegacyData() {
    const fsp = fs.promises;
    const exists = p => fs.existsSync(p);
    const legacy = devData ? null : path.join(app.getPath("appData"), "relody-studio");
    if (legacy && exists(path.join(legacy, "models"))) {
        await fsp.mkdir(modelsRoot(), { recursive: true });
        for (const name of await fsp.readdir(path.join(legacy, "models"))) {
            const to = path.join(modelsRoot(), name);
            if (!exists(to)) await fsp.rename(path.join(legacy, "models", name), to).catch(err => console.warn("Model move failed:", err.message));
        }
        await fsp.rm(path.join(legacy, "models"), { recursive: true, force: true }).catch(() => {});
    }
    for (const dir of [legacy && path.join(legacy, "library"), devData && path.join(devData, "library")].filter(Boolean)) {
        // Windows'ta "library" ile yeni kökteki klasörler çakışmasın diye yalnızca eski proje klasörleri okunur.
        if (exists(dir) && !library.getRoot().toLowerCase().startsWith(dir.toLowerCase())) {
            const n = await library.migrateLegacy(dir);
            if (n) console.log(`Migrated ${n} project(s) from ${dir}`);
        }
    }
}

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
        const splashStarted = Date.now();
        let splash = process.env.RELODY_CAPTURE ? null : createSplash();
        // Arayüz ilk çizimini yapıp kütüphaneyi yükleyince ("app:ready") ana pencere açılır.
        const reveal = () => {
            if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
            setTimeout(() => {
                if (!mainWindow || mainWindow.isDestroyed()) return;
                mainWindow.show();
                console.log(`Window shown ${Date.now() - splashStarted} ms after launch`);
                if (splash && !splash.isDestroyed()) splash.destroy();
                splash = null;
            }, Math.max(0, SPLASH_MIN_MS - (Date.now() - splashStarted)));
        };
        const legacySettings = !devData && path.join(app.getPath("appData"), "relody-studio", "settings.json");
        if (legacySettings && fs.existsSync(legacySettings) && !fs.existsSync(path.join(app.getPath("userData"), "settings.json"))) {
            await fs.promises.mkdir(app.getPath("userData"), { recursive: true });
            await fs.promises.copyFile(legacySettings, path.join(app.getPath("userData"), "settings.json"));
        }
        await settings.init(app.getPath("userData"));
        await library.init(settings.get().libraryRoot || defaultLibraryRoot(), {
            importMode: () => settings.get().importMode,
            isBusy: id => stemJobs.active()?.projectId === id || midi.active()?.projectId === id
        });
        await migrateLegacyData().catch(err => console.error("Legacy migration failed:", err));
        await library.cleanupTemp().catch(err => console.warn("Temp cleanup failed:", err));
        stemJobs.init(modelsRoot());
        registerProtocols();
        session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
            cb(["clipboard-sanitized-write", "fullscreen"].includes(permission)));
        registerIpc(() => mainWindow, reveal);
        nativeTheme.themeSource = settings.get().theme;
        mainWindow = createWindow();
        mainWindow.on("closed", () => { mainWindow = null; });
        mainWindow.webContents.once("did-fail-load", reveal);
        setTimeout(reveal, SPLASH_MAX_MS);
        nativeTheme.on("updated", () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            mainWindow.setTitleBarOverlay(themeColors().overlay);
            mainWindow.setBackgroundColor(themeColors().background);
        });
        // Açılış ekranı kapatılırsa uygulama da kapanır (ana pencere henüz görünmüyorken).
        splash?.on("closed", () => { if (mainWindow && !mainWindow.isVisible() && splash) app.quit(); splash = null; });
        updater.init({
            enabled: () => settings.get().autoUpdate,
            onState: st => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("update:event", st); }
        });
        console.log(`Relody Studio ${app.getVersion()} started${app.isPackaged ? "" : " (development)"}`);
        if (process.env.RELODY_CAPTURE) require("./devCapture").run(mainWindow, app);
    });

    app.on("window-all-closed", () => app.quit());
    app.on("will-quit", () => { stemJobs.shutdown(); midi.shutdown(); });
}
