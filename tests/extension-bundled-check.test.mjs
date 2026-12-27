import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkBundledExtensions } from '../scripts/lib/bundled-extension-check.mjs';

const require = createRequire(import.meta.url);
const { filter } = require('../package.json').build.extraResources.find(entry => entry.from === 'resources' && entry.to === 'resources');
const root = fileURLToPath(new URL('../', import.meta.url));

test('必需基础包可独立发行，选装内容只检查实际随附的目录', async context => {
  const artifacts = path.join(root, 'artifacts');
  await fs.mkdir(artifacts, { recursive: true });
  const resources = await fs.mkdtemp(path.join(artifacts, 'bundled-extension-check-'));
  context.after(() => fs.rm(resources, { recursive: true, force: true }));
  const folder = name => path.join(resources, 'extensions', name);
  const base = 'studio.base-1.1.0';
  await fs.mkdir(folder('studio.aihong-interface-layout'), { recursive: true });
  await assert.rejects(checkBundledExtensions(resources, filter), /studio\.base/);
  await fs.mkdir(folder(base));
  for (const name of ['extension.vns.json', 'project.vns.json']) await fs.writeFile(path.join(folder(base), name), '{}');
  assert.deepEqual(await checkBundledExtensions(resources, filter), [base]);
  const addition = 'studio.example-2.0.0';
  await fs.mkdir(folder(addition));
  await fs.writeFile(path.join(folder(addition), 'extension.vns.json'), '{}');
  await assert.rejects(checkBundledExtensions(resources, filter), /studio\.example.*project\.vns\.json/);
  await fs.writeFile(path.join(folder(addition), 'project.vns.json'), '{}');
  assert.deepEqual(await checkBundledExtensions(resources, filter), [base, addition]);
});

test('当前发行清单包含的随附扩展都具备清单和工程文件', async () => {
  const folders = await checkBundledExtensions(path.join(root, 'resources'), filter);
  assert.ok(folders.includes('studio.base-1.1.0'));
  assert.ok(!folders.includes('studio.aihong-interface-layout'));
});
