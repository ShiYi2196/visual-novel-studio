import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { Manifest } from 'vite';

export const reviewRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const reviewEvidence = path.join(reviewRoot, 'artifacts/code-review-fixes-2026-11-29');

export async function readReviewChunks() {
  const dist = path.join(reviewRoot, 'dist');
  const manifest: Manifest = JSON.parse(await fs.readFile(path.join(dist, '.vite/manifest.json'), 'utf8'));
  const baseline: { baseline: string; builds: { path: string; bytes: number; sha256: string }[] } = JSON.parse(await fs.readFile(path.join(reviewEvidence, 'validation/baseline.json'), 'utf8'));
  assert.ok(baseline.baseline.startsWith('39f621d'));
  const old = baseline.builds.find(item => /^dist\/assets\/index-[^/]+\.js$/.test(item.path));
  assert.ok(old && old.bytes === 5_510_680, '必须使用 39f621d 的发行前主包字节基准。');
  const entry = 'index.html';
  assert.ok(manifest[entry]?.isEntry);
  const chunks = new Map(await Promise.all((await fs.readdir(path.join(dist, 'assets'))).filter(name => name.endsWith('.js')).map(async name => {
    const file = `assets/${name}`, data = await fs.readFile(path.join(dist, file));
    return [file, { file, bytes: data.length, gzipBytes: gzipSync(data).length, sha256: createHash('sha256').update(data).digest('hex') }] as const;
  })));
  function dynamicEntryKey(name: string) {
    const matches = Object.entries(manifest).filter(([, chunk]) => chunk.isDynamicEntry === true && chunk.name === name);
    assert.equal(matches.length, 1, `动态入口 ${name} 必须唯一，清单中找到 ${matches.length} 项。`);
    const [key, chunk] = matches[0];
    assert.ok(chunks.has(chunk.file), `构建目录缺少动态入口：${chunk.file}`);
    return key;
  }
  function fileFor(name: string) {
    return manifest[dynamicEntryKey(name)].file;
  }
  function closure(...names: string[]) {
    const visited = new Set<string>(), files = new Set<string>();
    function collect(key: string) {
      if (visited.has(key)) return;
      visited.add(key);
      const chunk = manifest[key]; assert.ok(chunk, `清单依赖缺失：${key}`);
      if (chunk.file.endsWith('.js')) files.add(chunk.file);
      for (const dependency of chunk.imports ?? []) collect(dependency);
    }
    for (const key of [entry, ...names.map(dynamicEntryKey)]) collect(key);
    return summarize([...files]);
  }
  function summarize(files: string[]) {
    const records = [...new Set(files)].sort().map(file => { const value = chunks.get(file); assert.ok(value, `构建目录缺少文件：${file}`); return value; });
    const bytes = records.reduce((sum, item) => sum + item.bytes, 0);
    return { bytes, gzipBytes: records.reduce((sum, item) => sum + item.gzipBytes, 0), reductionPercent: Number(((1 - bytes / old!.bytes) * 100).toFixed(2)), files: records.map(item => item.file) };
  }
  return { baseline: old, entry: manifest[entry].file, chunks, closure, fileFor, summarize };
}
