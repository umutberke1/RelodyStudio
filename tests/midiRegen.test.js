const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiRegen.js")).href);

const note = (p, beat, len = 1, extra) => [p, beat * 0.5, (beat + len) * 0.5 - 0.02, 90, ...(extra ? [extra] : [])];
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
const key = { root: 0, type: "major" };
// Diğer iz: her ölçüde F majör akoru.
const chords = [0, 4].flatMap(b => [53, 57, 60].map(p => note(p, b, 4)));
const melody = [61, 61, 63, 66, 68, 70, 73, 61].map((p, i) => note(p, i, 1, i === 0 ? { vib: 0.2 } : null));

test("keep: aynı ritim ve ayarlar, tondaki yeni perdeler, güçlü vuruşta akor sesi", async () => {
    const { regenerate } = await load();
    for (let seed = 1; seed <= 20; seed++) {
        const out = regenerate(melody, { context: chords, key, seed, bpm: 120 });
        assert.equal(out.length, melody.length);
        out.forEach((n, i) => {
            assert.deepEqual(n.slice(1, 4), melody[i].slice(1, 4));
            assert.ok(C_MAJOR.includes(n[0] % 12), `dizi dışı ${n[0]}`);
            if (i % 2 === 0) assert.ok([5, 9, 0].includes(n[0] % 12), `güçlü vuruş akor dışı ${n[0]}`);
        });
        assert.deepEqual(out[0][4], { vib: 0.2 });
        assert.notEqual(out[0][4], melody[0][4]);
    }
});

test("akorlar akor kalır", async () => {
    const { regenerate } = await load();
    const sel = [0, 4].flatMap(b => [61, 65, 68].map(p => note(p, b, 4)));
    const out = regenerate(sel, { key, seed: 3, bpm: 120 });
    assert.equal(out.length, 6);
    assert.ok(out.every(n => C_MAJOR.includes(n[0] % 12)));
    assert.equal(new Set(out.filter(n => n[1] === 0).map(n => n[0])).size, 3);
});

test("new: seçimin zaman aralığında kalır, tek ses üst üste binmez", async () => {
    const { regenerate } = await load();
    const from = melody[0][1], to = melody.at(-1)[2];
    for (const style of ["auto", "jazz", "ambient"]) for (let seed = 1; seed <= 10; seed++) {
        const out = regenerate(melody, { context: chords, style, rhythm: "new", seed, bpm: 120 });
        assert.ok(out.length);
        out.forEach((n, i) => {
            assert.ok(n[1] >= from && n[2] <= to + 1e-6 && n[2] > n[1]);
            if (i) assert.ok(out[i - 1][2] <= n[1] + 1e-6);
        });
    }
});

test("boş seçim ve tek nota", async () => {
    const { regenerate } = await load();
    assert.deepEqual(regenerate([], {}), []);
    const one = [note(60, 0)];
    assert.notEqual(regenerate(one, { key, seed: 1 })[0][0], undefined);
});
