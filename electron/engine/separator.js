// Stem ayırma motoru: ONNX Runtime (Node) üzerinde Spleeter ve HTDemucs.
// Donanım: "auto" önce DirectML (her marka GPU) dener, olmazsa CPU. Elektron'dan bağımsızdır; düz Node'da da çalışır.
const os = require("os");
const { stemFileName } = require("../fsNames");
const { WorkerPool } = require("./workerPool");
const path = require("path");
const ort = require("onnxruntime-node");
const dsp = require("./dsp");
const models = require("./models");

const MAX_SECONDS = 20 * 60;
const tick = () => new Promise(r => setImmediate(r));

class Cancelled extends Error {
    constructor() { super("Cancelled"); this.code = "CANCELLED"; }
}

function sessionOptions(provider, engine) {
    const base = provider === "dml"
        ? { executionProviders: ["dml"], enableMemPattern: false, executionMode: "sequential" }
        : { executionProviders: ["cpu"], intraOpNumThreads: Math.max(1, os.availableParallelism() - 1) };
    // DirectML'in kendi düğüm birleştirmesi (ORT 1.24.3) HTDemucs'ta GLU bloklarını bozuyor: çıktı ~10^5 kat
    // büyüyor (NVIDIA ve AMD'de aynı). Birleştirme kapalıyken CPU ile fark 1e-4 ve hız ~12 kat (RTX 4060).
    if (provider === "dml" && engine === "htdemucs") base.extra = { "ep.dml.disable_graph_fusion": "1" };
    // HTDemucs'un FP16 ağırlıklı grafiği tam optimizasyonda bazı çalışma zamanlarında bozuluyor.
    base.graphOptimizationLevel = engine === "htdemucs" ? (provider === "dml" ? "basic" : "disabled") : "all";
    if (engine === "htdemucs" && provider === "cpu") base.enableCpuMemArena = false;
    return base;
}

const maxAbs = data => {
    let m = 0;
    for (let i = 0; i < data.length; i++) { const a = Math.abs(data[i]); if (a > m) m = a; }
    return m;
};

const allFinite = data => {
    for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) return false;
    return true;
};

/**
 * Bir modelin tek dosyası için çalıştırıcı: GPU'da hata ya da geçersiz çıktı olursa CPU'ya,
 * FP16'da geçersiz çıktı olursa FP32 kopyaya geçer.
 */
class ModelRunner {
    constructor(ctx, model, files, { cpuOnly = false } = {}) {
        this.ctx = ctx;
        this.model = model;
        this.cpuOnly = cpuOnly;
        this.files = files;          // { primary, fallback? }
        this.file = files.primary;
        this.provider = null;
        this.session = null;
    }

    async open(provider) {
        const p = await this.ctx.ensure(this.model, this.file);
        this.session = await ort.InferenceSession.create(p, sessionOptions(provider, this.model.engine));
        this.provider = provider;
    }

    async init() {
        if (this.ctx.device !== "cpu" && !this.cpuOnly) {
            try { await this.open("dml"); return; }
            catch (err) { this.ctx.log(`DirectML unavailable (${err.message}); using CPU`); }
        }
        await this.open("cpu");
    }

    async toCpu(reason) {
        this.ctx.log(`Leaving DirectML: ${reason}`);
        await this.release();
        await this.open("cpu");
    }

    async run(feeds, check) {
        let out;
        try {
            out = await this.session.run(feeds);
        } catch (err) {
            if (this.provider !== "dml") throw err;
            await this.toCpu(err.message);
            out = await this.session.run(feeds);
        }
        if (check(out)) return out;
        if (this.files.fallback && this.file !== this.files.fallback) {
            this.file = this.files.fallback;
            await this.release();
            await this.open(this.provider);
            out = await this.session.run(feeds);
            if (check(out)) return out;
        }
        if (this.provider === "dml") {
            await this.toCpu("invalid output");
            out = await this.session.run(feeds);
            if (check(out)) return out;
        }
        throw Object.assign(new Error("Stem contains invalid audio samples"), { code: "INVALID_OUTPUT" });
    }

    async release() {
        try { await this.session?.release(); } catch {}
        this.session = null;
    }
}

async function separateSpleeter(ctx, left, right, twoStem) {
    const model = models.getModel(twoStem ? "spleeter-2" : "spleeter-4");
    const names = twoStem ? ["vocals", "accompaniment"] : ["vocals", "drums", "bass", "other"];
    const runners = [];
    for (const [i, name] of names.entries()) {
        const files = twoStem ? { primary: `${name}.onnx` } : { primary: `${name}.fp16.onnx`, fallback: `${name}.onnx` };
        ctx.progress("load", 0.12 + (0.06 * i) / names.length);
        const r = new ModelRunner(ctx, model, files);
        await r.init();
        runners.push(r);
    }
    ctx.setDevice(runners.every(r => r.provider === "dml") ? "dml" : "cpu");

    const outputs = Object.fromEntries(names.map(n => [n, [new Float32Array(left.length), new Float32Array(left.length)]]));
    // 17,5 sn çekirdek + 3 sn bağlam iki 512 karelik model bloğuna sığar.
    const coreSize = dsp.MODEL_RATE * 17.5;
    const context = dsp.MODEL_RATE * 3;
    const pad = dsp.FFT_SIZE;
    const chunks = Math.ceil(left.length / coreSize);
    try {
        for (let coreStart = 0, chunk = 0; coreStart < left.length; coreStart += coreSize, chunk++) {
            ctx.checkCancel();
            const coreEnd = Math.min(left.length, coreStart + coreSize);
            const segStart = Math.max(0, coreStart - context);
            const segEnd = Math.min(left.length, coreEnd + context);
            const padded = [left, right].map(ch => {
                const a = new Float32Array(segEnd - segStart + pad * 2);
                a.set(ch.subarray(segStart, segEnd), pad);
                return a;
            });
            const spectra = padded.map(dsp.makeSpectrogram);
            const frameCount = spectra[0].frameCount;
            const input = dsp.spleeterInput([spectra[0].magnitude, spectra[1].magnitude], frameCount);
            const estimates = [];
            for (const [i, runner] of runners.entries()) {
                const feeds = { [runner.session.inputNames[0]]: new ort.Tensor("float32", input.data, input.dims) };
                const outName = () => runner.session.outputNames[0];
                const out = await runner.run(feeds, o => o[outName()].data.length === input.data.length && allFinite(o[outName()].data));
                estimates.push(out[outName()].data);
                ctx.progress("separate", 0.2 + 0.68 * ((chunk + (i + 1) / (runners.length + 1)) / chunks));
                await tick();
                ctx.checkCancel();
            }
            const masks = dsp.ratioMasks(estimates, frameCount, input.splits);
            const cropStart = pad + coreStart - segStart;
            const cropLength = coreEnd - coreStart;
            for (let ch = 0; ch < 2; ch++) {
                for (let k = 0; k < names.length; k++) {
                    const mask = masks[k].subarray(ch * frameCount * 1024, (ch + 1) * frameCount * 1024);
                    const wave = dsp.applyMaskAndInvert(spectra[ch], mask, padded[ch].length);
                    outputs[names[k]][ch].set(wave.subarray(cropStart, cropStart + cropLength), coreStart);
                }
            }
            ctx.progress("separate", 0.2 + 0.68 * ((chunk + 1) / chunks));
            await tick();
        }
    } finally {
        for (const r of runners) await r.release();
    }
    return outputs;
}

/**
 * HTDemucs, ~7,8 sn'lik örtüşen segmentlerle. Boru hattı: GPU segment k'yi hesaplarken ana iş parçacığı
 * k+1'in spektrumunu hazırlar; k'nin ters STFT'leri (stem başına bir görev) iş parçacığı havuzunda çalışır.
 */
async function separateHTDemucs(ctx, left, right, pool) {
    const model = models.getModel("htdemucs");
    const S = dsp.HTDEMUCS_SEGMENT, F = dsp.HTDEMUCS_FRAMES, N = dsp.FFT_SIZE;
    ctx.progress("load", 0.14);
    // GPU çıktısı yine de denetlenir (check); geçersizse iş CPU'da sürer.
    const runner = new ModelRunner(ctx, model, { primary: "htdemucs_htd_core_L343980_f16w.onnx" });
    await runner.init();
    ctx.setDevice(runner.provider);

    const names = ["drums", "bass", "other", "vocals"];
    const outputs = Object.fromEntries(names.map(n => [n, [new Float32Array(left.length), new Float32Array(left.length)]]));
    const overlap = S / 4, stride = S - overlap;
    const plane = (N / 2) * F;
    const window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const real = new Float64Array(N), imag = new Float64Array(N);
    // Çalışan oturum girdisine dokunmamak için iki girdi tamponu dönüşümlü kullanılır.
    const buffers = [0, 1].map(() => ({ mix: new Float32Array(2 * S), spectrum: new Float32Array(4 * plane) }));
    // Zaman alanı çıktısı girdi seviyesinde olmalı; çok büyük değerler bozuk çalışma zamanı demektir.
    const check = o => o.xt?.data.length === 8 * S && o.xs?.data.length === 16 * plane
        && allFinite(o.xt.data) && allFinite(o.xs.data) && maxAbs(o.xt.data) < 32;

    const offsets = [];
    for (let offset = 0; ; offset += stride) { offsets.push(offset); if (offset + S >= left.length) break; }
    const prepare = (k, buf) => {
        const offset = offsets[k], end = Math.min(offset + S, left.length);
        buf.mix.fill(0);
        buf.mix.set(left.subarray(offset, end));
        buf.mix.set(right.subarray(offset, end), S);
        dsp.htdemucsSpectrogram(buf.mix, window, real, imag, buf.spectrum);
    };
    /** Bir stem'in segment çıktısını tamamlayıcı rampalarla (segment sınırında sabit seviye) toplar. */
    const accumulate = (k, src, waves) => {
        const offset = offsets[k], hasNext = k < offsets.length - 1;
        for (let ch = 0; ch < 2; ch++) {
            const output = outputs[names[src]][ch], wave = waves[ch];
            for (let i = 0; i < wave.length; i++) {
                const w = offset > 0 && i < overlap ? (i + 1) / (overlap + 1)
                    : hasNext && i >= stride ? (S - i) / (overlap + 1) : 1;
                output[offset + i] += wave[i] * w;
            }
        }
    };

    const inflight = [];
    let done = 0;
    try {
        prepare(0, buffers[0]);
        for (let k = 0; k < offsets.length; k++) {
            ctx.checkCancel();
            const buf = buffers[k % 2];
            const running = runner.run({
                mix: new ort.Tensor("float32", buf.mix, [1, 2, S]),
                mag: new ort.Tensor("float32", buf.spectrum, [1, 4, N / 2, F])
            }, check);
            if (k + 1 < offsets.length) prepare(k + 1, buffers[(k + 1) % 2]);
            const out = await running;
            const length = Math.min(S, left.length - offsets[k]);
            const xt = out.xt.data, xs = out.xs.data;
            for (let src = 0; src < names.length; src++) {
                const t = xt.slice(src * 2 * S, (src + 1) * 2 * S);
                const x = xs.slice(src * 4 * plane, (src + 1) * 4 * plane);
                inflight.push(pool.run("istft", { xt: t, xs: x, length }, [t.buffer, x.buffer]).then(waves => {
                    accumulate(k, src, waves);
                    done++;
                    ctx.progress("separate", 0.2 + 0.68 * (done / (offsets.length * names.length)));
                }));
            }
            // Bellek sınırı: en fazla iki segmentin işi bekleyebilir.
            while (inflight.length > 2 * names.length) await inflight.shift();
            await tick();
        }
        await Promise.all(inflight);
    } finally {
        // İptal ya da hata: bekleyen görevlerin reddi işlenmemiş kalmasın.
        for (const p of inflight) p.catch(() => {});
        await runner.release();
    }
    return outputs;
}

/**
 * job: { modelId, mode, device: "auto"|"cpu", channels: Float32Array[] (44,1 kHz), outDir, modelsRoot }
 * hooks: { onProgress(info), isCancelled(), log(msg) }
 */
async function separate(job, hooks = {}) {
    const started = Date.now();
    const { channels, mode, modelId } = job;
    if (!dsp.isValidMode(mode)) throw Object.assign(new Error("Invalid mode"), { code: "INVALID_MODE" });
    const model = models.getModel(modelId);
    if (modelId === "spleeter-2" && mode !== "2") throw Object.assign(new Error("Model has two stems"), { code: "INVALID_MODE" });
    if (!channels?.length || !channels[0].length) throw Object.assign(new Error("No audio"), { code: "NO_AUDIO" });
    if (channels[0].length / dsp.MODEL_RATE > MAX_SECONDS) throw Object.assign(new Error("Too long"), { code: "TOO_LONG" });

    let device = null;
    const ctx = {
        device: job.device === "cpu" ? "cpu" : "auto",
        log: hooks.log || (() => {}),
        setDevice: d => { device = d; hooks.onProgress?.({ phase: "device", device: d }); },
        progress: (phase, fraction, extra) => hooks.onProgress?.({ phase, fraction, ...extra }),
        checkCancel: () => { if (hooks.isCancelled?.()) throw new Cancelled(); },
        ensure: (m, file) => {
            let lastMb = -1;
            return models.ensureFile(job.modelsRoot, m, file, {
                onProgress: (received, total) => {
                    const mb = Math.floor(received / (1 << 20));
                    if (mb === lastMb && received !== total) return;
                    lastMb = mb;
                    ctx.progress("download", 0.1 * (received / total), { received, total, file });
                }
            });
        }
    };

    const left = channels[0];
    const right = channels[1] || channels[0];
    const pool = new WorkerPool();
    if (pool.inlineReason) ctx.log(`Worker threads unavailable (${pool.inlineReason}); running inline`);
    const parts = {};
    let keys;
    try {
        let raw = model.engine === "htdemucs"
            ? await separateHTDemucs(ctx, left, right, pool)
            : await separateSpleeter(ctx, left, right, modelId === "spleeter-2");

        ctx.checkCancel();
        const stems = dsp.arrangeStems(raw, mode);
        raw = null;
        keys = Object.keys(stems);
        // Stem'ler paralel kodlanır (her iş parçacığında ayrı FLAC kodlayıcı).
        let written = 0;
        ctx.progress("write", 0.9);
        await Promise.all(keys.map(key => {
            const file = stemFileName(key);
            return pool.run("flac", { file: path.join(job.outDir, file), channels: stems[key], sampleRate: dsp.MODEL_RATE })
                .then(info => {
                    parts[key] = { file, ...info };
                    ctx.progress("write", 0.9 + (0.1 * ++written) / keys.length, { stem: key });
                });
        }));
        ctx.checkCancel();
    } finally {
        pool.close();
    }
    return {
        model: modelId, mode, device, sampleRate: dsp.MODEL_RATE, format: "flac24",
        order: keys, parts, seconds: (Date.now() - started) / 1000
    };
}

module.exports = { separate, MAX_SECONDS };
