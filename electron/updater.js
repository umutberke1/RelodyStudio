// Otomatik güncelleme (electron-updater, NSIS). Yalnızca paketlenmiş uygulamada çalışır; geliştirmede
// RELODY_UPDATE_FEED (yerel bir "generic" sunucu adresi) ile denenebilir.
//
// Akış: açılıştan kısa süre sonra ve her 6 saatte bir denetle → varsa arka planda indir → arayüze "hazır" bildir.
// Kurulum ya kullanıcı "Yeniden başlat" deyince ya da uygulama kapanırken yapılır; süren bir iş varsa ertelenir.
const { app } = require("electron");

const CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 6 * 3600_000;

let updater = null;
let notify = () => {};
let timer = null;
// idle | disabled | checking | available | downloading | ready | latest | error
let state = { status: "idle", version: null, percent: 0, error: null, checkedAt: null };

function set(patch) {
    state = { ...state, ...patch };
    notify(state);
}

function load() {
    if (updater) return updater;
    const devFeed = process.env.RELODY_UPDATE_FEED;
    if (!app.isPackaged && !devFeed) return null;
    ({ autoUpdater: updater } = require("electron-updater"));
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = app.isPackaged;
    updater.allowPrerelease = false;
    updater.logger = null;
    if (devFeed) {
        // Paketlenmemiş uygulamada electron-updater yapılandırmayı bir dosyadan okur.
        const file = require("path").join(require("os").tmpdir(), "relody-dev-app-update.yml");
        require("fs").writeFileSync(file, `provider: generic
url: ${devFeed}
updaterCacheDirName: relody-studio-updater-dev
`);
        updater.forceDevUpdateConfig = true;
        updater.updateConfigPath = file;
    }
    updater.on("checking-for-update", () => set({ status: "checking", error: null }));
    updater.on("update-available", info => set({ status: "downloading", version: info.version, percent: 0 }));
    updater.on("update-not-available", () => set({ status: "latest", version: null, checkedAt: Date.now() }));
    updater.on("download-progress", p => set({ status: "downloading", percent: Math.round(p.percent) }));
    updater.on("update-downloaded", info => set({ status: "ready", version: info.version, percent: 100, checkedAt: Date.now() }));
    updater.on("error", err => {
        console.warn("Update failed:", err?.message);
        // İndirilmiş bir güncelleme varsa sonraki denetimin hatası onu gizlemesin.
        if (state.status !== "ready") set({ status: "error", error: err?.code || "UPDATE_FAILED", checkedAt: Date.now() });
    });
    return updater;
}

async function check() {
    const u = load();
    if (!u) { set({ status: "disabled" }); return state; }
    if (["checking", "downloading", "ready"].includes(state.status)) return state;
    try {
        await u.checkForUpdates();
    } catch {
        // "error" olayı durumu zaten günceller.
    }
    return state;
}

/**
 * onState(state): arayüze gönderilir. enabled(): ayarlardaki "otomatik denetle".
 */
function init({ onState, enabled }) {
    notify = onState;
    if (!app.isPackaged && !process.env.RELODY_UPDATE_FEED) { state.status = "disabled"; return; }
    const auto = () => { if (enabled()) check(); };
    // Modülün yüklenmesi ana süreci yüzlerce ms kilitler (media:// istekleri de burada sunulur). Bunu
    // kullanıcı bir şarkı açarken (15 sn sonra) değil, açılış ekranı görünürken yap.
    setImmediate(() => { if (enabled()) try { load(); } catch { /* denetim sırasında yeniden denenir */ } });
    setTimeout(auto, CHECK_DELAY_MS).unref?.();
    timer = setInterval(auto, CHECK_INTERVAL_MS);
    timer.unref?.();
}

/** İndirilen güncellemeyi kurar ve uygulamayı yeniden başlatır. */
function install() {
    if (state.status !== "ready" || !updater) return false;
    // isSilent: kurulum sihirbazını göstermeden; isForceRunAfter: bitince uygulamayı yeniden aç.
    setImmediate(() => updater.quitAndInstall(true, true));
    return true;
}

const getState = () => state;

module.exports = { init, check, install, getState };
