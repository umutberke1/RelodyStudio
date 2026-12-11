// Davul → MIDI: davul stem'inde (ya da davul ağırlıklı seste) vuruşları bulur ve General MIDI davul
// notalarına çevirir. Perde modeli (Basic Pitch) davulda anlamlı sonuç vermediği için ayrı bir yol:
//   1) Kısa pencereli spektrum, dört frekans bandında log enerji
//   2) Bant başına yükseliş (spektral akı) ve uyarlamalı eşikle tepe seçimi
//   3) Sınıflama: bas bandı → kick, orta-tiz gürültü → snare, en tiz → hi-hat; tizin sönme süresi
//      açık hi-hat / crash ayrımını verir. Snare'in tize, kick'in ortaya taşan payı ayıklanır.
// Not biçimi: [perde, başlangıç sn, bitiş sn, şiddet 1–127] (Basic Pitch ile aynı).
const { fft, hann } = require("./dsp");

const SR = 22050;
const N = 1024;
const HOP = 128;                 // ≈ 5,8 ms zaman çözünürlüğü
const FRAME_SEC = HOP / SR;

// General MIDI davul haritası (kanal 10).
const GM = { kick: 36, snare: 38, hatClosed: 42, hatOpen: 46, crash: 49 };
const LENGTH = { kick: 0.12, snare: 0.12, hatClosed: 0.06, hatOpen: 0.2, crash: 0.4 };

const BANDS = {
    low: [30, 150],       // kick gövdesi
    mid: [150, 1500],     // snare gövdesi, tom
    upper: [1500, 5500],  // snare teli / gürültüsü
    high: [6500, 10500]   // hi-hat, zil
};

const binOf = hz => Math.round(hz * N / SR);

/** Her bant için kare başına dB enerji. Sinyal N/2 doldurulur: kare t, t·HOP örneğine ortalanır. */
function bandEnergies(audio) {
    const frames = Math.max(1, Math.floor(audio.length / HOP));
    const win = hann(N);
    const re = new Float64Array(N), im = new Float64Array(N);
    const out = Object.fromEntries(Object.keys(BANDS).map(k => [k, new Float32Array(frames)]));
    const ranges = Object.entries(BANDS).map(([k, [a, b]]) => [out[k], Math.max(1, binOf(a)), Math.min(N / 2, binOf(b))]);
    const half = N / 2;
    for (let t = 0; t < frames; t++) {
        const start = t * HOP - half;
        for (let i = 0; i < N; i++) {
            const j = start + i;
            re[i] = j >= 0 && j < audio.length ? audio[j] * win[i] : 0;
            im[i] = 0;
        }
        fft(re, im);
        for (const [arr, a, b] of ranges) {
            let e = 0;
            for (let k = a; k <= b; k++) e += re[k] * re[k] + im[k] * im[k];
            arr[t] = 10 * Math.log10(e / (b - a + 1) + 1e-12);
        }
    }
    // Sessizlikte -120 dB'e inen değerler, sesin girdiği karede aşırı büyük yükseliş üretmesin:
    // her bant kendi en yüksek değerinin 50 dB altında tabanlanır.
    for (const arr of Object.values(out)) {
        let max = -Infinity;
        for (const v of arr) if (v > max) max = v;
        const floor = max - 50;
        for (let t = 0; t < frames; t++) if (arr[t] < floor) arr[t] = floor;
    }
    return { frames, bands: out };
}

/**
 * Kare çözünürlüğü (≈6 ms) ve pencerenin yarısı kadar erken yükseliş yerine gerçek atak: karenin
 * çevresinde yumuşatılmış genliğin yerel tepenin %35'ini ilk geçtiği örnek.
 */
function refineOnset(audio, t) {
    const a = Math.max(0, t * HOP - 2 * HOP), b = Math.min(audio.length, t * HOP + N);
    const env = new Float32Array(Math.max(0, b - a));
    let acc = 0;
    for (let i = a; i < b; i++) { acc += 0.08 * (Math.abs(audio[i]) - acc); env[i - a] = acc; }
    let max = 0;
    for (const v of env) if (v > max) max = v;
    if (!(max > 0)) return t * HOP / SR;
    // Önceki vuruşun kuyruğu: pencerenin başındaki seviyenin üstüne çıkan ilk nokta.
    const base = env[0];
    const level = base + 0.35 * (max - base);
    for (let i = 0; i < env.length; i++) if (env[i] >= level) return Math.max(0, (a + i - 12) / SR);
    return t * HOP / SR;
}

/** Yükseliş: önceki iki karenin büyüğüne göre artış (dB), yalnızca pozitif. */
function flux(e) {
    const out = new Float32Array(e.length);
    for (let t = 2; t < e.length; t++) out[t] = Math.max(0, e[t] - Math.max(e[t - 1], e[t - 2]));
    return out;
}

function percentile(arr, q) {
    const vals = [];
    for (const v of arr) if (v > 0) vals.push(v);
    if (!vals.length) return 0;
    vals.sort((a, b) => a - b);
    return vals[Math.min(vals.length - 1, Math.floor(q * vals.length))];
}

/**
 * Tepe seçimi: yerel en büyük (±3 kare), kayan ortalamanın üstünde ve parçanın kendi ölçeğine göre
 * eşiği aşan kareler. minGap: aynı sınıfta iki vuruş arası en kısa süre (sn).
 */
function pickPeaks(f, { thresh, minGap, energy, floorDb }) {
    const scale = percentile(f, 0.98) || 1;
    const W = Math.round(0.1 / FRAME_SEC);
    const gap = Math.round(minGap / FRAME_SEC);
    const peaks = [];
    let sum = 0;
    let last = -Infinity;
    for (let t = 0; t < f.length; t++) {
        // Kayan ortalama: [t - W, t + W]
        const hiIdx = t + W, loIdx = t - W - 1;
        if (hiIdx < f.length) sum += f[hiIdx];
        if (loIdx >= 0) sum -= f[loIdx];
        const count = Math.min(f.length - 1, t + W) - Math.max(0, t - W) + 1;
        const mean = sum / count;
        const v = f[t];
        if (v <= 0) continue;
        let isMax = true;
        for (let k = Math.max(0, t - 3); k <= Math.min(f.length - 1, t + 3); k++) if (f[k] > v || (f[k] === v && k < t)) { isMax = false; break; }
        if (!isMax) continue;
        if (v < thresh * scale || v < mean * 1.5 + 0.5) continue;
        if (energy[t] < floorDb) continue;
        if (t - last < gap) {
            // Çok yakın iki tepe: güçlü olan kalır.
            if (peaks.length && v > peaks[peaks.length - 1].v) { peaks[peaks.length - 1] = { t, v: v / scale }; last = t; }
            continue;
        }
        peaks.push({ t, v: v / scale });
        last = t;
    }
    return peaks;
}

const near = (list, t, tol) => list.find(p => Math.abs(p.t - t) <= tol);

/** Şiddet: akının parçanın %98'lik değerine oranı (sıkıştırılmış), 30–127. */
const velocityOf = norm => Math.max(1, Math.min(127, Math.round(30 + 97 * Math.min(1, norm) ** 0.6)));

/**
 * audio: 22 050 Hz mono Float32Array. opts: { sensitivity 0–100 }
 * hooks: { onProgress(0–1), isCancelled() }
 * Döndürür: başlangıca göre sıralı notalar.
 */
function transcribeDrums(audio, opts = {}, hooks = {}) {
    if (hooks.isCancelled?.()) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });
    const s = Math.min(100, Math.max(0, Number(opts.sensitivity ?? 50))) / 100;
    const { frames, bands } = bandEnergies(audio);
    hooks.onProgress?.(0.6);
    const thresh = 0.42 - 0.3 * s;   // %50 → 0,27
    const peakOf = e => { let m = -Infinity; for (const v of e) if (v > m) m = v; return m; };
    // Parçanın en yüksek bant enerjisinin 45 dB altındaki vuruşlar sızıntı sayılır.
    const floor = band => peakOf(band) - 45;

    const fLow = flux(bands.low), fMid = flux(bands.mid), fUp = flux(bands.upper), fHigh = flux(bands.high);
    const fSnare = new Float32Array(frames);
    for (let t = 0; t < frames; t++) fSnare[t] = fMid[t] + 0.5 * fUp[t];

    let kicks = pickPeaks(fLow, { thresh, minGap: 0.07, energy: bands.low, floorDb: floor(bands.low) });
    let snares = pickPeaks(fSnare, { thresh: thresh * 1.1, minGap: 0.07, energy: bands.upper, floorDb: floor(bands.upper) });
    let hats = pickPeaks(fHigh, { thresh, minGap: 0.045, energy: bands.high, floorDb: floor(bands.high) });
    hooks.onProgress?.(0.85);

    // Kick'in vuruş tıkı orta bantta da yükseliş yapar: zayıf, kick'le çakışan "snare"ları at.
    const tol = Math.round(0.025 / FRAME_SEC);
    snares = snares.filter(sn => {
        const k = near(kicks, sn.t, tol);
        return !k || sn.v > 0.9 * k.v;
    });
    // Hi-hat ve zil orta bantta neredeyse hiç enerji taşımaz: orta bandı tizden güçlü yükselen aday snare'dir.
    const maxAround = (f, t) => Math.max(f[t - 1] || 0, f[t], f[t + 1] || 0, f[t + 2] || 0);
    // Bant yoğunlukları (dB/kutu) atağın hemen ardında: tını şekli sınıfı ayırır.
    const shape = (band, t) => Math.max(band[t], band[t + 1] ?? -Infinity, band[t + 2] ?? -Infinity, band[t + 3] ?? -Infinity);
    snares = snares.filter(sn => maxAround(fMid, sn.t) > 0 && shape(bands.mid, sn.t) - shape(bands.high, sn.t) > -10);
    // Snare'in gürültüsü bas bandına da taşar: snare'le çakışan "kick" ancak bas akısı snare'inkine
    // yakınsa ya da bas tize açıkça baskınsa gerçek (aynı anda çalınan kick + snare) sayılır.
    kicks = kicks.filter(k => {
        const sn = near(snares, k.t, tol);
        return !sn || k.v > 0.85 * sn.v || shape(bands.low, k.t) - shape(bands.upper, k.t) > 15;
    });
    // Snare'in teli tizde de yükselir: snare'le çakışan ve ondan zayıf "hi-hat"ları at.
    hats = hats.filter(h => {
        const sn = near(snares, h.t, tol);
        return !sn || h.v > 1.15 * sn.v;
    });

    const notes = [];
    const push = (kind, t, v) => {
        const start = refineOnset(audio, t);
        notes.push([GM[kind], +start.toFixed(4), +(start + LENGTH[kind]).toFixed(4), velocityOf(v)]);
    };
    for (const k of kicks) push("kick", k.t, k.v);
    for (const sn of snares) push("snare", sn.t, sn.v);
    const at = sec => Math.round(sec / FRAME_SEC);
    for (const h of hats) {
        // Tizin sönmesi: 200 ms sonra hâlâ yüksekse zil (crash), 120 ms sonra yüksekse açık hi-hat.
        const e0 = bands.high[h.t];
        const later = (sec, len = 3) => {
            let m = -Infinity;
            for (let k = h.t + at(sec); k < Math.min(frames, h.t + at(sec) + len); k++) m = Math.max(m, bands.high[k]);
            return m;
        };
        const kind = e0 - later(0.2) < 6 ? "crash" : e0 - later(0.12) < 10 ? "hatOpen" : "hatClosed";
        push(kind, h.t, h.v);
    }
    notes.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    hooks.onProgress?.(1);
    return notes;
}

const DRUM_NAMES = { 35: "Kick 2", 36: "Kick", 37: "Side stick", 38: "Snare", 39: "Clap", 40: "Snare 2", 41: "Low tom", 42: "Hi-hat", 43: "Low tom 2",
    44: "Pedal hi-hat", 45: "Mid tom", 46: "Open hi-hat", 47: "Mid tom 2", 48: "High tom", 49: "Crash", 50: "High tom 2", 51: "Ride", 52: "China",
    53: "Ride bell", 54: "Tambourine", 55: "Splash", 56: "Cowbell", 57: "Crash 2", 59: "Ride 2" };

module.exports = { transcribeDrums, GM, DRUM_NAMES, SR };
