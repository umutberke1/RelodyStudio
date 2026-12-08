// Canlı mikserle aynı sonucu veren çevrimdışı miks hesapları (Web Audio StereoPannerNode formülleri).

/** Stereo girdiyi kazanç ve pan ile `out`'a ekler. Mono girdi iki kanala da gider (Web Audio gibi). */
export function mixInto(out, input, gain, pan) {
    const inL = input[0], inR = input[1] || input[0];
    const [outL, outR] = out;
    const n = Math.min(outL.length, inL.length);
    if (gain === 0) return;
    if (pan === 0) {
        for (let i = 0; i < n; i++) { outL[i] += inL[i] * gain; outR[i] += inR[i] * gain; }
        return;
    }
    const x = pan <= 0 ? pan + 1 : pan;
    const gL = Math.cos((x * Math.PI) / 2), gR = Math.sin((x * Math.PI) / 2);
    if (pan <= 0) {
        for (let i = 0; i < n; i++) { outL[i] += (inL[i] + inR[i] * gL) * gain; outR[i] += inR[i] * gR * gain; }
    } else {
        for (let i = 0; i < n; i++) { outL[i] += inL[i] * gL * gain; outR[i] += (inR[i] + inL[i] * gR) * gain; }
    }
}

export function peak(channels) {
    let p = 0;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > p) p = a; }
    return p;
}

/** Tepe değeri hedef dBFS'ye getirir (yukarı ya da aşağı). Sessiz sinyale dokunmaz. */
export function normalize(channels, targetDb = -1) {
    const p = peak(channels);
    if (p <= 1e-9) return 1;
    const k = Math.pow(10, targetDb / 20) / p;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= k;
    return k;
}
