#!/usr/bin/env python3
"""Synthesizes the two original demo songs (needs ffmpeg on PATH)."""
import array, math, pathlib, random, subprocess, wave

RATE = 44100
ROOT = pathlib.Path(__file__).resolve().parent.parent / "audio"

def hz(n): return 440 * 2 ** ((n - 69) / 12)

def note(buf, start, dur, midi, amp, harmonics, decay, attack=0.01):
    a, n = int(start * RATE), int(dur * RATE)
    for i in range(n):
        if a + i >= len(buf): break
        t = i / RATE
        env = min(1, t / attack) * math.exp(-decay * t) * min(1, (dur - t) / 0.03)
        buf[a + i] += amp * env * sum(g * math.sin(2 * math.pi * hz(midi) * h * t) for h, g in harmonics)

def drum(buf, start, kind):
    a = int(start * RATE)
    length = {"kick": .25, "snare": .18, "hat": .05}[kind]
    prev = 0
    for i in range(int(length * RATE)):
        if a + i >= len(buf): break
        t = i / RATE
        noise = random.uniform(-1, 1)
        if kind == "kick":
            v = .9 * math.sin(2 * math.pi * (45 * t + 3 * (1 - math.exp(-30 * t)))) * math.exp(-14 * t)
        elif kind == "snare":
            v = (.45 * noise + .25 * math.sin(2 * math.pi * 185 * t)) * math.exp(-22 * t)
        else:
            v = .25 * (noise - prev) * math.exp(-80 * t)
        prev = noise
        buf[a + i] += v

def save(path, buf):
    path.parent.mkdir(parents=True, exist_ok=True)
    wav = path.with_suffix(".wav")
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(array.array("h", (int(max(-1, min(1, v)) * 32000) for v in buf)).tobytes())
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-b:a", "96k", str(path)], check=True)
    wav.unlink()

def song(folder, bpm, chords, lead_steps):
    random.seed(folder)
    beat, bars = 60 / bpm, 8
    size = int((bars * 4 * beat + 1) * RATE)
    drums, bass, keys, lead = ([0.0] * size for _ in range(4))
    for bar in range(bars):
        chord = chords[bar % len(chords)]
        t0 = bar * 4 * beat
        for b in range(4):
            drum(drums, t0 + b * beat, "kick" if b % 2 == 0 else "snare")
            for h in (0, .5): drum(drums, t0 + (b + h) * beat, "hat")
        for e in range(8):
            note(bass, t0 + e * beat / 2, beat / 2, chord[0] - 24 + (12 if e % 4 == 3 else 0), .35, [(1, 1), (2, .4), (3, .15)], 4)
        for m in chord:
            note(keys, t0, 4 * beat, m, .11, [(1, 1), (2, .25), (4, .1)], .35, .08)
        for i, step in enumerate(lead_steps):
            if step is not None:
                note(lead, t0 + i * beat / 2, beat * .6, chord[step % 3] + 12 * (1 + step // 3), .22, [(1, 1), (3, .3), (5, .12)], 3)
    for name, buf in (("drums", drums), ("bass", bass), ("keys", keys), ("lead", lead)):
        save(ROOT / folder / f"{name}.mp3", buf)

song("night-drive", 104, [(57, 60, 64), (53, 57, 60), (60, 64, 67), (55, 59, 62)], [0, None, 1, 2, None, 3, 2, None])
song("sunday-morning", 86, [(60, 64, 67), (57, 60, 64), (62, 65, 69), (55, 59, 62)], [2, None, None, 1, 0, None, 1, None])
