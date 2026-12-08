// Stem'leri 24 bit FLAC (seviye 5) olarak diske yazar. Tepe 1'i aşarsa `scale` ile bölünür;
// çalarken `scale` ile geri çarpılmalı.
const fs = require("fs");

const PCM_RANGE = 0x800000;
const BLOCK = 16384;
let flacReady = null;

function loadFlac() {
    flacReady ??= new Promise((resolve, reject) => {
        // Kütüphanenin Emscripten yükleyicisi, fetch varsa .wasm dosyasını fetch ile ister ve Node'da
        // dosya yolunda başarısız olur. Yükleme süresince fetch'i gizleyip fs ile okumasını sağlıyoruz.
        const savedFetch = globalThis.fetch;
        globalThis.fetch = undefined;
        const restore = () => { globalThis.fetch = savedFetch; };
        let Flac;
        try { Flac = require("libflacjs/dist/libflac.min.wasm.js"); }
        catch (err) { restore(); return reject(err); }
        if (Flac.isReady()) { restore(); return resolve(Flac); }
        const timer = setTimeout(() => { restore(); reject(new Error("FLAC encoder initialization timed out")); }, 15000);
        Flac.on("ready", () => { clearTimeout(timer); restore(); resolve(Flac); });
    }).catch(err => { flacReady = null; throw err; });
    return flacReady;
}

const toPcm24 = v => Math.max(-PCM_RANGE, Math.min(PCM_RANGE - 1, Math.round(v * PCM_RANGE)));

function peakOf(channels) {
    let peak = 0;
    for (const ch of channels) {
        for (let i = 0; i < ch.length; i++) {
            const a = Math.abs(ch[i]);
            if (a > peak) peak = a;
            else if (a !== a) throw new Error("Stem contains invalid audio samples");
        }
    }
    return peak;
}

/**
 * `channels` (Float32Array[]) → dosya. Dönen: { scale, peak, length, channels }.
 * allowScale: tepe 1'i aşarsa bölerek sakla (stem deposu); false ise kırp (dışa aktarma).
 */
async function writeFlac(file, channels, sampleRate, { allowScale = true } = {}) {
    const Flac = await loadFlac();
    const length = channels[0].length;
    const peak = peakOf(channels);
    const scale = allowScale ? Math.max(1, peak) : 1;
    const encoder = Flac.create_libflac_encoder(sampleRate, channels.length, 24, 5, length, true);
    if (!encoder) throw new Error("Could not create the FLAC encoder");
    const fd = fs.openSync(file, "w");
    try {
        const write = data => { fs.writeSync(fd, data); };
        if (Flac.init_encoder_stream(encoder, write) !== 0) throw new Error("Could not initialize the FLAC encoder");
        const pcm = new Int32Array(BLOCK * channels.length);
        for (let start = 0; start < length; start += BLOCK) {
            const frames = Math.min(BLOCK, length - start);
            for (let f = 0; f < frames; f++) {
                for (let c = 0; c < channels.length; c++) pcm[f * channels.length + c] = toPcm24(channels[c][start + f] / scale);
            }
            const view = frames === BLOCK ? pcm : pcm.subarray(0, frames * channels.length);
            if (!Flac.FLAC__stream_encoder_process_interleaved(encoder, view, frames)) throw new Error("Could not encode the FLAC stem");
        }
        if (!Flac.FLAC__stream_encoder_finish(encoder)) throw new Error("FLAC verification failed");
    } finally {
        Flac.FLAC__stream_encoder_delete(encoder);
        fs.closeSync(fd);
    }
    return { scale, peak, length, channels: channels.length };
}

module.exports = { writeFlac, toPcm24 };
