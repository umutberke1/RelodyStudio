const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { encode } = require("../electron/engine/encoders");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relody-export-"));
const tone = (n, amp) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 7));

for (const [format, bytesPerFrame] of [["wav16", 4], ["wav24", 6], ["wav32f", 8]]) {
    test(`${format} writes a valid header and data size`, async () => {
        const file = path.join(dir, `a-${format}.wav`);
        const res = await encode(file, [tone(1000, 0.5), tone(1000, 0.5)], 44100, format);
        const b = fs.readFileSync(file);
        assert.equal(b.toString("latin1", 0, 4), "RIFF");
        assert.equal(b.readUInt16LE(20), format === "wav32f" ? 3 : 1);
        assert.equal(b.readUInt32LE(40), 1000 * bytesPerFrame);
        assert.equal(b.length, 44 + 1000 * bytesPerFrame);
        assert.equal(res.clipped, false);
    });
}

test("24-bit WAV clips and reports over-range samples", async () => {
    const file = path.join(dir, "clip.wav");
    const res = await encode(file, [tone(500, 1.5)], 44100, "wav24");
    assert.equal(res.clipped, true);
    const b = fs.readFileSync(file);
    let max = 0;
    for (let o = 44; o < b.length; o += 3) max = Math.max(max, b.readIntLE(o, 3));
    assert.equal(max, 8388607);
});

test("32-bit float keeps over-range samples", async () => {
    const file = path.join(dir, "float.wav");
    const res = await encode(file, [tone(500, 1.5)], 44100, "wav32f");
    assert.equal(res.clipped, false);
    const b = fs.readFileSync(file);
    let max = 0;
    for (let o = 44; o < b.length; o += 4) max = Math.max(max, b.readFloatLE(o));
    assert.ok(max > 1.4);
});

test("mp3 and flac encoders produce their formats", async () => {
    const ch = [tone(44100, 0.5), tone(44100, 0.4)];
    await encode(path.join(dir, "a.mp3"), ch, 44100, "mp3");
    await encode(path.join(dir, "a.flac"), ch, 44100, "flac24");
    const mp3 = fs.readFileSync(path.join(dir, "a.mp3"));
    assert.ok(mp3.length > 30000 && mp3.length < 60000, `mp3 size ${mp3.length}`);
    assert.ok((mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0) || mp3.toString("latin1", 0, 3) === "ID3");
    assert.equal(fs.readFileSync(path.join(dir, "a.flac")).toString("latin1", 0, 4), "fLaC");
});
