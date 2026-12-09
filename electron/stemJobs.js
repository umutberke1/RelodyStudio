// Ayırma işlerini yönetir: her iş ayrı bir utilityProcess'te çalışır, bitince süreç kapanır.
// Aynı anda tek iş çalışır (GPU/CPU ve bellek tek işe ayrılır).
const { utilityProcess } = require("electron");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const library = require("./library");

let modelsRoot = null;
let current = null;   // { id, projectId, child, tmpName, cancelled }

function init(root) { modelsRoot = root; }

const active = () => (current ? { jobId: current.id, projectId: current.projectId } : null);

/**
 * channels: 44,1 kHz Float32Array[] (arayüz çözer ve yeniden örnekler).
 * send(channel, payload): arayüze olay gönderir.
 */
async function start(projectId, options, channels, send) {
    library.assertId(projectId);
    if (current) throw Object.assign(new Error("Another separation is running"), { code: "BUSY" });
    if (!Array.isArray(channels) || !channels.length || channels.length > 2
        || !channels.every(c => c instanceof Float32Array && c.length === channels[0].length)) {
        throw Object.assign(new Error("Invalid audio"), { code: "NO_AUDIO" });
    }
    const id = crypto.randomUUID();
    const tmpName = library.tempStemsName(id);
    const outDir = path.join(library.projectDir(projectId), tmpName);
    await fs.mkdir(outDir);

    const child = utilityProcess.fork(path.join(__dirname, "engine", "stemProcess.js"), [], {
        serviceName: "Relody stem separation", stdio: "pipe"
    });
    const job = current = { id, projectId, child, tmpName, cancelled: false, finished: false };
    const emit = (type, payload) => send("stems:event", { type, jobId: id, projectId, ...payload });
    child.stdout?.on("data", d => process.stdout.write(`[stems] ${d}`));
    child.stderr?.on("data", d => process.stderr.write(`[stems] ${d}`));

    const finish = async (type, payload) => {
        if (job.finished) return;
        job.finished = true;
        if (current === job) current = null;
        if (type !== "done") await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
        emit(type, payload);
        child.kill();
    };

    child.on("message", async msg => {
        if (msg.type === "progress") emit("progress", msg);
        else if (msg.type === "log") console.log(`[stems] ${msg.message}`);
        else if (msg.type === "error") finish(job.cancelled ? "cancelled" : "error", { code: msg.code, message: msg.message });
        else if (msg.type === "done") {
            try {
                const project = await library.setStems(projectId, tmpName, msg.result, library.cleanRegion(options.region));
                finish("done", { project });
            } catch (err) {
                finish("error", { code: "SAVE_FAILED", message: err.message });
            }
        }
    });
    child.on("exit", code => {
        if (!job.finished) finish(job.cancelled ? "cancelled" : "error", { code: "CRASHED", message: `Engine exited (${code})` });
    });

    child.postMessage({
        type: "start",
        job: { modelId: options.modelId, mode: options.mode, device: options.device, channels, outDir, modelsRoot }
    });
    emit("started", { options });
    return { jobId: id };
}

function cancel(jobId) {
    if (!current || current.id !== jobId) return false;
    const job = current;
    job.cancelled = true;
    job.child.postMessage({ type: "cancel" });
    // Model çalışırken iptal mesajı ancak parça sonunda okunur; uzun sürerse süreci sonlandır.
    setTimeout(() => { if (!job.finished) job.child.kill(); }, 1500);
    return true;
}

function shutdown() {
    current?.child.kill();
}

module.exports = { init, start, cancel, active, shutdown };
