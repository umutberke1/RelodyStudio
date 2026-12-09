// Stem ayırma için sinyal işleme: FFT, STFT/iSTFT, Spleeter maskeleri, HTDemucs spektrumu.
// Referans: Relody v1.2.16 stemWorker.js (davranış aynı tutuldu, ORT bağımlılığı ayrıldı).
const MODEL_RATE = 44100;
const FFT_SIZE = 4096;
const HOP = 1024;
const FREQ_BINS = FFT_SIZE / 2 + 1;
const SPLEETER_BINS = 1024;
const HTDEMUCS_SEGMENT = 343980;
const HTDEMUCS_FRAMES = Math.ceil(HTDEMUCS_SEGMENT / HOP);
const HTDEMUCS_FFT_SCALE = Math.sqrt(FFT_SIZE);

const fftTwiddles = new Map();
const fftSwapPairs = new Map();

/** Yerinde, 2'nin kuvveti uzunlukta karmaşık FFT. `inverse` 1/n ölçeklemesini içerir (scale=false ile atlanır). */
function fft(real, imag, inverse = false, scale = true) {
    const n = real.length;
    let swaps = fftSwapPairs.get(n);
    if (!swaps) {
        const pairs = [];
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) pairs.push(i, j);
        }
        swaps = Uint32Array.from(pairs);
        fftSwapPairs.set(n, swaps);
    }
    for (let k = 0; k < swaps.length; k += 2) {
        const i = swaps[k], j = swaps[k + 1];
        const r = real[i], q = imag[i];
        real[i] = real[j]; imag[i] = imag[j];
        real[j] = r; imag[j] = q;
    }
    for (let size = 2; size <= n; size <<= 1) {
        let tw = fftTwiddles.get(size);
        if (!tw) {
            const tr = new Float64Array(size >> 1), ti = new Float64Array(size >> 1);
            for (let j = 0; j < tr.length; j++) {
                const angle = (2 * Math.PI * j) / size;
                tr[j] = Math.cos(angle);
                ti[j] = Math.sin(angle);
            }
            tw = [tr, ti];
            fftTwiddles.set(size, tw);
        }
        const [twiddleR, twiddleI] = tw;
        const half = size >> 1;
        for (let start = 0; start < n; start += size) {
            for (let j = 0; j < half; j++) {
                const even = start + j, odd = even + half;
                const wr = twiddleR[j], wi = inverse ? twiddleI[j] : -twiddleI[j];
                const tr = wr * real[odd] - wi * imag[odd];
                const ti = wr * imag[odd] + wi * real[odd];
                real[odd] = real[even] - tr;
                imag[odd] = imag[even] - ti;
                real[even] += tr;
                imag[even] += ti;
            }
        }
    }
    if (inverse && scale) for (let i = 0; i < n; i++) { real[i] /= n; imag[i] /= n; }
}

const hann = n => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

/* ---------------- Spleeter ---------------- */

function makeSpectrogram(samples) {
    const frameCount = Math.max(1, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
    const real = new Float32Array(frameCount * FREQ_BINS);
    const imag = new Float32Array(frameCount * FREQ_BINS);
    const magnitude = new Float32Array(frameCount * SPLEETER_BINS);
    const window = hann(FFT_SIZE);
    const re = new Float32Array(FFT_SIZE), im = new Float32Array(FFT_SIZE);
    for (let frame = 0; frame < frameCount; frame++) {
        im.fill(0);
        const offset = frame * HOP;
        for (let i = 0; i < FFT_SIZE; i++) re[i] = (samples[offset + i] || 0) * window[i];
        fft(re, im);
        const so = frame * FREQ_BINS, mo = frame * SPLEETER_BINS;
        for (let bin = 0; bin < FREQ_BINS; bin++) {
            real[so + bin] = re[bin];
            imag[so + bin] = im[bin];
            if (bin < SPLEETER_BINS) magnitude[mo + bin] = Math.hypot(re[bin], im[bin]);
        }
    }
    return { real, imag, magnitude, frameCount, window };
}

/** Spleeter girdisi: [2, splits, 512, 1024]. */
function spleeterInput(magnitudes, frameCount) {
    const padding = (512 - (frameCount % 512)) % 512;
    const splits = (frameCount + padding) / 512;
    const plane = splits * 512 * SPLEETER_BINS;
    const data = new Float32Array(2 * plane);
    for (let ch = 0; ch < 2; ch++) data.set(magnitudes[ch].subarray(0, frameCount * SPLEETER_BINS), ch * plane);
    return { data, dims: [2, splits, 512, SPLEETER_BINS], splits };
}

/** Tahminlerin karelerini oranlayarak yumuşak maske üretir. */
function ratioMasks(estimates, frameCount, splits) {
    const masks = estimates.map(() => new Float32Array(2 * frameCount * SPLEETER_BINS));
    const plane = splits * 512 * SPLEETER_BINS;
    const values = new Float32Array(estimates.length);
    for (let ch = 0; ch < 2; ch++) {
        for (let frame = 0; frame < frameCount; frame++) {
            const target = ch * frameCount * SPLEETER_BINS + frame * SPLEETER_BINS;
            for (let bin = 0; bin < SPLEETER_BINS; bin++) {
                let total = 1e-10;
                for (let k = 0; k < estimates.length; k++) {
                    const v = estimates[k][ch * plane + frame * SPLEETER_BINS + bin];
                    values[k] = v;
                    total += v * v;
                }
                for (let k = 0; k < estimates.length; k++) {
                    masks[k][target + bin] = (values[k] * values[k] + 1e-10 / estimates.length) / total;
                }
            }
        }
    }
    return masks;
}

/** Maskeyi karmaşık spektruma uygular; 1024 üstü kutulara karenin ortalama maskesi. Ağırlıklı overlap-add. */
function applyMaskAndInvert(spec, mask, targetLength) {
    const { frameCount, window } = spec;
    const outputLength = (frameCount - 1) * HOP + FFT_SIZE;
    const output = new Float32Array(outputLength);
    const weight = new Float32Array(outputLength);
    const real = new Float32Array(FFT_SIZE), imag = new Float32Array(FFT_SIZE);
    for (let frame = 0; frame < frameCount; frame++) {
        real.fill(0); imag.fill(0);
        const so = frame * FREQ_BINS, mo = frame * SPLEETER_BINS;
        let extension = 0;
        for (let bin = 0; bin < SPLEETER_BINS; bin++) extension += mask[mo + bin];
        extension /= SPLEETER_BINS;
        for (let bin = 0; bin < FREQ_BINS; bin++) {
            const gain = bin < SPLEETER_BINS ? mask[mo + bin] : extension;
            real[bin] = spec.real[so + bin] * gain;
            imag[bin] = spec.imag[so + bin] * gain;
        }
        for (let bin = 1; bin < FFT_SIZE / 2; bin++) {
            real[FFT_SIZE - bin] = real[bin];
            imag[FFT_SIZE - bin] = -imag[bin];
        }
        fft(real, imag, true);
        const offset = frame * HOP;
        for (let i = 0; i < FFT_SIZE; i++) {
            const w = window[i];
            output[offset + i] += real[i] * w;
            weight[offset + i] += w * w;
        }
    }
    for (let i = 0; i < outputLength; i++) output[i] = weight[i] > 1e-8 ? output[i] / weight[i] : 0;
    return output.subarray(0, Math.min(targetLength, outputLength));
}

/* ---------------- HTDemucs ---------------- */

/**
 * Karışımın (sol + sağ, her biri HTDEMUCS_SEGMENT örnek) karmaşık STFT'si, modelin "mag" girdisi düzeninde:
 * [kanal][gerçek|sanal][bin][kare]. İki gerçek kanal tek bir karmaşık FFT'de birlikte dönüştürülür
 * (z = sol + i·sağ; X_sol[k] = (Z[k] + Z*[N-k]) / 2, X_sağ[k] = (Z[k] − Z*[N-k]) / 2i), FFT sayısı yarıya iner.
 */
function htdemucsSpectrogram(mix, window, real, imag, spectrum) {
    const bins = FFT_SIZE / 2;
    const plane = bins * HTDEMUCS_FRAMES;
    const left = mix.subarray(0, HTDEMUCS_SEGMENT), right = mix.subarray(HTDEMUCS_SEGMENT, 2 * HTDEMUCS_SEGMENT);
    const last = 2 * HTDEMUCS_SEGMENT - 2;
    const k = 0.5 / HTDEMUCS_FFT_SCALE;
    for (let frame = 0; frame < HTDEMUCS_FRAMES; frame++) {
        const start = frame * HOP - (3 * HOP) / 2;
        for (let i = 0; i < FFT_SIZE; i++) {
            const index = start + i;
            const r = index < 0 ? -index : Math.min(index, last - index);   // yansıtmalı dolgu
            real[i] = left[r] * window[i];
            imag[i] = right[r] * window[i];
        }
        fft(real, imag);
        for (let bin = 0; bin < bins; bin++) {
            const m = bin === 0 ? 0 : FFT_SIZE - bin;
            const zr = real[bin], zi = imag[bin], wr = real[m], wi = imag[m];
            const index = frame + bin * HTDEMUCS_FRAMES;
            spectrum[index] = (zr + wr) * k;                  // sol, gerçek
            spectrum[index + plane] = (zi - wi) * k;          // sol, sanal
            spectrum[index + 2 * plane] = (zi + wi) * k;      // sağ, gerçek
            spectrum[index + 3 * plane] = (wr - zr) * k;      // sağ, sanal
        }
    }
}

/**
 * Modelin spektrum çıktısındaki iki kanalı (a, b) ters STFT ile dalga formlarının üzerine ekler.
 * İki gerçek sonuç tek ters FFT'den çıkar: Z = X_a + i·X_b → gerçek kısım a, sanal kısım b.
 * spectrum: kanal düzlemleri [gerçek|sanal][bin][kare]; chA/chB kanal sırası.
 */
function addHTDemucsSpectrumPair(spectrum, chA, chB, waveA, waveB, window, real, imag) {
    const bins = FFT_SIZE / 2;
    const plane = bins * HTDEMUCS_FRAMES;
    const baseA = chA * 2 * plane, baseB = chB * 2 * plane;
    // Dört örtüşen periyodik Hann penceresinin kare toplamı sabit 1,5; ters FFT'nin 1/N'si de burada.
    const gain = HTDEMUCS_FFT_SCALE / 1.5 / FFT_SIZE;
    const length = Math.min(waveA.length, waveB.length);
    for (let frame = 0; frame < HTDEMUCS_FRAMES; frame++) {
        const ar0 = spectrum[baseA + frame], br0 = spectrum[baseB + frame];
        real[0] = ar0; imag[0] = br0;                         // DC'nin sanal kısmı yok sayılır
        real[bins] = imag[bins] = 0;                          // Nyquist bini modelde yok
        for (let bin = 1; bin < bins; bin++) {
            const index = frame + bin * HTDEMUCS_FRAMES;
            const ar = spectrum[baseA + index], ai = spectrum[baseA + index + plane];
            const br = spectrum[baseB + index], bi = spectrum[baseB + index + plane];
            real[bin] = ar - bi; imag[bin] = ai + br;
            real[FFT_SIZE - bin] = ar + bi; imag[FFT_SIZE - bin] = br - ai;
        }
        fft(real, imag, true, false);
        const start = frame * HOP - (3 * HOP) / 2;
        const from = Math.max(0, -start), to = Math.min(FFT_SIZE, length - start);
        for (let i = from; i < to; i++) {
            const w = window[i] * gain;
            waveA[start + i] += real[i] * w;
            waveB[start + i] += imag[i] * w;
        }
    }
}

/* ---------------- Birleştirme ---------------- */

function sumStems(parts) {
    return parts[0].map((channel, ci) => {
        const mixed = new Float32Array(channel.length);
        for (const part of parts) {
            const s = part[ci];
            for (let i = 0; i < mixed.length; i++) mixed[i] += s[i];
        }
        return mixed;
    });
}

const SOURCE_KEYS = ["vocals", "drums", "bass", "other"];

/** Modelin ham çıktılarını seçilen moda göre son stem'lere çevirir. */
function arrangeStems(raw, mode) {
    if (mode === "2") {
        return raw.accompaniment
            ? { vocals: raw.vocals, accompaniment: raw.accompaniment }
            : { vocals: raw.vocals, accompaniment: sumStems([raw.drums, raw.bass, raw.other]) };
    }
    if (mode === "3") return { vocals: raw.vocals, drums: raw.drums, instruments: sumStems([raw.bass, raw.other]) };
    if (mode === "4") return { vocals: raw.vocals, drums: raw.drums, bass: raw.bass, other: raw.other };
    if (mode?.type === "custom") {
        const picked = SOURCE_KEYS.filter(k => mode.stems.includes(k));
        const out = Object.fromEntries(picked.map(k => [k, raw[k]]));
        const rest = SOURCE_KEYS.filter(k => !picked.includes(k));
        if (rest.length) out.remaining = sumStems(rest.map(k => raw[k]));
        return out;
    }
    throw new Error("Invalid mode");
}

function isValidMode(mode) {
    if (["2", "3", "4"].includes(mode)) return true;
    return mode?.type === "custom" && Array.isArray(mode.stems) && new Set(mode.stems).size === mode.stems.length
        && mode.stems.length >= 2 && mode.stems.length <= 4 && mode.stems.every(k => SOURCE_KEYS.includes(k));
}

module.exports = {
    MODEL_RATE, FFT_SIZE, HOP, HTDEMUCS_SEGMENT, HTDEMUCS_FRAMES,
    fft, hann, makeSpectrogram, spleeterInput, ratioMasks, applyMaskAndInvert,
    htdemucsSpectrogram, addHTDemucsSpectrumPair, sumStems, arrangeStems, isValidMode, SOURCE_KEYS
};
