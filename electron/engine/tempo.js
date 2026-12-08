// Tempo ve ilk vuruş: onset zarfının otokorelasyonu, sonra tüm şarkı boyunca ince ayar.
// Başvuru projesindeki tempoDetection.js'in aynısı (CommonJS).
const HOP = 256;

// Her kısa dilimin bas ve tizde bir öncekine göre ne kadar yükseldiği.
function onsetEnvelope(samples, sampleRate) {
    const smoothing = 1 - Math.exp(-2 * Math.PI * 160 / sampleRate);
    const envelope = new Float32Array(Math.floor(samples.length / HOP));
    let low = 0, previous = 0, lastLow = 0, lastHigh = 0;
    for (let frame = 0; frame < envelope.length; frame++) {
        let lowEnergy = 0, highEnergy = 0;
        for (let i = frame * HOP; i < (frame + 1) * HOP; i++) {
            low += smoothing * (samples[i] - low);
            lowEnergy += low * low;
            highEnergy += (samples[i] - previous) ** 2;
            previous = samples[i];
        }
        const bass = Math.log1p(1000 * Math.sqrt(lowEnergy / HOP));
        const high = Math.log1p(1000 * Math.sqrt(highEnergy / HOP));
        envelope[frame] = Math.max(0, bass - lastLow) + Math.max(0, high - lastHigh);
        lastLow = bass;
        lastHigh = high;
    }
    return envelope;
}

/** { bpm, firstBeat (sn) } ya da düzenli nabız yoksa null. */
function detectTempo(samples, sampleRate) {
    const rate = sampleRate / HOP;
    const envelope = onsetEnvelope(samples, sampleRate);
    if (envelope.length < rate * 4) return null;
    let mean = 0;
    for (const v of envelope) mean += v;
    mean /= envelope.length;
    const centered = envelope.map(v => v - mean);
    const correlate = lag => {
        let sum = 0;
        for (let i = lag; i < centered.length; i++) sum += centered[i] * centered[i - lag];
        return sum / (centered.length - lag);
    };
    const power = correlate(0);
    if (!(power > 1e-9)) return null;
    const cache = new Map();
    const cached = lag => cache.get(lag) ?? cache.set(lag, correlate(lag)).get(lag);
    const at = lag => {
        const base = Math.floor(lag);
        return cached(base) + (lag - base) * (cached(base + 1) - cached(base));
    };
    let coarse = 0, best = 0, strength = 0;
    for (let bpm = 60; bpm <= 200; bpm += 0.5) {
        const match = at(rate * 60 / bpm);
        // Yarı ve çift tempo eşit uyar; tipik şarkıya yakın olanı yeğle.
        const score = match * Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.8) ** 2);
        if (score > best) { best = score; coarse = bpm; strength = match / power; }
    }
    if (strength < 0.08) return null;
    const pulse = bpm => {
        const turn = 2 * Math.PI * bpm / 60 / rate;
        let re = 0, im = 0;
        for (let i = 0; i < centered.length; i++) {
            re += centered[i] * Math.cos(turn * i);
            im += centered[i] * Math.sin(turn * i);
        }
        return Math.hypot(re, im);
    };
    let fine = coarse, peak = 0;
    for (let bpm = coarse - 1.5; bpm <= coarse + 1.5; bpm += 0.05) {
        const size = pulse(bpm);
        if (size > peak) { peak = size; fine = bpm; }
    }
    const bpm = Math.round(fine);
    const period = rate * 60 / bpm;
    let first = 0, loudest = -1;
    for (let offset = 0; offset < period; offset++) {
        let sum = 0;
        for (let beat = offset; beat < envelope.length - 1; beat += period) sum += envelope[Math.round(beat)];
        if (sum > loudest) { loudest = sum; first = offset; }
    }
    return { bpm, firstBeat: (first + 0.5) / rate };
}

module.exports = { detectTempo };
