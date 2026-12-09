// İşlenecek bölge (kırpma): { start, end } saniye ya da null (tüm şarkı).
import { t, formatClock, formatDuration } from "./i18n.js";

export const MIN_REGION = 1;

export const regionOf = project => {
    const r = project?.region;
    return r && r.end - r.start >= MIN_REGION ? r : null;
};

/** Ayırmada/MIDI'de işlenecek süre: bölge varsa onun uzunluğu, yoksa şarkının süresi. */
export const processedSeconds = (project, region = regionOf(project)) =>
    region ? region.end - region.start : project.durationSec;

/** Örnek dizisinden bölgeyi kopyalar (IPC'ye yalnızca seçilen kısım gider). */
export function sliceSamples(samples, rate, region) {
    if (!region) return samples;
    const a = Math.max(0, Math.floor(region.start * rate));
    const b = Math.min(samples.length, Math.ceil(region.end * rate));
    return samples.slice(a, Math.max(a, b));
}

/** AudioBuffer'dan bölgeyi yeni bir AudioBuffer olarak çıkarır. */
export function sliceBuffer(buffer, region) {
    if (!region) return buffer;
    const a = Math.floor(region.start * buffer.sampleRate);
    const len = Math.max(1, Math.min(buffer.length, Math.ceil(region.end * buffer.sampleRate)) - a);
    const out = new AudioBuffer({ length: len, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(a, a + len), c);
    return out;
}

/** "1:02.4 – 1:45.0 (42.6 sn)" */
export const regionText = r => t("region.range", {
    start: formatClock(r.start), end: formatClock(r.end), length: formatDuration(r.end - r.start)
});
