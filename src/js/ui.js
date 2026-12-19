import { t } from "./i18n.js";
export const $ = sel => document.querySelector(sel);

export const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const ICONS = {
    scissors: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="4.5" r="2"/><circle cx="4" cy="11.5" r="2"/><path d="M5.6 5.7 14 12M5.6 10.3 14 4"/></svg>',
    glue: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="5.5" width="5" height="5" rx="1"/><rect x="9.5" y="5.5" width="5" height="5" rx="1"/><path d="M6.5 8h3"/></svg>',
    loop: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4.5h8a2 2 0 0 1 2 2v1M12 11.5H4a2 2 0 0 1-2-2v-1"/><path d="m10.5 2.5 2 2-2 2M5.5 9.5l-2 2 2 2"/></svg>',
    metronome: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4l2.5 11h-9zM8 10.5 12 4"/></svg>',
    play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.2-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z"/></svg>',
    pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="0.8"/><rect x="9.5" y="2.5" width="3" height="11" rx="0.8"/></svg>',
    rename: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z"/></svg>',
    folder: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/></svg>',
    trash: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>',
    upload: '<svg viewBox="0 0 24 24" aria-hidden="true" class="dropzone-icon"><path d="M12 15V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>',
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    split: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h4M6 8l3-4h5M6 8l3 4h5M9 8h5"/></svg>',
    redo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 4v3.5H9.5"/><path d="M12.6 7.5A5 5 0 1 0 13 10"/></svg>',
    download: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10"/></svg>',
    minus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10"/></svg>',
    expand: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>',
    collapse: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6.5h-4v-4M9.5 6.5l4-4M2.5 9.5h4v4M6.5 9.5l-4 4"/></svg>',
    fit: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"/></svg>',
    midi: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M5.5 3v6M8 3v6M10.5 3v6M4.25 9v4M6.75 9v4M9.25 9v4M11.75 9v4"/></svg>',
    undo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 2.5 6l3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.5 6h7a4 4 0 0 1 0 8H7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    redo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10.5 3 3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 6h-7a4 4 0 0 0 0 8H9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>',
    cursor: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v10l2.8-2.6 1.9 4 1.6-.8-1.9-3.9H12z"/></svg>',
    zoomRect: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5M5.5 7h3M7 5.5v3"/></svg>',
    follow: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12"/><path d="M4 5.5 1.8 8 4 10.5M12 5.5 14.2 8 12 10.5"/></svg>',
    grid: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3v10M6.5 3v10M10.5 3v10M14 3v10"/><rect x="3.5" y="5" width="3" height="2" rx=".5"/><rect x="7.5" y="9" width="3" height="2" rx=".5"/></svg>',
    follow: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M3 5l-1.5 3L3 11M13 5l1.5 3L13 11"/></svg>',
    reveal: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/><path d="M8 7v3.5M6.5 8.5 8 7l1.5 1.5"/></svg>',
    chevron: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>',
    crop: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5v9a1 1 0 0 0 1 1h9M1.5 4.5h9a1 1 0 0 1 1 1v9"/></svg>',
    zoomRegion: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11"/><rect x="5.5" y="5.5" width="5" height="5" rx="0.5"/></svg>',
    pencil: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/></svg>',
    eraser: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 13.5h7.5M2.8 9.7l6-6a1.2 1.2 0 0 1 1.7 0l2.8 2.8a1.2 1.2 0 0 1 0 1.7l-5.3 5.3H5.6L2.8 11.4a1.2 1.2 0 0 1 0-1.7z"/><path d="M6.2 6.3l4.5 4.5"/></svg>',
    copy: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/></svg>',
    paste: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="11" rx="1.2"/><path d="M6 3V2h4v1M5.5 7.5h5M5.5 10h3.5"/></svg>',
    legato: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="9" width="4" height="2.5" rx=".6"/><rect x="6.5" y="5" width="4" height="2.5" rx=".6"/><path d="M5.5 10.2h1M10.5 6.2h4"/></svg>',
    detach: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="4.5" width="9.5" height="9" rx="1.2"/><path d="M8.5 2h5.5v5.5M14 2 8 8"/></svg>',
    attach: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.2"/><path d="M10.5 6 6 10.5M6 7v3.5h3.5"/></svg>',
    solo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 9.5V7a5 5 0 0 1 10 0v2.5"/><rect x="2" y="9" width="3" height="4.5" rx="1"/><rect x="11" y="9" width="3" height="4.5" rx="1"/></svg>',
    mute: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.5L8 3.5v9L5 10H2.5z"/><path d="M10.5 6l4 4M14.5 6l-4 4"/></svg>',
    reset: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4v3.5h3.5"/><path d="M3.4 7.5A5 5 0 1 1 3 10"/></svg>',
    volume: '<svg viewBox="0 0 16 16" aria-hidden="true" class="volume-icon"><path d="M2.5 6h2.5L8 3.5v9L5 10H2.5z"/><path d="M10.5 6a3 3 0 0 1 0 4M12.3 4.2a5.5 5.5 0 0 1 0 7.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
};

/* ---------------- Açılır menü ---------------- */

let openMenuState = null;

export function closeMenu() {
    const st = openMenuState;
    if (!st) return;
    openMenuState = null;
    st.el.remove();
    st.doc.removeEventListener("pointerdown", st.onDown, true);
    st.doc.removeEventListener("scroll", st.onScroll, true);
    st.win.removeEventListener("resize", closeMenu);
    st.win.removeEventListener("blur", closeMenu);
    st.restoreFocus?.focus?.({ preventScroll: true });
}

/**
 * Sağ tık / düğme menüsü. items: [{ label, icon?, run(), disabled?, danger?, current? (seçili radyo), shortcut? } | "-" (ayraç)]
 * x, y: istemci koordinatları; doc: menünün açılacağı belge (ayrılmış pencerede o pencerenin belgesi).
 * title: menünün üstündeki soluk başlık.
 * Alt menü: { ..., submenu: [öğeler], submenuTitle? } — üzerine gelince ya da sağ okla açılır; öğeye tıklamak yine run() çalıştırır.
 * stem: öğenin simgesi yerine kanal renginde nokta.
 * Kaydırıcı satırı: { label, slider: { value, min, max, format(v), onInput(v) } }
 */
/** Menü satırları; attr: tıklamada öğeyi bulmak için data-<attr>. */
function itemsHtml(items, attr) {
    const anyIcon = items.some(x => x.icon || x.stem);
    return items.map((it, i) => {
        if (it === "-") return "<hr>";
        if (it.slider) {
            const text = escapeHtml(it.slider.format(it.slider.value));
            return `<label class="ctx-slider"><span>${escapeHtml(it.label)}</span><input type="range" data-slider="${i}" min="${it.slider.min}" max="${it.slider.max}" step="1" value="${it.slider.value}" aria-valuetext="${text}"><output>${text}</output></label>`;
        }
        const radio = it.current !== undefined;
        const icon = it.icon || (it.stem ? `<i class="ctx-dot" data-stem="${escapeHtml(it.stem)}"></i>` : anyIcon ? '<span class="ctx-noicon"></span>' : "");
        return `<button type="button" role="${radio ? "menuitemradio" : "menuitem"}" class="ctx-item${it.danger ? " is-danger" : ""}${it.current ? " is-current" : ""}" data-${attr}="${i}"${radio ? ` aria-checked="${Boolean(it.current)}"` : ""}${it.submenu ? ' aria-haspopup="menu" aria-expanded="false"' : ""}${it.disabled ? " disabled" : ""}>${icon}<span>${escapeHtml(it.label)}</span>${it.shortcut ? `<kbd class="ctx-kbd">${escapeHtml(it.shortcut)}</kbd>` : ""}${it.submenu ? '<span class="ctx-arrow" aria-hidden="true">›</span>' : ""}</button>`;
    }).join("");
}

export function openMenu({ x, y, items, title = "", doc = document, restoreFocus = null, stem = "", onSpace = null }) {
    closeMenu();
    const win = doc.defaultView;
    const el = doc.createElement("div");
    el.className = "ctx-menu";
    if (stem) el.dataset.stem = stem;   // kanal rengi (--c) → hafif gradyan
    el.setAttribute("role", "menu");
    el.innerHTML = (title ? `<div class="ctx-label" title="${escapeHtml(title)}">${escapeHtml(title)}</div>` : "")
        + itemsHtml(items, "i");
    doc.body.appendChild(el);
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, win.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, win.innerHeight - r.height - 8))}px`;
    const buttons = [...el.querySelectorAll(".ctx-item:not(:disabled), .ctx-slider input")];
    el.addEventListener("input", e => {
        const it = items[Number(e.target.dataset.slider)];
        if (!it?.slider) return;
        const v = Number(e.target.value), text = it.slider.format(v);
        e.target.nextElementSibling.textContent = text;
        e.target.setAttribute("aria-valuetext", text);
        it.slider.onInput(v);
    });
    // Alt menü el'in içinde durur: dışarı tıklama, kaydırma ve tuş dinleyicileri onu da kapsar.
    let sub = null, owner = null, timer = 0;
    const closeSub = () => {
        clearTimeout(timer);
        sub?.remove();
        owner?.setAttribute("aria-expanded", "false");
        sub = owner = null;
    };
    const openSub = btn => {
        clearTimeout(timer);
        if (owner === btn) return;
        closeSub();
        const item = items[Number(btn.dataset.i)];
        owner = btn;
        sub = doc.createElement("div");
        sub.className = "ctx-menu ctx-sub";
        sub.setAttribute("role", "menu");
        if (item.submenuTitle) sub.setAttribute("aria-label", item.submenuTitle);
        sub.innerHTML = (item.submenuTitle ? `<div class="ctx-label">${escapeHtml(item.submenuTitle)}</div>` : "") + itemsHtml(item.submenu, "sub");
        el.appendChild(sub);
        btn.setAttribute("aria-expanded", "true");
        // Sağa sığmazsa sola açılır. offset* kullanılır: açılış animasyonunun dönüşümünden etkilenmez.
        const x = el.offsetLeft + el.offsetWidth + sub.offsetWidth + 8 <= win.innerWidth ? el.offsetWidth - 2 : 2 - sub.offsetWidth;
        const y = Math.max(8, Math.min(el.offsetTop + btn.offsetTop - 6, win.innerHeight - sub.offsetHeight - 8));
        sub.style.left = `${x - el.clientLeft}px`;
        sub.style.top = `${y - el.offsetTop - el.clientTop}px`;
    };
    el.addEventListener("pointerover", e => {
        if (sub?.contains(e.target)) return clearTimeout(timer);
        const btn = e.target.closest("[data-i]");
        if (!btn) return;
        if (items[Number(btn.dataset.i)].submenu) return openSub(btn);
        // Gecikme: fare alt menüye çapraz giderken başka satırın üstünden geçebilir.
        clearTimeout(timer);
        timer = setTimeout(closeSub, 300);
    });
    el.addEventListener("click", e => {
        const btn = e.target.closest("[data-i], [data-sub]");
        if (!btn || btn.disabled) return;
        const item = btn.dataset.sub !== undefined ? items[Number(owner.dataset.i)].submenu[Number(btn.dataset.sub)] : items[Number(btn.dataset.i)];
        // Yalnızca alt menü açan öğe (tıklama ya da Enter) menüyü kapatmaz.
        if (item.submenu && !item.run) { openSub(btn); sub.querySelector(".ctx-item:not(:disabled)")?.focus(); return; }
        closeMenu();
        item.run?.();
    });
    el.addEventListener("keydown", e => {
        if (e.target.type === "range") e.stopPropagation();   // sol/sağ ok kaydırıcıda kalsın
        // onSpace verildiyse boşluk odaktaki öğeye basmaz: menü kapanıp oynat/duraklat çalışır (öğe Enter ile seçilir).
        if (e.key === " " && onSpace) { e.preventDefault(); e.stopPropagation(); closeMenu(); onSpace(); return; }
        const active = doc.activeElement, inSub = Boolean(sub?.contains(active));
        const list = inSub ? [...sub.querySelectorAll(".ctx-item:not(:disabled)")] : buttons;
        const i = list.indexOf(active);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
        if (to !== undefined) list[(to + list.length) % list.length]?.focus();
        else if (e.key === "ArrowRight" && !inSub && items[Number(active?.dataset.i)]?.submenu) {
            openSub(active);
            sub.querySelector(".ctx-item:not(:disabled)")?.focus();
        } else if (inSub && (e.key === "ArrowLeft" || e.key === "Escape")) {
            const back = owner;
            closeSub();
            back.focus();
        } else if (e.key === "Escape" || e.key === "Tab") closeMenu();
        else return;
        e.preventDefault();
        e.stopPropagation();
    });
    const onDown = e => { if (!el.contains(e.target)) closeMenu(); };
    doc.addEventListener("pointerdown", onDown, true);
    // Menü sabit konumlu: altındaki sayfa kayarsa ait olduğu öğeden kopar, kapat.
    const onScroll = e => { if (!el.contains(e.target)) closeMenu(); };
    doc.addEventListener("scroll", onScroll, true);
    win.addEventListener("resize", closeMenu);
    win.addEventListener("blur", closeMenu);
    openMenuState = { el, doc, win, onDown, onScroll, restoreFocus };
    buttons[0]?.focus({ preventScroll: true });
}

/* ---------------- Bildirimler ---------------- */

const TOAST_ICONS = {
    success: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 8.5 2.5 2.5L12 5.5"/></svg>',
    error: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4.5v4.25"/><circle cx="8" cy="11.25" r="0.6" fill="currentColor" stroke="none"/></svg>',
    info: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 7.25v4"/><circle cx="8" cy="4.9" r="0.6" fill="currentColor" stroke="none"/></svg>',
    undo: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 3 6l2.5 2.5"/><path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H7"/></svg>'
};
const MAX_TOASTS = 3;
let navigate = null;

/** Bildirime tıklanınca { projectId, section } hedefine gitmek için app.js'in verdiği işlev. */
export function setToastNavigator(fn) { navigate = fn; }

/**
 * Sağ altta kısa bildirim.
 * message: tek satırlık metin; title verilirse ikinci satır (genelde proje adı) olur.
 * opts: { error, kind: "success"|"info"|"error"|"undo", title, go: işlev | { projectId, section },
 *         goLabel, action: { label, run }, key (aynı anahtarlı eski bildirimin yerini alır) }
 */
export function toast(message, opts = {}) {
    const kind = opts.error ? "error" : opts.kind || (opts.title ? "success" : "info");
    const host = $("#toasts");
    if (opts.key) for (const old of host.querySelectorAll(".toast")) if (old.dataset.key === opts.key) old.remove();

    const el = document.createElement("div");
    el.className = `toast is-${kind}`;
    el.setAttribute("role", kind === "error" ? "alert" : "status");
    if (opts.key) el.dataset.key = opts.key;
    const go = typeof opts.go === "function" ? opts.go : opts.go && navigate ? () => navigate(opts.go) : null;
    if (go) el.classList.add("is-link");

    el.innerHTML = `
        <span class="toast-icon">${TOAST_ICONS[kind] || TOAST_ICONS.info}</span>
        <div class="toast-text">
            ${opts.title ? `<strong class="toast-title">${escapeHtml(opts.title)}</strong>` : ""}
            <span class="${opts.title ? "toast-body" : "toast-title"}">${escapeHtml(message)}</span>
        </div>
        <div class="toast-buttons">
            ${opts.action ? `<button class="toast-btn" type="button" data-toast="action">${escapeHtml(opts.action.label)}</button>` : ""}
            ${go ? `<button class="toast-btn is-go" type="button" data-toast="go">${escapeHtml(opts.goLabel || t("toast.open"))}</button>` : ""}
        </div>
        <button class="toast-close" type="button" data-toast="close" title="${escapeHtml(t("common.close"))}" aria-label="${escapeHtml(t("common.close"))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button>`;

    const dismiss = () => {
        if (!el.isConnected || el.classList.contains("is-leaving")) return;
        clearTimeout(timer);
        el.classList.add("is-leaving");
        el.addEventListener("animationend", () => el.remove(), { once: true });
        setTimeout(() => el.remove(), 400);   // animasyon kapalıysa
    };
    el.addEventListener("click", e => {
        const which = e.target.closest("[data-toast]")?.dataset.toast;
        if (which === "close") return dismiss();
        if (which === "action") { opts.action.run(); return dismiss(); }
        // Bildirimin herhangi bir yeri hedefe götürür; metin seçimi tıklama sayılmaz.
        if (go && (which === "go" || !getSelection().toString())) { go(); dismiss(); }
    });

    // Süre: hata ve eylem içerenler daha uzun; üzerine gelince ya da odaklanınca durur.
    const duration = kind === "error" ? 9000 : opts.action || go ? 7000 : 4500;
    let timer = 0, left = duration, started = 0;
    // sticky: iş bitene kadar açık kalır (çağıran kapatır ya da aynı key ile yenisini gösterir).
    const run = () => { if (opts.sticky) return; started = Date.now(); timer = setTimeout(dismiss, left); };
    const pause = () => { clearTimeout(timer); left = Math.max(1500, left - (Date.now() - started)); };
    el.addEventListener("pointerenter", pause);
    el.addEventListener("pointerleave", run);
    el.addEventListener("focusin", pause);
    el.addEventListener("focusout", e => { if (!el.contains(e.relatedTarget)) run(); });

    host.append(el);
    if (opts.sticky) el.dataset.sticky = "";
    const shown = host.querySelectorAll(".toast:not(.is-leaving):not([data-sticky])");
    for (let k = 0; k < shown.length - MAX_TOASTS; k++) shown[k].remove();
    run();
    return { dismiss };
}
