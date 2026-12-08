// Electron utilityProcess girişi. Her iş için ayrı süreç açılır ve iş bitince kapanır:
// yüklü modeller yüzlerce MB tutar, süreçle birlikte serbest kalır.
const { separate } = require("./separator");

const port = process.parentPort;
let cancelled = false;

port.on("message", async ({ data }) => {
    if (data?.type === "cancel") { cancelled = true; return; }
    if (data?.type !== "start") return;
    try {
        const result = await separate(data.job, {
            onProgress: info => port.postMessage({ type: "progress", ...info }),
            isCancelled: () => cancelled,
            log: message => port.postMessage({ type: "log", message })
        });
        port.postMessage({ type: "done", result });
    } catch (err) {
        const message = err?.message || String(err);
        const oom = /bad_alloc|out of memory|failed to allocate|E_OUTOFMEMORY/i.test(message);
        port.postMessage({ type: "error", code: err?.code || (oom ? "OUT_OF_MEMORY" : "FAILED"), message });
    }
});
