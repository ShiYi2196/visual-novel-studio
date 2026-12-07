import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createProject, type Project, type BlueprintNode } from '../../src/core/model';
import { blueprintNodeDefaults, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, addUiObjectComponent } from '../../src/core/ui-objects';
import { addUiAudioSource } from '../../src/core/ui-audio-source';
import { installDefaultBackgroundSource } from '../../src/core/audio-source-defaults';
import { configureSampleBackgroundMusic } from './sample-audio-source';
import { writeTestTone } from './test-tone';
import { baseConfirmationInterface } from '../../src/core/ui-confirmation-schema';

export const audioLabId = 'audio_lab';
export function audioSourceFixture(name: string) {
  const project = createProject(name); project.width = 1280; project.height = 720;
  project.assets.push(...['first', 'second', 'short', 'broken'].map(name => ({ id: 'tone_' + name, name: '音频 ' + name, kind: 'audio' as const, category: 'bgm' as const, path: 'assets/' + name + '.wav' })));
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '游戏运行时常驻对象', objects: [] };
  let serial = 0; installDefaultBackgroundSource(project, prefix => prefix + '_audio_' + ++serial);
  configureSampleBackgroundMusic(project, 'ui:main', 'tone_first', 0);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '音源存档验收。'; passage.lines[0].actions = [{ kind: 'music', assetId: 'tone_first', loop: true, fade: 0, track: 2 }];
  passage.lines.push({ ...structuredClone(passage.lines[0]), id: 'audio_second_line', text: '音源回退验收。', actions: [] });
  project.ui.customPages.push({ id: audioLabId, name: '音频实验室', modal: false, background: '#17232d', components: [], opening: { presentation: 'overlay', wait: false, input: 'controls', lifetime: 'game', closeOnEscape: true, autoClose: 0 } });
  for (const [name, assetId] of [['first', 'tone_first'], ['second', 'tone_second']] as const) {
    const owner = insertUiObject(project, audioLabId, undefined, { name: name === 'first' ? '主音源' : '第二音源', x: 0, y: 0, width: 0, height: 0 });
    owner.id = 'audio_owner_' + name;
    const source = addUiAudioSource(project, audioLabId, owner.id); source.id = 'audio_source_' + name;
    Object.assign(source.audioSource!, { assetId, mixer: 'music', loop: true, fadeOut: .6 });
  }
  const graph = createUiEventGraph(project, audioLabId, '音频操作');
  const operations: [string, string, BlueprintNode['type'], Record<string, string | boolean>][] = [
    ['play', '播放主音源', 'playAudio', {}], ['second', '播放第二音源', 'playAudio', { componentId: 'audio_source_second' }],
    ['pause', '暂停主音源', 'pauseAudio', { paused: true }], ['resume', '继续主音源', 'pauseAudio', { paused: false }],
    ['stop', '停止主音源', 'stopAudio', {}], ['broken', '尝试损坏音频', 'playAudio', { assetId: 'tone_broken', restart: true }],
    ['short', '播放短音', 'playAudio', { assetId: 'tone_short', restart: true }],
  ];
  for (const [index, [id, label, type, properties]] of operations.entries()) {
    const root = insertUiObject(project, audioLabId, undefined, { name: label, x: .08 + index % 3 * .29, y: .2 + Math.floor(index / 3) * .15, width: .25, height: .11 });
    const image = addUiObjectComponent(project, audioLabId, root.id, 'image'); image.imageMode = 'color'; image.style = { background: '#315268', radius: 8 };
    const text = addUiObjectComponent(project, audioLabId, root.id, 'text'); text.text = label; text.style = { fontSize: 24, textColor: '#ffffff', align: 'center' };
    const button = addUiObjectComponent(project, audioLabId, root.id, 'button'); button.id = 'audio_button_' + id;
    const entry = ensureUiClickEvent(project, graph, button.id, audioLabId), operation = blueprintNodeDefaults(type);
    Object.assign(operation.properties, { componentId: 'audio_source_first', ...properties });
    operation.x = entry.x + 330; operation.y = entry.y; graph.nodes.push(operation);
    graph.links.push({ id: 'audio_link_' + id, fromNodeId: entry.id, fromPinId: 'exec', toNodeId: operation.id, toPinId: 'exec_in' });
  }
  project.ui.customPages.push({ id: 'audio_collection', name: '普通页面音乐室', modal: false, background: '#17232d', components: [
    { id: 'audio_music_list', page: 'custom', kind: 'musicTrackList', text: '', x: .1, y: .1, width: .8, height: .45, list: { assetIds: ['tone_first', 'tone_second'] } },
    ...(['musicPlayPause', 'musicStop', 'musicNext', 'musicLoop', 'musicShuffle'] as const).map((action, index) => ({ id: 'audio_music_' + action.toLowerCase(), page: 'custom' as const, kind: 'button' as const, text: ['暂停 / 继续', '停止', '下一首', '循环', '随机'][index], action, x: .05 + index * .18, y: .65, width: .16, height: .1 })),
  ] });
  project.ui.customPages.push({ id: 'audio_dual', name: '同模板音源实例', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true }, components: [
    { id: 'audio_dual_owner', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 0, height: 0,
      scriptBehaviors: [{ id: 'audio_dual_presenter', graphId: '', event: 'show', inputs: {}, builtin: { type: 'systemPresenter', version: 1, fields: { role: 'messageBox' } } }] },
    { id: 'audio_dual_source', page: 'custom', kind: 'panel', objectId: 'audio_dual_owner', text: '', x: 0, y: 0, width: 1, height: 1,
      audioSource: { version: 1, mixer: 'sound', assetId: 'tone_first', autoplay: true, loop: true, volume: .3, fadeIn: 0, fadeOut: .2 } },
    { id: 'audio_dual_text', page: 'custom', kind: 'text', text: '同一模板的两个音源实例', x: .2, y: .25, width: .6, height: .18 },
    { id: 'audio_dual_no', page: 'custom', kind: 'button', action: 'confirmNo', text: '取消本次请求', x: .3, y: .5, width: .4, height: .15 },
  ] });
  project.ui.systemPageDefaults = { ...project.ui.systemPageDefaults, messageBox: 'audio_dual' };
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, audio_dual: baseConfirmationInterface() };
  synchronizeBlueprintSignatures(project); project.schemaVersion = 48;
  return project;
}

export function audioLatencyFixture(name: string) {
  const project = audioSourceFixture(name), page = project.ui.customPages.find(page => page.id === audioLabId)!;
  const source = page.components.find(component => component.id === 'audio_source_first')!.audioSource!;
  Object.assign(source, { loop: false, fadeIn: .04 });
  const background = project.ui.customPages.flatMap(page => page.components).find(component => component.audioSource?.background)!;
  background.audioSource!.fadeIn = 4;
  const graph = project.blueprints.find(graph => graph.nodes.some(node => node.properties.componentId === 'audio_button_play'))!;
  for (const button of ['play', 'pause', 'resume', 'broken']) {
    const entry = graph.nodes.find(node => node.properties.componentId === 'audio_button_' + button)!;
    const operation = graph.nodes.find(node => node.id === graph.links.find(link => link.fromNodeId === entry.id)!.toNodeId)!;
    operation.properties = { ...operation.properties, componentId: background.id, ...(button === 'play' ? { assetId: 'tone_first' } : {}) };
  }
  const second = page.components.find(component => component.id === 'audio_source_second')!.audioSource!;
  Object.assign(second, { assetId: 'tone_short', loop: true, fadeIn: 2 });
  const collection = project.ui.customPages.find(page => page.id === 'audio_collection')!;
  for (const component of collection.components) {
    if (component.kind === 'musicTrackList') Object.assign(component, { x: .05, y: .68, height: .11 });
    else Object.assign(component, { y: .84, height: .08 });
  }
  page.components.push(...collection.components);
  project.ui.customPages = project.ui.customPages.filter(page => page !== collection);
  synchronizeBlueprintSignatures(project);
  return project;
}

export async function writeAudioSourceAssets(directory: string, project?: Project) {
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  for (const [name, seconds, frequency] of [['first', 12, 330], ['second', 12, 660], ['short', .08, 880]] as const) {
    const relative = project?.assets.find(asset => asset.id === 'tone_' + name)?.path ?? 'assets/' + name + '.wav';
    await fs.mkdir(path.dirname(path.join(directory, relative)), { recursive: true }); await writeTestTone(path.join(directory, relative), seconds, frequency);
  }
  const broken = project?.assets.find(asset => asset.id === 'tone_broken')?.path ?? 'assets/broken.wav';
  await fs.writeFile(path.join(directory, broken), 'This is not audio.');
}

export function audioLifecycleFixture(name: string) {
  const project = audioLatencyFixture(name);
  const background = project.ui.customPages.flatMap(page => page.components).find(component => component.audioSource?.background)!;
  Object.assign(background.audioSource!, { autoplay: true, assetId: 'tone_first' });
  const graph = project.blueprints.find(graph => graph.nodes.some(node => node.properties.componentId === 'audio_button_pause'))!;
  const root = insertUiObject(project, audioLabId, undefined, { name: '连续暂停恢复', x: .67, y: .5, width: .25, height: .11 });
  const image = addUiObjectComponent(project, audioLabId, root.id, 'image'); image.imageMode = 'color'; image.style = { background: '#315268' };
  const text = addUiObjectComponent(project, audioLabId, root.id, 'text'); text.text = '连续暂停恢复'; text.style = { textColor: '#ffffff', fontSize: 24, align: 'center' };
  const button = addUiObjectComponent(project, audioLabId, root.id, 'button'); button.id = 'audio_button_cycle';
  const entry = ensureUiClickEvent(project, graph, button.id, audioLabId);
  const pause = blueprintNodeDefaults('pauseAudio'), resume = blueprintNodeDefaults('pauseAudio');
  pause.properties = { ...pause.properties, componentId: background.id, paused: true };
  resume.properties = { ...resume.properties, componentId: background.id, paused: false };
  graph.nodes.push(pause, resume);
  graph.links.push({ id: 'audio_cycle_pause', fromNodeId: entry.id, fromPinId: 'exec', toNodeId: pause.id, toPinId: 'exec_in' },
    { id: 'audio_cycle_resume', fromNodeId: pause.id, fromPinId: 'exec_out', toNodeId: resume.id, toPinId: 'exec_in' });
  synchronizeBlueprintSignatures(project);
  return project;
}
