const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const dsp = require("../electron/engine/dsp");
const { writeFlac } = require("../electron/engine/flac");

const sine = (n, f, sr = 44100) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr));

test("fft followed by inverse fft restores the signal", () => {
    const re = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i) + 0.3 * Math.cos(3 * i));
    const orig = Float64Array.from(re);
    const im = new Float64Array(64);
    dsp.fft(re, im);
    dsp.fft(re, im, true);
    for (let i = 0; i < 64; i++) assert.ok(Math.abs(re[i] - orig[i]) < 1e-9);
});

test("spleeter STFT with unit mask reconstructs the input", () => {
    const pad = dsp.FFT_SIZE;
    const x = new Float32Array(44100 + pad * 2);
    x.set(sine(44100, 440), pad);
    const spec = dsp.makeSpectrogram(x);
    const mask = new Float32Array(spec.frameCount * 1024).fill(1);
    const y = dsp.applyMaskAndInvert(spec, mask, x.length);
    let err = 0;
    for (let i = pad; i < pad + 44100; i++) err = Math.max(err, Math.abs(y[i] - x[i]));
    assert.ok(err < 1e-4, `max error ${err}`);
});

test("ratio masks sum to one", () => {
    const frames = 3, splits = 1, plane = splits * 512 * 1024;
    const a = new Float32Array(2 * plane).fill(2), b = new Float32Array(2 * plane).fill(1);
    const [ma, mb] = dsp.ratioMasks([a, b], frames, splits);
    assert.ok(Math.abs(ma[5] + mb[5] - 1) < 1e-6);
    assert.ok(Math.abs(ma[5] - 0.8) < 1e-6);
});

test("htdemucs spectrogram and inverse reconstruct the segment", () => {
    const S = dsp.HTDEMUCS_SEGMENT, N = dsp.FFT_SIZE;
    const mix = new Float32Array(2 * S);
    mix.set(sine(S, 220));
    mix.set(sine(S, 330), S);
    const window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const re = new Float64Array(N), im = new Float64Array(N);
    const spectrum = new Float32Array(4 * (N / 2) * dsp.HTDEMUCS_FRAMES);
    dsp.htdemucsSpectrogram(mix, window, re, im, spectrum);
    // Model girdisi 4 kanal (sol/sağ × gerçek/sanal); çıktı aynı düzende kaynak × kanal.
    const waveL = new Float32Array(S), waveR = new Float32Array(S);
    dsp.addHTDemucsSpectrumPair(spectrum, 0, 1, waveL, waveR, window, re, im);
    let err = 0;
    for (let i = N; i < S - N; i++) err = Math.max(err, Math.abs(waveL[i] - mix[i]), Math.abs(waveR[i] - mix[S + i]));
    assert.ok(err < 1e-3, `max error ${err}`);

    // Birlikte (paketli) dönüşüm, her kanalın ayrı FFT'siyle aynı olmalı.
    const F = dsp.HTDEMUCS_FRAMES, plane = (N / 2) * F, frame = 100;
    for (const [ch, src] of [[0, mix.subarray(0, S)], [1, mix.subarray(S)]]) {
        const r = new Float64Array(N), q = new Float64Array(N);
        for (let i = 0; i < N; i++) r[i] = src[frame * dsp.HOP - 1536 + i] * window[i];
        dsp.fft(r, q);
        for (const bin of [0, 1, 20, 31, 500, 2047]) {
            assert.ok(Math.abs(spectrum[ch * 2 * plane + frame + bin * F] - r[bin] / 64) < 1e-4);
            assert.ok(Math.abs(spectrum[ch * 2 * plane + plane + frame + bin * F] - q[bin] / 64) < 1e-4);
        }
    }
});

test("worker pool runs tasks in threads and inline", async () => {
    const { WorkerPool } = require("../electron/engine/workerPool");
    const S = dsp.HTDEMUCS_SEGMENT, plane = (dsp.FFT_SIZE / 2) * dsp.HTDEMUCS_FRAMES;
    const job = () => ({ xt: new Float32Array(2 * S).fill(0.25), xs: new Float32Array(4 * plane), length: 1000 });
    for (const pool of [new WorkerPool(2), new WorkerPool(0)]) {
        const results = await Promise.all([pool.run("istft", job()), pool.run("istft", job())]);
        pool.close();
        for (const [a, b] of results) {
            assert.equal(a.length, 1000);
            assert.equal(b[999], 0.25);
        }
    }
});

test("arrangeStems builds 2/3/4 and custom layouts", () => {
    const part = v => [new Float32Array([v]), new Float32Array([v])];
    const raw = { vocals: part(1), drums: part(2), bass: part(3), other: part(4) };
    assert.deepEqual(Object.keys(dsp.arrangeStems(raw, "4")), ["vocals", "drums", "bass", "other"]);
    assert.equal(dsp.arrangeStems(raw, "3").instruments[0][0], 7);
    assert.equal(dsp.arrangeStems(raw, "2").accompaniment[0][0], 9);
    const custom = dsp.arrangeStems(raw, { type: "custom", stems: ["bass", "vocals"] });
    assert.deepEqual(Object.keys(custom), ["vocals", "bass", "remaining"]);
    assert.equal(custom.remaining[1][0], 6);
    assert.equal(dsp.isValidMode({ type: "custom", stems: ["vocals"] }), false);
    assert.equal(dsp.isValidMode("5"), false);
});

test("writeFlac writes a FLAC stream and reports scale above full scale", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relody-flac-"));
    const loud = sine(44100, 440).map(v => v * 3);
    const info = await writeFlac(path.join(dir, "a.flac"), [loud, sine(44100, 220)], 44100);
    const bytes = fs.readFileSync(path.join(dir, "a.flac"));
    assert.equal(bytes.subarray(0, 4).toString("latin1"), "fLaC");
    assert.ok(info.scale > 1.49 && info.scale < 1.51);
    assert.equal(info.length, 44100);
    assert.ok(bytes.length > 1000 && bytes.length < 44100 * 2 * 3);
});

test("timecode formats and parses region times", async () => {
    const { formatPrecise, parseTime } = await import("../src/js/timecode.js");
    assert.equal(formatPrecise(62.4375), "1:02.438");
    assert.equal(formatPrecise(0), "0:00.000");
    assert.equal(formatPrecise(3723.5), "1:02:03.500");
    assert.equal(parseTime("1:02.437"), 62.437);
    assert.equal(parseTime("62,5"), 62.5);
    assert.equal(parseTime(" 1:02 "), 62);
    assert.equal(parseTime("1:02:03.5"), 3723.5);
    assert.equal(parseTime("75"), 75);
    for (const bad of ["", "1:75", "a", "1.5:00", "-3", "1:2:3:4"]) assert.ok(Number.isNaN(parseTime(bad)), bad);
});
