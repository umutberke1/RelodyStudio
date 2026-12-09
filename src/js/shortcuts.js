// Özelleştirilebilir klavye kısayolları: varsayılanlar, olay → kısayol dönüşümü ve ayarlar bölümü.
// Kombinasyonlar "Ctrl+Alt+Shift+Tuş" biçiminde saklanır (ör. "Ctrl+O", "F2", "Space").
import { t } from "./i18n.js";
import { $, escapeHtml, toast } from "./ui.js";

export const ACTIONS = [
    { id: "add", combo: "Ctrl+O", label: "help.add", typing: true },
    { id: "search", combo: "Ctrl+F", label: "help.search", typing: true },
    { id: "undo", combo: "Ctrl+Z", label: "help.undo" },
    { id: "redo", combo: "Ctrl+Y", label: "help.redo" },
    { id: "rename", combo: "F2", label: "help.rename" },
    { id: "remove", combo: "Delete", label: "help.remove" },
    { id: "settings", combo: "Ctrl+,", label: "help.settings", typing: true },
    { id: "help", combo: "F1", label: "help.help", typing: true },
    { id: "play", combo: "Space", label: "shortcuts.play" },
    { id: "regionStart", combo: "I", label: "shortcuts.regionStart" },
    { id: "regionEnd", combo: "O", label: "shortcuts.regionEnd" },
    { id: "playRegion", combo: "Shift+Space", label: "shortcuts.playRegion" },
    { id: "seekBack", combo: "J", label: "shortcuts.seekBack" },
    { id: "seekForward", combo: "L", label: "shortcuts.seekForward" },
    { id: "seekStart", combo: "Ctrl+Home", label: "shortcuts.seekStart" },
    { id: "zoomIn", combo: "+", label: "shortcuts.zoomIn" },
    { id: "zoomOut", combo: "-", label: "shortcuts.zoomOut" },
    { id: "zoomFit", combo: "0", label: "shortcuts.zoomFit" },
    { id: "prevProject", combo: "Alt+ArrowUp", label: "shortcuts.prevProject" },
    { id: "nextProject", combo: "Alt+ArrowDown", label: "shortcuts.nextProject" },
    { id: "goSource", combo: "Alt+1", label: "shortcuts.goSource" },
    { id: "goStems", combo: "Alt+2", label: "shortcuts.goStems" },
    { id: "goMidi", combo: "Alt+3", label: "shortcuts.goMidi" },
    { id: "reveal", combo: "Ctrl+E", label: "shortcuts.reveal" }
];

const PRETTY = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
/** Tuş adını ekranda gösterilecek biçime çevirir (ok tuşları simge olur). */
export const pretty = k => PRETTY[k] ?? k;
export const ACTION_IDS = ACTIONS.map(a => a.id);

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph"]);

/** Klavye olayını kısayol dizgesine çevirir; yalnızca değiştirici tuşa basıldıysa null. */
export function fromEvent(e) {
    if (MODIFIER_KEYS.has(e.key)) return null;
    let key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
    const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && key.length > 1 && "Shift"].filter(Boolean);
    // Shift'li yazdırılabilir tuşlar (ör. "?") zaten kendi karakterini üretir; Ctrl/Alt ile birleşince Shift eklenir.
    if (e.shiftKey && key.length === 1 && (e.ctrlKey || e.altKey)) mods.push("Shift");
    return [...mods, key].join("+");
}

export function combos(custom) {
    const out = {};
    for (const a of ACTIONS) out[a.id] = custom?.[a.id] || a.combo;
    return out;
}

/** Olayın karşılık geldiği eylem kimliği, yoksa null. */
export function actionFor(e, custom) {
    const combo = fromEvent(e);
    if (!combo) return null;
    const map = combos(custom);
    for (const id of ACTION_IDS) if (map[id] === combo) return id;
    // Sabit yedekler: Ctrl+Shift+Z her zaman yineler (kullanıcı başka bir şeye atamadıysa).
    if (combo === "Ctrl+Shift+Z") return "redo";
    return null;
}

/** Yazı yazarken tetiklenebilir mi: yalnızca Ctrl/Alt/F tuşlu ve eylem buna izin veriyorsa. */
export function worksWhileTyping(id, custom) {
    const a = ACTIONS.find(x => x.id === id);
    return !!a?.typing && /Ctrl|Alt|^F\d+$/.test(combos(custom)[id]);
}

export const label = (id, custom) => combos(custom)[id];

/* ---------------- Ayarlar bölümü ---------------- */

const kbd = combo => combo.split(/(?<=.)\+/).map(k => `<kbd>${escapeHtml(pretty(k))}</kbd>`).join('<span class="kbd-plus">+</span>');

let host = null;      // { settings(), saveSettings(patch) }
let capturing = null; // yakalanan eylem kimliği
let rendering = false;

export function render() {
    const list = $("#shortcut-list");
    if (!list) return;
    const custom = host.settings().shortcuts;
    const map = combos(custom);
    rendering = true;   // düğmeler yeniden kurulurken oluşan focusout yakalamayı bitirmesin
    list.innerHTML = ACTIONS.map(a => {
        const changed = map[a.id] !== a.combo;
        const busy = capturing === a.id;
        return `<li class="shortcut-row">
            <span class="shortcut-name">${escapeHtml(t(a.label))}</span>
            <button type="button" class="btn shortcut-key${busy ? " is-capturing" : ""}" data-shortcut="${a.id}" aria-label="${escapeHtml(t(a.label))}: ${escapeHtml(busy ? t("shortcuts.press") : map[a.id].split(/(?<=.)\+/).map(pretty).join("+"))}">${busy ? escapeHtml(t("shortcuts.press")) : kbd(map[a.id])}</button>
            <button type="button" class="btn btn-ghost shortcut-reset" data-shortcut-reset="${a.id}"${changed ? "" : " hidden"}>${escapeHtml(t("shortcuts.reset"))}</button>
        </li>`;
    }).join("");
    rendering = false;
}

async function assign(id, combo) {
    const custom = { ...(host.settings().shortcuts || {}) };
    const map = combos(custom);
    const clash = ACTIONS.find(a => a.id !== id && map[a.id] === combo);
    if (clash) { toast(t("shortcuts.taken", { combo, action: t(clash.label) }), { error: true }); return; }
    const def = ACTIONS.find(a => a.id === id).combo;
    if (combo === def) delete custom[id]; else custom[id] = combo;
    await host.saveSettings({ shortcuts: custom });
}

function stopCapture() {
    capturing = null;
    window.removeEventListener("keydown", onCaptureKey, true);
    render();
}

function onCaptureKey(e) {
    // Yakalama sürerken uygulamanın diğer kısayolları (F1 dahil) çalışmasın.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") { stopCapture(); return; }
    const combo = fromEvent(e);
    if (!combo) return;
    const id = capturing;
    stopCapture();
    assign(id, combo).then(render);
}

export function init(hooks) {
    host = hooks;
    const list = $("#shortcut-list");
    list.addEventListener("click", async e => {
        const reset = e.target.closest("[data-shortcut-reset]")?.dataset.shortcutReset;
        if (reset) {
            const custom = { ...(host.settings().shortcuts || {}) };
            delete custom[reset];
            await host.saveSettings({ shortcuts: custom });
            render();
            return;
        }
        const id = e.target.closest("[data-shortcut]")?.dataset.shortcut;
        if (!id) return;
        if (capturing) stopCapture();
        capturing = id;
        window.addEventListener("keydown", onCaptureKey, true);
        render();
        list.querySelector(`[data-shortcut="${id}"]`)?.focus();
    });
    list.addEventListener("focusout", e => {
        if (!rendering && capturing && e.target.dataset?.shortcut === capturing) stopCapture();
    });
    $("#shortcut-reset-all").addEventListener("click", async () => {
        await host.saveSettings({ shortcuts: {} });
        render();
    });
}
