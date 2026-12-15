// Akor listesi: akor hücrelerini klavyeyle yazmak yerine tonun akorlarına (ya da istenen kök + ekine) tıklanır.
// Hem "MIDI oluştur" akor şemasında hem Stüdyo denetçisinde kullanılır; hücreyi yönetmek çağıranın işidir.
import { t } from "./i18n.js";
import { escapeHtml } from "./ui.js";
import { KEY_NAMES, diatonicChords } from "./midiGenerate.js";

const SUFFIXES = ["", "m", "7", "maj7", "m7", "6", "m6", "9", "maj9", "m9", "add9", "sus2", "sus4", "7sus4", "dim", "dim7", "m7b5", "aug", "5"];

/** Tonun akorları (üçlü ve dörtlü) ile "başka akor" seçicisi. */
export function chordPickerHtml(key, mode) {
    const chips = list => list.map(c => `<button type="button" class="chord-chip" data-chord-pick="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    const chords = diatonicChords(key, mode);
    return `
    <div class="chord-picker" role="group" aria-label="${escapeHtml(t("chordPicker.title"))}">
        <span class="field-label">${escapeHtml(t("chordPicker.inKey"))}</span>
        <div class="chord-chips">${chips(chords.map(c => c.triad))}</div>
        <div class="chord-chips">${chips(chords.map(c => c.seventh).filter(Boolean))}</div>
        <span class="field-label">${escapeHtml(t("chordPicker.other"))}</span>
        <div class="chord-custom">
            <select data-chord-root aria-label="${escapeHtml(t("chordPicker.root"))}">${KEY_NAMES.map(n => `<option>${n}</option>`).join("")}</select>
            <select data-chord-suffix aria-label="${escapeHtml(t("chordPicker.type"))}">${SUFFIXES.map(s => `<option value="${s}">${s || "maj"}</option>`).join("")}</select>
            <button type="button" class="btn btn-small" data-chord-pick="custom">${escapeHtml(t("chordPicker.add"))}</button>
        </div>
        <p class="field-hint">${escapeHtml(t("chordPicker.hint"))}</p>
    </div>`;
}

/** Tıklanan düğmenin akoru ("custom": yanındaki kök + ek seçimi). */
export function chordOf(button) {
    const v = button.dataset.chordPick;
    if (v !== "custom") return v;
    const box = button.closest(".chord-picker");
    return box.querySelector("[data-chord-root]").value + box.querySelector("[data-chord-suffix]").value;
}

/** Akorun gireceği hücre: odaktaki hücre, yoksa ilk boş hücre, o da yoksa ilki. */
export function targetCell(cells, active) {
    return cells.includes(active) ? active : cells.find(c => !c.value.trim()) ?? cells[0];
}

/** Hücreye yazar (append: ikinci akor olarak ekler; hücre başına en çok iki akor). */
export function insertChord(input, chord, append) {
    const cur = input.value.trim();
    input.value = append && cur && !/[\s,]/.test(cur) ? `${cur},${chord}` : chord;
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Düğmelere basınca odak hücrede kalsın (seçici kutular hariç). */
export const keepFocus = e => { if (e.target.closest("[data-chord-pick]")) e.preventDefault(); };
