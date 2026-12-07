import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptUiImageReport, uiImageRequest } from '../src/core/ui-image';
import { UiImageDecodeCache, UiImageHandoff, uiImagePresentationReport, uiImageSources, type UiDecodedImage, type UiImagePresentation, type UiImageTarget } from '../src/renderer/ui-image-presentation';

class Decoder {
  src = '';
  fetchPriority: HTMLImageElement['fetchPriority'] = 'auto';
  naturalWidth = 0;
  naturalHeight = 0;
  decodes = 0;
  released = 0;
  private resolve!: () => void;
  private reject!: (error: Error) => void;
  private result = new Promise<void>((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
  decode() { this.decodes++; return this.result; }
  removeAttribute(name: string) { assert.equal(name, 'src'); this.src = ''; this.released++; }
  async load(width = 8, height = 4) { this.naturalWidth = width; this.naturalHeight = height; this.resolve(); await this.result; }
  async fail() { this.reject(new Error('decode failed')); await this.result.catch(() => undefined); }
}

function fixture(limit?: number, pixels?: number) {
  const decoders: Decoder[] = [], updates: UiImagePresentation[] = [];
  const cache = new UiImageDecodeCache(() => { const decoder = new Decoder(); decoders.push(decoder); return decoder; }, limit, pixels);
  const handoff = new UiImageHandoff(cache, update => updates.push(update));
  return { cache, decoders, handoff, updates };
}

const target = (assetId: string, sequence: number, url = assetId, pageInstance = 1): UiImageTarget => ({ assetId, url, pageInstance, sequence });

test('same URL shares one live decoder and intrinsic size, even when a consumer leaves', async () => {
  const { cache, decoders } = fixture();
  const seen: (UiDecodedImage | undefined)[] = [];
  const stop = cache.watch('shared', () => assert.fail('released consumer'));
  cache.watch('shared', image => seen.push(image));
  assert.equal(decoders.length, 1); assert.equal(decoders[0].decodes, 1);
  stop(); assert.equal(decoders[0].released, 0); assert.equal(seen.length, 0);
  await decoders[0].load(21, 17);
  cache.watch('shared', image => seen.push(image));
  assert.deepEqual(seen[0], { url: 'shared', width: 21, height: 17 });
  assert.equal(seen[1], seen[0]); assert.equal(decoders.length, 1);
});

test('last unsubscriber releases a pending image; a late result cannot poison a replacement for the same URL', async () => {
  const { cache, decoders } = fixture();
  const stop = cache.watch('replaced', () => assert.fail('obsolete callback'));
  stop(); stop(); assert.equal(decoders[0].released, 1);
  const seen: (UiDecodedImage | undefined)[] = [];
  cache.watch('replaced', image => seen.push(image));
  await decoders[0].load(100, 100); assert.deepEqual(seen, []);
  await decoders[1].load(3, 7);
  assert.deepEqual(seen, [{ url: 'replaced', width: 3, height: 7 }]);
});

test('decoded image reuse is LRU and bounded by count and total pixels; clear detaches pending work', async () => {
  const { cache, decoders } = fixture(2, 80);
  const watch = (url: string) => cache.watch(url, () => {});
  watch('one'); await decoders[0].load(); watch('two'); await decoders[1].load();
  watch('one'); watch('three'); await decoders[2].load();
  assert.equal(decoders[0].released, 0); assert.equal(decoders[1].released, 1);
  watch('sixty'); await decoders[3].load(10, 6);
  assert.equal(decoders[0].released, 1); assert.equal(decoders[2].released, 1);
  watch('large'); await decoders[4].load(10, 10); watch('large');
  assert.equal(decoders.length, 6, 'over-budget images are not kept warm');
  cache.clear(); assert.equal(decoders[3].released, 1); assert.equal(decoders[5].released, 1);
  await decoders[5].load(); watch('sixty'); assert.equal(decoders.length, 7);
});

test('only an actual render-layer load promotes a decoded frame and satisfies a loading request', async () => {
  const { handoff, decoders } = fixture();
  const first = target('idle', 1), second = target('hover', 2);
  handoff.request(first); await decoders[0].load(40, 36);
  assert.equal(handoff.snapshot.displayed, undefined);
  handoff.settle(handoff.snapshot.staging!, true);
  const old = handoff.snapshot.displayed;
  const request = uiImageRequest(uiImageRequest(undefined, 'idle', 1), 'hover', 1);
  handoff.request(second); assert.equal(handoff.snapshot.displayed, old);
  await decoders[1].load(10, 12); assert.equal(handoff.snapshot.displayed, old);
  assert.equal(uiImagePresentationReport(second, handoff.snapshot, request), undefined);
  handoff.settle(handoff.snapshot.staging!, true);
  const report = uiImagePresentationReport(second, handoff.snapshot, request)!;
  assert.deepEqual(report, { assetId: 'hover', sequence: 2, pageInstance: 1, status: 'loaded', width: 10, height: 12 });
  const accepted = acceptUiImageReport(request, report)!;
  assert.equal(uiImagePresentationReport(second, handoff.snapshot, accepted), undefined);
});

test('rapid A/B/A preserves the first painted layer and rejects both late decode and late element errors', async () => {
  const { handoff, decoders, updates } = fixture();
  handoff.request(target('idle', 1)); await decoders[0].load(); handoff.settle(handoff.snapshot.staging!, true);
  const idle = handoff.snapshot.displayed;
  handoff.request(target('hover', 2)); handoff.request(target('idle', 3));
  await decoders[1].load(); assert.equal(handoff.snapshot.displayed, idle);
  handoff.request(target('hover', 4)); await decoders[2].load(); const oldCandidate = handoff.snapshot.staging!;
  handoff.request(target('idle', 5)); const count = updates.length;
  handoff.settle(oldCandidate, true); handoff.settle(oldCandidate, false);
  assert.equal(updates.length, count); assert.equal(handoff.snapshot.displayed, idle);
  assert.equal(handoff.snapshot.target?.sequence, 5); assert.equal(handoff.snapshot.status, 'loaded');
  assert.ok(updates.slice(updates.findIndex(update => update.displayed === idle)).every(update => update.displayed === idle));
});

test('cached but not currently displayed images still wait for their own rendering layer', async () => {
  const { handoff, decoders } = fixture();
  handoff.request(target('idle', 1)); await decoders[0].load(); handoff.settle(handoff.snapshot.staging!, true);
  handoff.request(target('pressed', 2)); await decoders[1].load(); handoff.settle(handoff.snapshot.staging!, true);
  handoff.request(target('idle', 3)); assert.equal(decoders.length, 2);
  assert.equal(handoff.snapshot.status, 'loading'); assert.equal(handoff.snapshot.displayed?.assetId, 'pressed');
  handoff.settle(handoff.snapshot.staging!, true); assert.equal(handoff.snapshot.displayed?.assetId, 'idle');
});

test('changing an asset binding or sequence for the same painted URL reuses the pixels but reports the current request', async () => {
  const { handoff, decoders } = fixture();
  const original = target('first', 1, 'art'), alias = target('alias', 2, 'art'), rebound = target('alias', 3, 'art');
  handoff.request(original); await decoders[0].load(22, 11); handoff.settle(handoff.snapshot.staging!, true);
  const first = uiImageRequest(undefined, 'first', 1);
  const second = uiImageRequest(first, 'alias', 1), third = uiImageRequest(second, 'alias', 1, 'new-base');
  handoff.request(alias);
  assert.equal(uiImagePresentationReport(alias, handoff.snapshot, second)?.assetId, 'alias');
  handoff.request(rebound);
  assert.equal(decoders.length, 1); assert.equal(handoff.snapshot.staging, undefined);
  assert.equal(uiImagePresentationReport(alias, handoff.snapshot, second), undefined);
  assert.deepEqual(uiImagePresentationReport(rebound, handoff.snapshot, third), { assetId: 'alias', pageInstance: 1, sequence: 3, status: 'loaded', width: 22, height: 11 });
});

test('decoder errors are not cached; a later request for the exact URL can succeed', async () => {
  const { handoff, decoders } = fixture();
  handoff.request(target('recover', 1)); await decoders[0].fail();
  assert.equal(handoff.snapshot.status, 'failed');
  handoff.request(target('recover', 2)); await decoders[1].load();
  handoff.settle(handoff.snapshot.staging!, true);
  assert.equal(handoff.snapshot.displayed?.url, 'recover'); assert.equal(handoff.snapshot.status, 'loaded');
});

test('same asset ID and sequence with a changed URL cannot inherit a failed or painted result', async () => {
  const { handoff, decoders } = fixture();
  const original = target('art', 1, 'old'), replacement = target('art', 1, 'replacement');
  const expected = uiImageRequest(undefined, 'art', 1);
  handoff.request(original); await decoders[0].load(0, 18);
  assert.equal(uiImagePresentationReport(original, handoff.snapshot, expected)?.status, 'failed');
  assert.equal(uiImagePresentationReport(replacement, handoff.snapshot, expected), undefined);
  handoff.request(replacement); await decoders[1].load(20, 10);
  assert.equal(uiImagePresentationReport(replacement, handoff.snapshot, expected), undefined);
  handoff.settle(handoff.snapshot.staging!, true);
  assert.equal(uiImagePresentationReport(replacement, handoff.snapshot, expected)?.status, 'loaded');
  const old = handoff.snapshot.displayed;
  const broken = target('art', 1, 'invalid'); handoff.request(broken); await decoders[2].fail();
  assert.equal(handoff.snapshot.displayed, old);
  assert.deepEqual(uiImagePresentationReport(broken, handoff.snapshot, expected), { assetId: 'art', pageInstance: 1, sequence: 1, status: 'failed', width: 0, height: 0, error: '图片无法读取或解码。' });
  assert.equal(uiImagePresentationReport(replacement, handoff.snapshot, expected), undefined);
});

test('explicit clear drops the old image without an event; a missing URL or rendering error reports only the active failure', async () => {
  const { handoff, decoders } = fixture();
  const first = target('idle', 1); handoff.request(first); await decoders[0].load(); handoff.settle(handoff.snapshot.staging!, true);
  const old = handoff.snapshot.displayed, missing = target('missing', 2, '');
  handoff.request(missing); assert.equal(handoff.snapshot.displayed, old); assert.equal(handoff.snapshot.status, 'failed');
  const bad = target('wrong', 3); handoff.request(bad); await decoders[1].load(); const staged = handoff.snapshot.staging!;
  handoff.settle(staged, false); handoff.settle(staged, true);
  assert.equal(handoff.snapshot.displayed, old); assert.equal(handoff.snapshot.status, 'failed');
  const empty = target('', 4); handoff.request(empty); handoff.settle(staged, true);
  assert.deepEqual(handoff.snapshot, { target: empty, status: 'empty' });
  assert.equal(uiImagePresentationReport(empty, handoff.snapshot, uiImageRequest(undefined, '', 1)), undefined);
});

test('unmounted consumers cannot report and a new page instance never inherits the visible layer', async () => {
  const { handoff, decoders, updates } = fixture();
  const first = target('idle', 1), other = target('idle', 1, 'idle', 2);
  handoff.request(first); await decoders[0].load(); handoff.settle(handoff.snapshot.staging!, true);
  const release = handoff.request(other);
  assert.equal(handoff.snapshot.displayed, undefined); assert.equal(handoff.snapshot.staging?.url, 'idle');
  const staged = handoff.snapshot.staging!, count = updates.length;
  release(); handoff.settle(staged, true); assert.equal(updates.length, count);
  const stop = handoff.request(target('next', 2, 'next', 2)), beforeLateLoad = updates.length;
  stop(); await decoders[1].fail(); assert.equal(updates.length, beforeLateLoad);
});

test('only explicit state image IDs are resolved, including hover-only skins and the authored image base instead of skin.idle', () => {
  const calls: string[] = [];
  const resolve = (id: string) => { calls.push(id); return id === 'missing' ? undefined : `image:${id}`; };
  const sources = uiImageSources('highlight', 'picture', { idle: 'foreign-base', hover: 'highlight', pressed: 'highlight', selected: 'missing', disabled: 'off' }, resolve);
  assert.deepEqual(sources, { url: 'image:highlight', states: ['image:picture', 'image:highlight', 'image:highlight', '', 'image:off'] });
  assert.deepEqual(calls, ['picture', 'highlight', 'missing', 'off']);
  assert.deepEqual(uiImageSources('', undefined, { hover: 'highlight' }, resolve), { url: '', states: ['', 'image:highlight', '', '', ''] });
  assert.equal(uiImageSources('picture', 'picture', undefined, resolve).states, undefined);
  assert.equal(uiImageSources('picture', 'picture', { hover: 'alias' }, () => 'duplicate-url').states, undefined);
});

test('two background decode slots never delay a requested URL, and selecting a scheduled or in-flight image never decodes it twice', async () => {
  const { cache, decoders } = fixture();
  const warm = cache.createPreloader(), seen: string[] = [];
  warm(['hover', 'pressed', 'selected', 'disabled', 'hover']);
  assert.deepEqual(decoders.map(item => [item.src, item.fetchPriority]), [['hover', 'low'], ['pressed', 'low']]);
  cache.watch('selected', image => seen.push(image!.url));
  cache.watch('active', image => seen.push(image!.url));
  cache.watch('hover', image => seen.push(image!.url));
  assert.deepEqual(decoders.map(item => [item.src, item.fetchPriority]), [['hover', 'high'], ['pressed', 'low'], ['selected', 'high'], ['active', 'high']]);
  await decoders[0].load();
  assert.equal(decoders[4].src, 'disabled'); assert.equal(decoders[4].fetchPriority, 'low');
  await decoders[2].load(); await decoders[3].load(); await decoders[1].load(); await decoders[4].load();
  assert.deepEqual(seen, ['hover', 'selected', 'active']);
  cache.watch('pressed', image => seen.push(image!.url));
  assert.equal(decoders.length, 5); assert.ok(decoders.every(item => item.decodes === 1));
  warm([]); assert.equal(decoders[1].released, 0); assert.equal(decoders[4].released, 1);
});

test('on-screen users release only obsolete work; shared and retained state URLs survive a skin or page change', async () => {
  const { cache, decoders } = fixture();
  const first = cache.createPreloader(), second = cache.createPreloader();
  first(['shared', 'old', 'never-open']); second(['shared']);
  first(['shared', 'new']);
  assert.equal(decoders[0].released, 0); assert.equal(decoders[1].released, 1); assert.equal(decoders[2].src, 'new');
  await decoders[0].load(); await decoders[2].load(); await decoders[1].load(17, 19);
  const third = cache.createPreloader(); third(['shared']);
  second([]); first([]); assert.equal(decoders[0].released, 0); assert.equal(decoders[2].released, 1);
  third([]); third([]); assert.equal(decoders[0].released, 1);
  assert.equal(decoders.length, 3);
  cache.watch('old', () => {}); assert.equal(decoders[3].src, 'old');
});

test('a held preload can finish after A/B/A without changing pixels or reporting B; returning to B reuses its actual decoded size', async () => {
  const { cache, decoders, handoff, updates } = fixture();
  const idle = target('idle', 1), firstHover = target('hover', 2), reversed = target('idle', 3), nextHover = target('hover', 4);
  handoff.request(idle); await decoders[0].load(); handoff.settle(handoff.snapshot.staging!, true);
  const old = handoff.snapshot.displayed, warm = cache.createPreloader();
  warm(['idle', 'hover']); const beforeInput = updates.length;
  assert.equal(decoders[1].src, 'hover'); assert.equal(decoders[1].fetchPriority, 'low');
  assert.equal(updates.length, beforeInput); assert.equal(handoff.snapshot.displayed, old);
  handoff.request(firstHover); assert.equal(handoff.snapshot.displayed, old);
  handoff.request(reversed); const reversedUpdates = updates.length;
  await decoders[1].load(25, 13);
  assert.equal(updates.length, reversedUpdates); assert.equal(handoff.snapshot.displayed, old);
  handoff.request(nextHover); assert.equal(handoff.snapshot.displayed, old); assert.equal(decoders.length, 2);
  const request = { ...uiImageRequest(undefined, 'hover', 1), sequence: 4 };
  assert.equal(uiImagePresentationReport(nextHover, handoff.snapshot, request), undefined);
  handoff.settle(handoff.snapshot.staging!, true);
  assert.deepEqual(uiImagePresentationReport(nextHover, handoff.snapshot, request), { assetId: 'hover', sequence: 4, pageInstance: 1, status: 'loaded', width: 25, height: 13 });
});

test('a speculative error is silent and never cached; clearing work or removing its owner cannot cancel an active consumer', async () => {
  const { cache, decoders, updates } = fixture();
  const warm = cache.createPreloader(); warm(['broken', 'obsolete', 'queued']);
  await decoders[0].fail(); assert.deepEqual(updates, []);
  const seen: string[] = [];
  cache.watch('broken', image => seen.push(image!.url)); cache.watch('obsolete', image => seen.push(image!.url));
  assert.equal(decoders[3].src, 'broken'); assert.equal(decoders[1].fetchPriority, 'high');
  warm([]); assert.equal(decoders[1].released, 0); assert.equal(decoders[2].released, 1);
  await decoders[1].load(); await decoders[3].load(); assert.deepEqual(seen, ['obsolete', 'broken']);
  warm(['next', 'another', 'queued-again']); cache.clear();
  assert.equal(decoders.length, 6); assert.equal(decoders[4].released, 1); assert.equal(decoders[5].released, 1);
  await decoders[4].load(); await decoders[5].fail(); assert.equal(decoders.length, 6);
});

test('warming cannot evict a recently displayed source to make room for a speculative state', async () => {
  const { cache, decoders } = fixture(1, 100);
  cache.watch('painted', () => {}); await decoders[0].load();
  cache.createPreloader()(['candidate']); await decoders[1].load();
  cache.watch('painted', image => assert.equal(image?.width, 8));
  assert.equal(decoders[0].released, 0); assert.equal(decoders.length, 2);
  cache.watch('candidate', () => {}); assert.equal(decoders[2].src, 'candidate');
});

test('visible owners beyond the bounded preload queue advance when capacity becomes available, unless already off-screen', async () => {
  const { cache, decoders } = fixture();
  const urls = Array.from({ length: 53 }, (_, index) => `screen-state-${index}`);
  const owners = urls.map(url => { const preload = cache.createPreloader(); preload([url]); return preload; });
  owners.at(-1)!([]);
  for (let index = 0; index < urls.length - 1; index++) {
    assert.equal(decoders[index].src, urls[index]);
    assert.ok(decoders.length <= index + 2);
    await decoders[index].load();
  }
  assert.equal(decoders.length, 52);
  for (const release of owners) release([]);
  assert.ok(decoders.every(decoder => decoder.released === 1));
});
