const fs = require("fs/promises");
const path = require("path");

const DEFAULTS = { language: null, sidebarWidth: 288, device: "auto", stemModel: "htdemucs", stemMode: "4", customStems: ["vocals", "drums"] };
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
        customStems: custom.length >= 2 && custom.length <= 3 ? custom : DEFAULTS.customStems
    };
}

const get = () => ({ ...current, customStems: [...current.customStems] });

async function set(patch) {
    if (!patch || typeof patch !== "object") throw new Error("Invalid settings");
    current = sanitize({ ...current, ...patch });
    const tmp = file + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(current, null, 2), "utf8");
    await fs.rename(tmp, file);
    return get();
}

module.exports = { init, get, set, LANGUAGES };
