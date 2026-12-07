import { checkAudioSamples, renderAudioCopy, type AudioEdits } from '../core/asset-audio-edit';
import { audioWaveformPeaks } from './audio-waveform';

let channels: Float32Array[] = [], sampleRate = 48000;
self.onmessage = (event: MessageEvent<{ id: number; kind: 'load'; channels: Float32Array[]; sampleRate: number } | { id: number; kind: 'render'; edits: AudioEdits }>) => {
  const message = event.data;
  try {
    if (message.kind === 'load') {
      checkAudioSamples(message.channels, message.sampleRate);
      channels = message.channels; sampleRate = message.sampleRate;
      const waveform = audioWaveformPeaks(channels, sampleRate);
      self.postMessage({ id: message.id, kind: 'loaded', waveform, channels: channels.length }, { transfer: [waveform.peaks.buffer] });
    } else {
      const result = renderAudioCopy(channels, sampleRate, message.edits);
      self.postMessage({ id: message.id, kind: 'rendered', ...result }, { transfer: [result.bytes] });
    }
  } catch (reason) { self.postMessage({ id: message.id, kind: 'error', message: reason instanceof Error ? reason.message : String(reason) }); }
};
