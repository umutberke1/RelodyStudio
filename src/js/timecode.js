// Bölge alanları için hassas zaman: "1:02.437" biçimi ve elle yazılan değerlerin çözümlenmesi.

/** sn → "m:ss.mmm" (bir saati aşarsa "h:mm:ss.mmm"). */
export function formatPrecise(sec) {
    const ms = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    const frac = String(ms % 1000).padStart(3, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}.${frac}` : `${m}:${ss}.${frac}`;
}

/**
 * "62.5", "62,5", "1:02.5", "1:02", "0:01:02.437" → saniye. Geçersizse NaN.
 * Dakika ve saniye alanları 60'ı aşamaz (ilk alan hariç: "75" ya da "75:00" kabul edilir).
 */
export function parseTime(text) {
    const parts = String(text).trim().replace(",", ".").split(":");
    if (!parts.length || parts.length > 3 || parts.some(p => !/^\d+(\.\d+)?$/.test(p))) return NaN;
    const nums = parts.map(Number);
    if (nums.slice(0, -1).some(n => !Number.isInteger(n))) return NaN;
    if (nums.slice(1).some(n => n >= 60)) return NaN;
    return nums.reduce((acc, n) => acc * 60 + n, 0);
}
