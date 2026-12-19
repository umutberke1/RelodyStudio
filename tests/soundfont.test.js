const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const soundfonts = require("../electron/soundfonts");

const load = file => import(pathToFileURL(path.join(__dirname, "..", "src", "js", file)).href);

test("realistic sound: every sampled instrument has a pinned file; drums and synths stay synthesized", async () => {
    const { INSTRUMENTS, sampleProgram } = await load("midiPreview.js");
    const manifest = require("../electron/soundfonts.json");
    for (const key of [...Object.keys(INSTRUMENTS), "auto"]) {
        const program = sampleProgram(key, "other", false);
        if (program !== null) assert.ok(manifest.programs[program], key);
    }
    assert.strictEqual(sampleProgram("drums", "drums", true), null);
    assert.strictEqual(sampleProgram("supersaw", "a", false), null);
    assert.strictEqual(sampleProgram("piano", "a", false), 0);
});

test("realistic sound: soundfont text maps note names to MIDI pitches", async () => {
    const { parseSoundfont } = await load("soundfont.js");
    const notes = parseSoundfont('x = {\n"A0": "data:audio/mp3;base64,QQ==",\n"Db4": "data:audio/mp3;base64,Qg==",\n}');
    assert.deepStrictEqual([...notes], [[21, "QQ=="], [61, "Qg=="]]);
});

test("realistic sound: a file that does not match its checksum is rejected and not stored", async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "relody-sf-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    t.mock.method(globalThis, "fetch", async () => new Response("tampered"));
    await assert.rejects(soundfonts.get(root, 0), /checksum/);
    assert.deepStrictEqual(fs.readdirSync(root), []);
});
