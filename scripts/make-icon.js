// Uygulama simgesini (resources/icon.png, 512×512) üretir: koyu kare üzerinde dört dalga çubuğu.
// Bağımlılık yok; PNG elle kodlanır. Kullanım: node scripts/make-icon.js
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const S = 512;
const px = new Uint8ClampedArray(S * S * 4);
const BG = [22, 24, 28], ACCENT = [64, 214, 220];

// Yuvarlatılmış dikdörtgen için kenar yumuşatmalı kaplama (4×4 alt örnekleme).
function roundRect(x0, y0, w, h, r, color) {
    for (let y = Math.floor(y0); y < Math.ceil(y0 + h); y++) {
        for (let x = Math.floor(x0); x < Math.ceil(x0 + w); x++) {
            let cover = 0;
            for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
                const fx = x + (sx + 0.5) / 4, fy = y + (sy + 0.5) / 4;
                const dx = Math.max(x0 + r - fx, 0, fx - (x0 + w - r));
                const dy = Math.max(y0 + r - fy, 0, fy - (y0 + h - r));
                if (fx >= x0 && fx <= x0 + w && fy >= y0 && fy <= y0 + h && dx * dx + dy * dy <= r * r) cover++;
            }
            if (!cover) continue;
            const a = cover / 16, i = (y * S + x) * 4;
            const da = px[i + 3] / 255, oa = a + da * (1 - a);
            for (let c = 0; c < 3; c++) px[i + c] = (color[c] * a + px[i + c] * da * (1 - a)) / oa;
            px[i + 3] = oa * 255;
        }
    }
}

roundRect(16, 16, S - 32, S - 32, 96, BG);
// Başlık çubuğundaki işaretin oranları (16'lık ızgara → 512).
const u = (S - 160) / 16, ox = 80, oy = 80;
for (const [x, y, h] of [[1, 6, 4], [4.5, 3, 10], [8, 1, 14], [11.5, 4.5, 7]]) {
    roundRect(ox + x * u, oy + y * u, 2.4 * u, h * u, 1.2 * u, ACCENT);
}

function crc32(buf) {
    let c, crc = 0xffffffff;
    for (const b of buf) {
        c = (crc ^ b) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) Buffer.from(px.buffer, y * S * 4, S * 4).copy(raw, y * (S * 4 + 1) + 1);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))
]);
fs.writeFileSync(path.join(__dirname, "..", "resources", "icon.png"), png);
console.log("resources/icon.png", png.length, "bytes");
