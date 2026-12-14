// Kanal listesinin sırası ve grupları (saf işlemler, DOM yok).
// Düzen: [{ key } | { id, name, collapsed, color?, keys: [...] }] — grup üyeleri her zaman yan yanadır.

/** Kanallar (sırayla, tr.group = grup kimliği) ve grup tanımlarından düzeni kurar. */
export function toLayout(tracks, groups = []) {
    const defs = new Map(groups.map(g => [g.id, g]));
    const made = new Map(), layout = [];
    for (const tr of tracks) {
        const def = defs.get(tr.group);
        if (!def) { layout.push({ key: tr.key }); continue; }
        let item = made.get(def.id);
        if (!item) {
            item = { id: def.id, name: def.name, collapsed: def.collapsed === true, ...(def.color ? { color: def.color } : {}), keys: [] };
            made.set(def.id, item);
            layout.push(item);
        }
        item.keys.push(tr.key);
    }
    return layout;
}

/** Seçilebilen grup renkleri (renk verilmemişse grup, ilk kanalının rengini alır). */
export const GROUP_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];

export const layoutKeys = layout => layout.flatMap(it => it.keys ?? [it.key]);
export const groupOf = (layout, key) => layout.find(it => it.keys?.includes(key)) ?? null;

const newId = layout => `c${1 + Math.max(0, ...layout.map(it => Number(it.id?.slice(1)) || 0))}`;
const same = (it, ref) => (ref.id ? it.id === ref.id : !it.id && it.key === ref.key);

/**
 * source ({ key } kanal ya da { id } grup) öğesini target'a göre taşır.
 * where: "before" | "after" hedefin yanına, "into" hedefle aynı gruba (gerekirse yeni grup kurulur).
 * Grup, başka grubun içine konursa iki grup birleşir. Değişiklik yoksa aynı düzeni döndürür.
 */
export function move(layout, source, target, where, groupName = n => `${n}`) {
    if (source.id ? source.id === target.id || groupOf(layout, target.key)?.id === source.id : source.key === target.key) return layout;
    const next = layout.map(it => (it.keys ? { ...it, keys: [...it.keys] } : { ...it }));

    // Taşınanı yerinden al (boşalan grup, hedef değilse, sonda silinir).
    let moved;
    if (source.id) {
        const i = next.findIndex(it => it.id === source.id);
        if (i < 0) return layout;
        [moved] = next.splice(i, 1);
    } else {
        const from = groupOf(next, source.key);
        if (from) from.keys.splice(from.keys.indexOf(source.key), 1);
        else {
            const i = next.findIndex(it => same(it, source));
            if (i < 0) return layout;
            next.splice(i, 1);
        }
        moved = { key: source.key };
    }
    const keys = moved.keys ?? [moved.key];

    const host = target.id ? null : groupOf(next, target.key);
    const at = next.findIndex(it => (host ? it === host : same(it, target)));
    if (at < 0) return layout;
    const into = next[at];

    if (where === "into") {
        if (into.keys) {                       // var olan gruba katıl (üye üzerine bırakıldıysa onun ardına)
            const i = target.id ? into.keys.length : into.keys.indexOf(target.key) + 1;
            into.keys.splice(i, 0, ...keys);
            into.collapsed = false;
        } else if (moved.keys) {               // grup, tek kanalın üstüne: kanal gruba katılır
            next[at] = { ...moved, keys: [into.key, ...keys], collapsed: false };
        } else {                               // iki kanal üst üste: yeni grup
            const id = newId(layout);
            next[at] = { id, name: groupName(id.slice(1)), collapsed: false, keys: [into.key, ...keys] };
        }
    } else {
        const off = where === "after" ? 1 : 0;
        if (host && !moved.keys) host.keys.splice(host.keys.indexOf(target.key) + off, 0, moved.key);   // grup içinde sıralama
        else next.splice(at + off, 0, moved);
    }
    const out = next.filter(it => !it.keys || it.keys.length);
    return JSON.stringify(out) === JSON.stringify(layout) ? layout : out;
}

/** Kanalı grubundan çıkarıp grubun hemen ardına koyar. */
export function leaveGroup(layout, key) {
    const g = groupOf(layout, key);
    return g ? move(layout, { key }, { id: g.id }, "after") : layout;
}

/** Grubu dağıtır: üyeler aynı yerde tek tek kalır. */
export const ungroup = (layout, id) => layout.flatMap(it => (it.id === id ? it.keys.map(key => ({ key })) : [it]));

/** Bir kanalı tek başına yeni gruba alır. */
export function wrap(layout, key, groupName = n => `${n}`) {
    const from = groupOf(layout, key);
    const base = from ? leaveGroup(layout, key) : layout;
    const id = newId(layout);
    return base.map(it => (!it.id && it.key === key ? { id, name: groupName(id.slice(1)), collapsed: false, keys: [key] } : it));
}

export const patchGroup = (layout, id, patch) => layout.map(it => (it.id === id ? { ...it, ...patch } : it));
