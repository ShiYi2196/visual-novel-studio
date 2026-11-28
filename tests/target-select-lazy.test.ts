import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, type Project } from '../src/core/model';

type Renderer = typeof import('../src/renderer/components');
let rendererPromise: Promise<Renderer> | undefined;

function renderer() {
  return rendererPromise ??= build({
    entryPoints: [fileURLToPath(new URL('../src/renderer/components.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    loader: { '.css': 'empty' }, logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as Renderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function fixture(count: number): Project {
  const project = createProject('下拉加载');
  project.scenes[0].name = '开场小节';
  project.scenes.push({ ...project.scenes[0], id: 'target_scene_last', name: '终场小节' });
  project.nodes = Array.from({ length: count }, (_, index) => ({
    kind: 'passage', id: `target_${index}`, name: index === 0 || index === count - 1 ? '同名段落' : `段落 ${index + 1}`,
    sceneId: project.scenes[index % 2].id, x: 0, y: 0, lines: [],
  }));
  return project;
}

async function render(project: Project, value?: string) {
  const { TargetSelect } = await renderer();
  return renderToStaticMarkup(createElement(TargetSelect, { project, value, label: '目标段落', empty: '保持当前位置', onChange: () => assert.fail('渲染不应修改连线') }));
}

test('small target menus retain every native option, scene group and selected value', async () => {
  const markup = await render(fixture(20), 'target_19');
  assert.equal(Array.from(markup.matchAll(/<option\b/g)).length, 21);
  assert.equal(Array.from(markup.matchAll(/<optgroup\b/g)).length, 2);
  assert.match(markup, /aria-label="目标段落"/);
  assert.match(markup, /<optgroup label="开场小节">/);
  assert.match(markup, /<optgroup label="终场小节">/);
  assert.match(markup, /<option value="target_0">同名段落<\/option>/);
  assert.match(markup, /<option value="target_19" selected="">同名段落<\/option>/);
});

test('idle large target menus keep only the current value and its scene rather than thousands of options', async () => {
  const project = fixture(2_000);
  const before = structuredClone(project);
  const markup = await render(project, 'target_1999');
  assert.equal(Array.from(markup.matchAll(/<option\b/g)).length, 2);
  assert.equal(Array.from(markup.matchAll(/<optgroup\b/g)).length, 1);
  assert.match(markup, /<optgroup label="终场小节">/);
  assert.match(markup, /<option value="target_1999" selected="">同名段落<\/option>/);
  assert.doesNotMatch(markup, /value="target_0"/);
  assert.doesNotMatch(markup, /段落 1999/);
  assert.deepEqual(project, before);
});

test('idle large target menus preserve unconnected and missing references without replacing their values', async () => {
  const project = fixture(2_000);
  const unconnected = await render(project);
  assert.equal(Array.from(unconnected.matchAll(/<option\b/g)).length, 1);
  assert.match(unconnected, /<option value="" selected="">保持当前位置<\/option>/);
  const missing = await render(project, 'missing_target');
  assert.equal(Array.from(missing.matchAll(/<option\b/g)).length, 2);
  assert.match(missing, /<option value="missing_target" disabled="" selected="">缺失段落 · missing_target<\/option>/);
  project.nodes[1999].name = '已更名的目标';
  assert.match(await render(project, 'target_1999'), /<option value="target_1999" selected="">已更名的目标<\/option>/);
});
