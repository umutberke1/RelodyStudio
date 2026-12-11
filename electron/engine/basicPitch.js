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
const { pyin } = require("./pyin");
const { levelsToVelocities } = require("./velocity");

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
const OUT_CONTOUR = "StatefulPartitionedCall:0";
const N_BINS = 264;                        // perde eğrisi: yarım ses başına 3 kutu, kutu 0 = A0 (MIDI 21)
const BPS = 3;
const CONTOUR_SHIFT = 1;                   // ölçülen hiza: kutu k ≈ MIDI 21 + (k - 1) / 3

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
 * f0Range: [minMidi, maxMidi] verilirse perde eğrisinden kare başına ince perde (MIDI, kesirli) da
 * çıkarılır; eğrinin tamamı tutulmaz (uzun şarkıda yüz MB'ı aşar).
 * Döner: { frames, onsets: Float32Array(n * 88), f0: Float32Array(n) | null, n }
 */
async function infer(session, audio, { ort, batch = 4, onProgress, isCancelled, f0Range = null } = {}) {
    const padded = audio.length + OVERLAP_LEN / 2;
    const nWin = Math.max(1, Math.ceil(padded / WINDOW_HOP));
    const n = Math.min(nWin * KEEP, Math.floor((audio.length / WINDOW_HOP) * KEEP));
    const frames = new Float32Array(Math.max(n, 0) * N_PITCH);
    const onsets = new Float32Array(frames.length);
    const f0 = f0Range ? new Float32Array(Math.max(n, 0)).fill(NaN) : null;
    const bLo = f0Range ? Math.max(1, Math.floor((f0Range[0] - MIDI_OFFSET) * BPS) + CONTOUR_SHIFT) : 0;
    const bHi = f0Range ? Math.min(N_BINS - 2, Math.ceil((f0Range[1] - MIDI_OFFSET) * BPS) + CONTOUR_SHIFT) : 0;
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
            f0 ? [OUT_NOTE, OUT_ONSET, OUT_CONTOUR] : [OUT_NOTE, OUT_ONSET]);
        const note = out[OUT_NOTE].data, onset = out[OUT_ONSET].data, contour = f0 && out[OUT_CONTOUR].data;
        for (let k = 0; k < b; k++) {
            for (let j = 0; j < KEEP; j++) {
                const f = (w0 + k) * KEEP + j;
                if (f >= n) break;
                const src = (k * FRAMES_PER_WINDOW + half + j) * N_PITCH;
                frames.set(note.subarray(src, src + N_PITCH), f * N_PITCH);
                onsets.set(onset.subarray(src, src + N_PITCH), f * N_PITCH);
                if (f0) f0[f] = contourPeak(contour, (k * FRAMES_PER_WINDOW + half + j) * N_BINS, bLo, bHi);
            }
        }
        onProgress?.(Math.min(1, (w0 + b) / nWin));
    }
    return { frames, onsets, f0, n };
}

/** Bir karenin perde eğrisinde [lo, hi] kutuları arasındaki tepe, parabolik ara değerle (MIDI). */
function contourPeak(c, row, lo, hi) {
    let b = lo, best = -1;
    for (let i = lo; i <= hi; i++) if (c[row + i] > best) { best = c[row + i]; b = i; }
    const a = c[row + b - 1], m = c[row + b], z = c[row + b + 1];
    const d = a - 2 * m + z;
    const off = d < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - z) / d)) : 0;
    return MIDI_OFFSET + (b + off - CONTOUR_SHIFT) / BPS;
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
    inferOnsets = true, melodia = true, energyTol = 11, melodiaMinAmp = 0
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
            // Başlangıcı olmayan bu notalar çoğunlukla sönen notanın kuyruğu ya da armoniktir; yalnızca güçlüler kalır.
            if (mean(p, tStart, tEnd) < melodiaMinAmp) continue;
            notes.push({ pitch: p + MIDI_OFFSET, start: tStart, end: tEnd, amp: mean(p, tStart, tEnd) });
        }
    }
    return notes;
}

/**
 * Vuruşların böldüğü uzun notaları birleştirir: aynı perde, boşluk ≤ maxGap kare ve ikinci notada
 * güçlü yeni atak yok. Boşlukta nota olasılığı eşik üstündeyse birleşir; eşiğin biraz altına
 * düşen kısa boşlukta da (≤ shortGap kare) ikinci parçada enerji yükselmiyorsa birleşir: bu, sönen
 * notanın kuyruğunun ayrı nota sanılmasıdır ve önizlemede notayı "takılıyormuş" gibi yeniden vurdurur.
 */
function joinHeldNotes(notes, frames, onsets, n = Infinity, { maxGap = 7, shortGap = 4, frameThresh = 0.3, strongOnset = 0.85, restrike = 0.6 } = {}) {
    // Başlangıç karesinin ±1 komşuluğundaki en güçlü atak (tepe bir kare kaymış olabilir).
    const onsetAt = (t, p) => {
        let m = 0;
        for (let k = Math.max(0, t - 1); k <= Math.min(n - 1, t + 1); k++) m = Math.max(m, onsets[k * N_PITCH + p] || 0);
        return m;
    };
    const meanFrames = (p, a, b) => {
        a = Math.max(0, a); b = Math.min(n, b);
        if (b <= a) return 0;
        let s = 0;
        for (let t = a; t < b; t++) s += frames[t * N_PITCH + p];
        return s / (b - a);
    };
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
            const on = onsetAt(nx.start, p);
            let join = gap <= maxGap && on < strongOnset;
            // Orta güçte atak + enerji artışı: aynı tuşa yeniden basılmış (tekrarlanan pes notalar, tremolo).
            if (join && on >= restrike && meanFrames(p, nx.start, nx.start + 4) >= 1.15 * meanFrames(p, nx.start - 4, nx.start)) join = false;
            if (join && gap > 0 && !(meanFrames(p, cur.end, nx.start) > frameThresh)) {
                // Eşik altına düşen kısa boşluk: ikinci parça öncekinin kuyruğundan güçlü değilse aynı nota.
                const rises = meanFrames(p, nx.start, nx.start + 4) > 1.15 * meanFrames(p, cur.end - 4, cur.end);
                join = gap <= shortGap && !rises;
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
 * Aynı perdedeki bir notanın hemen ardından gelen kısa ve zayıf parça, çoğunlukla sönen notanın
 * yankısı/kuyruğudur; önizlemede aynı tuş kesik kesik tekrar basılıyormuş gibi duyulur. Atılır.
 */
function dropTailFragments(notes, { maxLen = 20, maxGap = 40, minAmp = 0.45 } = {}) {
    return notes.filter(nt => !(nt.end - nt.start <= maxLen && nt.amp < minAmp
        && notes.some(o => o !== nt && o.pitch === nt.pitch && o.end <= nt.start + 1 && nt.start - o.end <= maxGap)));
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
 * gate: { db (referansa göre eşik, negatif), minAmp (ortalama nota olasılığı alt sınırı),
 *   absFloor (mutlak alt sınır, `audio` ölçeğinde doğrusal RMS) }
 */
function gateNotes(notes, audio, { db = -30, minAmp = 0.3, absFloor = 0 } = {}) {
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
    const floor = Math.max(ref * 10 ** (db / 20), absFloor);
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

/**
 * Tek sesli izlemede kalan kısa perde kaçamaklarını temizler (vibrato tepesi, kayma artığı):
 * - A-B-A: iki yanı aynı perdede bitişik, kısa ve en çok 2 yarım ses uzak B → tek A notası.
 * - Sessizlikten sonra kısa, 1 yarım ses uzak giriş (kayarak başlama) → sonraki notanın başı.
 * Bitişik sayılma: boşluk ≤ touch kare. notes başlangıca göre sıralı olmalı.
 */
function mergeBlips(notes, { blipLen = 13, touch = 2 } = {}) {
    const out = notes.map(nt => ({ ...nt }));
    const len = nt => nt.end - nt.start;
    const weight = (a, b) => (a.amp * len(a) + b.amp * len(b)) / (len(a) + len(b));
    for (let i = 1; i < out.length - 1; i++) {
        const a = out[i - 1], b = out[i], c = out[i + 1];
        if (len(b) > blipLen || a.pitch !== c.pitch || Math.abs(b.pitch - a.pitch) > 2) continue;
        if (b.start - a.end > touch || c.start - b.end > touch) continue;
        const amp = (a.amp * len(a) + b.amp * len(b) + c.amp * len(c)) / (c.end - a.start);
        Object.assign(a, { end: c.end, amp });
        out.splice(i, 2);
        i--;
    }
    for (let i = 0; i < out.length - 1; i++) {
        const b = out[i], c = out[i + 1], prev = out[i - 1];
        const afterSilence = !prev || b.start - prev.end > touch;
        if (!afterSilence || len(b) > blipLen || len(c) < 2 * len(b) || Math.abs(b.pitch - c.pitch) !== 1 || c.start - b.end > touch) continue;
        Object.assign(c, { start: b.start, amp: weight(b, c) });
        out.splice(i, 1);
        i--;
    }
    return out;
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
 * Tek sesli kaynaklar (vokal, bas) için perde eğrisine dayalı nota izleyici. Nota olasılığı
 * matrisinden çözmek vibratoda notayı komşu yarım seslere bölüyor; burada kare başına ince perde
 * yaklaşık bir vibrato periyodu boyunca ortalanır (vibrato söner, gerçek nota geçişi kalır),
 * histerezisle yarım seslere ayrılır ve sınır ham perdede en uygun kareye çekilir.
 * Notanın perdesi ham ince perdenin medyanıdır, bu yüzden hafif detone söylenen nota da doğru çıkar.
 * Döner: [{ pitch, start, end (kare), amp }]
 */
function trackMono(frames, onsets, f0, n, {
    frameThresh = 0.3, onsetThresh = 0.5, minNoteLen = 7, smooth = 15, hyst = 0.25, hold = 3,
    reattack = 0.2, bridge = 3
} = {}) {
    // Seslilik: eğrinin gösterdiği perdenin ±1 yarım ses yakınında nota olasılığı eşik üstü.
    const voiced = new Uint8Array(n);
    for (let t = 0; t < n; t++) {
        if (!Number.isFinite(f0[t])) continue;
        const p = Math.round(f0[t]) - MIDI_OFFSET;
        let m = 0;
        for (let q = Math.max(0, p - 1); q <= Math.min(N_PITCH - 1, p + 1); q++) m = Math.max(m, frames[t * N_PITCH + q]);
        voiced[t] = m >= frameThresh ? 1 : 0;
    }
    // Kısa düşüşleri (ünsüz, tek karelik kararsızlık) köprüle.
    for (let t = 1; t < n; t++) {
        if (voiced[t] || !voiced[t - 1]) continue;
        let e = t;
        while (e < n && !voiced[e] && e - t < bridge) e++;
        if (e < n && voiced[e]) { voiced.fill(1, t, e); for (let k = t; k < e; k++) if (!Number.isFinite(f0[k])) f0[k] = f0[t - 1]; }
    }
    // Oktav denetimi: eğrinin seçtiği perdede nota olasılığı zayıf, bir oktav ötede güçlüyse oraya geç.
    for (let t = 0; t < n; t++) {
        if (!voiced[t] || !Number.isFinite(f0[t])) continue;
        const p = Math.round(f0[t]) - MIDI_OFFSET;
        const here = p >= 0 && p < N_PITCH ? frames[t * N_PITCH + p] : 0;
        for (const d of [-12, 12]) {
            const q = p + d;
            if (q >= 0 && q < N_PITCH && frames[t * N_PITCH + q] >= frameThresh && frames[t * N_PITCH + q] > 2 * here) { f0[t] += d; break; }
        }
    }
    // 5 karelik medyan: geçişlerdeki tek karelik oktav sıçramaları ortalamayı bozmasın.
    const raw = f0;
    f0 = new Float32Array(n).fill(NaN);
    for (let t = 0; t < n; t++) {
        if (!voiced[t]) continue;
        const w = [];
        for (let k = Math.max(0, t - 2); k <= Math.min(n - 1, t + 2); k++) if (voiced[k]) w.push(raw[k]);
        w.sort((x, y) => x - y);
        f0[t] = w[w.length >> 1];
    }
    const near = (t, p) => {
        let m = 0;
        for (let q = Math.max(0, p - 1); q <= Math.min(N_PITCH - 1, p + 1); q++) m = Math.max(m, frames[t * N_PITCH + q]);
        return m;
    };
    const median = (a, b) => {
        const v = Array.from(f0.subarray(a, b)).sort((x, y) => x - y);
        return v[v.length >> 1];
    };
    // [lo, hi] içinde, öncesi a'ya, sonrası b'ye en çok uyan bölme karesi.
    const bestSplit = (lo, hi, a, b) => {
        let best = lo, cost = Infinity;
        for (let s = lo; s <= hi; s++) {
            let c = 0;
            for (let t = lo; t < s; t++) if (Math.abs(f0[t] - b) < Math.abs(f0[t] - a)) c++;
            for (let t = s; t <= hi; t++) if (Math.abs(f0[t] - a) < Math.abs(f0[t] - b)) c++;
            if (c < cost) { cost = c; best = s; }
        }
        return best;
    };
    const isPeak = (t, p) => {
        const i = t * N_PITCH + p, v = onsets[i];
        return t > 0 && t < n - 1 && v > onsets[i - N_PITCH] && v >= onsets[i + N_PITCH];
    };
    // Gerçek yeniden atakta önce nota olasılığı düşer; vibratoda (±1 yarım ses içinde) düşmez.
    const dips = (t, p, a) => {
        let before = Infinity, after = 0;
        for (let k = Math.max(a, t - 3); k < t; k++) before = Math.min(before, near(k, p));
        for (let k = t; k < Math.min(n, t + 3); k++) after = Math.max(after, near(k, p));
        return before < 0.6 * after;
    };

    const notes = [];
    const half = smooth >> 1;
    for (let a = 0; a < n; a++) {
        if (!voiced[a]) continue;
        let b = a;
        while (b < n && voiced[b]) b++;
        // Ses parçası [a, b): ince perdeyi kaydırmalı ortalama ile düzleştir.
        const pre = new Float64Array(b - a + 1);
        for (let t = a; t < b; t++) pre[t - a + 1] = pre[t - a] + f0[t];
        const sm = t => {
            const lo = Math.max(a, t - half), hi = Math.min(b, t + half + 1);
            return (pre[hi - a] - pre[lo - a]) / (hi - lo);
        };
        const segs = [];     // { start, end, attack }
        // Yeni perde, oturduğu yerden (ileriye bakan medyan) seçilir; geçişteki ara değerden değil.
        const ahead = t => Math.round(median(t, Math.min(b, t + smooth)));
        let segStart = a, cur = ahead(a), cnt = 0, attack = true;
        for (let t = a + 1; t < b; t++) {
            const s = sm(t);
            cnt = Math.abs(s - cur) > 0.5 + hyst ? cnt + 1 : 0;
            const p = cur - MIDI_OFFSET;
            if (cnt >= hold && ahead(t) !== cur) {
                const next = ahead(t);
                const split = bestSplit(Math.max(segStart + 1, t - hold + 1 - half), t, cur, next);
                segs.push({ start: segStart, end: split, attack });
                segStart = split; cur = next; cnt = 0; attack = false;
            } else if (p >= 0 && p < N_PITCH && t - segStart > minNoteLen && b - t > minNoteLen
                && onsets[t * N_PITCH + p] > onsetThresh + reattack && isPeak(t, p) && dips(t, p, a)) {
                // Aynı perdede yeniden atak (hece tekrarı, bas tekrarı).
                segs.push({ start: segStart, end: t, attack });
                segStart = t; attack = true; cnt = 0;
            }
        }
        segs.push({ start: segStart, end: b, attack });
        // Kısa parçaları (kayma, süsleme artığı) komşusuna kat; atağı olan sınırı koru.
        for (let i = 0; i < segs.length && segs.length > 1;) {
            const g = segs[i];
            if (g.end - g.start > minNoteLen) { i++; continue; }
            const prev = segs[i - 1], next = segs[i + 1];
            const into = !prev ? "next" : !next ? "prev" : (next.end - next.start >= prev.end - prev.start ? "next" : "prev");
            if (into === "next") { next.start = g.start; next.attack = next.attack || g.attack; }
            else prev.end = g.end;
            segs.splice(i, 1);
            if (i > 0) i--;
        }
        let last = null;
        for (const g of segs) {
            if (g.end - g.start <= 0) continue;
            const pitch = Math.round(median(g.start, g.end));
            const p = pitch - MIDI_OFFSET;
            if (p < 0 || p >= N_PITCH) { last = null; continue; }
            let sum = 0;
            for (let t = g.start; t < g.end; t++) sum += near(t, p);
            const nt = { pitch, start: g.start, end: g.end, amp: sum / (g.end - g.start) };
            // Bölündüğü hâlde aynı perdeye çıkan komşu parçalar (atak yoksa) tek nota.
            if (last && last.pitch === pitch && last.end === g.start && !g.attack) {
                const la = last.end - last.start, lb = nt.end - nt.start;
                last.amp = (last.amp * la + nt.amp * lb) / (la + lb);
                last.end = nt.end;
                continue;
            }
            notes.push(nt);
            last = nt;
        }
        a = b;
    }
    return notes;
}

/**
 * Basic Pitch perde eğrisini (yarım ses başına 3 kutu) pYIN ile sent düzeyine inceltir. Oktavı eğri
 * belirler (trackMono'nun oktav denetimi sonra nota olasılıklarıyla yapılır); pYIN yalnızca eğriyle
 * aynı yarım ses komşuluğunda anlaşıyorsa kesin değeri verir, anlaşmazlıkta eğri kalır.
 * Ölçülen hiza: Basic Pitch karesi t, pYIN karesi frameTime(t)·SR/hop + 0,5'e denk gelir.
 * track.quiet (isteğe bağlı): pYIN karesi başına "kısık" bayrağı (quietFrames).
 * Döner: inceltilen kare sayısı.
 */
function refineF0(f0, n, track, { tol = 0.6, unvoicedProb = 0.1 } = {}) {
    let used = 0;
    for (let t = 0; t < n; t++) {
        const k = Math.round(frameTime(t) * SR / track.hop + 0.5);
        if (k < 0 || k >= track.f0.length || !Number.isFinite(f0[t])) continue;
        // Periyodiklik yok ve ses kısık (notalar arası boşluk, yankı kuyruğu): kare sessiz. Model olasılığı
        // sesin bitişinden sonra da yüksek kalıp boşlukta kısa ara nota üretiyordu. Kısıklık şartı şart:
        // armonili/çok sesli ya da efektli vokalde pYIN söylenen kareyi de periyodik bulmaz.
        if (!track.voiced[k]) { if (track.quiet?.[k] && track.voicedProb[k] < unvoicedProb) f0[t] = NaN; continue; }
        const p = track.f0[k], c = f0[t];
        const q = p + 12 * Math.round((c - p) / 12);
        if (Math.abs(q - c) < tol) { f0[t] = q; used++; }
    }
    return used;
}

/**
 * Kare başına (k·hop merkezli, 2·hop pencere) seviye, kaynağın yüksek bölümlerinin (%95) gapDb altındaysa 1.
 */
function quietFrames(audio, hop, gapDb = 30) {
    const n = Math.max(1, Math.ceil(audio.length / hop));
    const lv = new Float32Array(n);
    for (let k = 0; k < n; k++) {
        let e = 0;
        const a = Math.max(0, k * hop - hop), b = Math.min(audio.length, k * hop + hop);
        for (let i = a; i < b; i++) e += audio[i] * audio[i];
        lv[k] = 10 * Math.log10(e / (2 * hop) + 1e-20);
    }
    const ref = Float32Array.from(lv).sort()[Math.floor(0.95 * (n - 1))];
    const out = new Uint8Array(n);
    for (let k = 0; k < n; k++) out[k] = lv[k] < ref - gapDb ? 1 : 0;
    return out;
}

/**
 * Başlangıç karesinin kare altı düzeltmesi (kare cinsinden, ±0,5): başlangıç olasılığının tepesine
 * parabol oturtulur. Tepe değilse ya da zayıfsa 0.
 */
function onsetOffset(onsets, n, t, p) {
    if (t < 1 || t >= n - 1) return 0;
    const i = t * N_PITCH + p;
    const a = onsets[i - N_PITCH], m = onsets[i], z = onsets[i + N_PITCH];
    if (!(m >= a && m >= z && m > 0.3)) return 0;
    const d = a - 2 * m + z;
    return d < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - z) / d)) : 0;
}

/**
 * Velocity: nota başındaki (ilk 100 ms) gerçek ses seviyesinden, velocity.js eşlemesiyle (synth'in
 * (v/127)² eğrisinin tersi: çalınan MIDI'de notalar arası dB farkı kaynaktakiyle aynı kalır).
 * Çok seste aynı anda çalan akor notaları aynı seviyeyi okur: modelin nota olasılığı ±3 dB pay alır.
 */
const FIXED_VELOCITY = 100;

function velocities(notes, audio, { poly = false } = {}) {
    const BLOCK = Math.round(SR * 0.01);
    const nb = Math.floor(audio.length / BLOCK);
    if (nb < 4 || !notes.length) return notes.map(nt => Math.max(1, Math.min(127, Math.round(nt.amp * 127))));
    const rms = new Float32Array(nb);
    for (let b = 0; b < nb; b++) {
        let s = 0;
        for (let i = b * BLOCK, e = i + BLOCK; i < e; i++) s += audio[i] * audio[i];
        rms[b] = Math.sqrt(s / BLOCK);
    }
    const db = notes.map(nt => {
        const b0 = Math.min(nb - 1, Math.max(0, Math.floor(frameTime(nt.start) * SR / BLOCK)));
        const b1 = Math.min(nb, b0 + 10, Math.max(b0 + 1, Math.ceil(frameTime(nt.end) * SR / BLOCK)));
        let peak = 0;
        for (let b = b0; b < b1; b++) if (rms[b] > peak) peak = rms[b];
        return 20 * Math.log10(Math.max(peak, 1e-6));
    });
    if (poly) notes.forEach((nt, i) => { db[i] += 6 * (Math.max(0, Math.min(1, (nt.amp - 0.2) / 0.6)) - 0.5); });
    return levelsToVelocities(db);
}

/**
 * Tüm hat: normalize → model → nota çözümü (tek seste perde eğrisiyle izleme) → temizlik →
 * kare altı başlangıç ve ses seviyesinden velocity.
 * opts: { onsetThresh, frameThresh, minNoteMs, minFreq, maxFreq, mono, pyin, cleanHarmonics, velocityFromLevel, gate }
 * mono: perde eğrisiyle tek ses izleme; pyin (varsayılan açık): eğri pYIN ile sent düzeyinde inceltilir.
 * Döner: [[pitch, startSec, endSec, velocity]] başlangıca göre sıralı.
 */
async function transcribe(session, audio, opts = {}, hooks = {}) {
    const input = normalize(audio);
    if (!input) return [];
    // Mutlak kapı (gate.absDb, dBFS, nota ortalaması): normalize her stem'i tam ölçeğe çıkardığı için
    // neredeyse sessiz stem'in ayırma artığı da nota üretiyordu. Kapı normalize ölçeğine çevrilir;
    // stem'in tepesi bile altındaysa model hiç çalışmaz.
    let gate = opts.gate;
    if (gate?.absDb != null) {
        let peak = 0;
        for (let i = 0; i < audio.length; i++) { const v = Math.abs(audio[i]); if (v > peak) peak = v; }
        const abs = 10 ** (gate.absDb / 20);
        if (peak < abs) return [];
        gate = { ...gate, absFloor: abs * 0.85 / peak };
    }
    const minFreq = opts.minFreq ?? null, maxFreq = opts.maxFreq ?? null;
    const f0Range = opts.mono ? [minFreq ? hzToMidi(minFreq) : MIDI_OFFSET, maxFreq ? hzToMidi(maxFreq) : MIDI_OFFSET + N_PITCH - 1] : null;
    const { frames, onsets, f0, n } = await infer(session, input, { ...hooks, f0Range });
    if (n < 2) return [];
    const minNoteLen = msToFrames(opts.minNoteMs ?? 80);
    const frameThresh = opts.frameThresh ?? 0.3, onsetThresh = opts.onsetThresh ?? 0.5;
    let notes;
    if (f0) {
        if (opts.pyin !== false) {
            const track = pyin(input, SR, { fmin: minFreq ?? 65, fmax: maxFreq ?? 1100, hop: HOP, isCancelled: hooks.isCancelled });
            track.quiet = quietFrames(input, HOP, opts.pyinGapDb ?? 30);
            refineF0(f0, n, track);
        }
        notes = mergeBlips(trackMono(frames, onsets, f0, n, { frameThresh, onsetThresh, minNoteLen }));
        if (gate) notes = gateNotes(notes, input, gate);
    } else {
        notes = decodeNotes(frames, onsets, n, { onsetThresh, frameThresh, minNoteLen, minFreq, maxFreq, melodiaMinAmp: frameThresh + 0.2 });
        notes = joinHeldNotes(notes, frames, onsets, n, { frameThresh, restrike: onsetThresh + 0.1 });
        notes = dropTailFragments(notes, { minAmp: frameThresh + 0.15 });
        if (opts.cleanHarmonics !== false) notes = removeGhostHarmonics(notes);
        if (gate) notes = gateNotes(notes, input, gate);
    }
    notes = notes.filter(nt => nt.end - nt.start > minNoteLen).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    // Kapalıysa tüm notalar sabit şiddette (kullanıcı sonradan düzenler).
    const vel = opts.velocityFromLevel === false ? notes.map(() => FIXED_VELOCITY) : velocities(notes, input, { poly: !f0 });
    const frameSec = HOP / SR;
    const out = notes.map((nt, i) => {
        const start = Math.max(0, frameTime(nt.start) + onsetOffset(onsets, n, nt.start, nt.pitch - MIDI_OFFSET) * frameSec);
        return [nt.pitch, +start.toFixed(4), +frameTime(nt.end).toFixed(4), vel[i]];
    });
    // Kare altı başlangıç düzeltmesi aynı perdedeki bir önceki notanın sonuna taşabilir; üst üste binen
    // aynı perde önizlemede iki kez çalar, bu yüzden önceki nota sonrakinin başında biter.
    const lastOf = new Map();
    for (const nt of out) {
        const prev = lastOf.get(nt[0]);
        if (prev && prev[2] > nt[1]) prev[2] = nt[1];
        lastOf.set(nt[0], nt);
    }
    return out.filter(nt => nt[2] > nt[1]);
}

module.exports = {
    SR, MODEL_PATH, N_PITCH, MIDI_OFFSET, frameTime, msToFrames, infer, decodeNotes, joinHeldNotes, dropTailFragments, monophonic,
    removeGhostHarmonics, gateNotes, normalize, trackMono, refineF0, quietFrames, mergeBlips, onsetOffset, velocities, transcribe
};
