import assert from 'node:assert/strict';
import { defaultPageParts } from './default-page-parts';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { connectPageToButton, createCustomUiPage } from '../../src/core/game-flow';
import { createProject, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat } from '../../src/core/project-format';
import { silentUiSounds } from '../../src/core/ui-button-behavior-state';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';

export const stageDisplayQa = {
  title: '演出显示对象验收',
  projectId: 'qa_ui_stage_display',
  customName: '灯塔观察窗口',
  first: { id: 'qa_stage_first', text: '灯塔照亮水面。' },
  second: { id: 'qa_stage_second', text: '潮水换了颜色。' },
  counter: { id: 'qa_stage_counter', name: '灯塔入场次数' },
  ids: {
    start: 'qa_stage_start', open: 'qa_stage_open', move: 'qa_stage_move', mask: 'qa_stage_mask',
    sayLogic: 'qa_stage_say_logic', sayLeft: 'qa_stage_say_left', sayRight: 'qa_stage_say_right', sayEmpty: 'qa_stage_say_empty',
    customLogic: 'qa_stage_custom_logic', customLeft: 'qa_stage_custom_left', customRight: 'qa_stage_custom_right',
  },
  names: {
    sayLogic: '对白演出逻辑', sayLeft: '对白左侧对象', sayRight: '对白右侧对象', sayEmpty: '对白空白对象',
    customLogic: '观察页演出逻辑', customLeft: '观察页左侧对象', customRight: '观察页右侧对象',
  },
  rects: {
    sayLeft: { x: .10, y: .08, width: .32, height: .38 },
    sayRight: { x: .58, y: .08, width: .32, height: .38 },
    sayEmpty: { x: .44, y: .10, width: .10, height: .24 },
    customLeft: { x: .09, y: .27, width: .32, height: .45 },
    customRight: { x: .57, y: .27, width: .32, height: .45 },
    mask: { x: .68, y: .195, width: .0375, height: .08 },
  },
  movedX: .47,
  firstPicture: { id: 'qa_stage_teal', file: 'stage-teal.png', rgb: [28, 196, 161] },
  secondPicture: { id: 'qa_stage_amber', file: 'stage-amber.png', rgb: [219, 116, 42] },
  maskPicture: { id: 'qa_stage_mask_image', file: 'stage-mask.png', rgb: [113, 47, 173] },
  tone: { id: 'qa_stage_tone', file: 'stage-tone.wav' },
  sound: { id: 'qa_stage_sound', file: 'stage-chime.wav' },
} as const;

export async function createUiStageDisplayRun(suite: 'editor' | 'runtime') {
  if (process.env.VNS_INSTALLED_EXE) throw new Error('演出显示专项使用本轮源码开发版，不使用安装版。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录执行演出显示专项。');
  let parent = root;
  for (const part of ['artifacts', 'ui-stage-display-2026-11-26', suite]) {
    parent = path.join(parent, part);
    await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(parent);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), parent);
    assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据路径不能经过重解析点。');
  }
  const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch);
  return { root, output, scratch, evidenceRoot: path.dirname(parent) };
}

export async function writeUiStageDisplayAssets(directory: string) {
  const { firstPicture, secondPicture, maskPicture, tone, sound } = stageDisplayQa;
  const assets = path.join(directory, 'assets');
  await fs.mkdir(assets, { recursive: true });
  for (const image of [firstPicture, secondPicture, maskPicture]) {
    const bitmap = new PNG({ width: 256, height: 144 });
    bitmap.data.fill(Buffer.from([...image.rgb, 255]));
    await fs.writeFile(path.join(assets, image.file), PNG.sync.write(bitmap));
  }
  for (const [audio, samples, frequency] of [[tone, 480000, 392], [sound, 28800, 660]] as const) {
    const rate = 16000, wave = Buffer.alloc(44 + samples * 2);
    wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
    wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
    wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28);
    wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
    for (let index = 0; index < samples; index++) wave.writeInt16LE(Math.round(420 * Math.sin(index / rate * Math.PI * 2 * frequency)), 44 + index * 2);
    await fs.writeFile(path.join(assets, audio.file), wave);
  }
}

export function stageDisplayComponents(project: Project) {
  return [...project.ui.components, ...project.ui.customPages.flatMap(page => page.components)];
}

export function stageDisplayComponent(project: Project, id: string) {
  const component = stageDisplayComponents(project).find(item => item.id === id);
  assert.ok(component, `找不到 ${id}`);
  return component;
}

export function createUiStageDisplayFixture() {
  const { title, projectId, customName, first, second, counter, ids, names, rects, movedX, firstPicture, secondPicture, maskPicture, tone, sound } = stageDisplayQa;
  const project = createProject(title);
  project.id = projectId;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { textSpeed: 0, fullscreen: false, windowSize: '1280x720' };
  project.ui.pages = { main: { layout: 'custom' }, say: { showQuickMenu: false } };
  project.variables.push({ ...counter, type: 'number', initial: 0, persistent: false });
  project.assets = [
    ...[firstPicture, secondPicture, maskPicture].map(image => ({ id: image.id, name: image.file, kind: 'image' as const, path: `assets/${image.file}`, width: 256, height: 144 })),
    ...[tone, sound].map(audio => ({ id: audio.id, name: audio.file, kind: 'audio' as const, path: `assets/${audio.file}` })),
  ];
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const entryCounter = createBlueprintGraph('function', '记录灯塔演出入场');
  project.blueprints.push(entryCounter);
  const read = blueprintNodeDefaults('getVariable'), increment = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  read.properties = { scope: 'project', variableId: counter.id };
  increment.properties = { operation: 'add', b: 1 };
  write.properties = { scope: 'project', variableId: counter.id };
  entryCounter.nodes.push(read, increment, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(entryCounter, entryCounter.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(entryCounter, read.id, 'value', increment.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(entryCounter, increment.id, 'result', write.id, 'value'), undefined);
  passage.lines = [
    { ...first, actions: [
      { kind: 'background', assetId: firstPicture.id, transition: 'none' },
      { kind: 'music', assetId: tone.id, fade: 0, loop: true },
      { kind: 'sound', assetId: sound.id },
      { kind: 'blueprint', blueprintId: entryCounter.id },
    ] },
    { ...second, actions: [{ kind: 'background', assetId: secondPicture.id, transition: 'none' }] },
  ];
  const object = (role: keyof typeof names, page: UiComponent['page'], box = { x: .02, y: .02, width: .10, height: .045 }): UiComponent => ({
    id: ids[role], page, kind: 'panel', objectRoot: true, name: names[role], text: '', ...box,
  });
  const button = (id: string, page: UiComponent['page'], text: string, x: number, y: number, action?: UiComponent['action']): UiComponent => ({
    id, page, kind: 'button', name: text, text, x, y, width: .20, height: .095, action, ...silentUiSounds,
  });
  project.ui.components = [
    button(ids.start, 'main', '进入灯塔', .40, .43, 'start'),
    object('sayLogic', 'say'), object('sayLeft', 'say', rects.sayLeft), object('sayRight', 'say', rects.sayRight), object('sayEmpty', 'say', rects.sayEmpty),
    { id: ids.mask, page: 'say', kind: 'image', name: '紫色遮挡片', text: '', assetId: maskPicture.id, ...rects.mask, layer: 24, style: { imageFit: 'stretch' } },
    button(ids.open, 'say', '打开观察页', .38, .52), button(ids.move, 'say', '左移右侧对象', .70, .52),
  ];
  const custom = createCustomUiPage(project, customName);
  custom.opening = { presentation: 'page', input: 'block', wait: false };
  custom.background = '#101b24';
  const { closeInput, closeObject, titleObject } = defaultPageParts(custom);
  closeObject.y = .83;
  titleObject.y = .06;
  custom.components.push(object('customLogic', 'custom'), object('customLeft', 'custom', rects.customLeft), object('customRight', 'custom', rects.customRight));
  connectPageToButton(project, custom.id, 'ui:say', ids.open, 'replace', false, true);
  const events = createUiEventGraph(project, 'ui:say', '对话');
  const click = ensureUiClickEvent(project, events, ids.move, 'ui:say');
  const move = blueprintNodeDefaults('setUiProperty');
  move.properties = { componentId: ids.sayRight, property: 'x', value: movedX };
  events.nodes.push(move);
  assert.equal(connectBlueprintPins(events, click.id, 'exec', move.id, 'exec_in'), undefined);
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, 14);
  return { project: projectSchema.parse(project), custom: { id: custom.id, closeId: closeInput.id } };
}
