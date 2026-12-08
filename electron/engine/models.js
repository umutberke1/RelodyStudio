// Stem modelleri: belirli bir commit'e sabitlenmiş Hugging Face adresleri, boyut ve SHA-256 (base64).
// Yeni model sürümü uygulama güncellemesiyle gelir: revision, boyut ve özet birlikte değişmeli.
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const IDLE_MS = 30000;

const MODELS = [
    {
        id: "spleeter-2", engine: "spleeter", repo: "csukuangfj/sherpa-onnx-spleeter-2stems",
        revision: "7001ba316a615cacddb3f9ef3ec416661a277e26",
        files: {
            "vocals.onnx": { bytes: 39318336, sha256: "vcFqtr9hF93UhCwZ6A5A4r4Yj8VVKVBk1CRhawIkrJc=" },
            "accompaniment.onnx": { bytes: 39318343, sha256: "ZxrOF6zTcgZ0orwU3jKsYpJFPewg2esLpCVdStjj2MA=" }
        }
    },
    {
        id: "spleeter-4", engine: "spleeter", repo: "Best-Practice/spleeter-4stems-onnx",
        revision: "486643021f18a4d057d282fff1d11b89a30e9887",
        files: {
            "vocals.fp16.onnx": { bytes: 19714141, sha256: "20cUirHFJwnOaUiT9TLJGr/j7cTUYjiTlXDgNqIoeMo=" },
            "drums.fp16.onnx": { bytes: 19714140, sha256: "euQALlYzY0Z0903DNW1YdbDaiU1Zzg9g6ES7j5y4qpI=" },
            "bass.fp16.onnx": { bytes: 19714139, sha256: "ukxJSaJyIkksykmFmQGoc7S3FGHcSMfFpR+T0x6xH1U=" },
            "other.fp16.onnx": { bytes: 19714140, sha256: "PMWRFstxlZRquVltjKJZhNCcD4pw24z4XQYxMvl7xh0=" },
            // Tam duyarlıklı kopyalar yalnızca FP16 çıktısı geçersiz (NaN) olursa indirilir.
            "vocals.onnx": { bytes: 39361004, sha256: "NBvUfaig6lkBeOnTQsvWrBaM8F8L+M5qYtHvGPg1hwE=", fallback: true },
            "drums.onnx": { bytes: 39361003, sha256: "/oMv8bnqVLfT/YJW+kZOIdvMs8r6g9T3LT7i1dwh+Zc=", fallback: true },
            "bass.onnx": { bytes: 39361002, sha256: "voSvEI7GpbU401/VZDeZOTxMC7+iHy6hMIyhNkoHbYE=", fallback: true },
            "other.onnx": { bytes: 39361003, sha256: "n6f8Tsvo118LPJ/qZaDIt6MlGKfA7VUzkDatNC+4vt0=", fallback: true }
        }
    },
    {
        // HTDemucs (Meta AI Research), ONNX dışa aktarımı Healthykid (MIT).
        id: "htdemucs", engine: "htdemucs", repo: "Healthykid/htdemucs-onnx",
        revision: "1ef01bc955771d21af8c344fdfd1f38b14cabd3e",
        files: {
            "htdemucs_htd_core_L343980_f16w.onnx": { bytes: 90554649, sha256: "G9Cr0vpuhLz0QfzIHl46YEnPHA+Z09ozfHnX2GC0FXY=" }
        }
    }
];

const getModel = id => {
    const m = MODELS.find(x => x.id === id);
    if (!m) throw new Error(`Unknown model ${id}`);
    return m;
};
const modelUrl = (m, file) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${file}`;
const filePath = (root, m, file) => path.join(root, m.id, m.revision.slice(0, 12), file);
/** İlk indirmede gereken bayt (yedek FP32 kopyalar hariç). */
const downloadSize = m => Object.values(m.files).filter(f => !f.fallback).reduce((s, f) => s + f.bytes, 0);

async function isStored(root, m, file) {
    try { return (await fsp.stat(filePath(root, m, file))).size === m.files[file].bytes; }
    catch { return false; }
}

async function status(root) {
    const out = {};
    for (const m of MODELS) {
        const needed = Object.keys(m.files).filter(f => !m.files[f].fallback);
        const stored = await Promise.all(needed.map(f => isStored(root, m, f)));
        out[m.id] = { downloaded: stored.every(Boolean), bytes: downloadSize(m) };
    }
    return out;
}

/**
 * Model dosyasının diskteki yolunu döndürür; yoksa indirir, boyut ve SHA-256'yı doğrular,
 * ancak doğrulanınca yerine taşır. 30 sn veri gelmezse indirme iptal edilir.
 */
async function ensureFile(root, m, file, { onProgress, signal } = {}) {
    const info = m.files[file];
    if (!info) throw new Error(`Unknown model file ${file}`);
    const dest = filePath(root, m, file);
    if (await isStored(root, m, file)) return dest;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.part`;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort);
    let idle;
    const resetIdle = () => { clearTimeout(idle); idle = setTimeout(() => controller.abort("idle"), IDLE_MS); };
    resetIdle();
    try {
        const res = await fetch(modelUrl(m, file), { signal: controller.signal, redirect: "follow" });
        if (res.status !== 200 || !res.body) throw new Error(`HTTP ${res.status}`);
        const hash = crypto.createHash("sha256");
        const out = fs.createWriteStream(tmp);
        let received = 0;
        try {
            for await (const chunk of res.body) {
                resetIdle();
                hash.update(chunk);
                received += chunk.byteLength;
                if (!out.write(chunk)) await new Promise(r => out.once("drain", r));
                onProgress?.(received, info.bytes);
            }
        } finally {
            await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
        }
        if (received !== info.bytes || hash.digest("base64") !== info.sha256) {
            throw Object.assign(new Error("Model checksum mismatch"), { code: "MODEL_CHECKSUM" });
        }
        await fsp.rename(tmp, dest);
        return dest;
    } catch (err) {
        await fsp.rm(tmp, { force: true });
        if (signal?.aborted) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });
        if (err.code === "MODEL_CHECKSUM") throw err;
        throw Object.assign(new Error(err.message), {
            code: controller.signal.reason === "idle" ? "DOWNLOAD_STALLED" : "DOWNLOAD_FAILED"
        });
    } finally {
        clearTimeout(idle);
        signal?.removeEventListener("abort", abort);
    }
}

async function remove(root, id) {
    await fsp.rm(path.join(root, getModel(id).id), { recursive: true, force: true });
}

module.exports = { MODELS, getModel, modelUrl, downloadSize, status, ensureFile, remove };
