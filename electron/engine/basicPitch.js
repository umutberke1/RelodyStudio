// SPDX-License-Identifier: Apache-2.0
// Portions Copyright 2022 Spotify AB (https://github.com/spotify/basic-pitch), licensed under the
// Apache License, Version 2.0 (resources/licenses/Apache-2.0.txt). Modified by the Relody Studio
// contributors: ported to JavaScript and restructured (see the notes below). Unlike the rest of
// this repository (MIT), this file is distributed under the Apache License 2.0.
//
// Basic Pitch (Spotify, Apache 2.0) ile ses → nota. Pencereleme ve nota çözümü başvuru
// uygulamasına (basic_pitch/inference.py, note_creation.py, @spotify/basic-pitch toMidi.ts)
// sadık kalır; matrisler düz Float32Array olarak tutulur ve "melodia" adımı tek sıralı
// geçişle yapılır (başvurudaki her turda tam tarama uzun şarkıda dakikalar sürer).
const path = require("path");

const SR = 22050;
const HOP = 256;
const N_SAMPLES = SR * 2 - HOP;            // 43844: model penceresi
const FRAMES_PER_WINDOW = 172;
const OVERLAP_FRAMES = 30;
const OVERLAP_LEN = OVERLAP_FRAMES * HOP;  // 7680
const WINDOW_HOP = N_SAMPLES - OVERLAP_LEN; // 36164
const KEEP = FRAMES_PER_WINDOW - OVERLAP_FRAMES; // pencere başına tutulan kare: 142
const N_PITCH = 88;
const MIDI_OFFSET = 21;
const MODEL_PATH = path.join(__dirname, "models", "basic-pitch", "nmp.onnx");
const OUT_NOTE = "StatefulPartitionedCall:1";
const OUT_ONSET = "StatefulPartitionedCall:2";

const hzToMidi = hz => 12 * Math.log2(hz / 440) + 69;
const msToFrames = ms => Math.max(1, Math.round((ms / 1000) * SR / HOP));

/** Karenin başladığı saniye; pencere örtüşmesi tam olarak hesaba katılır. */
function frameTime(f) {
    const w = Math.floor(f / KEEP);
    const j = (f % KEEP) + OVERLAP_FRAMES / 2;
    return (w * WINDOW_HOP + j * HOP - OVERLAP_LEN / 2) / SR;
}

/**
 * Modeli çalıştırır. audio: 22 050 Hz mono Float32Array.
 * Döner: { frames, onsets: Float32Array(n * 88), n }
 */
async function infer(session, audio, { ort, batch = 4, onProgress, isCancelled } = {}) {
    const padded = audio.length + OVERLAP_LEN / 2;
    const nWin = Math.max(1, Math.ceil(padded / WINDOW_HOP));
    const n = Math.min(nWin * KEEP, Math.floor((audio.length / WINDOW_HOP) * KEEP));
    const frames = new Float32Array(Math.max(n, 0) * N_PITCH);
    const onsets = new Float32Array(frames.length);
    const half = OVERLAP_FRAMES / 2;

    for (let w0 = 0; w0 < nWin; w0 += batch) {
        if (isCancelled?.()) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });
        const b = Math.min(batch, nWin - w0);
        const input = new Float32Array(b * N_SAMPLES);
        for (let k = 0; k < b; k++) {
            // Dolgulu sinyalde pencere başı; başta OVERLAP_LEN/2 sıfır vardır.
            const start = (w0 + k) * WINDOW_HOP - OVERLAP_LEN / 2;
            const from = Math.max(0, start);
            const to = Math.min(audio.length, start + N_SAMPLES);
            if (to > from) input.set(audio.subarray(from, to), k * N_SAMPLES + (from - start));
        }
        const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [b, N_SAMPLES, 1]) },
            [OUT_NOTE, OUT_ONSET]);
        const note = out[OUT_NOTE].data, onset = out[OUT_ONSET].data;
        for (let k = 0; k < b; k++) {
            for (let j = 0; j < KEEP; j++) {
                const f = (w0 + k) * KEEP + j;
                if (f >= n) break;
                const src = (k * FRAMES_PER_WINDOW + half + j) * N_PITCH;
                frames.set(note.subarray(src, src + N_PITCH), f * N_PITCH);
                onsets.set(onset.subarray(src, src + N_PITCH), f * N_PITCH);
            }
        }
        onProgress?.(Math.min(1, (w0 + b) / nWin));
    }
    return { frames, onsets, n };
}

/** Kare genliğindeki ani artışlardan ek başlangıçlar türetir (başvurudaki get_infered_onsets). */
function inferredOnsets(onsets, frames, n) {
    const diff = new Float32Array(frames.length);
    let diffMax = 0, onsetMax = 0;
    for (let t = 2; t < n; t++) {
        for (let p = 0; p < N_PITCH; p++) {
            const i = t * N_PITCH + p;
            const d = Math.max(0, Math.min(frames[i] - frames[i - N_PITCH], frames[i] - frames[i - 2 * N_PITCH]));
            diff[i] = d;
            if (d > diffMax) diffMax = d;
        }
    }
    for (let i = 0; i < onsets.length; i++) if (onsets[i] > onsetMax) onsetMax = onsets[i];
    const scale = diffMax > 0 ? onsetMax / diffMax : 0;
    const out = new Float32Array(onsets.length);
    for (let i = 0; i < out.length; i++) out[i] = Math.max(onsets[i], diff[i] * scale);
    return out;
}

/** Perde aralığı dışını sıfırlar. */
function constrain(arr, n, minFreq, maxFreq) {
    const lo = minFreq ? Math.max(0, Math.round(hzToMidi(minFreq) - MIDI_OFFSET)) : 0;
    const hi = maxFreq ? Math.min(N_PITCH, Math.round(hzToMidi(maxFreq) - MIDI_OFFSET)) : N_PITCH;
    if (lo === 0 && hi === N_PITCH) return;
    for (let t = 0; t < n; t++) {
        const row = t * N_PITCH;
        if (lo > 0) arr.fill(0, row, row + lo);
        if (hi < N_PITCH) arr.fill(0, row + hi, row + N_PITCH);
    }
}

/**
 * Model çıktısından çoksesli notalar (output_to_notes_polyphonic).
 * Döner: [{ pitch, start, end (kare), amp }]
 */
function decodeNotes(framesIn, onsetsIn, n, {
    onsetThresh = 0.5, frameThresh = 0.3, minNoteLen = 11, minFreq = null, maxFreq = null,
    inferOnsets = true, melodia = true, energyTol = 11
} = {}) {
    const frames = Float32Array.from(framesIn);
    const onsets0 = Float32Array.from(onsetsIn);
    constrain(frames, n, minFreq, maxFreq);
    constrain(onsets0, n, minFreq, maxFreq);
    const onsets = inferOnsets ? inferredOnsets(onsets0, frames, n) : onsets0;

    // Zaman ekseninde yerel tepe (scipy argrelmax, order=1) ve eşik üstü.
    const starts = [];
    for (let t = 0; t < n; t++) {
        for (let p = 0; p < N_PITCH; p++) {
            const i = t * N_PITCH + p;
            const v = onsets[i];
            if (v <= onsetThresh) continue;
            if (t > 0 && !(v > onsets[i - N_PITCH])) continue;
            if (t < n - 1 && !(v > onsets[i + N_PITCH])) continue;
            starts.push(i);
        }
    }
    starts.reverse();

    const rem = Float32Array.from(frames);
    const notes = [];
    const clear = (t, p) => {
        const i = t * N_PITCH + p;
        rem[i] = 0;
        if (p < N_PITCH - 1) rem[i + 1] = 0;
        if (p > 0) rem[i - 1] = 0;
    };
    const mean = (p, a, b) => {
        let s = 0;
        for (let t = a; t < b; t++) s += frames[t * N_PITCH + p];
        return s / (b - a);
    };

    for (const idx of starts) {
        const t0 = Math.floor(idx / N_PITCH), p = idx % N_PITCH;
        if (t0 >= n - 1) continue;
        let i = t0 + 1, k = 0;
        while (i < n - 1 && k < energyTol) {
            k = rem[i * N_PITCH + p] < frameThresh ? k + 1 : 0;
            i++;
        }
        i -= k;
        if (i - t0 <= minNoteLen) continue;
        for (let t = t0; t < i; t++) clear(t, p);
        notes.push({ pitch: p + MIDI_OFFSET, start: t0, end: i, amp: mean(p, t0, i) });
    }

    if (melodia) {
        // Kalan enerjinin en büyüğünden başlayıp iki yöne izle. Değerler yalnızca sıfırlandığı için
        // başta bir kez büyükten küçüğe sıralamak, her turda en büyüğü aramakla aynı sırayı verir.
        let count = 0;
        for (let i = 0; i < rem.length; i++) if (rem[i] > frameThresh) count++;
        const order = new Uint32Array(count);
        for (let i = 0, c = 0; i < rem.length; i++) if (rem[i] > frameThresh) order[c++] = i;
        const vals = rem.slice();
        order.sort((a, b) => vals[b] - vals[a]);
        for (const idx of order) {
            if (!(rem[idx] > frameThresh)) continue;
            const tMid = Math.floor(idx / N_PITCH), p = idx % N_PITCH;
            rem[idx] = 0;
            let i = tMid + 1, k = 0;
            while (i < n - 1 && k < energyTol) {
                k = rem[i * N_PITCH + p] < frameThresh ? k + 1 : 0;
                clear(i, p);
                i++;
            }
            const tEnd = i - 1 - k;
            i = tMid - 1; k = 0;
            while (i > 0 && k < energyTol) {
                k = rem[i * N_PITCH + p] < frameThresh ? k + 1 : 0;
                clear(i, p);
                i--;
            }
            const tStart = i + 1 + k;
            if (tEnd - tStart <= minNoteLen) continue;
            notes.push({ pitch: p + MIDI_OFFSET, start: tStart, end: tEnd, amp: mean(p, tStart, tEnd) });
        }
    }
    return notes;
}

/**
 * Vuruşların böldüğü uzun notaları birleştirir: aynı perde, boşluk ≤ maxGap kare,
 * boşlukta nota olasılığı eşik üstünde ve ikinci notada güçlü yeni atak yok.
 */
function joinHeldNotes(notes, frames, onsets, { maxGap = 7, frameThresh = 0.3, strongOnset = 0.85 } = {}) {
    const byPitch = new Map();
    for (const nt of notes) {
        if (!byPitch.has(nt.pitch)) byPitch.set(nt.pitch, []);
        byPitch.get(nt.pitch).push(nt);
    }
    const out = [];
    for (const [pitch, list] of byPitch) {
        const p = pitch - MIDI_OFFSET;
        list.sort((a, b) => a.start - b.start);
        let cur = { ...list[0] };
        for (let i = 1; i < list.length; i++) {
            const nx = list[i];
            const gap = nx.start - cur.end;
            let join = gap <= maxGap && onsets[nx.start * N_PITCH + p] < strongOnset;
            if (join && gap > 0) {
                let s = 0;
                for (let t = cur.end; t < nx.start; t++) s += frames[t * N_PITCH + p];
                join = s / gap > frameThresh;
            }
            if (join) {
                const la = cur.end - cur.start, lb = nx.end - nx.start;
                cur.amp = (cur.amp * la + nx.amp * lb) / (la + lb);
                cur.end = Math.max(cur.end, nx.end);
            } else {
                out.push(cur);
                cur = { ...nx };
            }
        }
        out.push(cur);
    }
    return out;
}

/**
 * Tek sesli kaynaklar (vokal, bas) için: aynı anda tek nota. Sonra başlayan nota öncekini keser;
 * çok daha zayıfsa (yankı, armonik) atılır ya da öncekinin bitişine kaydırılır.
 */
function monophonic(notes, minLen) {
    const sorted = [...notes].sort((a, b) => a.start - b.start || b.amp - a.amp);
    const out = [];
    for (const nt of sorted) {
        const last = out[out.length - 1];
        if (!last || nt.start >= last.end) { out.push({ ...nt }); continue; }
        if (nt.amp >= last.amp * 0.6) {
            last.end = nt.start;
            if (last.end - last.start <= minLen) out.pop();
            out.push({ ...nt });
        } else if (nt.end - last.end > minLen) {
            out.push({ ...nt, start: last.end });
        }
    }
    return out;
}

// Doğal armonik aralıkları (yarım ses): oktav, oktav+beşli, iki oktav, iki oktav+büyük üçlü, +beşli, üç oktav.
const HARMONICS = new Set([12, 19, 24, 28, 31, 36]);

/**
 * Daha güçlü bir notanın armoniğine denk gelen, onunla birlikte başlayıp onun içinde biten
 * zayıf notaları atar (model zengin tınılarda üst armonikleri ayrı nota sanabiliyor).
 */
function removeGhostHarmonics(notes, { startTol = 4, ratio = 0.7 } = {}) {
    const sorted = [...notes].sort((a, b) => a.start - b.start);
    const ghost = new Set();
    for (let i = 0; i < sorted.length; i++) {
        const g = sorted[i];
        for (let j = i - 1; j >= 0 && g.start - sorted[j].start <= startTol; j--) check(sorted[j], g);
        for (let j = i + 1; j < sorted.length && sorted[j].start - g.start <= startTol; j++) check(sorted[j], g);
    }
    function check(base, g) {
        if (HARMONICS.has(g.pitch - base.pitch) && g.amp < base.amp * ratio && g.end <= base.end + startTol) ghost.add(g);
    }
    return notes.filter(n => !ghost.has(n));
}

/**
 * Ayrılmış stem'deki sızıntı (davul, enstrüman artığı, nefes, yankı kuyruğu) için enerji kapısı:
 * stem'in kendi yüksek bölümlerine göre çok sessiz kalan ya da modelin pek emin olmadığı notaları atar.
 * gate: { db (referansa göre eşik, negatif), minAmp (ortalama nota olasılığı alt sınırı) }
 */
function gateNotes(notes, audio, { db = -30, minAmp = 0.3 } = {}) {
    const BLOCK = Math.round(SR * 0.05);
    const nb = Math.floor(audio.length / BLOCK);
    if (nb < 4) return notes;
    const rms = new Float32Array(nb);
    for (let b = 0; b < nb; b++) {
        let s = 0;
        for (let i = b * BLOCK, e = i + BLOCK; i < e; i++) s += audio[i] * audio[i];
        rms[b] = Math.sqrt(s / BLOCK);
    }
    // Referans: yüksek bloklar (95. yüzdelik); tek bir patlama ölçüyü bozmasın.
    const sorted = Float32Array.from(rms).sort();
    const ref = sorted[Math.floor(sorted.length * 0.95)];
    if (!(ref > 0)) return notes;
    const floor = ref * 10 ** (db / 20);
    return notes.filter(nt => {
        if (nt.amp < minAmp) return false;
        const b0 = Math.max(0, Math.floor(frameTime(nt.start) * SR / BLOCK));
        const b1 = Math.min(nb, Math.max(b0 + 1, Math.ceil(frameTime(nt.end) * SR / BLOCK)));
        // Tepe değil ortalama: kısa bir sızıntı patlaması uzun bir notayı kurtarmasın.
        let sum = 0;
        for (let b = b0; b < b1; b++) sum += rms[b];
        return sum / (b1 - b0) >= floor;
    });
}

/** Tepeyi 0,85'e getirir; neredeyse sessizse null döner. */
function normalize(audio) {
    let peak = 0;
    for (let i = 0; i < audio.length; i++) { const a = Math.abs(audio[i]); if (a > peak) peak = a; }
    if (peak < 1e-3) return null;
    const g = 0.85 / peak;
    const out = new Float32Array(audio.length);
    for (let i = 0; i < audio.length; i++) out[i] = audio[i] * g;
    return out;
}

/**
 * Tüm hat: normalize → model → nota çözümü → birleştirme → (isteğe bağlı) tek ses.
 * opts: { onsetThresh, frameThresh, minNoteMs, minFreq, maxFreq, mono, cleanHarmonics }
 * Döner: [[pitch, startSec, endSec, velocity]] başlangıca göre sıralı.
 */
async function transcribe(session, audio, opts = {}, hooks = {}) {
    const input = normalize(audio);
    if (!input) return [];
    const { frames, onsets, n } = await infer(session, input, hooks);
    if (n < 2) return [];
    const minNoteLen = msToFrames(opts.minNoteMs ?? 80);
    const frameThresh = opts.frameThresh ?? 0.3;
    let notes = decodeNotes(frames, onsets, n, {
        onsetThresh: opts.onsetThresh ?? 0.5, frameThresh, minNoteLen,
        minFreq: opts.minFreq ?? null, maxFreq: opts.maxFreq ?? null
    });
    notes = joinHeldNotes(notes, frames, onsets, { frameThresh });
    if (opts.cleanHarmonics !== false) notes = removeGhostHarmonics(notes);
    if (opts.gate) notes = gateNotes(notes, input, opts.gate);
    if (opts.mono) notes = monophonic(notes, minNoteLen);
    return notes
        .filter(nt => nt.end - nt.start > minNoteLen)
        .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
        .map(nt => [nt.pitch, +frameTime(nt.start).toFixed(4), +frameTime(nt.end).toFixed(4),
            Math.max(1, Math.min(127, Math.round(nt.amp * 127)))]);
}

module.exports = {
    SR, MODEL_PATH, N_PITCH, MIDI_OFFSET, frameTime, msToFrames, infer, decodeNotes, joinHeldNotes, monophonic,
    removeGhostHarmonics, gateNotes, normalize, transcribe
};
