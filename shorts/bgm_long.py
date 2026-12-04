"""Upbeat-but-quiet BGM for the long b2b video (synth only, no copyright issue).
84 BPM, Am-F-C-G. Four-on-floor soft kick, light clap on 2/4, 8th hats, syncopated bass, plucky arp.
Structure follows the video: sparse intro -> groove -> breakdown at the 3:20 question card -> groove returns -> outro fade.
"""
import numpy as np

SR = 44100


def synth_bgm(total, bpm=84):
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
        if b16 % 4 == 0 and (s != "intro" or bar >= 2): add(kick, at, 0.38)
        if b16 % 2 == 0: add(hat, at, 0.05 if b16 % 4 else 0.03)
        if s in ("groove", "outro") and b16 % 4 == 2: add(hat, at, 0.06)
        if s != "intro" or bar >= 4:
            if b16 in (0, 3, 6, 10, 14): add(bass(roots[ci], 0.3), at, 0.4)
        if s in ("groove", "outro") or bar >= 6:
            if b16 % 8 == 0:
                f = chords[ci][arp_pat[(b16 // 2) % 8] % 3] * (2 if (b16 // 2) % 8 in (2, 5) else 1)
                add(pluck(f), at, 0.1)
    # risers into the question card (196-200) and a hit when the groove returns (207)
    tr = np.arange(int(4 * SR)) / SR
    riser = np.convolve(rng.standard_normal(len(tr)), np.ones(6) / 6, mode="same") * (tr / 4) ** 2
    add(riser, 196, 0.15)
    th2 = np.arange(int(1.0 * SR)) / SR
    boom = np.sin(2 * np.pi * (40 * th2 + 100 * (1 - np.exp(-th2 * 12)) / 12)) * np.exp(-th2 * 4)
    add(boom, 207, 0.4)
    add(boom, 0.05, 0.3)
    out = out / (np.sqrt(np.mean(out ** 2)) + 1e-9) * 0.025   # quiet bed: ~ -32 dBFS average
    out = np.clip(out, -0.5, 0.5)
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


# ---------------------------------------------------------------- tropical-house style (sax-like lead)
def synth_tropical(total, bpm=100, seed=5):
    """Original chill tropical-house bed: soft four-on-floor kick with side-chain pump, off-beat plucky chord stabs,
    shaker, warm pad, sub bass and a vibrato 'sax-like' lead. Breaks at the 3:20 question card, fades at the end."""
    n = int(total * SR); beat = 60 / bpm; bar = beat * 4
    rng = np.random.default_rng(seed)
    pad_b = np.zeros(n); drums = np.zeros(n); stab_b = np.zeros(n); bass_b = np.zeros(n); lead_b = np.zeros(n)
    N = {"C": 261.63, "D": 293.66, "E": 329.63, "G": 392.0, "A": 440.0, "B": 493.88, "F": 349.23}
    prog = [("C", [261.63, 329.63, 392.0, 493.88], 65.41), ("G", [246.94, 293.66, 392.0, 493.88], 49.0),
            ("A", [220.0, 261.63, 329.63, 392.0], 55.0), ("F", [220.0, 261.63, 349.23, 440.0], 43.65)]
    penta = {"C": [329.63, 392.0, 440.0, 523.25, 587.33], "G": [392.0, 440.0, 493.88, 587.33, 659.26],
             "A": [329.63, 392.0, 440.0, 523.25, 659.26], "F": [349.23, 440.0, 523.25, 587.33, 698.46]}

    def put(buf, sig, at, g=1.0):
        i = int(at * SR)
        if i >= n or i < 0: return
        j = min(n, i + len(sig)); buf[i:j] += sig[: j - i] * g

    def saw(f, dur, harm=10, decay=0.0, rolloff=1.0, vib=0.0, vib_hz=5.2):
        t = np.arange(int(dur * SR)) / SR
        ph = 2 * np.pi * f * t + (vib * np.sin(2 * np.pi * vib_hz * t) * np.minimum(1, t / 0.25) if vib else 0)
        s = sum(np.sin(k * ph) / (k ** rolloff) for k in range(1, harm + 1))
        return s * np.exp(-t * decay)

    def sec(t):
        if 200.5 <= t < 205.5: return "break"
        if t < 9.6: return "intro"
        if t >= 404: return "outro"
        return "main"

    # drums
    tk = np.arange(int(0.3 * SR)) / SR
    kick = np.sin(2 * np.pi * (46 * tk + 70 * (1 - np.exp(-tk * 24)) / 24)) * np.exp(-tk * 9)
    th = np.arange(int(0.06 * SR)) / SR
    hat = np.diff(rng.standard_normal(len(th) + 1)) * np.exp(-th * 70)
    ts = np.arange(int(0.12 * SR)) / SR
    shaker = np.diff(rng.standard_normal(len(ts) + 1)) * np.exp(-ts * 45)
    tc = np.arange(int(0.16 * SR)) / SR
    snap = (rng.standard_normal(len(tc)) * 0.5 + np.sin(2 * np.pi * 330 * tc)) * np.exp(-tc * 30)
    kick_times = []
    nb = int(total / beat) + 1
    for b in range(nb):
        at = b * beat; s = sec(at)
        if s == "break": continue
        if s != "intro" or at >= 4.8:
            put(drums, kick, at, 0.7); kick_times.append(at)
        for q in range(4):
            put(shaker, shaker, at + q * beat / 4, 0.05 if q % 2 else 0.035) if False else put(drums, shaker, at + q * beat / 4, 0.05 if q % 2 else 0.03)
        put(drums, hat, at + beat / 2, 0.07)
        if b % 4 in (1, 3) and s in ("main", "outro"): put(drums, snap, at, 0.12)
    # harmony, bass, stabs, lead
    lead_rng = np.random.default_rng(seed + 1); prev = 2
    nbar = int(total / bar) + 1
    for k in range(nbar):
        t0 = k * bar; s = sec(t0)
        name, ch, root = prog[k % 4]
        pad = sum(saw(f * 0.5, bar + 0.5, harm=4, rolloff=1.6) for f in ch[:3]) * 0.12
        env = np.minimum(1, np.arange(len(pad)) / (0.5 * SR)) * np.minimum(1, np.maximum(0, (bar + 0.5 - np.arange(len(pad)) / SR) / 0.5))
        put(pad_b, pad * env, t0, 0.8 if s != "break" else 0.5)
        if s == "break": continue
        for q, off in enumerate([0, 1.5, 2.5, 3.5]):  # root + syncopated bass
            tt = np.arange(int(0.45 * SR)) / SR
            put(bass_b, np.tanh(2 * np.sin(2 * np.pi * root * tt)) * np.minimum(1, tt * 90) * np.exp(-tt * 4.5), t0 + off * beat, 0.5 if q else 0.7)
        if s != "intro" or k >= 3:
            for off in (0.5, 1.5, 2.5, 3.5) if k % 2 == 0 else (0.5, 1.75, 2.5, 3.5):  # off-beat plucky chord stabs
                for f in ch[:3]:
                    put(stab_b, saw(f, 0.3, harm=7, decay=11, rolloff=1.3), t0 + off * beat, 0.09)
        if s in ("main", "outro") and k % 2 == 0:  # sax-like lead, one 2-bar phrase
            sc = penta[name]; t = 0.0; idx = prev
            rhythm = [[1.5, 0.5, 2.0], [1.0, 1.0, 2.0], [2.0, 1.0, 1.0], [0.5, 1.5, 2.0]][int(lead_rng.integers(0, 4))]
            rhythm2 = [[2.0, 2.0], [1.0, 1.0, 2.0], [3.0, 1.0]][int(lead_rng.integers(0, 3))]
            for ln in rhythm + rhythm2:
                idx = int(np.clip(idx + lead_rng.choice([-2, -1, -1, 0, 1, 1, 2]), 0, 4))
                f = sc[idx]; d = ln * beat
                note = saw(f, d + 0.25, harm=9, rolloff=1.25, vib=0.012, vib_hz=5.4)
                tt = np.arange(len(note)) / SR
                breath = np.diff(rng.standard_normal(len(note) + 1)) * 0.05
                e = np.minimum(1, tt / 0.04) * np.minimum(1, np.maximum(0, (d + 0.25 - tt) / 0.2))
                put(lead_b, (note * 0.16 + breath) * e, t0 + t * beat, 1.0)
                t += ln
            prev = idx
    # side-chain pump on pad / stabs / bass / lead
    duck = np.ones(n)
    for kt in kick_times:
        i = int(kt * SR); m = min(n - i, int(0.3 * SR))
        duck[i:i + m] = np.minimum(duck[i:i + m], 1 - 0.55 * np.exp(-np.arange(m) / SR * 9))
    out = drums + (pad_b + stab_b + bass_b + lead_b) * duck
    gain = np.ones(n)
    def sm(a, b, g, r=1.2):
        i, j = int(a * SR), int(b * SR); gain[i:j] = np.minimum(gain[i:j], g)
        k = int(r * SR); gain[max(0, i - k):i] = np.minimum(gain[max(0, i - k):i], np.linspace(1, g, len(gain[max(0, i - k):i])))
        gain[j:j + k] = np.minimum(gain[j:j + k], np.linspace(g, 1, len(gain[j:j + k])))
    sm(201.0, 205.0, 0.15)
    out *= gain
    out = out / (np.sqrt(np.mean(out ** 2)) + 1e-9) * 0.032   # ~ -30 dBFS average
    out = np.clip(out, -0.5, 0.5)
    f = int(3.5 * SR); out[-f:] *= np.linspace(1, 0, f)
    f = int(1.5 * SR); out[:f] *= np.linspace(0, 1, f)
    return out
