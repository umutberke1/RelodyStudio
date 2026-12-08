const { test, before } = require("node:test");
const assert = require("node:assert");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const library = require("../electron/library");

let tmp, trashed = [];

before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "relody-lib-"));
    await library.init(path.join(tmp, "library"), { trash: async p => { trashed.push(p); await fs.rm(p, { recursive: true }); } });
    await fs.writeFile(path.join(tmp, "Şarkı 1.mp3"), Buffer.from([1, 2, 3]));
    await fs.writeFile(path.join(tmp, "notes.txt"), "x");
    await fs.writeFile(path.join(tmp, "empty.wav"), "");
});

test("imports supported files and rejects others", async () => {
    const res = await library.importFiles([
        path.join(tmp, "Şarkı 1.mp3"), path.join(tmp, "notes.txt"), path.join(tmp, "empty.wav"), path.join(tmp, "missing.flac")
    ]);
    assert.equal(res.added.length, 1);
    assert.equal(res.added[0].name, "Şarkı 1");
    assert.equal(res.added[0].source.size, 3);
    assert.deepEqual(res.rejected.map(r => r.reason), ["unsupported", "empty", "unreadable"]);
    const copied = await fs.readFile(path.join(library.projectDir(res.added[0].id), "source.mp3"));
    assert.deepEqual([...copied], [1, 2, 3]);
});

test("rename and concurrent meta updates do not clobber each other", async () => {
    const [p] = await library.list();
    await Promise.all([library.rename(p.id, "  Yeni ad  "), library.updateMeta(p.id, { durationSec: 12.5, sampleRate: 44100, channels: 2 })]);
    const got = await library.get(p.id);
    assert.equal(got.name, "Yeni ad");
    assert.equal(got.durationSec, 12.5);
    assert.equal(got.channels, 2);
});

test("rejects bad ids, empty names and out-of-range meta", async () => {
    const [p] = await library.list();
    await assert.rejects(library.get("../../etc"));
    await assert.rejects(library.rename(p.id, "   "));
    const got = await library.updateMeta(p.id, { durationSec: -1, sampleRate: "x" });
    assert.equal(got.durationSec, 12.5);
});

test("remove sends the folder to trash", async () => {
    const [p] = await library.list();
    await library.remove(p.id);
    assert.equal(trashed.length, 1);
    assert.equal((await library.list()).length, 0);
});
