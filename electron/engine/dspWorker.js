// Ayırmanın CPU'ya ağır işleri için iş parçacığı: HTDemucs ters STFT'si ve FLAC kodlama.
// Aynı işlevler havuz kurulamazsa ana iş parçacığında da çağrılır (tasks).
const { parentPort } = require("worker_threads");
const dsp = require("./dsp");
const { writeFlac } = require("./flac");

const N = dsp.FFT_SIZE;
const window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const real = new Float64Array(N), imag = new Float64Array(N);

const tasks = {
    /**
     * Bir stem'in iki kanalı: zaman alanı çıktısı (xt, 2×SEGMENT) + spektrum çıktısının (xs, 2 kanal) ters STFT'si.
     * Dönen: [sol, sağ], her biri `length` örnek.
     */
    istft({ xt, xs, length }) {
        const S = dsp.HTDEMUCS_SEGMENT;
        const a = xt.slice(0, S), b = xt.slice(S, 2 * S);
        dsp.addHTDemucsSpectrumPair(xs, 0, 1, a, b, window, real, imag);
        return length < S ? [a.slice(0, length), b.slice(0, length)] : [a, b];
    },
    flac({ file, channels, sampleRate }) {
        return writeFlac(file, channels, sampleRate);
    }
};

if (parentPort) {
    parentPort.on("message", async ({ id, task, data }) => {
        try {
            const result = await tasks[task](data);
            const transfer = Array.isArray(result) ? result.map(r => r.buffer) : [];
            parentPort.postMessage({ id, result }, transfer);
        } catch (err) {
            parentPort.postMessage({ id, error: { message: err.message, code: err.code } });
        }
    });
}

module.exports = { tasks };
