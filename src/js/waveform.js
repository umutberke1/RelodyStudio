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

/**
 * Tuvali cihaz piksel oranına göre çizer.
 * progress: 0–1 (tüm kayıt içinde); öncesi vurgu rengiyle.
 * from/to: görünen pencere (0–1, yakınlaştırma). grid: { bpm, firstBeat, duration } vuruş çizgileri.
 * absolute: 0 dBFS tam yükseklik (mikserde stem seviyeleri karşılaştırılabilsin).
 */
export function drawWaveform(canvas, peaks, progress, colors, { absolute = false, from = 0, to = 1, grid = null } = {}) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    const span = Math.max(1e-9, to - from);
    const xOf = frac => ((frac - from) / span) * w;

    if (grid?.bpm && grid.duration > 0) drawGrid(ctx, grid, from, span, w, h, dpr, colors);

    const mid = h / 2;
    ctx.fillStyle = colors.axis;
    ctx.fillRect(0, Math.floor(mid), w, Math.max(1, Math.round(dpr)));
    if (!peaks) return;

    // Varsayılan: en yüksek değere göre ölçekle (sessiz kayıtlar da görünsün).
    let top = 1;
    if (!absolute) {
        top = 0;
        for (let i = 0; i < peaks.length; i++) top = Math.max(top, Math.abs(peaks[i]));
    }
    const scale = top > 0 ? (mid * 0.94) / top : 0;

    const buckets = peaks.length / 2;
    const bar = Math.max(1, Math.round(2 * dpr)), gap = Math.max(1, Math.round(dpr));
    const playedX = xOf(progress);
    for (let x = 0; x < w; x += bar + gap) {
        const b0 = Math.floor((from + (x / w) * span) * buckets);
        const b1 = Math.max(b0 + 1, Math.floor((from + ((x + bar) / w) * span) * buckets));
        let min = 0, max = 0;
        for (let b = Math.max(0, b0); b < b1 && b < buckets; b++) {
            min = Math.min(min, peaks[b * 2]);
            max = Math.max(max, peaks[b * 2 + 1]);
        }
        const y0 = mid - max * scale, y1 = mid - min * scale;
        ctx.fillStyle = x < playedX ? colors.played : colors.wave;
        ctx.fillRect(x, y0, bar, Math.max(1, y1 - y0));
    }
    if (progress > from && progress < to) {
        ctx.fillStyle = colors.head;
        ctx.fillRect(Math.round(playedX), 0, Math.max(1, Math.round(dpr)), h);
    }
}

/** Vuruş çizgileri; ölçü başları (4 vuruş) daha belirgin. Çizgiler çok sıklaşırsa yalnızca ölçüler çizilir. */
function drawGrid(ctx, { bpm, firstBeat, duration }, from, span, w, h, dpr, colors) {
    const beat = 60 / bpm;
    const pxPerBeat = (beat / (span * duration)) * w;
    if (pxPerBeat * 4 < 6 * dpr) return;
    const showBeats = pxPerBeat >= 8 * dpr;
    const t0 = from * duration, t1 = (from + span) * duration;
    let n = Math.ceil((t0 - firstBeat) / beat);
    for (let t = firstBeat + n * beat; t <= t1; t += beat, n++) {
        const bar = ((n % 4) + 4) % 4 === 0;
        if (!bar && !showBeats) continue;
        ctx.fillStyle = bar ? colors.gridBar : colors.grid;
        ctx.fillRect(Math.round(((t / duration - from) / span) * w), 0, Math.max(1, Math.round(dpr)), h);
    }
}
