// Akor menüsü: bir akor hücresine odaklanınca altında tonun akorları açılır; tıklayınca hücreye yazılır.
// Klavyeyle yazma aynen çalışır (menü yalnızca fare içindir, Esc kapatır). Hem "MIDI oluştur" akor şemasında
// hem Stüdyo denetçisinde kullanılır; hücreyi işlemek çağıranın işidir.
import { t } from "./i18n.js";
import { escapeHtml } from "./ui.js";
import { diatonicChords } from "./midiGenerate.js";

/** Hücreye yazar (append: ikinci akor olarak ekler; hücre başına en çok iki akor). */
export function insertChord(input, chord, append) {
    const cur = input.value.trim();
    input.value = append && cur && !/[\s,]/.test(cur) ? `${cur},${chord}` : chord;
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * root içindeki selector'e uyan hücrelere akor menüsü bağlar.
 * host: menünün ekleneceği yer (modal pencerede pencerenin kendisi); keyMode(): { key, mode }; onPick(hücre, akor, shift).
 */
export function attachChordMenu({ root, host, selector, keyMode, onPick, hint = "chordPicker.hint" }) {
    let menu = null;
    const hide = () => { menu?.remove(); menu = null; };
    const show = input => {
        hide();
        const { key, mode } = keyMode(), list = diatonicChords(key, mode);
        const cols = ["triad", "sixth", "seventh", "ninth", "add9", "rich", "sus2", "sus4"];
        const btn = n => n ? `<button type="button" tabindex="-1" data-chord-pick="${escapeHtml(n)}">${escapeHtml(n)}</button>` : "<span></span>";
        menu = host.ownerDocument.createElement("div");
        menu.className = "chord-menu";
        menu.title = t(hint);
        menu.innerHTML = cols.map(c => `<span class="chord-col">${escapeHtml(t(`chordPicker.col.${c}`))}</span>`).join("")
            + list.map(ch => cols.map(c => btn(ch[c])).join("")).join("");
        menu.addEventListener("mousedown", e => e.preventDefault());   // odak hücrede kalsın
        menu.addEventListener("click", e => {
            const btn = e.target.closest("[data-chord-pick]");
            if (btn && input.isConnected) onPick(input, btn.dataset.chordPick, e.shiftKey);
        });
        host.append(menu);
        const r = input.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight, view = host.ownerDocument.defaultView;
        const below = r.bottom + 4 + h <= view.innerHeight || r.top - 4 - h < 0;
        menu.style.left = `${Math.max(4, Math.min(r.left, view.innerWidth - w - 4))}px`;
        menu.style.top = `${below ? r.bottom + 4 : r.top - 4 - h}px`;
    };
    root.addEventListener("focusin", e => { if (e.target.matches(selector)) show(e.target); else hide(); });
    root.addEventListener("focusout", hide);
    root.addEventListener("click", e => { if (!menu && e.target.matches(selector)) show(e.target); });   // Esc'ten sonra yeniden aç
    root.addEventListener("scroll", hide, true);
    root.addEventListener("keydown", e => {
        if (e.key === "Escape" && menu) { e.preventDefault(); e.stopPropagation(); hide(); }
    });
    return hide;
}
