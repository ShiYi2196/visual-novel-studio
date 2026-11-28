import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createProject, projectSchema } from '../../src/core/model';
import { setStageViewportObject } from '../../src/core/stage-viewport';
import { addUiObjectComponent, insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { setUiPropertyControl } from '../../src/core/ui-property-control';

export const uiObjectsQa = {
  caption: '打开角色设置',
  editedCaption: '编辑角色设置',
  parameter: { id: 'qa_object_name', name: '玩家代号', initial: '', entered: 'RIVER' },
  formatted: { empty: '尚未输入代号', prefix: '代号：' },
  story: { speakerId: 'qa_object_actor', speaker: '守灯人', firstId: 'qa_object_first', first: '渡口的灯已亮。', secondId: 'qa_object_second', second: '明天继续赶路。' },
  mainRect: { x: .5, y: .125, width: .3125, height: .125 },
  inputRect: { x: .125, y: .25, width: .40625, height: .125 },
  stageRect: { x: .125, y: .0625, width: .5, height: .5 },
  legacyStart: 'qa_object_start_game',
  legacyReturn: 'qa_object_return',
  legacySave: 'qa_object_open_save',
  idle: { id: 'qa_object_idle', file: 'objects-idle.png', rgb: [167, 52, 69] },
  hover: { id: 'qa_object_hover', file: 'objects-hover.png', rgb: [18, 136, 103] },
} as const;

export async function createUiObjectsRunDirectory(suite: 'editor' | 'runtime') {
  if (process.env.VNS_INSTALLED_EXE) throw new Error('请从本轮源码开发版执行全 UI 对象验收。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录运行验收。');
  let parent = root;
  for (const part of ['artifacts', 'ui-objects-2026-11-26', suite]) {
    parent = path.join(parent, part);
    await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(parent);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), parent);
    assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据目录不得经过重解析点。');
  }
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  const scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch);
  return { root, output, scratch };
}

export async function uiObjectsDigest(file: string) {
  return createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

export async function writeUiObjectsAssets(source: string) {
  const assets = path.join(source, 'assets');
  await fs.mkdir(assets, { recursive: true });
  for (const asset of [uiObjectsQa.idle, uiObjectsQa.hover]) {
    const bitmap = new PNG({ width: 64, height: 24 });
    bitmap.data.fill(Buffer.from([...asset.rgb, 255]));
    await fs.writeFile(path.join(assets, asset.file), PNG.sync.write(bitmap));
  }
}

export function createUiObjectsFixture(target: 'editor' | 'runtime') {
  const project = createProject('全 UI 对象与组件验收');
  project.id = 'qa_all_ui_objects';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { textSpeed: 0, fullscreen: false, windowSize: '1280x720' };
  project.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' }, say: { showQuickMenu: false }, save: { layout: 'custom' } };
  const { caption, parameter, formatted, story, mainRect, inputRect, stageRect, legacyStart, legacyReturn, legacySave, idle, hover } = uiObjectsQa;
  project.variables.push({ id: parameter.id, name: parameter.name, type: 'string', initial: parameter.initial, persistent: false });
  project.characters.push({ id: story.speakerId, name: story.speaker, color: '#dfd3a9', expressions: [] });
  project.assets = [idle, hover].map((asset, index) => ({ id: asset.id, name: index ? '悬停底图' : '普通底图', kind: 'image', category: 'ui', path: 'assets/' + asset.file, width: 64, height: 24 }));

  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = [
    { id: story.firstId, text: story.first, speakerId: story.speakerId, actions: target === 'runtime' ? [{ kind: 'background', assetId: idle.id, transition: 'none' }] : [] },
    { id: story.secondId, text: story.second, actions: [] },
  ];
  project.ui.components = [
    { id: legacyStart, kind: 'button', page: 'main', name: '旧开始按钮', text: '开始旅程', action: 'start', x: .08, y: .54, width: .26, height: .1 },
    { id: legacyReturn, kind: 'button', page: 'preferences', name: '旧返回按钮', text: '返回标题', action: 'return', x: .72, y: .77, width: .2, height: .1 },
    { id: legacySave, kind: 'button', page: 'say', name: '旧保存按钮', text: '打开存档', action: 'save', x: .71, y: .12, width: .21, height: .1 },
  ];

  const composite = insertUiObject(project, 'ui:main', undefined, { ...mainRect, name: '图文操作对象' });
  const image = addUiObjectComponent(project, 'ui:main', composite.id, 'image', {
    name: '按钮底图', assetId: idle.id, skin: { hover: hover.id }, style: { imageFit: 'stretch' },
  });
  const label = addUiObjectComponent(project, 'ui:main', composite.id, 'text', {
    name: '按钮文字', text: caption, style: { align: 'center', fontSize: 28, textColor: '#ffffff' },
  });
  const button = addUiObjectComponent(project, 'ui:main', composite.id, 'button', { name: '按钮行为', action: 'preferences' });
  const empty = insertUiObject(project, 'ui:main', undefined, { ...mainRect, name: '悬在按钮上方的空对象', layer: 25 });
  const inputHost = insertUiObject(project, 'ui:preferences', undefined, { ...inputRect, name: '代号输入对象' });
  const dialogueHost = insertUiObject(project, 'ui:say', undefined, { name: '对白与姓名对象', x: .0625, y: .75, width: .875, height: .125 });
  const stageHost = insertUiObject(project, 'ui:say', undefined, { ...stageRect, name: '主舞台空对象' });
  const saveHost = insertUiObject(project, 'ui:save', undefined, { name: '存档列表对象', x: .08, y: .15, width: .84, height: .7 });
  const ids = { composite: composite.id, image: image.id, label: label.id, button: button.id, empty: empty.id, inputHost: inputHost.id, dialogueHost: dialogueHost.id, stageHost: stageHost.id, saveHost: saveHost.id };

  let native: { input: string; mirror: string; dialogue: string; speaker: string; slots: string } | undefined;
  if (target === 'runtime') {
    setStageViewportObject(project, stageHost.id);
    const input = addUiObjectComponent(project, 'ui:preferences', inputHost.id, 'preferenceChoice', {
      name: parameter.name, text: '', parameterId: parameter.id, input: { maxLength: 24, placeholder: '输入代号' }, style: { fontSize: 26 },
    });
    const mirror = insertUiObject(project, 'ui:preferences', 'text', { name: '独立的代号文字', text: '初始设计文字', x: .125, y: .48, width: .5, height: .09 });
    const [text] = uiObjectMembers(project.ui.components, mirror.id);
    assert.ok(text);
    setUiPropertyControl(project, text.id, 'ui:preferences', 'text', { mode: 'follow', parameterId: parameter.id, format: { version: 1, prefix: formatted.prefix, emptyText: formatted.empty } });
    const dialogue = addUiObjectComponent(project, 'ui:say', dialogueHost.id, 'text', {
      name: '对白正文', text: '', binding: 'dialogue', style: { align: 'left', fontSize: 28 },
    });
    const speaker = addUiObjectComponent(project, 'ui:say', dialogueHost.id, 'text', {
      name: '角色姓名', text: '', binding: 'speaker', style: { align: 'right', fontSize: 25, textColor: '#dfd3a9' },
    });
    const slots = addUiObjectComponent(project, 'ui:save', saveHost.id, 'saveSlots', {
      name: '存档列表', list: { columns: 2, rows: 2, captionMode: 'story' },
    });
    native = { input: input.id, mirror: text.id, dialogue: dialogue.id, speaker: speaker.id, slots: slots.id };
  }

  return { project: projectSchema.parse(project), ids, native };
}
