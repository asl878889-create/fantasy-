"""Upbeat-but-quiet BGM for the long b2b video (synth only, no copyright issue).
104 BPM, Am-F-C-G. Four-on-floor soft kick, light clap on 2/4, 8th hats, syncopated bass, plucky arp.
Structure follows the video: sparse intro -> groove -> breakdown at the 3:20 question card -> groove returns -> outro fade.
"""
import numpy as np

SR = 44100


def synth_bgm(total, bpm=104):
    n = int(total * SR); beat = 60 / bpm; step = beat / 4
    out = np.zeros(n); rng = np.random.default_rng(11)

    def add(sig, at, g=1.0):
        i = int(at * SR)
        if i >= n or i < 0: return
        j = min(n, i + len(sig)); out[i:j] += sig[: j - i] * g

    tk = np.arange(int(0.28 * SR)) / SR
    kick = np.sin(2 * np.pi * (48 * tk + 95 * (1 - np.exp(-tk * 28)) / 28)) * np.exp(-tk * 10)
    th = np.arange(int(0.05 * SR)) / SR
    hat = np.diff(rng.standard_normal(len(th) + 1)) * np.exp(-th * 100)
    tc = np.arange(int(0.2 * SR)) / SR
    clap = rng.standard_normal(len(tc)) * np.exp(-tc * 28) * (1 + 0.8 * np.sin(2 * np.pi * 90 * tc) ** 2)
    roots = [110.0, 87.31, 130.81, 98.0]          # A2 F2 C3 G2
    chords = [[220.0, 261.63, 329.63], [174.61, 220.0, 261.63], [261.63, 329.63, 392.0], [196.0, 246.94, 293.66]]

    def pluck(f, dur=0.22):
        t = np.arange(int(dur * SR)) / SR
        return (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * 2 * f * t)) * np.exp(-t * 14)

    def bass(f, dur):
        t = np.arange(int(dur * SR)) / SR
        return np.tanh(2.2 * np.sin(2 * np.pi * f * t)) * np.minimum(1, t * 80) * np.exp(-t * 5)

    def sec(t):  # section level 0..1 (drum / bass / arp activity)
        if t < 8: return "intro"
        if 200 <= t < 207: return "break"
        if t >= 404: return "outro"
        return "groove"

    nsteps = int(total / step)
    arp_pat = [0, 1, 2, 1, 2, 1, 0, 2]
    for k in range(nsteps):
        at = k * step; bar = int(at / (beat * 4)); b16 = k % 16; ci = bar % 4
        s = sec(at)
        if s == "break":
            if b16 == 0: add(pluck(chords[ci][0] * 2, 0.9), at, 0.18)
            continue
        if b16 % 4 == 0 and (s != "intro" or bar >= 2): add(kick, at, 0.75)
        if b16 in (4, 12) and s in ("groove", "outro"): add(clap, at, 0.28)
        if b16 % 2 == 0: add(hat, at + (step if b16 % 4 == 2 else 0) * 0, 0.12 if b16 % 4 else 0.08)
        if s in ("groove", "outro") and b16 % 4 == 2: add(hat, at, 0.16)
        if s != "intro" or bar >= 4:
            if b16 in (0, 3, 6, 10, 14): add(bass(roots[ci], 0.3), at, 0.55)
        if s in ("groove", "outro") or bar >= 6:
            if b16 % 2 == 0:
                f = chords[ci][arp_pat[(b16 // 2) % 8] % 3] * (2 if (b16 // 2) % 8 in (2, 5) else 1)
                add(pluck(f), at, 0.2)
    # risers into the question card (196-200) and a hit when the groove returns (207)
    tr = np.arange(int(4 * SR)) / SR
    riser = np.convolve(rng.standard_normal(len(tr)), np.ones(6) / 6, mode="same") * (tr / 4) ** 2
    add(riser, 196, 0.35)
    th2 = np.arange(int(1.0 * SR)) / SR
    boom = np.sin(2 * np.pi * (40 * th2 + 100 * (1 - np.exp(-th2 * 12)) / 12)) * np.exp(-th2 * 4)
    add(boom, 207, 0.9)
    add(boom, 0.05, 0.6)
    out = out / (np.abs(out).max() + 1e-9) * 0.6
    f = int(3.5 * SR); out[-f:] *= np.linspace(1, 0, f)
    return out


def write_wav(path, sig):
    import wave
    data = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(np.repeat(data[:, None], 2, axis=1).tobytes())


if __name__ == "__main__":
    import sys
    write_wav(sys.argv[1], synth_bgm(float(sys.argv[2]) if len(sys.argv) > 2 else 410.0))
