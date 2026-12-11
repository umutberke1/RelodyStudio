// Ses seviyesi (dBFS) → MIDI velocity. Synth'ler ve DAW'lar velocity'yi genliğe çoğunlukla
// genlik ∝ (v/127)² eğrisiyle çevirir (≈ 40 dB aralık); önizleme de aynı eğriyi kullanır. Burada tersi
// uygulanır: v = refVel · 10^((dB − ref) / 40). Böylece çalınan MIDI'de notalar arası dB farkı
// kaynaktakiyle aynı kalır (6 dB kısık nota ≈ 0,71 kat velocity).
const DB_PER_VELOCITY_OCTAVE = 40;

function quantile(values, q) {
    const s = Float64Array.from(values).sort();
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/**
 * dbs: nota başına seviye (dBFS). ref: referans seviye (varsayılan: %90'lık değer, tek bir patlama
 * ölçeği bozmasın); refVel: referansın velocity'si. Referanstan yüksek notalar 127'ye kadar çıkar.
 */
function levelsToVelocities(dbs, { ref = dbs.length ? quantile(dbs, 0.9) : 0, refVel = 112 } = {}) {
    return dbs.map(db => Math.max(1, Math.min(127, Math.round(refVel * 10 ** ((db - ref) / DB_PER_VELOCITY_OCTAVE)))));
}

module.exports = { levelsToVelocities, quantile, DB_PER_VELOCITY_OCTAVE };
