import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject } from '../src/core/model';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';

type Renderer = typeof import('../src/renderer/DialoguePreview');
let rendererPromise: Promise<Renderer> | undefined;
function renderer() {
  return rendererPromise ??= build({ stdin: { contents: "export { DialoguePreview } from './DialoguePreview';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' }, logLevel: 'silent' }).then(result => {
    const module = { exports: {} as Renderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function fixture() {
  const project = createProject('目标文字上的继续提示');
  project.ui.components = []; project.ui.pages = { say: { layout: 'custom' } };
  project.assets = [{ id: 'indicator', kind: 'image', name: '图标', path: 'indicator.png', width: 24, height: 12 }];
  project.ui.continueIndicatorId = 'indicator';
  const owner = insertUiObject(project, 'ui:say', 'text', { name: '文字' });
  const text = project.ui.components.find(component => component.objectId === owner.id)!;
  owner.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  const media = addUiObjectPageMedia(project, 'ui:say', owner.id, 'indicator');
  media.dialogueIndicator = { version: 1, targetId: text.id, assetId: 'indicator', width: 24 };
  return { project, owner, media };
}

test('预览图标只跟随接收台词的目标，屏幕文字、禁用页和断开目标均不借用新图标', async () => {
  const { DialoguePreview } = await renderer(), { project, owner } = fixture();
  const preview = (look = {}) => renderToStaticMarkup(createElement(DialoguePreview, { project, assetUrl: id => id && '/media/' + id, text: '目标台词', look }));
  assert.match(preview(), /src="\/media\/indicator"/);
  assert.doesNotMatch(preview({ placement: 'screen' }), /src="\/media\/indicator"/);
  project.ui.disabledPages = ['say'];
  assert.doesNotMatch(preview(), /src="\/media\/indicator"/);
  project.ui.disabledPages = []; owner.controller!.routes = [];
  assert.doesNotMatch(preview(), /src="\/media\/indicator"/);
});

test('没有新组件的原生回退文字保留旧图标，添加未接目标的新组件后明确隐藏', async () => {
  const { DialoguePreview } = await renderer(), { project, media } = fixture();
  project.ui.components = []; project.ui.pages = {};
  const preview = () => renderToStaticMarkup(createElement(DialoguePreview, { project, assetUrl: id => id && '/media/' + id, text: '旧工程的台词' }));
  assert.match(preview(), /src="\/media\/indicator"/);
  const owner = insertUiObject(project, 'ui:say', undefined, { name: '提示逻辑' });
  project.ui.components.push({ ...media, objectId: owner.id, dialogueIndicator: { ...media.dialogueIndicator!, targetId: undefined } });
  assert.doesNotMatch(preview(), /src="\/media\/indicator"/);
});
