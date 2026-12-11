// pYIN: olasılıksal YIN ile tek sesli perde takibi (Mauch & Dixon, "pYIN: A Fundamental Frequency
// Estimator Using Probabilistic Threshold Distributions", ICASSP 2014). Makaleden yazıldı.
//   1) Kare başına YIN farkı (FFT ile öz ilinti) ve birikimli ortalamayla normalize fark (CMNDF)
//   2) Eşik tek değil, Beta(2, 18) dağılımı: her eşikte eşik altındaki ilk çukurlar Boltzmann
//      önseliyle olasılık alır → kare başına birkaç perde adayı ve sesli olma olasılığı
//   3) Sesli/sessiz × perde kutusu durumlarında HMM; Viterbi en olası perde yolunu seçer
// Basic Pitch'in perde eğrisi yarım ses başına 3 kutudur; pYIN sent düzeyinde perde verir ve
// tek sesli kaynakta nota perdesini, vibrato ortalamasını daha kesin yapar.
const { fft } = require("./dsp");

const N_THRESH = 100;
const BINS_PER_SEMITONE = 5;      // HMM çözünürlüğü (0,2 yarım ses); çıkan perde adaydan kesin alınır
const MAX_SEMITONES_PER_SEC = 35.92 * 12;
const SWITCH_PROB = 0.01;         // sesli ↔ sessiz geçiş
const NO_TROUGH_PROB = 0.01;      // hiçbir çukur eşik altında değilken en derin çukura verilen pay
const BOLTZMANN = 2;

const hzToMidi = hz => 12 * Math.log2(hz / 440) + 69;

// Beta(2, 18) eşik dağılımı: tamsayı parametrede CDF = P(Binom(19, x) ≥ 2).
const BETA_PROBS = (() => {
    const cdf = x => 1 - (1 - x) ** 19 - 19 * x * (1 - x) ** 18;
    const p = new Float64Array(N_THRESH);
    for (let i = 0; i < N_THRESH; i++) p[i] = cdf((i + 1) / N_THRESH) - cdf(i / N_THRESH);
    return p;
})();

/**
 * Kare başına perde adayları. Döner: { cands: [[{ midi, prob }]], voicedProb: Float32Array }
 * Kare k, k·hop örneğine ortalanır.
 */
function candidates(audio, sr, { fmin, fmax, hop, win, isCancelled }) {
    const tauMin = Math.max(2, Math.floor(sr / fmax));
    const tauMax = Math.ceil(sr / fmin);
    const len = win + tauMax + 1;
    let N = 1;
    while (N < len) N <<= 1;
    const re = new Float64Array(N), im = new Float64Array(N);
    const frame = new Float64Array(len);
    const sq = new Float64Array(len + 1);
    const d = new Float64Array(tauMax + 2);
    const nFrames = Math.max(1, Math.ceil(audio.length / hop));
    const cands = new Array(nFrames);
    const voicedProb = new Float32Array(nFrames);
    const troughTau = [], troughH = [];

    for (let k = 0; k < nFrames; k++) {
        if (k % 2048 === 0 && isCancelled?.()) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });
        const start = k * hop - (len >> 1);
        let energy = 0;
        for (let i = 0; i < len; i++) {
            const j = start + i;
            const v = j >= 0 && j < audio.length ? audio[j] : 0;
            frame[i] = v;
            sq[i + 1] = sq[i] + v * v;
            if (i < win) energy += v * v;
        }
        cands[k] = [];
        if (energy < 1e-9 * win) continue;
        // Öz ilinti: gerçek kısım ilk `win` örnek, sanal kısım tüm kare → tek FFT'de iki spektrum.
        for (let i = 0; i < N; i++) { re[i] = i < win ? frame[i] : 0; im[i] = i < len ? frame[i] : 0; }
        fft(re, im);
        for (let i = 0; i <= N >> 1; i++) {
            const j = (N - i) & (N - 1);
            const ar = (re[i] + re[j]) / 2, ai = (im[i] - im[j]) / 2;      // A = ilk win örnek
            const xr = (im[i] + im[j]) / 2, xi = (re[j] - re[i]) / 2;      // X = tüm kare
            // conj(A)·X
            const pr = ar * xr + ai * xi, pi = ar * xi - ai * xr;
            re[i] = pr; im[i] = pi;
            if (j !== i) { re[j] = pr; im[j] = -pi; }
        }
        fft(re, im, true);
        // d(τ) = Σ (x_j − x_{j+τ})², CMNDF d'(τ) = d(τ)·τ / Σ_{1..τ} d
        let run = 0;
        d[0] = 1;
        for (let tau = 1; tau <= tauMax + 1; tau++) {
            const dt = Math.max(0, energy + (sq[tau + win] - sq[tau]) - 2 * re[tau]);
            run += dt;
            d[tau] = run > 0 ? dt * tau / run : 1;
        }
        troughTau.length = 0; troughH.length = 0;
        for (let tau = tauMin; tau <= tauMax; tau++) {
            if (d[tau] < d[tau + 1] && (tau === tauMin || d[tau] <= d[tau - 1])) {
                // Parabolik ara değer: kesin periyot ve çukur derinliği.
                const a = d[tau - 1], m = d[tau], z = d[tau + 1];
                const den = a - 2 * m + z;
                const off = den > 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - z) / den)) : 0;
                troughTau.push(tau + off);
                troughH.push(m);
            }
        }
        const nt = troughTau.length;
        if (!nt) continue;
        const prob = new Float64Array(nt);
        let globalMin = 0;
        for (let i = 1; i < nt; i++) if (troughH[i] < troughH[globalMin]) globalMin = i;
        const norm = 1 - Math.exp(-BOLTZMANN);
        for (let s = 0; s < N_THRESH; s++) {
            const thr = (s + 1) / N_THRESH;
            let below = 0;
            for (let i = 0; i < nt; i++) if (troughH[i] < thr) below++;
            if (!below) { prob[globalMin] += NO_TROUGH_PROB * BETA_PROBS[s]; continue; }
            // Eşik altındaki çukurlar sırayla Boltzmann önseli alır: ilk (en kısa periyot) en çok.
            const z = norm / (1 - Math.exp(-BOLTZMANN * below));
            let pos = 0;
            for (let i = 0; i < nt; i++) {
                if (troughH[i] >= thr) continue;
                prob[i] += z * Math.exp(-BOLTZMANN * pos) * BETA_PROBS[s];
                pos++;
            }
        }
        let vp = 0;
        for (let i = 0; i < nt; i++) {
            if (prob[i] <= 0) continue;
            cands[k].push({ midi: hzToMidi(sr / troughTau[i]), prob: prob[i] });
            vp += prob[i];
        }
        voicedProb[k] = Math.min(1, vp);
    }
    return { cands, voicedProb };
}

/**
 * audio: mono Float32Array. Döner: { f0: Float32Array (MIDI, kesirli; sessizde NaN),
 *   voiced: Uint8Array, voicedProb: Float32Array, hop } — kare k, k·hop örneğine ortalanır.
 */
function pyin(audio, sr, { fmin = 65, fmax = 1100, hop = 256, win = 1024, isCancelled } = {}) {
    const { cands, voicedProb } = candidates(audio, sr, { fmin, fmax, hop, win, isCancelled });
    const n = cands.length;
    const lo = hzToMidi(fmin);
    const nBins = Math.ceil((hzToMidi(fmax) - lo) * BINS_PER_SEMITONE) + 1;
    const width = Math.max(1, Math.round(MAX_SEMITONES_PER_SEC * hop / sr * BINS_PER_SEMITONE));
    const binOf = m => Math.max(0, Math.min(nBins - 1, Math.round((m - lo) * BINS_PER_SEMITONE)));

    // Üçgen geçiş ağırlıkları (log), |Δkutu| ≤ width.
    const logT = new Float64Array(width + 1);
    let tSum = 0;
    for (let dd = -width; dd <= width; dd++) tSum += width + 1 - Math.abs(dd);
    for (let dd = 0; dd <= width; dd++) logT[dd] = Math.log((width + 1 - dd) / tSum);
    const lStay = Math.log(1 - SWITCH_PROB), lSwitch = Math.log(SWITCH_PROB);
    const FLOOR = Math.log(1e-30);

    // Durum s < nBins: sesli kutu s; s ≥ nBins: sessiz kutu s − nBins.
    let prev = new Float64Array(2 * nBins), cur = new Float64Array(2 * nBins);
    const back = new Uint16Array(n * 2 * nBins);
    const obsV = new Float64Array(nBins);
    const emission = k => {
        obsV.fill(0);
        for (const c of cands[k]) obsV[binOf(c.midi)] += c.prob;
        return Math.log(Math.max((1 - voicedProb[k]) / nBins, 1e-30));
    };
    let eU = emission(0);
    for (let b = 0; b < nBins; b++) {
        prev[b] = Math.log(0.5) + (obsV[b] > 0 ? Math.log(obsV[b]) : FLOOR);
        prev[nBins + b] = Math.log(0.5) + eU;
    }
    for (let k = 1; k < n; k++) {
        eU = emission(k);
        const row = k * 2 * nBins;
        for (let b = 0; b < nBins; b++) {
            let bestV = -Infinity, argV = 0, bestU = -Infinity, argU = 0;
            const j0 = Math.max(0, b - width), j1 = Math.min(nBins - 1, b + width);
            for (let j = j0; j <= j1; j++) {
                const t = logT[Math.abs(b - j)];
                const vv = prev[j] + lStay + t, uv = prev[nBins + j] + lSwitch + t;
                const uu = prev[nBins + j] + lStay + t, vu = prev[j] + lSwitch + t;
                if (vv > bestV) { bestV = vv; argV = j; }
                if (uv > bestV) { bestV = uv; argV = nBins + j; }
                if (uu > bestU) { bestU = uu; argU = nBins + j; }
                if (vu > bestU) { bestU = vu; argU = j; }
            }
            cur[b] = bestV + (obsV[b] > 0 ? Math.log(obsV[b]) : FLOOR);
            cur[nBins + b] = bestU + eU;
            back[row + b] = argV;
            back[row + nBins + b] = argU;
        }
        [prev, cur] = [cur, prev];
    }
    let s = 0;
    for (let i = 1; i < 2 * nBins; i++) if (prev[i] > prev[s]) s = i;

    const f0 = new Float32Array(n).fill(NaN);
    const voiced = new Uint8Array(n);
    for (let k = n - 1; k >= 0; k--) {
        if (s < nBins) {
            // Perde, kutunun yakınındaki en olası adaydan kesin alınır.
            let best = null;
            for (const c of cands[k]) {
                if (Math.abs(binOf(c.midi) - s) <= 1 && (!best || c.prob > best.prob)) best = c;
            }
            f0[k] = best ? best.midi : lo + s / BINS_PER_SEMITONE;
            voiced[k] = 1;
        }
        if (k > 0) s = back[k * 2 * nBins + s];
    }
    return { f0, voiced, voicedProb, hop };
}

module.exports = { pyin, candidates };
