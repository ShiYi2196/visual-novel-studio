import { audioEditMaxDuration, audioEditMaxSourceBytes, audioEditSampleRate, type AudioEdits, type renderAudioCopy } from '../core/asset-audio-edit';
import { readAudioDuration } from './audio-metadata';
import type { WaveformData } from './audio-waveform';

export interface EditableAudioSource {
  waveform: WaveformData;
  channels: number;
  render(edits: AudioEdits): Promise<ReturnType<typeof renderAudioCopy>>;
}

async function readAudioBytes(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error('无法读取音频文件。');
  if (Number(response.headers.get('content-length')) > audioEditMaxSourceBytes) { await response.body.cancel(); throw new Error('简单剪辑支持64MiB以内的源文件。'); }
  const reader = response.body.getReader(), parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > audioEditMaxSourceBytes) { await reader.cancel(); throw new Error('简单剪辑支持64MiB以内的源文件。'); }
      parts.push(result.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return bytes.buffer;
}

export async function loadEditableAudio(url: string, signal: AbortSignal): Promise<EditableAudioSource> {
  const duration = await readAudioDuration(url, signal);
  if (duration > audioEditMaxDuration) throw new Error('简单剪辑支持10分钟以内的音频。');
  const bytes = await readAudioBytes(url, signal);
  signal.throwIfAborted();
  const context = new OfflineAudioContext(2, 1, audioEditSampleRate);
  const buffer = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  if (buffer.numberOfChannels > 2 || buffer.duration > audioEditMaxDuration) throw new Error('简单剪辑支持10分钟以内的单声道或立体声。');
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel).slice());
  const worker = new Worker(new URL('./asset-audio-edit.worker.ts', import.meta.url), { type: 'module' });
  let sequence = 0, closed: Error | undefined;
  const pending = new Map<number, { resolve: (data: unknown) => void; reject: (error: Error) => void }>();
  const close = (reason: Error = new DOMException('音频编辑已关闭', 'AbortError')) => {
    closed = reason;
    signal.removeEventListener('abort', abort); worker.terminate();
    for (const operation of pending.values()) operation.reject(reason);
    pending.clear();
  };
  const abort = () => close();
  worker.onerror = () => close(new Error('音频处理失败，请重新打开素材。'));
  worker.onmessage = event => {
    const operation = pending.get(event.data.id);
    if (!operation) return;
    pending.delete(event.data.id);
    if (event.data.kind === 'error') operation.reject(new Error(event.data.message));
    else operation.resolve(event.data);
  };
  const request = <Result,>(message: object, transfer: Transferable[] = []) => new Promise<Result>((resolve, reject) => {
    if (closed || signal.aborted) { reject(closed ?? new DOMException('音频编辑已关闭', 'AbortError')); return; }
    const id = ++sequence; pending.set(id, { resolve: data => resolve(data as Result), reject });
    try { worker.postMessage({ ...message, id }, transfer); }
    catch (error) { pending.delete(id); reject(error); }
  });
  signal.addEventListener('abort', abort, { once: true });
  try {
    const loaded = await request<{ waveform: WaveformData; channels: number }>({ kind: 'load', channels, sampleRate: audioEditSampleRate }, channels.map(channel => channel.buffer));
    return { ...loaded, render: edits => request({ kind: 'render', edits }) };
  } catch (error) { close(); throw error; }
}
