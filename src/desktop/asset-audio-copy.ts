import path from 'node:path';
import { audioEditMaxDuration, audioEditMaxOutputBytes, audioEditSampleRate } from '../core/asset-audio-edit';
import { writeMediaCopy } from './media-copy-write';

export function audioCopyName(value: string) {
  const base = path.win32.basename(value).replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 90);
  return `${base || '音频'}-剪辑.wav`;
}

export function audioCopyBytes(raw: unknown) {
  if (!(raw instanceof Uint8Array) || raw.length < 46 || raw.length > audioEditMaxOutputBytes) throw new Error('WAV副本为空或超过128MiB。');
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const channels = bytes.readUInt16LE(22), rate = bytes.readUInt32LE(24), dataLength = bytes.length - 44;
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.toString('ascii', 8, 16) !== 'WAVEfmt ' || bytes.readUInt32LE(16) !== 16 || bytes.readUInt16LE(20) !== 1 || ![1, 2].includes(channels) || rate !== audioEditSampleRate || bytes.readUInt32LE(28) !== rate * channels * 2 || bytes.readUInt16LE(32) !== channels * 2 || bytes.readUInt16LE(34) !== 16 || bytes.toString('ascii', 36, 40) !== 'data' || bytes.readUInt32LE(40) !== dataLength || dataLength % (channels * 2) !== 0 || dataLength > rate * audioEditMaxDuration * channels * 2) throw new Error('音频副本不是完整的48kHz PCM WAV。');
  return Buffer.from(bytes);
}

export async function writeAudioCopy(file: string, bytes: Buffer) {
  await writeMediaCopy(file, bytes, '.wav', { invalid: '请指定新的.wav音频文件名。', exists: '同名文件已存在，请为音频副本另选名称。' });
}
