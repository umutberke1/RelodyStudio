const fs = require("fs/promises");
const path = require("path");

const DEFAULTS = { language: null, sidebarWidth: 288 };
const LANGUAGES = ["tr", "en"];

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
    return {
        language: LANGUAGES.includes(s.language) ? s.language : null,
        sidebarWidth: Number.isFinite(s.sidebarWidth) ? Math.min(480, Math.max(220, Math.round(s.sidebarWidth))) : DEFAULTS.sidebarWidth
    };
}

const get = () => ({ ...current });

async function set(patch) {
    if (!patch || typeof patch !== "object") throw new Error("Invalid settings");
    current = sanitize({ ...current, ...patch });
    const tmp = file + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(current, null, 2), "utf8");
    await fs.rename(tmp, file);
    return get();
}

module.exports = { init, get, set, LANGUAGES };
