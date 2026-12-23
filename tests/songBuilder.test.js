const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "js", "songBuilder.js")).href);

test("sections of the same type repeat identically and stay inside their range", async () => {
    const m = await load();
    const arr = m.createArrangement({ template: "song", style: "pop", key: 2 });
    const [a, b] = arr.sections.map((s, i) => [s, i]).filter(([s]) => s.type === "chorus").map(([, i]) => i);
    for (const part of m.PARTS) {
        const notes = i => {
            const { start, end } = m.sectionRange(arr.sections, i, 120);
            const list = m.buildPart(arr, i, part, 120);
            assert.ok(list.length, `${part} has notes`);
            assert.ok(list.every(n => n[1] >= start - 1e-3 && n[2] <= end + 1e-3), `${part} inside section`);
            return list.map(n => [n[0], Math.round((n[1] - start) * 1e4), n[3]]);   // 0,1 ms hassasiyet
        };
        assert.deepEqual(notes(a), notes(b));
    }
    assert.deepEqual(m.buildPart(arr, 0, "melody", 120), []);   // girişte melodi kapalı
});

test("chord text: bars, validation and transposition", async () => {
    const m = await load();
    assert.deepEqual(m.splitChart("| C | Am F | G |"), ["C", "Am F", "G"]);
    assert.deepEqual(m.splitChart("C G Am F"), ["C", "G", "Am", "F"]);
    assert.equal(m.chartValid("C | % | Bbmaj7/D"), true);
    assert.equal(m.chartValid("C | H7"), false);
    assert.equal(m.transposeChart("C | Am7 Bb/D | F#dim", 2), "D | Bm7 C/E | Abdim");
});

test("notes follow their section when sections are moved, copied or removed", async () => {
    const m = await load();
    const s = (id, bars) => ({ id, bars });
    const before = [s("a", 1), s("b", 1)];
    const notes = [[60, 0, 0.5, 90], [62, 2, 2.5, 90], [64, 4, 4.5, 90]];   // 120 BPM: ölçü 2 sn; sonuncusu dışarıda
    const pick = list => list.map(n => [n[0], n[1]]);
    assert.deepEqual(pick(m.rearrange(notes, before, [s("b", 1), s("a", 1)], 120)), [[62, 0], [60, 2], [64, 4]]);
    assert.deepEqual(pick(m.rearrange(notes, before, [s("a", 1), { id: "c", from: "a", bars: 1 }, s("b", 1)], 120)),
        [[60, 0], [60, 2], [62, 4], [64, 6]]);
    assert.deepEqual(pick(m.rearrange(notes, before, [s("b", 1)], 120)), [[62, 0], [64, 2]]);
});

test("changing tempo keeps notes on the same beats", async () => {
    const { retime } = await load();
    assert.deepEqual(retime([[60, 1, 2, 90]], 120, 60), [[60, 2, 4, 90]]);
});

test("section names number repeated types; markers sit on section starts", async () => {
    const m = await load();
    const sections = [{ type: "verse", bars: 8 }, { type: "chorus", bars: 8 }, { type: "verse", bars: 8 }, { type: "outro", bars: 4 }];
    assert.deepStrictEqual(m.sectionNames(sections, x => x), ["verse 1", "chorus", "verse 2", "outro"]);
    assert.deepStrictEqual(m.sectionMarkers(sections, 120, x => x).map(x => x.time), [0, 16, 32, 48]);
});

test("a part's own seed re-rolls only that part", async () => {
    const m = await load();
    const arr = m.createArrangement({ template: "song", style: "pop" });
    const i = arr.sections.findIndex(s => s.parts.bass && s.parts.drums);
    const before = Object.fromEntries(m.PARTS.map(p => [p, JSON.stringify(m.buildPart(arr, i, p, 120))]));
    arr.sections[i].seeds = { bass: (arr.sections[i].seed + 7777) % 2 ** 31 };
    assert.notEqual(JSON.stringify(m.buildPart(arr, i, "bass", 120)), before.bass);
    assert.equal(JSON.stringify(m.buildPart(arr, i, "drums", 120)), before.drums);
});

test("another variation changes every part, even with written chords", async () => {
    const m = await load();
    for (const style of ["pop", "rock", "lofi", "edm"]) {
        const arr = m.createArrangement({ template: "song", style });
        const i = arr.sections.findIndex(s => m.PARTS.every(p => s.parts[p]));
        for (const part of m.PARTS) {
            const takes = new Set([1, 2, 3, 4, 5, 6].map(seed => {
                arr.sections[i].seed = seed * 7919;
                return JSON.stringify(m.buildPart(arr, i, part, 120).map(n => [n[0], n[1]]));
            }));
            assert.ok(takes.size > 2, `${style} ${part}: ${takes.size} different takes`);
        }
    }
});

test("chord richness rewrites chords without changing the progression", async () => {
    const gen = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    assert.equal(gen.enrichChart("C | Am F | G | Bdim/D", "seventh", 0), "Cmaj7 | Am7 Fmaj7 | G7 | Bm7b5/D");
    assert.equal(gen.enrichChart("Cmaj7 | Am7 | G9", "triad", 0), "C | Am | G");
    assert.equal(gen.enrichChart("Dm | G", "ninth", 0), "Dm9 | G9");
    assert.equal(gen.enrichChart("C5 | Csus4", "seventh", 0), "C5 | Csus4");   // güç ve sus akorları olduğu gibi
    const ninth = gen.autoChart({ style: "pop", key: 0, mode: "major", bars: 8, seed: 3, harmony: "ninth" });
    assert.ok(ninth.every(bar => gen.parseBar(bar)?.length), ninth.join("|"));
    assert.ok(gen.autoChart({ style: "metal", key: 4, bars: 4, seed: 1 }).every(bar => /^[A-G][#b]?5( |$)/.test(bar)));
});

test("part options: chosen patterns, octave and bass instruments", async () => {
    const m = await load();
    const arr = m.createArrangement({ template: "loop", style: "house", key: 0 });
    const before = m.buildPart(arr, 0, "bass", 124);
    arr.parts.bass.octave = 1;
    const up = m.buildPart(arr, 0, "bass", 124);
    assert.deepEqual(up.map(n => n[0]), before.map(n => n[0] + 12));
    // Bas parçası, seçilen enstrüman bas ailesinden olmasa da (çello) bas hattı çalar: aynı anda tek nota.
    arr.parts.bass = { ...arr.parts.bass, instrument: "cello", octave: 0, pattern: "quarter" };
    const line = m.buildPart(arr, 0, "bass", 124);
    assert.ok(line.every((n, i) => i === 0 || n[1] > line[i - 1][1]));
    arr.parts.drums.pattern = "four";
    const kicks = m.buildPart(arr, 0, "drums", 124).filter(n => n[0] === 36);
    assert.ok(kicks.length >= arr.sections[0].bars * 4 - 2);   // geçiş ölçüsünde son vuruş fill’e kalır
});

test("sections are arranged differently: verse is lower and busier, chorus higher, intro and outro reuse the chorus chords", async () => {
    const m = await load();
    const g = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    let lower = 0, busier = 0, runs = 0;
    for (const style of ["pop", "rock", "rnb", "edm", "funk"]) for (let seed = 1; seed <= 6; seed++) {
        const base = { kind: "melody", instrument: "lead", style, key: 0, bars: 8, bpm: 110, seed, chords: ["C", "Am", "F", "G", "C", "Am", "F", "C"] };
        const verse = g.generate({ ...base, section: "verse" }), chorus = g.generate({ ...base, section: "chorus" });
        const avg = ns => ns.reduce((s, n) => s + n[0], 0) / ns.length;
        runs++;
        if (avg(verse) < avg(chorus)) lower++;
        if (verse.length >= chorus.length) busier++;
    }
    assert.ok(lower / runs > 0.7, `verse lower in ${lower}/${runs}`);
    assert.ok(busier / runs > 0.6, `verse busier in ${busier}/${runs}`);
    const arr = m.createArrangement({ template: "song", style: "pop", key: 0 });
    const chorus = m.splitChart(arr.sections.find(s => s.type === "chorus").chords);
    const intro = m.splitChart(arr.sections.find(s => s.type === "intro").chords);
    assert.deepStrictEqual(intro, chorus.slice(0, intro.length));
    assert.strictEqual(m.splitChart(arr.sections.find(s => s.type === "outro").chords).at(-1), chorus.at(-1));
});

test("harmonize picks chords that fit the melody, bar by bar", async () => {
    const m = await load();
    const bar = m.barSeconds(120);   // 2 s
    const notes = [];
    // 1. ölçü C-E-G, 2. ölçü F-A-C, 3. ölçü G-B-D, 4. ölçü sessiz
    [[60, 64, 67], [65, 69, 72], [67, 71, 74]].forEach((tones, b) =>
        tones.forEach((p, i) => notes.push([p, b * bar + i * 0.5, b * bar + i * 0.5 + 0.5, 90])));
    assert.deepEqual(m.harmonize(notes, { key: 0, mode: "major", bars: 4, bpm: 120 }), ["C", "F", "G", "G"]);
    assert.deepEqual(m.harmonize([], { key: 9, mode: "minor", bars: 2, bpm: 120 }), ["Am", "Am"]);
});

test("every template expands to valid sections", async () => {
    const m = await load();
    assert.ok(Object.keys(m.TEMPLATES).length >= 20);
    for (const [key, mood] of Object.entries(m.MOODS)) {
        const arr = m.createArrangement({ template: key, style: "rock", mode: mood.mode });
        assert.equal(arr.style, "rock", key);
        assert.equal(arr.mode, mood.mode, key);
    }
    const grouped = Object.values(m.TEMPLATE_GROUPS).flat();
    assert.deepEqual([...grouped].sort(), Object.keys(m.TEMPLATES).sort());
    for (const key of Object.keys(m.TEMPLATES)) {
        const list = m.templateSections(key);
        assert.ok(list.length && list.every(s => m.SECTION_TYPES[s.type] && m.SECTION_BARS.includes(s.bars)), key);
    }
});

test("custom channels: up to 16, each with its own role, key and notes", async () => {
    const m = await load();
    for (const [name, kinds] of Object.entries(m.CHANNEL_PRESETS)) {
        assert.ok(kinds.length <= m.MAX_PARTS, name);
        const arr = m.createArrangement({ template: "short", style: "pop", channels: kinds.map(kind => ({ kind })) });
        assert.equal(m.partKeys(arr).length, kinds.length, name);
        assert.deepEqual(m.displayParts(arr).map(k => m.roleOf(arr, k)), kinds.map(k => m.CHANNEL_KINDS[k].role), name);
        const i = arr.sections.findIndex(s => s.type === "chorus");
        for (const part of m.partKeys(arr)) {
            assert.ok(Object.keys(arr.sections[i].parts).includes(part));
            assert.ok(m.buildPart(arr, i, part, 120).length, `${name}/${part} has notes`);
        }
    }
    // 16'dan fazlası kesilir; ek kanalların anahtarları benzersiz
    const arr = m.createArrangement({ channels: Array.from({ length: 20 }, () => ({ kind: "melody" })) });
    assert.equal(m.partKeys(arr).length, 16);
    assert.equal(new Set(m.partKeys(arr)).size, 16);
});

test("the default channels and a custom bar plan keep the original shape", async () => {
    const m = await load();
    const arr = m.createArrangement({ sections: [{ type: "verse", bars: 4 }, { type: "chorus", bars: 12 }, { type: "chorus", bars: 4 }] });
    assert.deepEqual(m.partKeys(arr), ["drums", "bass", "chords", "melody"]);
    assert.deepEqual(m.displayParts(arr), ["melody", "chords", "bass", "drums"]);
    assert.deepEqual(arr.sections.map(s => s.bars), [4, 12, 4]);
    assert.notEqual(arr.sections[1].seed, arr.sections[2].seed);   // farklı uzunluk, ortak akor yazısı yok
    const dup = m.createArrangement({ channels: [{ kind: "melody", name: "A" }, { kind: "melody", name: "B", instrument: "oboe" }, { kind: "drums" }] });
    assert.deepEqual(m.partKeys(dup).sort(), ["drums", "melody", "p5"]);
    assert.equal(dup.parts.p5.role, "melody");
    assert.equal(dup.parts.melody.name, "A");
    assert.equal(dup.parts.p5.instrument, "oboe");
});

test("catalogue: every style instrument exists, GM programs match the exporter, new chords parse", async () => {
    const m = await load();
    const gen = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    const prev = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiPreview.js")).href);
    assert.ok(gen.STYLE_KEYS.length >= 45 && Object.keys(prev.INSTRUMENTS).length >= 100);
    for (const k of gen.STYLE_KEYS) {
        for (const inst of gen.STYLES[k].instruments) assert.ok(prev.INSTRUMENTS[inst], `${k}: ${inst}`);
        assert.ok(prev.INSTRUMENTS[gen.STYLES[k].bassInst || "bass"], `${k} bass`);
    }
    const src = require("fs").readFileSync(path.join(__dirname, "..", "electron", "midi.js"), "utf8");
    for (const [k, v] of Object.entries(prev.INSTRUMENTS)) assert.match(src, new RegExp(`\\b${k}: ${v.gm}\\b`), `gm ${k}`);
    for (const c of ["Cmaj13", "Am69", "G7#9", "D7b5", "F7#5", "Bbm11", "E9sus4", "Cmaj7#11", "Gadd11", "Dm9b5", "C11", "Fmaj7sus2"]) assert.ok(gen.parseChord(c), c);
    assert.ok(gen.diatonicChords(0, "major").every(c => "sixth" in c && "add9" in c && "rich" in c));
    for (const kind of ["vocal", "choir"]) assert.ok(m.CHANNEL_KINDS[kind]);
});

test("yaratıcılık: 50 eski davranışla aynı, uçlar farklı, sonuç tekrarlanabilir", async () => {
    const gen = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    const base = { kind: "melody", style: "pop", key: 0, mode: "major", bars: 8, bpm: 120, seed: 11, chords: ["C", "Am", "F", "G", "C", "Am", "F", "G"] };
    const same = (a, b) => JSON.stringify(gen.generate(a)) === JSON.stringify(gen.generate(b));
    assert.ok(same(base, { ...base, creativity: 50 }));
    assert.ok(same({ ...base, creativity: 90 }, { ...base, creativity: 90 }));
    assert.ok(!same({ ...base, creativity: 0 }, { ...base, creativity: 100 }));
    for (const creativity of [0, 100]) {
        for (const kind of ["melody", "chords", "drums"]) {
            const notes = gen.generate({ ...base, kind, creativity });
            assert.ok(notes.length && notes.every(n => n[0] >= 0 && n[0] <= 127 && n[2] > n[1]));
        }
    }
    const chart = c => gen.autoChart({ style: "pop", key: 0, mode: "major", bars: 16, seed: 4, creativity: c }).join("|");
    assert.equal(chart(50), gen.autoChart({ style: "pop", key: 0, mode: "major", bars: 16, seed: 4 }).join("|"));
    assert.notEqual(chart(0), chart(100));
});

test("stereo: ezgi, akor ve davul pan alır, bas ortada kalır, mono hiç pan içermez", async () => {
    const gen = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    const base = { style: "pop", key: 0, mode: "major", bars: 8, bpm: 120, seed: 5, chords: ["C", "Am", "F", "G", "C", "Am", "F", "G"], expression: true };
    const pans = notes => notes.map(n => n[4]?.pan).filter(p => p !== undefined);
    for (const kind of ["melody", "chords", "drums"]) {
        assert.equal(pans(gen.generate({ ...base, kind })).length, 0, `${kind} mono`);
        const st = pans(gen.generate({ ...base, kind, stereo: true, texture: "poly" }));
        assert.ok(st.length && st.every(p => p >= -1 && p <= 1), `${kind} stereo`);
    }
    assert.equal(pans(gen.generate({ ...base, kind: "chords", role: "bass", stereo: true })).length, 0);
    const lead = pans(gen.generate({ ...base, kind: "melody", stereo: true }));
    assert.ok(Math.min(...lead) < 0 && Math.max(...lead) > 0, "ezgi iki yana da gider");
    const strip = notes => JSON.stringify(notes.map(n => n.slice(0, 4)));
    assert.equal(strip(gen.generate({ ...base, kind: "melody", stereo: true })), strip(gen.generate({ ...base, kind: "melody" })));
});

test("channels can be added to and removed from an existing arrangement", async () => {
    const m = await load();
    const arr = m.createArrangement({ template: "song", style: "pop" });
    const key = m.addChannel(arr, "pad", "Pad");
    assert.equal(m.roleOf(arr, key), "chords");
    assert.equal(m.displayParts(arr).at(-1), key, "new channel is listed at the bottom");
    assert.ok(m.buildPart(arr, 1, key, 120).length);
    assert.equal(m.removeChannel(arr, "drums"), true);
    assert.ok(arr.sections.every(s => !("drums" in s.parts)));
    assert.equal(m.addChannel(arr, "drums"), "drums", "freed base key is reused");
    while (m.addChannel(arr, "keys")) { /* sınıra kadar */ }
    assert.equal(m.partKeys(arr).length, m.MAX_PARTS);
});

test("diziler: her tarzın dizileri geçerli, kayıt korur, akorlar yazılır", async () => {
    const gen = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    const m = await load();
    const library = require("fs").readFileSync(path.join(__dirname, "..", "electron", "library.js"), "utf8");
    for (const mode of gen.MODE_KEYS) assert.ok(library.includes(`"${mode}"`), `library: ${mode}`);
    assert.deepEqual(Object.values(gen.MODE_GROUPS).flat().sort(), [...gen.MODE_KEYS].sort());
    for (const style of gen.STYLE_KEYS) {
        const modes = gen.STYLE_MODES[style];
        assert.ok(modes?.includes(gen.STYLES[style].mode), style);
        for (const mode of modes) {
            assert.ok(gen.MODES[mode], `${style}: ${mode}`);
            assert.ok(gen.diatonicChords(2, mode).length, mode);
            const chart = gen.autoChart({ style, key: 2, mode, bars: 8, seed: 5, section: "verse" });
            assert.ok(chart.every(x => gen.parseBar(x)?.length), `${style} ${mode}: ${chart.join("|")}`);
        }
    }
    for (const [key, mood] of Object.entries(m.MOODS)) assert.ok(gen.MODES[mood.mode] && !("style" in mood), key);
    assert.deepEqual(gen.modeGroups("turkish", "major").flatMap(([, list]) => list).slice(0, 1), ["major"]);
});

test("same-role channels do not play the same notes", async () => {
    const { createArrangement, partKeys, buildPart } = await load();
    const arr = createArrangement({ style: "pop", channels: ["pad", "strings", "choir", "pad", "bass", "bass", "drums", "drums"].map(kind => ({ kind })) });
    const lines = partKeys(arr).map(k => JSON.stringify(arr.sections.flatMap((_, i) => buildPart(arr, i, k, 120)).map(n => [n[0] % 12, n[1].toFixed(1)])));
    assert.equal(new Set(lines).size, lines.length);
});

test("tarza göre aranje: katmanlar bölümlerine açılır, hazırlık susar, son nakarat armonili, kapanış tutulur", async () => {
    const m = await load();
    const gen = await import("../src/js/midiGenerate.js");
    for (const style of gen.STYLE_KEYS) {
        const channels = m.styleChannels(style);
        const arr = m.createArrangement({ template: "ballad", style, channels });
        assert.equal(m.partKeys(arr).length, channels.length, style);
        arr.sections.forEach((_, i) => {
            for (const part of m.partKeys(arr)) assert.ok(m.buildPart(arr, i, part, 100).every(n => n[2] > n[1] && n[0] >= 0 && n[0] <= 127), `${style} ${part}`);
        });
    }
    const arr = m.createArrangement({ template: "ballad", style: "pop", channels: m.styleChannels("pop") });
    const pad = m.partKeys(arr).find(k => arr.parts[k].instrument === "pad");
    assert.ok(arr.sections.every(s => s.parts[pad] === (s.type !== "verse")));
    const at = type => arr.sections.findIndex(s => s.type === type);
    const inside = (i, part) => { const r = m.sectionRange(arr.sections, i, 120); return m.buildPart(arr, i, part, 120).map(n => [n[0], n[1] - r.start, n[2] - r.start]); };
    assert.ok(inside(at("pre"), "bass").every(n => n[2] <= 8 - 0.5 + 1e-3));
    const hooks = arr.sections.map((s, i) => (s.type === "chorus" ? i : -1)).filter(i => i >= 0);
    assert.ok(inside(hooks.at(-1), "melody").length > inside(hooks[0], "melody").length);
    const out = arr.sections.length - 1, len = arr.sections[out].bars * 2;
    const ending = inside(out, "chords").filter(n => n[1] >= len - 2 - 1e-3);
    assert.ok(ending.length && ending.every(n => Math.abs(n[2] - (len - 0.02)) < 1e-3));
});

test("koma sesleri: Türk ve Arap tarzlarında ezgi ile bas komalı, akor düz çalar", async () => {
    const gen = await import("../src/js/midiGenerate.js");
    const base = { style: "arabic", mode: "bayati", key: 2, bars: 8, instrument: "ney", seed: 7 };
    const notes = opts => gen.generate({ ...base, ...opts });
    const second = n => n[0] % 12 === 4;   // D beyatinin ikinci sesi: Mi çeyrek pes
    for (const expression of [false, true]) {
        const melody = notes({ kind: "melody", expression });
        assert.ok(melody.some(second));
        assert.ok(melody.filter(second).every(n => n[4].tune === -50 && !n[4].tuneAt));
    }
    assert.ok(!notes({ kind: "chords", instrument: "piano" }).some(n => second(n) || n[4]?.tune));
    const bass = notes({ kind: "chords", instrument: "bass", chords: ["Em"] });
    assert.ok(bass.some(second) && bass.filter(second).every(n => n[4].tune === -50));
    // Türk ve Arap dışı tarzda aynı dizi adı koma almaz.
    assert.ok(!notes({ kind: "melody", style: "metal", mode: "hicaz" }).some(n => n[4]?.tune));
    assert.ok(notes({ kind: "melody", style: "turkish", mode: "hicaz" }).some(n => n[4]?.tune));
});

test("shuffleInstrument picks a different instrument that fits the channel", async () => {
    const song = await load();
    const { INSTRUMENTS, DRUM_KIT_KEYS } = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiPreview.js")).href);
    const { STYLE_KEYS } = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    for (const style of STYLE_KEYS) for (const kind of Object.keys(song.CHANNEL_KINDS)) for (const anything of [false, true]) for (const r of [0, 0.999]) {
        const picked = song.shuffleInstrument(style, { kind, instrument: "" }, anything, () => r);
        const valid = song.CHANNEL_KINDS[kind].role === "drums" ? DRUM_KIT_KEYS.includes(picked) : picked in INSTRUMENTS;
        assert.ok(valid, `${style} ${kind} ${picked}`);
    }
    assert.equal(INSTRUMENTS[song.shuffleInstrument("pop", { kind: "pad" })].family, "pad");
});

test("channel levels: lead in front, layers behind, style changes the balance", async () => {
    const m = await load();
    const channels = ["melody", "pad", "bass", "drums", "pad"].map(kind => ({ kind }));
    const [melody, pad, bass, drums, second] = m.mixLevels("pop", channels);
    assert.ok(melody > bass && bass > pad && drums > pad && second < pad);
    assert.ok(m.mixLevel("jazz", "drums") < m.mixLevel("edm", "drums"));
    for (const style of ["pop", "jazz", "ambient", "turkish", "dubstep"]) for (const kind of Object.keys(m.CHANNEL_KINDS)) {
        const v = m.mixLevel(style, kind);
        assert.ok(v > 0 && v <= 150, `${style} ${kind} ${v}`);
    }
});

test("reroll: every press gives a new take and touches only the asked channel and section", async () => {
    const m = await load();
    const play = (arr, i, p) => JSON.stringify(m.buildPart(arr, i, p, 120).map(n => [n[0], n[1], n[2]]));
    for (const style of ["pop", "symphonic", "classical", "edm", "thm"]) {
        const arr = m.createArrangement({ template: "song", style, channels: m.styleChannels(style) });
        const all = () => Object.fromEntries(arr.sections.flatMap((s, i) => m.partKeys(arr).map(p => [`${i}:${p}`, play(arr, i, p)])));
        for (const [i, s] of arr.sections.entries()) for (const part of m.partKeys(arr).filter(p => s.parts[p])) {
            const before = all(), takes = new Set([before[`${i}:${part}`]]);
            for (let n = 0; n < 4; n++) {
                const last = play(arr, i, part);
                m.reroll(arr, i, [part]);
                assert.notEqual(play(arr, i, part), last, `${style} ${s.type} ${part}: same take again`);
                takes.add(play(arr, i, part));
            }
            // Tek uzun sesli bas (ör. THM çıkışı) az çeşit verir; yine de iki basış üst üste aynı çıkmaz.
            assert.ok(takes.size >= (m.roleOf(arr, part) === "bass" ? 2 : 3), `${style} ${s.type} ${part}: ${takes.size} takes`);
            const after = all();
            for (const k of Object.keys(before)) if (k !== `${i}:${part}`) assert.equal(after[k], before[k], `${style}: ${k} changed`);
        }
    }
});

test("rerollSong keeps twin sections identical", async () => {
    const m = await load();
    const arr = m.createArrangement({ template: "song", style: "pop" });
    const verses = arr.sections.map((s, i) => [s, i]).filter(([s]) => s.type === "verse").map(([, i]) => i);
    const line = i => m.buildPart(arr, i, "melody", 120).map(n => [n[0], Math.round((n[1] - m.sectionRange(arr.sections, i, 120).start) * 1e3)]);
    const before = line(verses[0]);
    m.rerollSong(arr, ["melody"]);
    assert.notDeepEqual(line(verses[0]), before);
    assert.deepEqual(line(verses[0]), line(verses[1]));
    assert.equal(arr.sections[verses[0]].seeds.bass, undefined);
});

test("orchestral styles use only orchestral instruments; changing style re-orchestrates every channel", async () => {
    const m = await load();
    const { INSTRUMENTS } = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiPreview.js")).href);
    const { STYLES, STYLE_KEYS } = await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "midiGenerate.js")).href);
    const electric = k => ["synth", "pad", "bass"].includes(INSTRUMENTS[k].family) || /^synth|epiano|electric|overdrive|distortion/.test(k);
    const check = (arr, what) => {
        for (const p of m.partKeys(arr)) {
            const k = arr.parts[p].instrument;
            if (m.roleOf(arr, p) === "drums") assert.equal(k, "orchestra", what);
            else assert.ok(!electric(k), `${what}: ${p} plays ${k}`);
        }
    };
    for (const style of STYLE_KEYS.filter(k => STYLES[k].family === "orchestral")) {
        check(m.createArrangement({ style, channels: m.styleChannels(style) }), style);
        for (const preset of Object.keys(m.CHANNEL_PRESETS)) check(m.createArrangement({ style, channels: m.presetChannels(preset, style) }), `${style}/${preset}`);
    }
    check(m.createArrangement({ style: "pop", channels: m.presetChannels("orchestra", "pop") }), "pop/orchestra");
    const arr = m.createArrangement({ style: "edm", channels: m.presetChannels("full", "edm") });
    m.restyle(arr, "symphonic");
    check(arr, "edm → symphonic");
    // Tür yazılmamış eski kayıt: synth pad, enstrümanından tanınır.
    const old = m.createArrangement({ style: "pop", channels: m.styleChannels("pop") });
    for (const p of Object.values(old.parts)) delete p.kind;
    m.restyle(old, "symphonic");
    check(old, "old project");
});

test("song seed: same seed and settings give the same song, whatever was there before", async () => {
    const m = await load();
    const play = arr => JSON.stringify(arr.sections.map((s, i) => [s.chords, m.partKeys(arr).map(p => m.buildPart(arr, i, p, 120))]));
    for (const style of ["pop", "jazz", "edm", "thm"]) {
        const a = m.createArrangement({ style, key: 3, seed: 42 }), b = m.createArrangement({ style, key: 3, seed: 7 });
        const first = play(a);
        assert.notEqual(play(b), first, style);
        m.reroll(b, 1, ["bass"]);
        m.applySong(b, { seed: 42 });
        assert.equal(play(b), first, `${style}: seed`);
        // Ayarları değiştirip geri almak da aynı şarkıya döner.
        m.applySong(a, { key: 8, harmony: "ninth", creativity: 100, density: 3 });
        assert.notEqual(play(a), first, style);
        m.applySong(a, { key: 3, harmony: "auto", creativity: 60, density: 2 });
        assert.equal(play(a), first, `${style}: settings`);
    }
});

test("applySong keeps typed chords and, while the seed stays, single clip takes", async () => {
    const m = await load();
    const arr = m.createArrangement({ key: 0, seed: 42 });
    arr.sections[1].chords = "C | F | G | C | C | F | G | C";
    m.reroll(arr, 1, ["bass"]);
    const take = arr.sections[1].seeds.bass;
    m.applySong(arr, { key: 2, humanize: 40 });
    assert.equal(arr.sections[1].chords, "D | G | A | D | D | G | A | D");
    assert.equal(arr.sections[1].seeds.bass, take);
    m.applySong(arr, { seed: 43 });
    assert.equal(arr.sections[1].chords, "D | G | A | D | D | G | A | D");
    assert.equal(arr.sections[1].seeds, undefined);
});

test("applySong on an old composition without a song seed keeps its section seeds", async () => {
    const m = await load();
    const arr = m.createArrangement({ seed: 42 });
    delete arr.seed;
    arr.sections.forEach((s, i) => { s.seed = 100 + i; });
    m.applySong(arr, { swing: 30 });
    assert.deepEqual(arr.sections.map(s => s.seed), arr.sections.map((_, i) => 100 + i));
    assert.equal("seed" in arr, false);
});
