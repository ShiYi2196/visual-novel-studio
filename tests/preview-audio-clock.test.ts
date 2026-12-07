import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreviewAudioClock } from '../src/core/preview-audio-clock';

test('媒体时钟排除加载、缓冲和暂停，只从真实播放起算', () => {
  const clock = createPreviewAudioClock(1200);
  assert.equal(clock.sample(850), 1200);
  clock.play(850);
  assert.equal(clock.sample(1050), 1400);
  clock.pause(1050);
  assert.equal(clock.sample(3000), 1400);
  clock.play(3000);
  clock.play(3100);
  assert.equal(clock.sample(3200), 1600);
});

test('循环音频跨过多圈和稀疏采样仍累计完整播放时间', () => {
  const clock = createPreviewAudioClock();
  clock.play(100);
  assert.equal(clock.sample(2500), 2400);
  assert.equal(clock.sample(4900), 4800);
  clock.pause(4900);
  clock.pause(6000);
  assert.equal(clock.sample(7000), 4800);
});

test('同一播放器保留固定淡入基值，新恢复播放器独立起算', () => {
  const original = createPreviewAudioClock(800);
  original.play(1000);
  assert.equal(original.sample(2200), 2000);
  assert.equal(original.sample(3000), 2800);
  const resumed = createPreviewAudioClock(original.sample(3000));
  assert.equal(resumed.sample(3850), 2800);
  resumed.play(3850);
  assert.equal(resumed.sample(4050), 3000);
});
