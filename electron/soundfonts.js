// "Gerçekçi ses" kayıtları: FluidR3 GM'in MP3 sürümü (gleitz/midi-js-soundfonts, CC BY 3.0).
// Enstrüman başına tek dosya, ilk kullanımda indirilir; sabit commit'teki boyut ve git blob SHA-1 ile doğrulanır.
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const manifest = require("./soundfonts.json");

const fileUrl = name => `https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/${manifest.revision}/FluidR3_GM/${name}-mp3.js`;
const gitSha1 = data => crypto.createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const pending = new Map();   // program → süren istek (aynı dosya iki kez indirilmesin)

async function load(root, program) {
    if (!Object.hasOwn(manifest.programs, program)) throw new Error(`Unknown soundfont program ${program}`);
    const [name, bytes, sha1] = manifest.programs[program];
    const valid = data => data.length === bytes && gitSha1(data) === sha1;
    const dest = path.join(root, manifest.revision.slice(0, 12), `${name}-mp3.js`);
    const stored = await fsp.readFile(dest).catch(() => null);
    if (stored && valid(stored)) return stored.toString("utf8");
    const res = await fetch(fileUrl(name), { signal: AbortSignal.timeout(60000) });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (!valid(data)) throw new Error("Soundfont checksum mismatch");
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.part`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, dest);
    return data.toString("utf8");
}

/** Enstrümanın MIDI.js dosyasının metni (nota adı → base64 MP3). */
function get(root, program) {
    if (!pending.has(program)) pending.set(program, load(root, program).finally(() => pending.delete(program)));
    return pending.get(program);
}

module.exports = { get, fileUrl };
