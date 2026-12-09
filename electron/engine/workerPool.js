// Küçük iş parçacığı havuzu. Kurulamazsa (ya da size 0 ise) görevler aynı iş parçacığında sırayla çalışır.
const os = require("os");
const path = require("path");

class WorkerPool {
    constructor(size = Math.max(1, Math.min(4, os.availableParallelism() - 2))) {
        this.workers = [];
        this.queue = [];
        this.pending = new Map();
        this.nextId = 0;
        try {
            const { Worker } = require("worker_threads");
            for (let i = 0; i < size; i++) {
                const w = new Worker(path.join(__dirname, "dspWorker.js"));
                w.busy = false;
                w.on("message", msg => this.onMessage(w, msg));
                w.on("error", err => this.onFailure(w, err));
                this.workers.push(w);
            }
        } catch (err) {
            this.close();
            this.inlineReason = err.message;
        }
        if (!this.workers.length) this.inline = require("./dspWorker").tasks;
    }

    get size() { return this.workers.length; }

    /** Görevi çalıştırır; transfer edilen ArrayBuffer'lar çağıranda kullanılamaz hâle gelir. */
    run(task, data, transfer = []) {
        if (this.inline) return Promise.resolve().then(() => this.inline[task](data));
        return new Promise((resolve, reject) => {
            this.queue.push({ id: this.nextId++, task, data, transfer, resolve, reject });
            this.pump();
        });
    }

    pump() {
        for (const w of this.workers) {
            if (w.busy || !this.queue.length) continue;
            const job = this.queue.shift();
            w.busy = true;
            w.job = job;
            this.pending.set(job.id, job);
            w.postMessage({ id: job.id, task: job.task, data: job.data }, job.transfer);
        }
    }

    onMessage(w, { id, result, error }) {
        const job = this.pending.get(id);
        this.pending.delete(id);
        w.busy = false;
        w.job = null;
        if (job) {
            if (error) job.reject(Object.assign(new Error(error.message), { code: error.code }));
            else job.resolve(result);
        }
        this.pump();
    }

    onFailure(w, err) {
        const job = w.job;
        this.workers = this.workers.filter(x => x !== w);
        if (job) { this.pending.delete(job.id); job.reject(err); }
        if (!this.workers.length) for (const j of this.queue.splice(0)) j.reject(err);
        else this.pump();
    }

    close() {
        for (const w of this.workers) w.terminate().catch(() => {});
        this.workers = [];
        for (const j of this.queue.splice(0)) j.reject(Object.assign(new Error("Cancelled"), { code: "CANCELLED" }));
    }
}

module.exports = { WorkerPool };
