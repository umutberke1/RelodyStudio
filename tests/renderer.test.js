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
