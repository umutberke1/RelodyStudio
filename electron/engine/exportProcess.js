// Dışa aktarma kodlaması için utilityProcess girişi: ana süreç ve arayüz donmaz.
const { encode } = require("./encoders");

const port = process.parentPort;

port.on("message", async ({ data }) => {
    if (data?.type !== "start") return;
    const { items, sampleRate, format } = data.job;
    const results = [];
    try {
        for (const [i, item] of items.entries()) {
            const res = await encode(item.file, item.channels, sampleRate, format,
                f => port.postMessage({ type: "progress", fraction: (i + f) / items.length, index: i }));
            item.channels = null;
            results.push({ file: item.file, ...res });
        }
        port.postMessage({ type: "done", results });
    } catch (err) {
        port.postMessage({ type: "error", code: err.code || "EXPORT_FAILED", message: err.message, results });
    }
});
