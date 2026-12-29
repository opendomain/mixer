/** Encodes an AudioBuffer as a 16-bit PCM WAV file. */
export function encodeWav(buffer) {
  const { numberOfChannels, length, sampleRate } = buffer;
  const frameBytes = numberOfChannels * 2;
  const dataBytes = length * frameBytes;
  const bytes = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(bytes);
  const text = (offset, s) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));

  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); // size of the format block
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numberOfChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, 16, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let c = 0; c < numberOfChannels; c++) {
    const samples = buffer.getChannelData(c);
    for (let i = 0, offset = 44 + c * 2; i < length; i++, offset += frameBytes) {
      view.setInt16(offset, Math.round(Math.min(1, Math.max(-1, samples[i])) * 32767), true);
    }
  }
  return new Blob([bytes], { type: 'audio/wav' });
}
