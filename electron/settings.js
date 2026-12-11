const fs = require("fs/promises");
const path = require("path");

const DEFAULTS = { language: null, sidebarWidth: 288, device: "auto", stemModel: "htdemucs", stemMode: "4", customStems: ["vocals", "drums"],
    midi: { sensitivity: 50, minNoteMs: 80, mono: true, cleanHarmonics: true, velocityFromLevel: true },
    importMode: "link", libraryRoot: null, autoUpdate: true, onboarded: false, snapToBeat: false, theme: "system", shortcuts: {} };
// src/js/shortcuts.js içindeki ACTIONS ile aynı olmalı; burada olmayan atama kaydedilmez (testle denetlenir).
const SHORTCUT_ACTIONS = ["add", "search", "undo", "redo", "rename", "remove", "settings", "help", "play", "regionStart", "regionEnd",
    "playRegion", "seekBack", "seekForward", "seekStart", "zoomIn", "zoomOut", "zoomFit", "prevProject", "nextProject",
    "goSource", "goStems", "goMidi", "reveal"];
const LANGUAGES = ["tr", "en"];
const DEVICES = ["auto", "cpu"];
const STEM_MODELS = ["spleeter-2", "spleeter-4", "htdemucs"];
const STEM_MODES = ["2", "3", "4", "custom"];
const SOURCES = ["vocals", "drums", "bass", "other"];

let file = null;
let current = { ...DEFAULTS };

async function init(dir) {
    file = path.join(dir, "settings.json");
    try {
        current = sanitize({ ...DEFAULTS, ...JSON.parse(await fs.readFile(file, "utf8")) });
    } catch {
        current = { ...DEFAULTS };
    }
}

function sanitize(s) {
    const pick = (v, list, def) => (list.includes(v) ? v : def);
    const custom = Array.isArray(s.customStems) ? [...new Set(s.customStems.filter(k => SOURCES.includes(k)))] : [];
    return {
        language: LANGUAGES.includes(s.language) ? s.language : null,
        sidebarWidth: Number.isFinite(s.sidebarWidth) ? Math.min(480, Math.max(220, Math.round(s.sidebarWidth))) : DEFAULTS.sidebarWidth,
        device: pick(s.device, DEVICES, DEFAULTS.device),
        stemModel: pick(s.stemModel, STEM_MODELS, DEFAULTS.stemModel),
        stemMode: pick(s.stemMode, STEM_MODES, DEFAULTS.stemMode),
        customStems: custom.length >= 2 && custom.length <= 3 ? custom : DEFAULTS.customStems,
        midi: sanitizeMidi(s.midi),
        importMode: pick(s.importMode, ["link", "copy"], DEFAULTS.importMode),
        libraryRoot: typeof s.libraryRoot === "string" && path.isAbsolute(s.libraryRoot) ? s.libraryRoot : null,
        autoUpdate: typeof s.autoUpdate === "boolean" ? s.autoUpdate : DEFAULTS.autoUpdate,
        onboarded: s.onboarded === true,
        snapToBeat: typeof s.snapToBeat === "boolean" ? s.snapToBeat : DEFAULTS.snapToBeat,
        theme: ["system", "dark", "light"].includes(s.theme) ? s.theme : DEFAULTS.theme,
        shortcuts: sanitizeShortcuts(s.shortcuts)
    };
}

// Yalnızca bilinen eylemler ve "Ctrl+Alt+Shift+Tuş" biçimindeki kombinasyonlar; yinelenen atamalar atılır.
function sanitizeShortcuts(m) {
    const out = {}, used = new Set();
    if (!m || typeof m !== "object") return out;
    for (const id of SHORTCUT_ACTIONS) {
        const v = m[id];
        if (typeof v !== "string" || v.length > 32 || !/^(?:(?:Ctrl|Alt|Shift)\+)*\S{1,12}$/.test(v) || used.has(v)) continue;
        used.add(v);
        out[id] = v;
    }
    return out;
}

function sanitizeMidi(m) {
    const d = DEFAULTS.midi;
    const num = (v, min, max, def) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def);
    return {
        sensitivity: num(m?.sensitivity, 0, 100, d.sensitivity),
        minNoteMs: num(m?.minNoteMs, 30, 500, d.minNoteMs),
        mono: typeof m?.mono === "boolean" ? m.mono : d.mono,
        cleanHarmonics: typeof m?.cleanHarmonics === "boolean" ? m.cleanHarmonics : d.cleanHarmonics,
        velocityFromLevel: typeof m?.velocityFromLevel === "boolean" ? m.velocityFromLevel : d.velocityFromLevel
    };
}

const get = () => ({ ...current, customStems: [...current.customStems], midi: { ...current.midi }, shortcuts: { ...current.shortcuts } });

async function set(patch) {
    if (!patch || typeof patch !== "object") throw new Error("Invalid settings");
    current = sanitize({ ...current, ...patch });
    const tmp = file + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(current, null, 2), "utf8");
    await fs.rename(tmp, file);
    return get();
}

module.exports = { init, get, set, LANGUAGES };
