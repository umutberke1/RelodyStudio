// Kanal listesinin görünümü: grup kutuları, sürükle-bırak ve grup adını yerinde düzenleme.
import { t } from "./i18n.js";
import { escapeHtml } from "./ui.js";
import { move, patchGroup } from "./channelGroups.js";

const TYPE = "application/x-relody-channel";   // "Files" değil: dosya bırakma katmanı açılmaz

/** layout'u HTML'e çevirir; row(key) tek bir kanalın HTML'ini verir. */
export function channelsHtml(layout, row) {
    return layout.map(it => {
        if (!it.keys) return row(it.key);
        const name = escapeHtml(it.name);
        const label = escapeHtml(t(it.collapsed ? "midi.group.expand" : "midi.group.collapse", { group: it.name }));
        return `
        <div class="midi-group${it.collapsed ? " is-collapsed" : ""}" data-group="${it.id}" data-stem="${it.color ? `color-${it.color}` : it.keys[0]}" role="group" aria-label="${name}" draggable="true">
            <div class="group-head" title="${escapeHtml(t("midi.group.hint"))}">
                <button class="group-fold" type="button" data-midi-action="group-fold" data-group="${it.id}" aria-expanded="${!it.collapsed}" aria-label="${label}" title="${label}">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
                </button>
                <input class="group-check" type="checkbox" name="midi-group" value="${it.id}" aria-label="${escapeHtml(t("midi.group.toggle", { group: it.name }))}">
                <span class="group-name">${name}</span>
                <span class="chip-count">${it.keys.length}</span>
                ${it.collapsed ? `<span class="group-dots" aria-hidden="true">${it.keys.map(k => `<i data-stem="${k}"></i>`).join("")}</span>` : ""}
            </div>
            ${it.collapsed ? "" : it.keys.map(row).join("")}
        </div>`;
    }).join("");
}

/** Grup onay kutuları üyelerine göre: hepsi açık, hepsi kapalı ya da karışık. */
export function syncGroupChecks(box, layout, enabled) {
    for (const input of box.querySelectorAll('input[name="midi-group"]')) {
        const keys = layout.find(it => it.id === input.value)?.keys ?? [];
        const on = keys.filter(k => enabled.has(k)).length;
        input.checked = on === keys.length;
        input.indeterminate = on > 0 && on < keys.length;
        input.closest(".midi-group").classList.toggle("is-off", on === 0);
    }
}

/** Ad yazısını giriş kutusuna çevirir; Enter ya da dışarı tıklama kaydeder, Esc vazgeçer. */
export function renameGroup(box, id, name, onDone) {
    const group = box.querySelector(`.midi-group[data-group="${id}"]`), span = group?.querySelector(".group-name");
    if (!span) return;
    const input = box.ownerDocument.createElement("input");
    input.className = "group-rename";
    input.value = name;
    input.maxLength = 40;
    input.setAttribute("aria-label", t("midi.group.rename"));
    group.draggable = false;   // metni fareyle seçmek grubu sürüklemesin
    span.replaceWith(input);
    let done = false;
    const finish = save => {
        if (done) return;
        done = true;
        const value = input.value.trim();
        onDone(save && value ? value : name);
    };
    input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("change", e => e.stopPropagation());
    input.addEventListener("blur", () => finish(true));
    input.focus();
    input.select();
}

/**
 * Sürükle-bırak: bir öğenin kenarına bırakmak sıralar, ortasına bırakmak gruplar.
 * getLayout() güncel düzeni verir; onChange(yeniDüzen) yalnızca düzen değiştiyse çağrılır.
 */
export function wireChannelDrag(box, { getLayout, onChange, groupName }) {
    let source = null, marked = null;
    const unmark = () => {
        marked?.classList.remove("drop-before", "drop-after", "drop-into");
        marked = null;
    };
    const finish = () => {
        unmark();
        box.querySelector(".is-dragging")?.classList.remove("is-dragging");
        source = null;
    };
    /** İmlecin altındaki hedef ve bırakmanın sonuç düzeni. */
    const resolve = e => {
        // Grup taşınırken üye kanallar değil, grubun kendisi hedeftir.
        let el = (source.id && e.target.closest(".midi-group")) || e.target.closest(".midi-track, .midi-group");
        let where;
        if (el) {
            const rect = el.getBoundingClientRect(), x = e.clientX - rect.left;
            const edge = el.matches(".midi-group") ? Math.min(16, rect.width / 4) : rect.width * 0.28;
            where = x < edge ? "before" : x > rect.width - edge ? "after" : "into";
        } else {   // satırın boş kalan yeri: sona taşı
            el = [...box.children].filter(c => c.matches(".midi-track, .midi-group")).pop();
            const rect = el?.getBoundingClientRect();
            if (!rect || e.clientY < rect.top || (e.clientY <= rect.bottom && e.clientX < rect.right)) return null;
            where = "after";
        }
        const target = el.matches(".midi-group") ? { id: el.dataset.group } : { key: el.dataset.stem };
        const layout = getLayout();
        const next = move(layout, source, target, where, groupName);
        return next === layout ? null : { el, where, next };
    };
    box.addEventListener("dragstart", e => {
        const el = e.target.closest?.(".midi-track, .midi-group");
        if (!el) return;
        source = el.matches(".midi-group") ? { id: el.dataset.group } : { key: el.dataset.stem };
        e.dataTransfer.setData(TYPE, source.id ?? source.key);
        e.dataTransfer.effectAllowed = "move";
        el.classList.add("is-dragging");
    });
    box.addEventListener("dragover", e => {
        if (!source) return;
        const hit = resolve(e);
        unmark();
        if (!hit) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        marked = hit.el;
        marked.classList.add(`drop-${hit.where}`);
    });
    box.addEventListener("dragleave", e => { if (!box.contains(e.relatedTarget)) unmark(); });
    box.addEventListener("drop", e => {
        if (!source) return;
        e.preventDefault();
        const hit = resolve(e);
        finish();
        if (hit) onChange(hit.next);
    });
    box.addEventListener("dragend", finish);
    box.addEventListener("dblclick", e => {
        const head = e.target.closest(".group-head");
        if (!head || e.target.closest("button, input")) return;
        const id = head.parentElement.dataset.group, group = getLayout().find(it => it.id === id);
        renameGroup(box, id, group.name, name => onChange(patchGroup(getLayout(), id, { name })));
    });
}
