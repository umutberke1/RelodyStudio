// Diskte kullanıcıya görünen adlar: Windows'ta geçerli dosya adları ve stem dosya adları.

/** Windows dosya/klasör adı için güvenli hâle getirir (yasak karakterler, sondaki nokta/boşluk, ayrılmış adlar). */
function safeName(name) {
    const s = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim().slice(0, 150);
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) || !s ? `_${s}` : s;
}

// Stem dosyaları DAW'larda olduğu gibi İngilizce ve büyük harfle: "Vocals.flac".
const STEM_FILE = {
    vocals: "Vocals", drums: "Drums", bass: "Bass", other: "Other",
    accompaniment: "Accompaniment", instruments: "Instruments", remaining: "Remaining"
};
const stemFileName = key => `${STEM_FILE[key] || safeName(key)}.flac`;

module.exports = { safeName, STEM_FILE, stemFileName };
