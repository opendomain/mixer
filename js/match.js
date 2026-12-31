// Matching a song to another one: the sums for tempo, key and bars, and estimates of tempo and key from the audio.

export const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const KEYS = ['', 'm'].flatMap(mode => NOTES.map(note => note + mode)); // 'C' … 'B', 'Cm' … 'Bm'
export const METERS = ['4/4', '3/4', '6/8', '12/8'];
export const SPEEDS = [0.5, 1.5]; // the range of the speed slider

/** Felt beats in a bar. 6/8 and 12/8 are counted in dotted quarters. */
const BEATS = { '4/4': 4, '3/4': 3, '6/8': 2, '12/8': 4 };
const compound = meter => meter === '6/8' || meter === '12/8';

const tonic = key => NOTES.indexOf(key.replace(/m$/, ''));
const minor = key => key.endsWith('m');
/** The major key with the same notes. */
const signature = key => (tonic(key) + (minor(key) ? 3 : 0)) % 12;

/** Semitones, -6 to 5, that give a song the notes of the target key. Major and minor stay what they are. */
export const shiftFor = (from, to) => (signature(to) - signature(from) + 18) % 12 - 6;

export function relation(from, to) {
  if (from === to) return 'the same key';
  const steps = (signature(to) - signature(from) + 12) % 12;
  if (steps === 0) return 'relative major and minor, with the same notes';
  if (steps === 5 || steps === 7) return 'neighbouring keys, with one note that differs';
  return 'keys that clash';
}

/**
 * The speed that gives a song the target tempo, counting one of them in half or double time when that needs less change.
 * With 6/8 or 12/8, one of the tempos may count eighth notes, so three times is also tried.
 */
export function speedFor(bpm, target, meters = []) {
  const counts = meters.some(compound) ? [1, 2, 1 / 2, 3, 1 / 3] : [1, 2, 1 / 2];
  const far = speed => Math.abs(Math.log(speed));
  const count = counts.reduce((best, n) => (far(target * n / bpm) < far(target * best / bpm) - 1e-9 ? n : best));
  return { speed: target * count / bpm, count };
}

const percent = speed => `${speed >= 1 ? '+' : ''}${((speed - 1) * 100).toFixed(1)}%`;

/** What it takes to match: { speed, pitch, lines: [{ good, text }] }. What is not filled in stays as it is. */
export function plan(song, target) {
  let speed = 1;
  let pitch = 0;
  const lines = [];

  if (song.bpm && target.bpm) {
    const wanted = speedFor(song.bpm, target.bpm, [song.meter, target.meter]);
    speed = Math.min(SPEEDS[1], Math.max(SPEEDS[0], wanted.speed));
    const counted = wanted.count === 1 ? '' : `, counting ${target.bpm} BPM as ${+(target.bpm * wanted.count).toFixed(2)}`;
    const inRange = speed === wanted.speed;
    lines.push({
      good: inRange && Math.abs(speed - 1) <= 0.08,
      text: `Tempo: ${percent(speed)}${counted}.`
        + (!inRange ? ' The tempos are too far apart to match.' : Math.abs(speed - 1) > 0.08 ? ' A large change, which you may hear.' : ''),
    });
  } else lines.push({ good: false, text: 'Tempo: fill in both BPM to match it.' });

  if (song.key && target.key) {
    pitch = shiftFor(song.key, target.key);
    const sign = pitch > 0 ? '+' : '';
    lines.push({
      good: Math.abs(pitch) <= 3,
      text: `Key: ${pitch ? `${sign}${pitch} semitones` : 'no change'}. Before it, these are ${relation(song.key, target.key)}.`
        + (Math.abs(pitch) > 3 ? ' A large shift: voices will sound different.' : ''),
    });
  } else lines.push({ good: false, text: 'Key: choose both keys to match it.' });

  if (song.meter && target.meter) {
    const same = song.meter === target.meter || (compound(song.meter) && compound(target.meter));
    lines.push({
      good: same,
      text: same ? `Meter: ${song.meter} and ${target.meter} swing together.`
        : `Meter: ${song.meter} and ${target.meter} do not fit, and speed cannot change that.`,
    });
  }
  return { speed, pitch, lines };
}

/** Parts of so many bars from the first downbeat, as sections of the full mix. */
export function phrases({ bpm, meter, downbeat = 0 }, bars, duration) {
  if (!bpm || !bars || !BEATS[meter]) return [];
  const length = bars * BEATS[meter] * 60 / bpm;
  const parts = [];
  for (let i = 0; i < 1000; i++) {
    const start = downbeat + i * length;
    if (duration - start < length / 2) break; // no stub at the end
    parts.push({ name: `Grid ${i * bars + 1}–${(i + 1) * bars}`, start, end: Math.min(duration, start + length) });
  }
  return parts;
}

// --- Estimates from the audio ---

const RATE = 11025;   // enough for beats and for the notes of chords
const SECONDS = 120;  // of the song that are looked at

/** All stems together, mono, at a low sample rate. */
export function mixDown(buffers) {
  const step = Math.max(1, Math.round(buffers[0].sampleRate / RATE));
  const rate = buffers[0].sampleRate / step;
  const length = Math.floor(Math.min(SECONDS * rate, Math.max(...buffers.map(b => b.length)) / step));
  const samples = new Float32Array(length);
  for (const buffer of buffers) {
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      const end = Math.min(length, Math.floor(data.length / step));
      for (let i = 0; i < end; i++) {
        let sum = 0;
        for (let j = 0; j < step; j++) sum += data[i * step + j];
        samples[i] += sum / step / buffer.numberOfChannels;
      }
    }
  }
  return { samples, rate };
}

/** In place, with a length that is a power of 2. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const angle = -2 * Math.PI / size;
    for (let k = 0; k < size / 2; k++) {
      const [cos, sin] = [Math.cos(angle * k), Math.sin(angle * k)];
      for (let a = k; a < n; a += size) {
        const b = a + size / 2;
        const [x, y] = [re[b] * cos - im[b] * sin, re[b] * sin + im[b] * cos];
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

function spectra(samples, size, hop, each) {
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const magnitudes = new Float64Array(size / 2);
  for (let start = 0; start + size <= samples.length; start += hop) {
    for (let i = 0; i < size; i++) { re[i] = samples[start + i] * window[i]; im[i] = 0; }
    fft(re, im);
    for (let i = 0; i < size / 2; i++) magnitudes[i] = Math.hypot(re[i], im[i]);
    each(magnitudes);
  }
}

/** Beats per minute and the time of the first beat, from where the sound gets louder. Either can be undefined. */
export function estimateBeat(samples, rate) {
  const [size, hop] = [512, 128];
  const onsets = [];
  let previous = new Float64Array(size / 2);
  spectra(samples, size, hop, magnitudes => {
    let rise = 0;
    for (let i = 0; i < magnitudes.length; i++) {
      const loud = Math.log1p(magnitudes[i]);
      rise += Math.max(0, loud - previous[i]);
      previous[i] = loud;
    }
    onsets.push(rise);
  });
  const perSecond = rate / hop;
  if (onsets.length < perSecond * 5) return {};
  const mean = onsets.reduce((a, b) => a + b, 0) / onsets.length;
  const signal = onsets.map(v => Math.max(0, v - mean));
  const alike = lag => {
    let sum = 0;
    for (let i = lag; i < signal.length; i++) sum += signal[i] * signal[i - lag];
    return sum / (signal.length - lag);
  };
  const [shortest, longest] = [Math.floor(perSecond * 60 / 200), Math.ceil(perSecond * 60 / 45)];
  let best = 0;
  let bestScore = 0;
  for (let lag = shortest; lag <= longest; lag++) {
    // Tempos near 100 are more likely than their halves and doubles.
    const score = (alike(lag) + 0.5 * alike(lag * 2)) * Math.exp(-0.5 * Math.log2(perSecond * 60 / lag / 100) ** 2);
    if (score > bestScore) [best, bestScore] = [lag, score];
  }
  if (!best) return {};
  // Over several beats, the length of one is more exact.
  let period = best;
  for (const beats of [4, 8, 16]) {
    const around = Math.round(period * beats);
    if (around * 2 > signal.length) break;
    let [peak, top] = [around, 0];
    for (let lag = around - 3; lag <= around + 3; lag++) {
      const value = alike(lag);
      if (value > top) [peak, top] = [lag, value];
    }
    const [left, right] = [alike(peak - 1), alike(peak + 1)];
    const bend = left - 2 * top + right;
    period = (peak + (bend ? 0.5 * (left - right) / bend : 0)) / beats;
  }
  let [phase, strongest] = [0, -1];
  for (let p = 0; p < Math.floor(period); p++) {
    let sum = 0;
    for (let i = p; Math.round(i) < signal.length; i += period) sum += signal[Math.round(i)] ?? 0;
    if (sum > strongest) [phase, strongest] = [p, sum];
  }
  // A frame reports a rise when it reaches the middle of its window.
  let downbeat = (phase * hop + size / 2) / rate;
  const beat = period / perSecond;
  if (downbeat > beat - 0.07) downbeat = Math.max(0, downbeat - beat);
  return { bpm: Math.round(perSecond * 60 / period * 10) / 10, downbeat: Math.round(downbeat * 100) / 100 };
}

// How much each note of a scale is heard in a key, from the tonic up (Krumhansl and Kessler).
const PROFILES = {
  '': [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  m: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

/** The key whose notes are heard most as they are in that key, or undefined for silence. */
export function estimateKey(samples, rate) {
  const size = 8192;
  const notes = new Array(12).fill(0);
  spectra(samples, size, size / 2, magnitudes => {
    for (let i = 1; i < magnitudes.length - 1; i++) {
      const hz = i * rate / size;
      if (hz < 65 || hz > 2000 || magnitudes[i] < magnitudes[i - 1] || magnitudes[i] < magnitudes[i + 1]) continue;
      const midi = Math.round(69 + 12 * Math.log2(hz / 440));
      notes[midi % 12] += Math.sqrt(magnitudes[i]);
    }
  });
  if (!notes.some(Boolean)) return undefined;
  const centred = list => {
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    return list.map(v => v - mean);
  };
  const heard = centred(notes);
  let [key, best] = [undefined, -Infinity];
  for (const [mode, profile] of Object.entries(PROFILES)) {
    const shape = centred(profile);
    NOTES.forEach((note, root) => {
      const score = shape.reduce((sum, v, i) => sum + v * heard[(root + i) % 12], 0) / Math.hypot(...shape);
      if (score > best) [key, best] = [note + mode, score];
    });
  }
  return key;
}
