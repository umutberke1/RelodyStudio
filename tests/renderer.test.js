const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = rel => import(pathToFileURL(path.join(__dirname, "..", "src", rel)).href);

test("both locales define the same keys", async () => {
    const tr = (await load("locales/tr.js")).default;
    const en = (await load("locales/en.js")).default;
    assert.deepEqual(Object.keys(tr).filter(k => !(k in en)), []);
    assert.deepEqual(Object.keys(en).filter(k => !(k in tr)), []);
});

test("mixInto matches StereoPannerNode at center and hard pans", async () => {
    const { mixInto } = await load("js/mixMath.js");
    const input = [new Float32Array([0.5]), new Float32Array([0.25])];
    const run = pan => { const out = [new Float32Array(1), new Float32Array(1)]; mixInto(out, input, 2, pan); return [out[0][0], out[1][0]]; };
    assert.deepEqual(run(0), [1, 0.5]);
    const [l, r] = run(-1);              // hepsi sola
    assert.ok(Math.abs(l - 1.5) < 1e-6 && Math.abs(r) < 1e-6);
    const [l2, r2] = run(1);             // hepsi sağa
    assert.ok(Math.abs(l2) < 1e-6 && Math.abs(r2 - 1.5) < 1e-6);
});

test("normalize brings the peak to the target", async () => {
    const { normalize, peak } = await load("js/mixMath.js");
    const ch = [Float32Array.from([0.1, -2, 0.5])];
    normalize(ch, -1);
    assert.ok(Math.abs(peak(ch) - Math.pow(10, -1 / 20)) < 1e-6);
});

test("quantize keeps note length, applies strength and swing", async () => {
    const { quantize } = await load("js/midiOps.js");
    const notes = [[60, 0.27, 0.5, 90]];
    quantize(notes, { grid: 0.25 });
    assert.deepEqual(notes[0].slice(1, 3), [0.25, 0.48]);
    const half = [[60, 0.35, 0.5, 90]];
    quantize(half, { grid: 0.25, strength: 0.5 });
    assert.equal(half[0][1], 0.3);
    const swung = [[60, 0.26, 0.4, 90]];
    quantize(swung, { grid: 0.25, swing: 0.6 });
    assert.equal(swung[0][1], 0.3);
});

test("split and glue are inverses", async () => {
    const { split, glue } = await load("js/midiOps.js");
    const note = [60, 1, 2, 90];
    const second = split(note, 1.5);
    assert.deepEqual([note, second], [[60, 1, 1.5, 90], [60, 1.5, 2, 90]]);
    assert.equal(glue(note, [note, second]), second);
    assert.equal(note[2], 2);
    assert.equal(split(note, 1.001), null);
});

test("removeOverlaps trims the earlier note and drops duplicates", async () => {
    const { removeOverlaps } = await load("js/midiOps.js");
    const a = [60, 0, 1, 90], b = [60, 0.5, 1.5, 90], dup = [60, 0.5, 1, 90], other = [62, 0.2, 0.8, 90];
    const all = [a, other, b, dup];
    const { remove } = removeOverlaps(all, all);
    assert.deepEqual(remove, [dup]);
    assert.equal(a[2], 0.5);
    assert.equal(other[2], 0.8);
});

test("scale snapping, dynamics, reverse, stretch and bar position", async () => {
    const m = await load("js/midiOps.js");
    const cMajor = { root: 0, type: "major" };
    assert.equal(m.toScale(61, cMajor), 60);
    assert.equal(m.toScale(64, cMajor), 64);
    const dyn = [[60, 0, 1, 40], [60, 1, 2, 80]];
    m.scaleDynamics(dyn, 0.5);
    assert.deepEqual(dyn.map(n => n[3]), [50, 70]);
    m.velocityRamp(dyn, 20, 100);
    assert.deepEqual(dyn.map(n => n[3]), [20, 100]);
    const rev = [[60, 0, 1, 90], [62, 2, 4, 90]];
    m.reverse(rev);
    assert.deepEqual(rev.map(n => n.slice(1, 3)), [[3, 4], [0, 2]]);
    const long = [[60, 0, 1, 90], [62, 3, 4, 90]];
    assert.deepEqual(m.stretch(long, 2, { duration: 5 }).remove, [long[1]]);
    assert.equal(m.formatPosition(0, 120), "1.1.1.000");
    assert.equal(m.formatPosition(2.625, 120), "2.2.2.000");
});

test("every shortcut shown in settings is also saved", async () => {
    const { ACTION_IDS } = await load("js/shortcuts.js");
    const settings = require("../electron/settings");
    const fs = require("fs/promises");
    const dir = await fs.mkdtemp(path.join(require("os").tmpdir(), "relody-set-"));
    await settings.init(dir);
    const custom = Object.fromEntries(ACTION_IDS.map((id, i) => [id, `Ctrl+Alt+F${i + 1}`]));
    await settings.set({ shortcuts: custom });
    assert.deepEqual(settings.get().shortcuts, custom);
    await fs.rm(dir, { recursive: true, force: true });
});
