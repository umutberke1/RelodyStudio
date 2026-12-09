// Geri al / yinele geçmişi. Her kayıt bir projeye ait düzenlemedir; uygulama ve geri alma işlevleri
// değeri hem diske hem de açık görünüme yazar. Oturum boyunca tutulur (en fazla 200 adım).
const MAX = 200;
const MERGE_MS = 1200;

const undoStack = [];
const redoStack = [];
const listeners = new Set();
let busy = false;

const emit = () => { for (const fn of listeners) fn(); };

/**
 * entry: { projectId, label, undo: () => Promise|void, redo: () => Promise|void, mergeKey? }
 * Aynı mergeKey ile kısa sürede gelen kayıtlar tek adımda birleşir (ör. aynı fader'ı arka arkaya oynatmak).
 */
export function record(entry) {
    if (busy) return;
    const top = undoStack[undoStack.length - 1];
    const now = Date.now();
    if (entry.mergeKey && top?.mergeKey === entry.mergeKey && now - top.at < MERGE_MS) {
        top.redo = entry.redo;
        top.at = now;
    } else {
        undoStack.push({ ...entry, at: now });
        if (undoStack.length > MAX) undoStack.shift();
    }
    redoStack.length = 0;
    emit();
}

async function step(from, to, run) {
    const entry = from.pop();
    if (!entry) return null;
    busy = true;
    try {
        // Başarısız adım hiçbir yığına geri konmaz; tutarsız bir duruma yeniden uygulanmasın.
        await entry[run]();
        to.push({ ...entry, mergeKey: null });
        return entry;
    } finally {
        busy = false;
        emit();
    }
}

export const undo = () => step(undoStack, redoStack, "undo");
export const redo = () => step(redoStack, undoStack, "redo");

export const peekUndo = () => undoStack[undoStack.length - 1] || null;
export const peekRedo = () => redoStack[redoStack.length - 1] || null;
export const isApplying = () => busy;

/** Silinen projenin adımlarını geçmişten çıkarır. */
export function forget(projectId) {
    for (const stack of [undoStack, redoStack]) {
        for (let i = stack.length - 1; i >= 0; i--) if (stack[i].projectId === projectId) stack.splice(i, 1);
    }
    emit();
}

export function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
