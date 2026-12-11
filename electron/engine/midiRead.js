// Standard MIDI File okuyucu (format 0/1/2). Her (iz, kanal) çifti ayrı bir iz olur;
// nota zamanları tempo haritasına göre saniyeye çevrilir.
const bad = () => Object.assign(new Error("Not a readable MIDI file"), { code: "BAD_MIDI" });

/** Dosya → { bpm (ilk tempo ya da null), tracks: [{ name, program, drum, notes: [[pitch, start, end, vel]] }] } */
function parseMidi(buf) {
    if (buf.length < 14 || buf.toString("ascii", 0, 4) !== "MThd") throw bad();
    const division = buf.readUInt16BE(12);
    const tempos = [];        // { tick, us (çeyrek nota başına mikrosaniye) }
    const parts = [];
    let pos = 8 + buf.readUInt32BE(4);

    while (pos + 8 <= buf.length) {
        const type = buf.toString("ascii", pos, pos + 4);
        let p = pos + 8;
        const end = Math.min(buf.length, p + buf.readUInt32BE(pos + 4));
        pos = end;
        if (type !== "MTrk") continue;

        const byte = () => { if (p >= end) throw bad(); return buf[p++]; };
        const vlq = () => { let v = 0, b; do { b = byte(); v = v * 128 + (b & 0x7f); } while (b & 0x80); return v; };
        const channels = new Map();   // kanal → { program, notes, open: perde → [{ tick, vel }] }
        const channel = ch => {
            if (!channels.has(ch)) channels.set(ch, { program: null, notes: [], open: new Map() });
            return channels.get(ch);
        };
        let tick = 0, status = 0, name = "";

        while (p < end) {
            tick += vlq();
            if (p < end && buf[p] & 0x80) status = byte();
            if (status === 0xff) {
                const meta = byte(), len = vlq();
                const data = buf.subarray(p, p + len);
                p += len;
                if (meta === 0x03 && !name) name = data.toString("utf8").replace(/\0/g, "").trim().slice(0, 60);
                else if (meta === 0x51 && data.length === 3) tempos.push({ tick, us: data.readUIntBE(0, 3) || 500000 });
                else if (meta === 0x2f) break;
                status = 0;
            } else if (status === 0xf0 || status === 0xf7) {
                const len = vlq();
                p += len;
                status = 0;
            } else {
                const kind = status & 0xf0;
                if (kind < 0x80 || kind > 0xe0) throw bad();
                const a = byte();
                const b = kind === 0xc0 || kind === 0xd0 ? 0 : byte();
                const c = channel(status & 0x0f);
                if (kind === 0xc0) c.program ??= a;
                else if (kind === 0x90 && b > 0) {
                    if (!c.open.has(a)) c.open.set(a, []);
                    c.open.get(a).push({ tick, vel: b });
                } else if (kind === 0x80 || kind === 0x90) {
                    const on = c.open.get(a)?.shift();
                    if (on && tick > on.tick) c.notes.push([a, on.tick, tick, on.vel]);
                }
            }
        }
        for (const [ch, c] of [...channels].sort((x, y) => x[0] - y[0])) {
            // Kapanmamış notalar izin sonunda biter.
            for (const [pitch, list] of c.open) for (const on of list) if (tick > on.tick) c.notes.push([pitch, on.tick, tick, on.vel]);
            if (c.notes.length) parts.push({ name, program: c.program ?? 0, drum: ch === 9, notes: c.notes });
        }
    }

    tempos.sort((x, y) => x.tick - y.tick);
    let seconds;
    if (division & 0x8000) {
        // SMPTE: saniyedeki kare × kare başına tik; tempo olayları zamanı etkilemez.
        const perSecond = (256 - (division >> 8)) * (division & 0xff);
        if (!perSecond) throw bad();
        seconds = tick => tick / perSecond;
    } else {
        if (!division) throw bad();
        const map = [{ tick: 0, sec: 0, us: 500000 }];
        for (const t of tempos) {
            const last = map[map.length - 1];
            map.push({ tick: t.tick, us: t.us, sec: last.sec + (t.tick - last.tick) * last.us / division / 1e6 });
        }
        seconds = tick => {
            let lo = 0, hi = map.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (map[mid].tick <= tick) lo = mid; else hi = mid - 1;
            }
            return map[lo].sec + (tick - map[lo].tick) * map[lo].us / division / 1e6;
        };
    }
    for (const part of parts) part.notes = part.notes.map(([pitch, a, b, vel]) => [pitch, seconds(a), seconds(b), vel]).sort((x, y) => x[1] - y[1] || x[0] - y[0]);
    return { bpm: tempos.length ? Math.round(6e9 / tempos[0].us) / 100 : null, tracks: parts };
}

module.exports = { parseMidi };
