// Uygulama simgesini tasarım kaynağından üretir: resources/icon-source.png (kare, tam dolu)
// → köşeleri yuvarlatılmış resources/icon.png (Windows simgesi, kurulum) ve src/assets/app-icon.png (arayüz, açılış ekranı).
// Bağımlılık yok; PNG elle çözülür ve kodlanır. Kullanım: node scripts/make-icon.js
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = path.join(__dirname, "..");
const RADIUS = 0.225;   // kenara oranla; Windows 11 uygulama simgelerine yakın

function decode(file) {
    const b = fs.readFileSync(file);
    let o = 8, w = 0, h = 0, depth = 0, type = 0;
    const idat = [];
    while (o < b.length) {
        const len = b.readUInt32BE(o), kind = b.toString("ascii", o + 4, o + 8), d = b.subarray(o + 8, o + 8 + len);
        if (kind === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; }
        if (kind === "IDAT") idat.push(d);
        o += 12 + len;
    }
    if (depth !== 8 || (type !== 6 && type !== 2)) throw new Error("Expected 8-bit RGB or RGBA PNG");
    const bpp = type === 6 ? 4 : 3, stride = w * bpp;
    const raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(w * h * bpp);
    for (let y = 0; y < h; y++) {
        const filter = raw[y * (stride + 1)];
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? out[y * stride + x - bpp] : 0, up = y ? out[(y - 1) * stride + x] : 0;
            const c = y && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
            let v = raw[y * (stride + 1) + 1 + x];
            if (filter === 1) v += a;
            else if (filter === 2) v += up;
            else if (filter === 3) v += (a + up) >> 1;
            else if (filter === 4) {
                const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
                v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
            }
            out[y * stride + x] = v & 255;
        }
    }
    const rgba = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
        for (let k = 0; k < 3; k++) rgba[i * 4 + k] = out[i * bpp + k];
        rgba[i * 4 + 3] = bpp === 4 ? out[i * 4 + 3] : 255;
    }
    return { w, h, px: rgba };
}

function crc32(buf) {
    let crc = 0xffffffff;
    for (const byte of buf) {
        let c = (crc ^ byte) & 0xff;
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
function encode({ w, h, px }) {
    const raw = Buffer.alloc(h * (w * 4 + 1));
    for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))
    ]);
}

/** Yuvarlak köşe maskesi, 4×4 alt örneklemeyle kenar yumuşatmalı. */
function roundCorners(img) {
    const { w, h, px } = img, r = Math.min(w, h) * RADIUS;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let cover = 0;
            for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
                const fx = x + (sx + 0.5) / 4, fy = y + (sy + 0.5) / 4;
                const dx = Math.max(r - fx, 0, fx - (w - r)), dy = Math.max(r - fy, 0, fy - (h - r));
                if (dx * dx + dy * dy <= r * r) cover++;
            }
            px[(y * w + x) * 4 + 3] = Math.round(px[(y * w + x) * 4 + 3] * cover / 16);
        }
    }
    return img;
}

const img = roundCorners(decode(path.join(root, "resources", "icon-source.png")));
if (img.w < 256 || img.h < 256) throw new Error("Icon source must be at least 256×256");
const png = encode(img);
fs.mkdirSync(path.join(root, "src", "assets"), { recursive: true });
for (const out of [path.join(root, "resources", "icon.png"), path.join(root, "src", "assets", "app-icon.png")]) {
    fs.writeFileSync(out, png);
    console.log(path.relative(root, out), `${img.w}×${img.h}`, png.length, "bytes");
}
