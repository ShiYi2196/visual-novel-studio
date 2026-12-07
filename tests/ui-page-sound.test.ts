import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';

test('按钮音效显式值、静音、页面默认与全局默认分别生效', () => {
  const project = createProject();
  project.assets.push(...['global', 'page', 'own'].map(id => ({ id, name: id, kind: 'audio' as const, path: id + '.ogg' })));
  project.ui.clickSoundId = 'global'; project.ui.hoverSoundId = 'global';
  project.ui.pages = { main: { appearance: { clickSoundId: 'page', hoverSoundId: '' } } };
  const button = { id: 'button', page: 'main' as const, kind: 'button' as const, x: 0, y: 0, width: 1, height: 1, text: '' };
  assert.equal(uiClickSound(project, button), 'page'); assert.equal(uiHoverSound(project, button), undefined);
  assert.equal(uiClickSound(project, { ...button, clickSoundId: null }), undefined);
  assert.equal(uiClickSound(project, { ...button, clickSoundId: 'own' }), 'own');
  assert.equal(projectSchema.safeParse({ ...project, ui: { ...project.ui, components: [{ ...button, pageSound: { version: 1 } }] } }).success, false);
});

test('退役哀鸿界面结构包继续排除在分发清单之外', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(manifest.build.extraResources.some((entry: { filter?: string[] }) => entry.filter?.includes('!extensions/**/studio.aihong-interface-layout{,-*}/**')));
});
