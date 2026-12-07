export const audioEditSampleRate = 48000;
export const audioEditMaxDuration = 600;
export const audioEditMaxSourceBytes = 64 * 1024 * 1024;
export const audioEditMaxOutputBytes = 128 * 1024 * 1024;

export interface AudioEdits {
  start: number;
  end: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  mono: boolean;
}

export function initialAudioEdits(duration: number): AudioEdits {
  return { start: 0, end: duration, gainDb: 0, fadeIn: 0, fadeOut: 0, normalize: false, mono: false };
}

export function changeAudioEdits(current: AudioEdits, patch: Partial<AudioEdits>, duration: number): AudioEdits {
  if (!Number.isFinite(duration) || duration <= 0 || Object.values(patch).some(value => typeof value === 'number' && !Number.isFinite(value))) return current;
  const next = { ...current, ...patch }, minimum = Math.min(.001, duration);
  next.start = Math.max(0, Math.min(duration - minimum, next.start));
  next.end = Math.max(minimum, Math.min(duration, next.end));
  if (next.end - next.start < minimum) {
    if (patch.start !== undefined && patch.end === undefined) next.start = next.end - minimum;
    else next.end = next.start + minimum;
  }
  next.gainDb = Math.max(-48, Math.min(24, next.gainDb));
  const length = next.end - next.start;
  next.fadeIn = Math.max(0, Math.min(length, next.fadeIn));
  next.fadeOut = Math.max(0, Math.min(length, next.fadeOut));
  return next;
}

export function checkAudioSamples(channels: readonly Float32Array[], sampleRate: number) {
  if (sampleRate !== audioEditSampleRate || channels.length < 1 || channels.length > 2) throw new Error('仅支持48kHz的单声道或立体声编辑。');
  const length = channels[0].length;
  if (!length || length > sampleRate * audioEditMaxDuration || channels.some(channel => channel.length !== length)) throw new Error('音频为空或超过10分钟。');
  for (const channel of channels) for (const value of channel) if (!Number.isFinite(value)) throw new Error('音频含有无效采样，无法编辑。');
}

export function renderAudioCopy(channels: readonly Float32Array[], sampleRate: number, edits: AudioEdits) {
  checkAudioSamples(channels, sampleRate);
  const duration = channels[0].length / sampleRate;
  if ([edits.start, edits.end, edits.gainDb, edits.fadeIn, edits.fadeOut].some(value => !Number.isFinite(value)) || edits.start < 0 || edits.end > duration || edits.end <= edits.start || edits.gainDb < -48 || edits.gainDb > 24 || edits.fadeIn < 0 || edits.fadeOut < 0 || edits.fadeIn > edits.end - edits.start || edits.fadeOut > edits.end - edits.start || typeof edits.normalize !== 'boolean' || typeof edits.mono !== 'boolean') throw new Error('音频剪辑参数无效。');
  const start = Math.round(edits.start * sampleRate), end = Math.min(channels[0].length, Math.round(edits.end * sampleRate));
  const frames = end - start, channelCount = edits.mono ? 1 : channels.length;
  if (frames < 1) throw new Error('请至少保留一个音频采样。');
  const byteLength = 44 + frames * channelCount * 2;
  if (byteLength > audioEditMaxOutputBytes) throw new Error('音频副本超过128MiB，请缩短选区。');
  const bytes = new ArrayBuffer(byteLength);
  const view = new DataView(bytes);
  const text = (offset: number, value: string) => { for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index)); };
  text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, bytes.byteLength - 44, true);
  const sample = (frame: number, channel: number) => edits.mono && channels.length === 2 ? (channels[0][frame] + channels[1][frame]) / 2 : channels[channel][frame];
  let sourcePeak = 0;
  for (let frame = start; frame < end; frame++) for (let channel = 0; channel < channelCount; channel++) sourcePeak = Math.max(sourcePeak, Math.abs(sample(frame, channel)));
  const gain = 10 ** (edits.gainDb / 20) * (edits.normalize && sourcePeak > 0 ? 10 ** (-1 / 20) / sourcePeak : 1);
  let peak = 0, clipped = 0, offset = 44;
  const fadeInFrames = Math.round(edits.fadeIn * sampleRate), fadeOutFrames = Math.round(edits.fadeOut * sampleRate);
  for (let frame = 0; frame < frames; frame++) {
    const fade = (fadeInFrames ? Math.min(1, frame / fadeInFrames) : 1) * (fadeOutFrames ? Math.min(1, (frames - frame - 1) / fadeOutFrames) : 1);
    for (let channel = 0; channel < channelCount; channel++) {
      const value = sample(start + frame, channel) * gain * fade;
      peak = Math.max(peak, Math.abs(value));
      if (Math.abs(value) > 1) clipped++;
      view.setInt16(offset, Math.round(Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767)), true); offset += 2;
    }
  }
  return { bytes, frames, channels: channelCount, sampleRate, duration: frames / sampleRate, peak, clipped };
}
