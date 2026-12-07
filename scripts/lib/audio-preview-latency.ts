import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';

interface MediaSample { id: number; key: string; event: string; elapsed: number; position: number; volume: number; paused: boolean }
interface MediaProbe { records: MediaSample[]; delay: number }

export async function installAudioLatencyProbe(page: Page) {
  await page.evaluate(() => {
    const probe: MediaProbe = { records: [], delay: 850 };
    (window as unknown as { audioProbe: MediaProbe }).audioProbe = probe;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
    const pause = HTMLMediaElement.prototype.pause;
    const sessions = new WeakMap<HTMLMediaElement, (event: string) => void>();
    let serial = 0;
    HTMLMediaElement.prototype.pause = function () {
      if (!this.paused) sessions.get(this)?.('pause');
      pause.call(this);
    };
    Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...descriptor, set(this: HTMLMediaElement, value: string) {
      const key = this.dataset.stageAudio;
      if (!key) { descriptor.set!.call(this, value); return; }
      const began = performance.now();
      const id = ++serial;
      const sample = (event: string) => probe.records.push({ id, key, event, elapsed: performance.now() - began, position: this.currentTime, volume: this.volume, paused: this.paused });
      sessions.set(this, sample);
      for (const event of ['playing', 'waiting', 'timeupdate', 'ended']) this.addEventListener(event, () => sample(event));
      this.addEventListener('playing', () => requestAnimationFrame(() => { if (this.isConnected && !this.paused) sample('started-gain'); }));
      sample('requested');
      setTimeout(() => { if (this.isConnected) { sample('load'); descriptor.set!.call(this, value); } }, probe.delay);
    } });
  });
}

export async function audioLatencyEvidence(page: Page) {
  return page.evaluate(() => (window as unknown as { audioProbe: MediaProbe }).audioProbe.records);
}

export async function verifyDelayedShortAudio(page: Page) {
  await page.locator('[data-preview-component="audio_button_short"]').click();
  await expect.poll(async () => (await audioLatencyEvidence(page)).some(record => record.key.endsWith(':audio_source_first') && record.event === 'ended')).toBe(true);
  const samples = (await audioLatencyEvidence(page)).filter(record => record.key.endsWith(':audio_source_first'));
  const playing = samples.find(record => record.event === 'playing');
  assert.ok(playing && playing.elapsed >= 800 && playing.position < .04, JSON.stringify(samples));
  assert.ok(samples.some(record => record.volume > 0 && record.event === 'ended'), '延迟后的短音必须真实解码并有非零音量。');
  return samples;
}

export async function verifyDelayedBackgroundReturn(page: Page) {
  await page.locator('[data-preview-component="audio_button_play"]').click();
  const background = page.locator('audio[data-stage-audio="music"]');
  await expect.poll(() => background.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.3);
  const source = (await audioLatencyEvidence(page)).find(record => record.key === 'music' && record.event === 'playing')!;
  await page.locator('[data-preview-component="audio_music_musicnext"]').click();
  await expect(background).toHaveCount(0);
  const before = (await audioLatencyEvidence(page)).find(record => record.id === source.id && record.event === 'pause')!;
  assert.ok(before);
  await page.locator('[data-preview-component="audio_music_musicstop"]').click();
  const restore = async (previous: MediaSample) => {
    await expect.poll(async () => (await audioLatencyEvidence(page)).some(record => record.key === 'music' && record.id > previous.id && record.event === 'started-gain')).toBe(true);
    const samples = (await audioLatencyEvidence(page)).filter(record => record.key === 'music' && record.id > previous.id);
    const playing = samples.find(record => record.event === 'playing')!;
    const gain = samples.find(record => record.id === playing.id && record.event === 'started-gain')!;
    assert.ok(playing.elapsed >= 800 && Math.abs(playing.position - previous.position) < .2, JSON.stringify({ previous, playing, gain }));
    assert.ok(Math.abs(gain.volume - previous.volume) < .13, JSON.stringify({ previous, playing, gain }));
    return { playing, gain };
  };
  const after = await restore(before);
  await page.locator('[data-preview-component="audio_button_pause"]').click();
  await expect(background).toHaveCount(0);
  const paused = (await audioLatencyEvidence(page)).find(record => record.id === after.playing.id && record.event === 'pause')!;
  assert.ok(paused);
  await page.locator('[data-preview-component="audio_button_resume"]').click();
  const resumed = await restore(paused);
  return { before, after, paused, resumed, samples: (await audioLatencyEvidence(page)).filter(record => record.key === 'music') };
}

export async function verifyFailedReplacementEnvelope(page: Page) {
  await page.getByRole('button', { name: '恢复测试值', exact: true }).click();
  await page.getByRole('button', { name: '播放计时', exact: true }).click();
  await page.locator('[data-preview-component="audio_button_play"]').click();
  const background = page.locator('audio[data-stage-audio="music"]');
  await expect.poll(() => background.evaluateAll(elements => elements.some(element => (element as HTMLAudioElement).currentTime > .4))).toBe(true);
  const original = await background.elementHandle();
  assert.ok(original);
  const before = await background.evaluate(element => ({ position: (element as HTMLAudioElement).currentTime, volume: (element as HTMLAudioElement).volume }));
  await page.locator('[data-preview-component="audio_button_broken"]').click();
  await expect(page.getByRole('status').filter({ hasText: '无法播放演出音频' })).toBeVisible();
  await expect(background).toHaveCount(1);
  assert.equal(await background.evaluate((current, previous) => current === previous, original), true);
  const after = await background.evaluate(element => ({ position: (element as HTMLAudioElement).currentTime, volume: (element as HTMLAudioElement).volume }));
  assert.ok(after.position > before.position && after.position < 3.5, JSON.stringify({ before, after }));
  assert.ok(Math.abs(after.volume - after.position / 4) < .1, JSON.stringify({ before, after }));
  return { before, after, originalElementRetained: true };
}

export async function verifyShortLoopEnvelope(page: Page) {
  await page.locator('[data-preview-component="audio_button_second"]').click();
  const player = page.locator('audio[data-stage-audio$=":audio_source_second"]');
  await expect.poll(async () => (await audioLatencyEvidence(page)).some(record => record.key.endsWith(':audio_source_second') && record.volume >= .85), { timeout: 10000 }).toBe(true);
  const samples = (await audioLatencyEvidence(page)).filter(record => record.key.endsWith(':audio_source_second'));
  const start = samples.find(record => record.event === 'playing')!;
  let startedAt: number | undefined;
  let elapsed = 0;
  const nearEnd = samples.find(record => record.volume >= .85)!;
  assert.ok(start && nearEnd);
  for (const record of samples) {
    if (record.event === 'playing') startedAt ??= record.elapsed;
    if (['waiting', 'pause', 'ended'].includes(record.event) && startedAt !== undefined) { elapsed += record.elapsed - startedAt; startedAt = undefined; }
    if (record === nearEnd) { elapsed += startedAt === undefined ? 0 : record.elapsed - startedAt; break; }
  }
  assert.ok(elapsed >= 1600 && elapsed < 2200, JSON.stringify({ elapsed, samples }));
  assert.equal(await player.evaluate(element => (element as HTMLAudioElement).loop), true);
  return { elapsed, samples };
}

export async function verifyAudioPreviewReset(page: Page) {
  const background = page.locator('audio[data-stage-audio="music"]');
  await expect.poll(() => background.evaluateAll(elements => elements.some(element => (element as HTMLAudioElement).currentTime > .4))).toBe(true);
  await page.locator('[data-preview-component="audio_button_pause"]').click();
  await expect(background).toHaveCount(0);
  const lastId = Math.max(0, ...(await audioLatencyEvidence(page)).map(record => record.id));
  await page.getByRole('button', { name: '恢复测试值', exact: true }).click();
  await page.getByRole('button', { name: '播放计时', exact: true }).click();
  await expect.poll(async () => (await audioLatencyEvidence(page)).some(record => record.key === 'music' && record.id > lastId && record.event === 'started-gain')).toBe(true);
  const samples = (await audioLatencyEvidence(page)).filter(record => record.key === 'music' && record.id > lastId);
  const playing = samples.find(record => record.event === 'playing')!;
  const gain = samples.find(record => record.event === 'started-gain')!;
  assert.ok(playing.position < .08 && gain.volume < .15, JSON.stringify(samples));
  return samples;
}

export async function verifyContinuousPauseResume(page: Page) {
  const background = page.locator('audio[data-stage-audio="music"]');
  const original = await background.elementHandle(); assert.ok(original);
  const before = await background.evaluate(element => ({ position: (element as HTMLAudioElement).currentTime, volume: (element as HTMLAudioElement).volume }));
  const requested = (await audioLatencyEvidence(page)).filter(record => record.key === 'music' && record.event === 'requested').length;
  await page.locator('[data-preview-component="audio_button_cycle"]').click();
  await expect(background).toHaveCount(1);
  await expect.poll(() => background.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(before.position + .3);
  assert.equal(await background.evaluate((current, previous) => current === previous, original), true);
  assert.equal((await audioLatencyEvidence(page)).filter(record => record.key === 'music' && record.event === 'requested').length, requested);
  const after = await background.evaluate(element => ({ position: (element as HTMLAudioElement).currentTime, volume: (element as HTMLAudioElement).volume }));
  assert.ok(Math.abs(after.volume - Math.min(1, before.volume + (after.position - before.position) / 4)) < .1, JSON.stringify({ before, after }));
  return { before, after, originalElementRetained: true, requestsUnchanged: requested };
}
