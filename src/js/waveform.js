/** Kanalların ortalamasından, kova başına [min, max] tepe değerleri üretir. */
export function computePeaks(buffer, buckets = 2000) {
    const n = buffer.length;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const peaks = new Float32Array(buckets * 2);
    const step = n / buckets;
    for (let b = 0; b < buckets; b++) {
        const start = Math.floor(b * step), end = Math.min(n, Math.floor((b + 1) * step));
        let min = 0, max = 0;
        for (let i = start; i < end; i++) {
            let v = 0;
            for (const ch of channels) v += ch[i];
            v /= channels.length;
            if (v < min) min = v; else if (v > max) max = v;
        }
        peaks[b * 2] = min;
        peaks[b * 2 + 1] = max;
    }
    return peaks;
}

/** Tuvali cihaz piksel oranına göre çizer; `progress` (0–1) öncesi vurgu rengiyle. */
export function drawWaveform(canvas, peaks, progress, colors, { absolute = false } = {}) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    const mid = h / 2;
    ctx.fillStyle = colors.axis;
    ctx.fillRect(0, Math.floor(mid), w, Math.max(1, Math.round(dpr)));
    if (!peaks) return;

    // Varsayılan: en yüksek değere göre ölçekle (sessiz kayıtlar da görünsün).
    // absolute: 0 dBFS tam yükseklik; mikserde stem'lerin gerçek seviyeleri karşılaştırılabilsin.
    let top = 1;
    if (!absolute) {
        top = 0;
        for (let i = 0; i < peaks.length; i++) top = Math.max(top, Math.abs(peaks[i]));
    }
    const scale = top > 0 ? (mid * 0.94) / top : 0;

    const buckets = peaks.length / 2;
    const bar = Math.max(1, Math.round(2 * dpr)), gap = Math.max(1, Math.round(dpr));
    const playedX = progress * w;
    for (let x = 0; x < w; x += bar + gap) {
        const b0 = Math.floor((x / w) * buckets), b1 = Math.max(b0 + 1, Math.floor(((x + bar) / w) * buckets));
        let min = 0, max = 0;
        for (let b = b0; b < b1 && b < buckets; b++) {
            min = Math.min(min, peaks[b * 2]);
            max = Math.max(max, peaks[b * 2 + 1]);
        }
        const y0 = mid - max * scale, y1 = mid - min * scale;
        ctx.fillStyle = x < playedX ? colors.played : colors.wave;
        ctx.fillRect(x, y0, bar, Math.max(1, y1 - y0));
    }
    if (progress > 0 && progress < 1) {
        ctx.fillStyle = colors.head;
        ctx.fillRect(Math.round(playedX), 0, Math.max(1, Math.round(dpr)), h);
    }
}
