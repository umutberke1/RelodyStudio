// Electron utilityProcess girişi: ses → MIDI. Her iş ayrı süreçte çalışır, bitince kapanır.
// Basic Pitch küçük bir model (230 KB); CPU'da gerçek zamanın çok üstünde çalışır.
const fs = require("fs");
const ort = require("onnxruntime-node");
const bp = require("./basicPitch");
const { transcribeDrums } = require("./drums");
const { detectTempo } = require("./tempo");

const port = process.parentPort;
let cancelled = false;

/**
 * job: { sources: [{ key, samples, options }], tempoSamples }
 * samples: 22 050 Hz mono Float32Array. options: basicPitch.transcribe seçenekleri.
 */
async function run(job) {
    const started = Date.now();
    const total = job.sources.reduce((s, x) => s + x.samples.length, 0) || 1;
    let done = 0;
    const progress = (phase, fraction, extra) => port.postMessage({ type: "progress", phase, fraction, ...extra });

    progress("load", 0.02);
    // Model asar arşivinin içinde; yerel kod oradan okuyamaz, bu yüzden bayt olarak verilir.
    const session = await ort.InferenceSession.create(fs.readFileSync(bp.MODEL_PATH), { executionProviders: ["cpu"] });

    const tracks = [];
    for (const src of job.sources) {
        const share = src.samples.length / total;
        const hooks = {
            ort,
            isCancelled: () => cancelled,
            onProgress: f => progress("transcribe", 0.05 + 0.85 * ((done + f * src.samples.length) / total), { source: src.key })
        };
        const notes = src.options?.drums
            ? transcribeDrums(src.samples, src.options, hooks)
            : await bp.transcribe(session, src.samples, src.options, hooks);
        done += src.samples.length;
        tracks.push({ key: src.key, notes });
        progress("transcribe", 0.05 + 0.85 * (done / total), { source: src.key, share });
    }
    if (cancelled) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });

    progress("tempo", 0.93);
    const tempo = job.tempoSamples ? detectTempo(job.tempoSamples, bp.SR) : null;
    return { tempo, tracks, seconds: (Date.now() - started) / 1000 };
}

port.on("message", async ({ data }) => {
    if (data?.type === "cancel") { cancelled = true; return; }
    if (data?.type !== "start") return;
    try {
        port.postMessage({ type: "done", result: await run(data.job) });
    } catch (err) {
        port.postMessage({ type: "error", code: err?.code || "MIDI_FAILED", message: err?.message || String(err) });
    }
});
