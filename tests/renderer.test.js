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

test("key detection, major/minor key change and chord quality", async () => {
    const m = await load("js/midiOps.js");
    const at = (pitches, start = 0) => pitches.map(p => [p, start, start + 1, 90]);
    const pitches = list => list.map(n => n[0]);
    const cMajor = { root: 0, type: "major" };
    const tune = [...at([60, 64, 67]), ...at([65, 69, 72], 1), ...at([67, 71, 74], 2), ...at([60, 64, 67], 3)];
    assert.deepEqual(m.detectKey(tune), cMajor);
    const minor = [...at([57, 60, 64]), ...at([50, 53, 57], 1), ...at([52, 55, 59], 2), ...at([57, 60, 64], 3)];
    assert.deepEqual(m.detectKey(minor), { root: 9, type: "minor" });
    const scale = at([60, 62, 63, 64, 69, 71]);
    m.changeKey(scale, cMajor, { root: 0, type: "minor" });
    assert.deepEqual(pitches(scale), [60, 62, 63, 63, 68, 70]);
    const relative = at([60, 64, 67]);
    m.changeKey(relative, cMajor, { root: 9, type: "minor" });
    assert.deepEqual(pitches(relative), [57, 60, 64]);
    const chords = [...at([64, 67, 72]), ...at([57, 60, 64], 1)];   // C (çevrim), Am
    m.changeChord(chords, "major");
    assert.deepEqual(pitches(chords), [64, 67, 72, 57, 61, 64]);
    const arpeggio = [[60, 0, 1, 90], [64, 1, 2, 90], [67, 2, 3, 90], [71, 3, 4, 90]];
    m.changeChord(arpeggio, "minor");
    assert.deepEqual(pitches(arpeggio), [60, 63, 67, 71]);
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

test("MIDI generator stays in key, in range and inside the requested bars", async () => {
    const gen = await load("js/midiGenerate.js");
    const dMajor = new Set([2, 4, 6, 7, 9, 11, 1]);
    for (const style of gen.STYLE_KEYS) {
        for (const kind of ["melody", "chords"]) {
            for (const instrument of [gen.STYLES[style].instruments[0], "bass"]) {
                const notes = gen.generate({ kind, style, instrument, key: 2, mode: "major", bars: 4, bpm: 120, start: 1, seed: 42 });
                assert.ok(notes.length > 0, `${style} ${kind} ${instrument}`);
                for (const [p, s, e, v] of notes) {
                    assert.ok(p >= 0 && p <= 127 && v >= 1 && v <= 127);
                    assert.ok(s >= 1 && e > s && s < 1 + 8, `${style} ${kind}: ${s}`);   // 4 ölçü × 2 sn, 1 sn'den başlar
                    // Caz melodisinde kromatik yaklaşma notası olabilir: yalnızca kısa ve hemen yarım ton üstüne çözülen.
                    const approach = style === "jazz" && kind === "melody" && notes.some(n => n[0] === p + 1 && Math.abs(n[1] - e) < 0.05);
                    assert.ok(dMajor.has(p % 12) || approach, `${style} ${kind} ${instrument}: ${p} out of key`);
                }
                if (kind === "melody") assert.ok(notes.every((n, i) => i === 0 || n[1] >= notes[i - 1][1]));
            }
        }
    }
    // Polifonik melodi tonda kalır ve aynı anda çalan notalar içerir; monofonikte üst üste nota yok.
    for (const style of gen.STYLE_KEYS) {
        const base = { kind: "melody", style, instrument: "piano", key: 2, mode: "major", bars: 4, bpm: 120, seed: 3 };
        const poly = gen.generate({ ...base, texture: "poly" });
        const mono = gen.generate({ ...base, texture: "mono" });
        if (style !== "jazz") assert.ok(poly.every(([p]) => dMajor.has(p % 12)), style);
        assert.ok(poly.length > mono.length, style);
        assert.ok(mono.every((n, i) => i === 0 || n[1] >= mono[i - 1][2] - 1e-6), style);
    }
    // İnsan yazımı gibi: 8 ölçülük melodi toniğe oturur, motif tekrarlanır ve büyük sıçrama azdır.
    for (const style of gen.STYLE_KEYS) {
        for (const seed of [1, 2, 3, 4, 5]) {
            const mel = gen.generate({ kind: "melody", style, instrument: "piano", key: 0, mode: "major", bars: 8, bpm: 120, seed });
            assert.equal(mel.at(-1)[0] % 12, 0, `${style} #${seed}: last note not tonic`);
            const leaps = mel.slice(1).filter((n, i) => Math.abs(n[0] - mel[i][0]) > 9).length;
            assert.ok(leaps <= mel.length * 0.15, `${style} #${seed}: ${leaps} big leaps`);
            const barOf = b => mel.filter(n => n[1] >= b * 2 - 0.3 && n[1] < b * 2 + 1.7).map(n => n[0]);
            // İkinci cümle motifle açılır: notaların en az yarısı ilk ölçüdekilerle aynı (senkop/süsleme farkı olabilir).
            const first = barOf(0), again = barOf(4).slice();
            const same = first.filter(p => { const i = again.indexOf(p); if (i >= 0) again.splice(i, 1); return i >= 0; }).length;
            assert.ok(same >= first.length / 2, `${style} #${seed}: motif not repeated`);
        }
    }
    // İfade: sınırlar içinde; vurmalı enstrümanda vibrato yok (lo-fi kaset dalgalanması hariç), yaylıda uzun notada var.
    const LIMITS = { pan: [-1, 1], vib: [0, 1], rate: [2, 10], tune: [-100, 100], fadeIn: [0, 1], fadeOut: [0, 1] };
    for (const style of gen.STYLE_KEYS) {
        for (const instrument of ["piano", "strings", "guitar"]) {
            const notes = gen.generate({ kind: "melody", style, instrument, key: 0, bars: 8, bpm: 100, seed: 9, expression: true, texture: "poly" });
            const fx = notes.map(n => n[4]).filter(Boolean);
            assert.ok(fx.length > 0, `${style} ${instrument}: no expression`);
            for (const f of fx) {
                for (const [k, [a, b]] of Object.entries(LIMITS)) if (k in f) assert.ok(f[k] >= a && f[k] <= b, `${style} ${k}=${f[k]}`);
                for (const k of ["vibAt", "tuneAt"]) if (f[k]) assert.ok(f[k][0] >= 0 && f[k][1] <= 1 && f[k][1] > f[k][0]);
            }
            if (instrument === "piano" && style !== "lofi") assert.ok(fx.every(f => !f.vib), `${style}: piano vibrato`);
            if (instrument === "strings") assert.ok(fx.some(f => f.vib), `${style}: strings without vibrato`);
        }
        const plain = gen.generate({ kind: "melody", style, instrument: "strings", key: 0, bars: 4, bpm: 100, seed: 9 });
        assert.ok(plain.every(n => n.length === 4), `${style}: fx without expression`);
    }
    // Aynı tohum aynı sonucu verir.
    const opts = { kind: "melody", style: "jazz", instrument: "piano", key: 0, bars: 8, bpm: 100, seed: 7 };
    assert.deepEqual(gen.generate(opts), gen.generate(opts));
});

test("MIDI generator: each bar can play in its own key", async () => {
    const gen = await load("js/midiGenerate.js");
    const { SCALES } = await load("js/midiOps.js");
    // C majör ana ton: C, F# majör (dizi dışı), Am (dizinin akoru), Eb majör (dizi dışı)
    const tones = [{ key: 0, mode: "major" }, { key: 6, mode: "major" }, { key: 9, mode: "minor" }, { key: 3, mode: "major" }];
    const allowed = [[0, "major"], [6, "major"], [0, "major"], [3, "major"]].map(([k, m]) => new Set(SCALES[m].map(s => (s + k) % 12)));
    for (const style of gen.STYLE_KEYS.filter(s => s !== "jazz")) {
        for (const [kind, instrument] of [["chords", "piano"], ["chords", "bass"], ["melody", "piano"]]) {
            const notes = gen.generate({ kind, style, instrument, key: 0, mode: "major", bars: 4, bpm: 120, seed: 7, tones });
            for (const [p, s] of notes) {
                const bar = Math.min(3, Math.floor((s / 0.5 + (kind === "melody" ? 0.55 : 0.01)) / 4));
                assert.ok(allowed[bar].has(p % 12), `${style} ${kind} ${instrument} bar ${bar + 1}: ${p}`);
            }
        }
    }
    const auto = gen.autoTones({ style: "pop", key: 2, mode: "major", bars: 8, seed: 1 });
    assert.equal(auto.length, 8);
    assert.deepEqual(auto.at(-1), { key: 2, mode: "major" });
    assert.ok(new Set(auto.map(x => x.key)).size > 2);
});
