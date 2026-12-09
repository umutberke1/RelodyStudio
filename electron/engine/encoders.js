// Dışa aktarma kodlayıcıları: WAV (16/24 bit, 32 bit float), FLAC 24 bit, MP3 (LAME, WASM).
const fs = require("fs");
const { writeFlac } = require("./flac");

const BLOCK = 65536;

const FORMATS = {
    wav24: { ext: "wav", label: "WAV 24 bit" },
    wav32f: { ext: "wav", label: "WAV 32 bit float" },
    wav16: { ext: "wav", label: "WAV 16 bit" },
    flac24: { ext: "flac", label: "FLAC 24 bit" },
    mp3: { ext: "mp3", label: "MP3 320 kbps" }
};

function peakOf(channels) {
    let peak = 0;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
    return peak;
}

function wavHeader(dataBytes, channels, sampleRate, bits, isFloat) {
    const h = Buffer.alloc(44);
    const blockAlign = channels * (bits / 8);
    h.write("RIFF", 0); h.writeUInt32LE(36 + dataBytes, 4); h.write("WAVE", 8);
    h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(isFloat ? 3 : 1, 20); h.writeUInt16LE(channels, 22);
    h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * blockAlign, 28); h.writeUInt16LE(blockAlign, 32); h.writeUInt16LE(bits, 34);
    h.write("data", 36); h.writeUInt32LE(dataBytes, 40);
    return h;
}

/** Tamsayı biçimlerde ±1 dışı örnekler kırpılır; 16 bitte TPDF dither uygulanır. */
function writeWav(file, channels, sampleRate, kind, onProgress) {
    const bits = kind === "wav16" ? 16 : kind === "wav24" ? 24 : 32;
    const isFloat = kind === "wav32f";
    const n = channels[0].length, c = channels.length, bps = bits / 8;
    const dataBytes = n * c * bps;
    if (36 + dataBytes > 0xffffffff) throw Object.assign(new Error("WAV file would exceed 4 GB"), { code: "TOO_LARGE" });
    const fd = fs.openSync(file, "w");
    try {
        fs.writeSync(fd, wavHeader(dataBytes, c, sampleRate, bits, isFloat));
        const buf = Buffer.alloc(BLOCK * c * bps);
        let seed = 22222;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
        for (let start = 0; start < n; start += BLOCK) {
            const frames = Math.min(BLOCK, n - start);
            let o = 0;
            for (let f = 0; f < frames; f++) {
                for (let ch = 0; ch < c; ch++) {
                    const v = channels[ch][start + f];
                    if (isFloat) { buf.writeFloatLE(v, o); o += 4; continue; }
                    if (bits === 16) {
                        const d = v * 32767 + (rnd() - rnd());
                        buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(d))), o); o += 2;
                    } else {
                        const s = Math.max(-8388608, Math.min(8388607, Math.round(v * 8388608)));
                        buf.writeIntLE(s, o, 3); o += 3;
                    }
                }
            }
            fs.writeSync(fd, buf, 0, o);
            onProgress?.((start + frames) / n);
        }
    } finally {
        fs.closeSync(fd);
    }
}

let mp3Factory = null;

async function writeMp3(file, channels, sampleRate, onProgress) {
    // LAME (LGPL) ayrı .wasm dosyasından yüklenir: paketli uygulamada bu dosya asar dışında kalır ve
    // kullanıcı kendi derlediği LAME ile değiştirebilir (LGPL'nin yeniden bağlama koşulu).
    mp3Factory ??= (() => {
        const { createEncoder } = require("wasm-media-encoders");
        const wasm = fs.readFileSync(require.resolve("wasm-media-encoders/wasm/mp3"));
        return () => createEncoder("audio/mpeg", wasm);
    })();
    const encoder = await mp3Factory();
    encoder.configure({ sampleRate, channels: channels.length, bitrate: 320 });
    const fd = fs.openSync(file, "w");
    try {
        const n = channels[0].length;
        const step = sampleRate * 4;
        for (let start = 0; start < n; start += step) {
            const end = Math.min(n, start + step);
            // Kodlayıcı ±1 dışını kendisi kırpar; dönen tampon bir sonraki çağrıda yeniden kullanılır.
            const out = encoder.encode(channels.map(ch => ch.subarray(start, end)));
            if (out.length) fs.writeSync(fd, out);
            onProgress?.(end / n);
        }
        const last = encoder.finalize();
        if (last.length) fs.writeSync(fd, last);
    } finally {
        fs.closeSync(fd);
    }
}

/** Seçilen biçimde dosya yazar. Dönen: { peak, clipped } */
async function encode(file, channels, sampleRate, format, onProgress) {
    if (!FORMATS[format]) throw new Error("Unknown format");
    const peak = peakOf(channels);
    if (format === "mp3") await writeMp3(file, channels, sampleRate, onProgress);
    else if (format === "flac24") { await writeFlac(file, channels, sampleRate, { allowScale: false }); onProgress?.(1); }
    else writeWav(file, channels, sampleRate, format, onProgress);
    return { peak, clipped: format !== "wav32f" && peak > 1 };
}

module.exports = { FORMATS, encode, writeWav, peakOf };
