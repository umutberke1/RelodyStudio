const test = require("node:test");
const assert = require("node:assert/strict");
const ort = require("onnxruntime-node");
const bp = require("../electron/engine/basicPitch");
const { pyin } = require("../electron/engine/pyin");

const SR = bp.SR;

/** Tek sesli sentetik ses. segs: [[midi (kesirli olabilir), başlangıç sn, süre sn]]; notalar arası sessizlik. */
function voice(segs, dur, { vib = 0, rate = 5.5, seed = 1 } = {}) {
    const a = new Float32Array(Math.round(dur * SR));
    for (const [m, t0, len] of segs) {
        let ph = 0;
        const total = Math.round(len * SR);
        for (let i = 0; i < total; i++) {
            const t = i / SR;
            const f = 440 * 2 ** ((m + vib * Math.sin(2 * Math.PI * rate * (t0 + t)) - 69) / 12);
            ph += 2 * Math.PI * f / SR;
            let v = 0;
            for (let h = 1; h <= 6; h++) v += Math.sin(ph * h) / h * (h === 3 ? 1.6 : 1);
            a[Math.round(t0 * SR) + i] += 0.25 * Math.min(1, i / 300, (total - i) / 300) * v;
        }
    }
    let s = seed;   // belirlenimli gürültü
    for (let i = 0; i < a.length; i++) { s = (s * 1103515245 + 12345) >>> 0; a[i] += 0.003 * (s / 2 ** 32 - 0.5); }
    return a;
}

test("pyin: detone notada sent düzeyinde perde, sessizlikte sesli kare yok", () => {
    const segs = [[57.3, 0.3, 1], [64.45, 1.5, 1]];
    const r = pyin(voice(segs, 3), SR, { fmin: 75, fmax: 1100 });
    for (const [m, s, l] of segs) {
        for (let k = Math.round((s + 0.1) * SR / r.hop); k < Math.round((s + l - 0.1) * SR / r.hop); k++) {
            assert.equal(r.voiced[k], 1, `kare ${k} sesli olmalı`);
            assert.ok(Math.abs(r.f0[k] - m) < 0.02, `kare ${k}: ${r.f0[k]} ≠ ${m}`);
        }
    }
    for (let k = Math.round(2.7 * SR / r.hop); k < r.f0.length; k++) assert.equal(r.voiced[k], 0);
    const silent = pyin(new Float32Array(SR), SR);
    assert.ok(silent.voiced.every(v => v === 0));
});

test("pyin: bas aralığında (30 Hz'e kadar) doğru perde", () => {
    const r = pyin(voice([[31.4, 0.2, 1]], 1.4), SR, { fmin: 30, fmax: 600 });
    const k = Math.round(0.7 * SR / r.hop);
    assert.ok(Math.abs(r.f0[k] - 31.4) < 0.02, `${r.f0[k]}`);
});

test("pyin: iptal edilince CANCELLED atar", () => {
    assert.throws(() => pyin(voice([[60, 0, 1]], 1), SR, { isCancelled: () => true }), { code: "CANCELLED" });
});

test("refineF0: eğriyi yakınsa pYIN değerine çeker, oktavı eğriden alır, yalnızca periyodiksiz ve kısık kareyi boşaltır", () => {
    const hop = 256;
    const at = t => Math.round(bp.frameTime(t) * SR / hop + 0.5);
    const len = at(12) + 1;
    const track = { hop, f0: new Float32Array(len).fill(NaN), voiced: new Uint8Array(len), voicedProb: new Float32Array(len), quiet: new Uint8Array(len) };
    const set = (t, f, v, p) => { const k = at(t); track.f0[k] = f; track.voiced[k] = v; track.voicedProb[k] = p; };
    set(0, 60.4, 1, 0.9);     // yakın → 60,4
    set(1, 48.4, 1, 0.9);     // oktav aşağıda → eğrinin oktavında 60,4
    set(2, 63, 1, 0.9);       // uzak → eğri kalır
    set(3, NaN, 0, 0.02);     // periyodiklik yok + kısık → boşalır
    track.quiet[at(3)] = 1;
    set(4, NaN, 0, 0.5);      // belirsiz → eğri kalır
    set(5, NaN, 0, 0.02);     // periyodiklik yok ama yüksek (armonili vokal) → eğri kalır
    const f0 = Float32Array.from([60.2, 60.2, 60.2, 60.2, 60.2, 60.2]);
    bp.refineF0(f0, 6, track);
    assert.ok(Math.abs(f0[0] - 60.4) < 1e-4 && Math.abs(f0[1] - 60.4) < 1e-4);
    assert.ok(Math.abs(f0[2] - 60.2) < 1e-4 && Math.abs(f0[4] - 60.2) < 1e-4);
    assert.ok(Number.isNaN(f0[3]));
    assert.ok(Math.abs(f0[5] - 60.2) < 1e-4, "yüksek ama periyodiksiz kare silinmez");
});

test("transcribe (mono + pYIN): yarım sese yakın detone notalar ve boşluklar ara nota üretmez", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const melody = [57, 59, 60, 62, 64, 65, 64, 62];
    const detune = [0.42, -0.42, 0.4, -0.4, 0.44, -0.38, 0.41, -0.43];
    const audio = voice(melody.map((m, k) => [m + detune[k], 0.3 + k * 0.6, 0.5]), 5.5, { vib: 0.3 });
    const notes = await bp.transcribe(session, audio, { mono: true, minNoteMs: 60, minFreq: 75, maxFreq: 1100 }, { ort });
    assert.deepEqual(notes.map(n => n[0]), melody);
});

// ±0,8 yarım ses / 5 Hz: yalnızca eğriyle izlemede notalar komşu yarım seslere bölünüyordu.
test("transcribe (mono + pYIN): geniş vibrato tek nota kalır", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const melody = [60, 62, 64, 62, 60, 59, 57, 59];
    const audio = voice(melody.map((m, k) => [m, 0.3 + k * 0.7, 0.6]), 6.3, { vib: 0.8, rate: 5 });
    const notes = await bp.transcribe(session, audio, { mono: true, minNoteMs: 60, minFreq: 75, maxFreq: 1100 }, { ort });
    assert.deepEqual(notes.map(n => n[0]), melody);
});
