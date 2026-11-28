import assert from 'node:assert/strict';
import test from 'node:test';
import { largeProjectMetricSummary } from '../scripts/lib/large-project-metrics';

test('性能摘要使用最近秩百分位，保留原始样本且不把空采样当作零延迟', () => {
  assert.deepEqual(largeProjectMetricSummary([]), { count: 0, p50Ms: null, p95Ms: null, maxMs: null, over50: 0, over100: 0, samplesMs: [] });
  const samples = [101, 10, 50, 30, 100, 20];
  assert.deepEqual(largeProjectMetricSummary(samples), { count: 6, p50Ms: 30, p95Ms: 101, maxMs: 101, over50: 2, over100: 1, samplesMs: samples });
  assert.deepEqual(samples, [101, 10, 50, 30, 100, 20]);
  const long = Array.from({ length: 100 }, (_, index) => index + 1);
  assert.equal(largeProjectMetricSummary(long).p95Ms, 95);
});
