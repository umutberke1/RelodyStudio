const { test, before } = require("node:test");
const assert = require("node:assert");
const fs = require("fs/promises");
const fsSync = require("fs");
const os = require("os");
const path = require("path");
const library = require("../electron/library");

let tmp, mode = "link", trashed = [];

before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "relody-lib-"));
    await library.init(path.join(tmp, "Relody Studio"), {
        trash: async p => { trashed.push(p); await fs.rm(p, { recursive: true }); },
        importMode: () => mode
    });
    await fs.mkdir(path.join(tmp, "in", "Albüm"), { recursive: true });
    await fs.writeFile(path.join(tmp, "in", "Şarkı 1.mp3"), Buffer.from([1, 2, 3]));
    await fs.writeFile(path.join(tmp, "in", "notes.txt"), "x");
    await fs.writeFile(path.join(tmp, "in", "empty.wav"), "");
    await fs.writeFile(path.join(tmp, "in", "Albüm", "01 Giriş.flac"), Buffer.from([4, 5]));
    await fs.writeFile(path.join(tmp, "in", "Albüm", "02 Son.wav"), Buffer.from([6]));
});

const projectsDir = () => path.join(tmp, "Relody Studio", "Projects");

test("links files in place, expands folders and rejects others", async () => {
    const res = await library.importFiles([
        path.join(tmp, "in", "Şarkı 1.mp3"), path.join(tmp, "in", "notes.txt"), path.join(tmp, "in", "empty.wav"),
        path.join(tmp, "in", "missing.flac"), path.join(tmp, "in", "Albüm")
    ]);
    assert.deepEqual(res.added.map(p => p.name), ["Şarkı 1", "01 Giriş", "02 Son"]);
    assert.deepEqual(res.rejected.map(r => r.reason), ["unsupported", "empty", "unreadable"]);
    const p = res.added[0];
    assert.equal(p.source.mode, "linked");
    assert.equal(p.source.available, true);
    assert.equal(library.sourcePath(p), path.join(tmp, "in", "Şarkı 1.mp3"));
    assert.ok(fsSync.existsSync(path.join(projectsDir(), "Şarkı 1", "Project.relody")));
    assert.ok(!fsSync.existsSync(path.join(projectsDir(), "Şarkı 1", "Source")));
    const again = await library.importFiles([path.join(tmp, "in", "Şarkı 1.mp3")]);
    assert.deepEqual(again.rejected.map(r => r.reason), ["duplicate"]);
});

test("copy mode copies into Source and names folders uniquely", async () => {
    mode = "copy";
    const res = await library.importFiles([path.join(tmp, "in", "Şarkı 1.mp3")]);
    mode = "link";
    const p = res.added[0];
    assert.equal(p.source.mode, "copied");
    assert.equal(path.basename(library.projectDir(p.id)), "Şarkı 1 (2)");
    assert.deepEqual([...await fs.readFile(library.sourcePath(p))], [1, 2, 3]);
});

test("missing source is reported and can be relinked", async () => {
    const [p] = (await library.list()).filter(x => x.name === "02 Son");
    await fs.rename(path.join(tmp, "in", "Albüm", "02 Son.wav"), path.join(tmp, "in", "02 Son (moved).wav"));
    assert.equal((await library.get(p.id)).source.available, false);
    const fixed = await library.relink(p.id, path.join(tmp, "in", "02 Son (moved).wav"));
    assert.equal(fixed.source.available, true);
});

test("rename updates the folder; concurrent meta updates do not clobber", async () => {
    const [p] = (await library.list()).filter(x => x.name === "01 Giriş");
    await Promise.all([library.rename(p.id, "  Yeni: ad  "), library.updateMeta(p.id, { durationSec: 12.5, channels: 2 })]);
    const got = await library.get(p.id);
    assert.equal(got.name, "Yeni: ad");
    assert.equal(got.durationSec, 12.5);
    assert.equal(path.basename(library.projectDir(p.id)), "Yeni_ ad");
    await assert.rejects(library.get("../../etc"));
    await assert.rejects(library.rename(p.id, "   "));
});

test("migrates the legacy uuid layout", async () => {
    const old = path.join(tmp, "legacy");
    const id = "11111111-2222-4333-8444-555555555555";
    await fs.mkdir(path.join(old, id, "stems"), { recursive: true });
    await fs.writeFile(path.join(old, id, "source.mp3"), Buffer.from([9]));
    await fs.writeFile(path.join(old, id, "stems", "vocals.flac"), Buffer.from([7]));
    await fs.writeFile(path.join(old, id, "midi.json"), "{}");
    await fs.writeFile(path.join(old, id, "project.json"), JSON.stringify({
        schema: 1, id, name: "Eski", source: { file: "source.mp3", originalName: "Eski.mp3", size: 1, format: "mp3" },
        stems: { dir: "stems", order: ["vocals"], parts: { vocals: { file: "vocals.flac" } } }, midi: { bpm: 120 },
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z"
    }));
    assert.equal(await library.migrateLegacy(old), 1);
    const dir = path.join(projectsDir(), "Eski");
    assert.ok(fsSync.existsSync(path.join(dir, "Source", "Eski.mp3")));
    assert.ok(fsSync.existsSync(path.join(dir, "Stems", "Vocals.flac")));
    assert.ok(fsSync.existsSync(path.join(dir, "MIDI", "notes.json")));
    assert.ok(!fsSync.existsSync(old));
    const p = await library.get(id);
    assert.equal(p.source.available, true);
    assert.equal(p.stems.parts.vocals.file, "Vocals.flac");
});

test("relocate moves projects; remove trashes the folder", async () => {
    const before = (await library.list()).length;
    const res = await library.relocate(path.join(tmp, "Elsewhere"));
    assert.equal(res.mode, "moved");
    assert.equal(res.moved, before);
    assert.equal((await library.list()).length, before);
    const [p] = await library.list();
    await library.remove(p.id);
    assert.equal(trashed.length, 1);
    assert.equal((await library.list()).length, before - 1);
});

test("region is clamped, rounded and cleared when too short", async () => {
    const [p] = await library.list();
    await library.updateMeta(p.id, { durationSec: 100 });
    assert.deepEqual((await library.updateRegion(p.id, { start: -3, end: 12.34567 })).region, { start: 0, end: 12.346 });
    assert.deepEqual((await library.updateRegion(p.id, { start: 90, end: 500 })).region, { start: 90, end: 100 });
    assert.equal((await library.updateRegion(p.id, { start: 5, end: 5.5 })).region, null);
    assert.equal((await library.updateRegion(p.id, null)).region, null);
    assert.equal(library.cleanRegion({ start: "x", end: 3 }), null);
});

test("tempo analysis is stored and validated", async () => {
    const [p] = await library.list();
    assert.deepEqual((await library.updateMeta(p.id, { tempo: { bpm: 120.5, firstBeat: 0.25 } })).tempo, { bpm: 120.5, firstBeat: 0.25 });
    assert.deepEqual((await library.updateMeta(p.id, { tempo: { bpm: null } })).tempo, { bpm: null, firstBeat: 0 });
    assert.deepEqual((await library.updateMeta(p.id, { tempo: { bpm: 999, firstBeat: 1 } })).tempo, { bpm: null, firstBeat: 0 });
});

test("MIDI note edits and track instruments are validated and stored", async () => {
    const [p] = await library.list();
    await library.setMidi(p.id, {
        version: 1, createdAt: new Date().toISOString(), bpm: 120, detectedBpm: 120, firstBeat: 0, region: null,
        settings: {}, seconds: 1, tracks: [{ key: "mix", program: 0, notes: [[60, 0, 1, 90]] }]
    });
    const updated = await library.updateMidi(p.id, {
        tracks: { mix: { notes: [[72, 1, 1.5, 200, { pan: -3, vib: 0.5, tune: 12, junk: 1 }], [64, 0.25, 0.5, 80, { bad: 1 }], [999, 0, 1, 80], [60, 2, 1, 80], [65, 2, 3, 80, { vib: 1, vibAt: [0.5, 2], fadeIn: 3, panAt: [0, 0.5] }]], instrument: "strings" } }
    });
    assert.equal(updated.midi.tracks[0].count, 3);
    const data = await library.readMidi(p.id);
    // Nota ayarları sınırlanır, bilinmeyenler atılır; ayarsız notada 5. öğe olmaz.
    assert.deepEqual(data.tracks[0].notes, [[64, 0.25, 0.5, 80], [72, 1, 1.5, 127, { pan: -1, vib: 0.5, tune: 12 }], [65, 2, 3, 80, { vib: 1, fadeIn: 1, vibAt: [0.5, 1] }]]);
    assert.equal(data.tracks[0].instrument, "strings");
});

test("generated MIDI tracks are added, numbered and removable", async () => {
    const [p] = await library.list();
    await library.forgetMidi(p.id);
    const first = await library.addMidiTrack(p.id, { name: "Pop · Melodi", instrument: "piano", notes: [[60, 0, 0.5, 90], [999, 0, 1, 90]] }, { bpm: 95 });
    assert.equal(first.key, "g1");
    assert.equal(first.project.midi.tracks[0].key, "g1");   // IPC ile gönderilebilir düz nesne (Promise değil)
    structuredClone(first);
    let data = await library.readMidi(p.id);
    assert.equal(data.bpm, 95);
    assert.deepEqual(data.tracks, [{ key: "g1", name: "Pop · Melodi", instrument: "piano", notes: [[60, 0, 0.5, 90]] }]);
    const second = await library.addMidiTrack(p.id, { name: "x", instrument: "BAD!", notes: [[48, 0, 2, 70]] }, { bpm: 200 });
    assert.equal(second.key, "g2");
    data = await library.readMidi(p.id);
    assert.equal(data.bpm, 95);                       // mevcut tempo korunur
    assert.equal(data.tracks[1].instrument, undefined);
    await assert.rejects(library.addMidiTrack(p.id, { notes: [] }), /No notes/);
    const blank = await library.addMidiTrack(p.id, { name: "Kanal 3", notes: [], empty: true });
    assert.equal(blank.key, "g3");
    await library.updateMidi(p.id, { removeTracks: ["g3"] });
    await library.updateMidi(p.id, { removeTracks: ["g1"] });
    assert.deepEqual((await library.readMidi(p.id)).tracks.map(t => t.key), ["g2"]);
    await library.updateMidi(p.id, { removeTracks: ["g2"] });   // son iz silinmez
    assert.deepEqual((await library.readMidi(p.id)).tracks.map(t => t.key), ["g2"]);
});

test("MIDI channel order and groups are saved", async () => {
    const [p] = await library.list();
    await library.addMidiTrack(p.id, { name: "a", notes: [], empty: true });
    await library.addMidiTrack(p.id, { name: "b", notes: [], empty: true });
    const [x, y, z] = (await library.readMidi(p.id)).tracks.map(t => t.key);
    await library.updateMidi(p.id, { layout: [{ id: "c1", name: "Grup", keys: [z, x, "yok"] }, { id: "bad", keys: [y] }] });
    let data = await library.readMidi(p.id);
    assert.deepEqual(data.tracks.map(t => [t.key, t.group]), [[z, "c1"], [x, "c1"], [y, undefined]]);
    assert.deepEqual(data.groups, [{ id: "c1", name: "Grup", collapsed: false }]);
    await library.updateMidi(p.id, { layout: [{ id: "c1", name: "Grup", color: "teal", keys: [z, x] }, { key: y }] });
    assert.equal((await library.readMidi(p.id)).groups[0].color, "teal");
    await library.updateMidi(p.id, { layout: [{ key: x }, { key: y }, { key: z }] });
    data = await library.readMidi(p.id);
    assert.deepEqual([data.tracks.map(t => t.key), data.groups], [[x, y, z], []]);
});

test("tracks created together are grouped", async () => {
    const [p] = await library.list();
    const first = await library.addMidiTrack(p.id, { name: "a", notes: [], empty: true }, { group: { name: "Pop" } });
    const second = await library.addMidiTrack(p.id, { name: "b", notes: [], empty: true }, { group: { id: first.group } });
    assert.equal(second.group, first.group);
    let data = await library.readMidi(p.id);
    assert.deepEqual(data.tracks.slice(-2).map(t => t.group), [first.group, first.group]);
    assert.equal(data.groups.at(-1).name, "Pop");
    await library.addMidiTrack(p.id, { name: "c", notes: [], empty: true }, { group: { name: "Pop" } });
    assert.equal((await library.readMidi(p.id)).groups.at(-1).name, "Pop 2");

    const made = await library.createComposition({ name: "Grup denemesi", groupName: "Rock", arrangement: { sections: [{}] } });
    data = await library.readMidi(made.id);
    assert.deepEqual(data.tracks.map(t => t.group), ["c1", "c1", "c1", "c1"]);
    assert.deepEqual(data.groups, [{ id: "c1", name: "Rock", collapsed: false }]);
    await library.remove(made.id);
});

test("notes can be read while instruments are being saved", async () => {
    const made = await library.createComposition({ name: "Eşzamanlı", arrangement: { sections: [{}] } });
    const [{ key }] = (await library.readMidi(made.id)).tracks;
    let saving = true;
    const reader = (async () => { while (saving) await library.readMidi(made.id); })();
    try {
        for (let i = 0; i < 40; i++) await library.updateMidi(made.id, { tracks: { [key]: { instrument: i % 2 ? "piano" : "strings" } } });
    } finally { saving = false; }
    await reader;
    assert.equal((await library.readMidi(made.id)).tracks[0].instrument, "piano");
    await library.remove(made.id);
});

test("deleted MIDI notes are detected, restored from backup or forgotten", async () => {
    const [p] = await library.list();
    await library.setMidi(p.id, {
        version: 1, createdAt: new Date().toISOString(), bpm: 120, detectedBpm: 120, firstBeat: 0, region: null,
        settings: {}, seconds: 1, tracks: [{ key: "mix", program: 0, notes: [[60, 0, 1, 90]] }]
    });
    await library.updateMidi(p.id, { tracks: { mix: { notes: [[62, 0, 1, 90]] } } });
    const dir = library.projectDir(p.id);
    assert.equal((await library.get(p.id)).midi.available, true);

    await fs.rm(path.join(dir, "MIDI"), { recursive: true });
    const lost = await library.get(p.id);
    assert.equal(lost.midi.available, false);
    assert.equal(lost.midi.backup, true);
    await assert.rejects(library.readMidi(p.id), /missing/);

    const back = await library.restoreMidi(p.id);
    assert.equal(back.midi.available, true);
    assert.deepEqual((await library.readMidi(p.id)).tracks[0].notes, [[62, 0, 1, 90]]);   // düzenleme korunur

    await fs.rm(path.join(dir, "MIDI"), { recursive: true });
    const gone = await library.forgetMidi(p.id);
    assert.equal(gone.midi, null);
    assert.equal(fsSync.existsSync(path.join(dir, ".notes-backup.json")), false);
    await assert.rejects(library.restoreMidi(p.id), { code: "NO_MIDI" });
});

test("deleted stem files are detected; missing ones can be dropped or the record forgotten", async () => {
    const [p] = await library.list();
    const tmpName = library.tempStemsName("00000000-0000-4000-8000-000000000001");
    const dir = library.projectDir(p.id);
    await fs.mkdir(path.join(dir, tmpName));
    for (const f of ["Vocals.flac", "Drums.flac"]) await fs.writeFile(path.join(dir, tmpName, f), "x");
    await library.setStems(p.id, tmpName, { order: ["vocals", "drums"], parts: { vocals: { file: "Vocals.flac" }, drums: { file: "Drums.flac" } } });
    await library.updateMix(p.id, { vocals: { gain: -3 }, drums: { gain: 2 } });
    assert.deepEqual((await library.get(p.id)).stems.missing, []);

    // Stem kırpma bölgesi stem süresine kırpılır, çok kısa olanı silinir.
    const withRate = await library.updateStemRegion(p.id, { start: 1, end: 2.5 });
    assert.deepEqual(withRate.stems.crop, { start: 1, end: 2.5 });
    assert.equal((await library.updateStemRegion(p.id, { start: 1, end: 1.2 })).stems.crop, null);

    await fs.rm(path.join(dir, "Stems", "Vocals.flac"));
    assert.deepEqual((await library.get(p.id)).stems.missing, ["vocals"]);
    const kept = await library.dropMissingStems(p.id);
    assert.deepEqual(kept.stems.order, ["drums"]);
    assert.deepEqual(kept.stems.missing, []);
    assert.deepEqual(Object.keys(kept.mix), ["drums"]);

    await fs.rm(path.join(dir, "Stems", "Drums.flac"));
    await assert.rejects(library.dropMissingStems(p.id), { code: "NO_STEMS_LEFT" });
    const gone = await library.forgetStems(p.id);
    assert.equal(gone.stems, null);
    assert.equal(gone.mix, null);
});

test("studio compositions live in their own folder, old ones are moved there", async () => {
    const made = await library.createComposition({ name: "Klasör denemesi", arrangement: { sections: [{}] } });
    const projects = path.join(library.getRoot(), "Projects");   // önceki testler kitaplığı taşır
    const studioDir = path.join(library.getRoot(), "MIDI Studio");   // Projects ile aynı seviyede
    assert.equal(path.dirname(library.projectDir(made.id)), studioDir);
    await library.rename(made.id, "Yeni klasör");
    assert.equal(library.projectDir(made.id), path.join(studioDir, "Yeni klasör"));

    await fs.rename(library.projectDir(made.id), path.join(projects, "Yeni klasör"));   // eski düzen
    await library.init(library.getRoot(), { trash: p => fs.rm(p, { recursive: true, force: true }) });
    assert.equal(library.projectDir(made.id), path.join(studioDir, "Yeni klasör"));

    await fs.mkdir(path.join(projects, "MIDI Studio"));   // ara düzen: Projects\MIDI Studio
    await fs.rename(library.projectDir(made.id), path.join(projects, "MIDI Studio", "Yeni klasör"));
    await library.init(library.getRoot(), { trash: p => fs.rm(p, { recursive: true, force: true }) });
    assert.equal(library.projectDir(made.id), path.join(studioDir, "Yeni klasör"));
    await assert.rejects(fs.access(path.join(projects, "MIDI Studio")));
    await library.remove(made.id);
});

test("a composition opens one MIDI track per channel, up to 16, drums flagged by role", async () => {
    const keys = ["p5", "melody", "p6", "drums", "p7"];
    const parts = Object.fromEntries(keys.map(k => [k, { instrument: "piano", role: k === "p6" ? "drums" : "chords", name: `Kanal ${k}` }]));
    const made = await library.createComposition({
        name: "Kanal denemesi", arrangement: { parts, sections: [{ parts: { p5: true, p6: true } }] }, trackNames: { p5: "Pad", p6: "Perküsyon" }
    });
    const data = await library.readMidi(made.id);
    assert.equal(data.tracks.length, 5);
    assert.deepEqual(data.tracks.map(t => !!t.drum), [false, false, true, true, false]);   // melody (role=melody), p5…
    assert.equal(data.tracks[0].name, "Pad");
    const arr = (await library.get(made.id)).arrangement;
    assert.deepEqual(Object.keys(arr.parts), keys);
    assert.deepEqual(Object.keys(arr.sections[0].parts), keys);
    assert.equal(arr.parts.p6.role, "drums");
    assert.equal(arr.parts.melody.role, undefined);
    assert.ok(arr.parts.p5.track && arr.parts.p6.track);
    await library.remove(made.id);
    // 16'dan fazla ek kanal kesilir
    const many = await library.createComposition({
        name: "Çok kanal", arrangement: { parts: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i + 5}`, { role: "melody" }])), sections: [{}] }
    });
    assert.equal((await library.readMidi(many.id)).tracks.length, 16);
    await library.remove(many.id);
});
