import assert from 'node:assert/strict';
import path from 'node:path';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createCustomUiPage } from '../../src/core/game-flow';
import { gamePresetCall, saveGamePreset, type GamePreset, type GamePresetStoryNode } from '../../src/core/game-presets';
import { readInvestigationScene } from '../../src/core/investigation-scene';
import { assetFiles, createProject, newNode, projectSchema, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { uiPageOutputDefaults } from '../../src/core/ui-page-interface';
import { validateProject } from '../../src/core/validate';
import { ExtensionLibrary } from '../../src/desktop/extension-library';
import { expectCandidate, install } from '../helpers/extension-packages';

function pageStory(project: Project, preset: GamePreset, presetOutputs: Record<string, string>, presetInputs?: GamePresetStoryNode['presetInputs']) {
  const first = project.nodes.find(node => node.kind === 'passage')!;
  const call = newNode('minigame', first.sceneId);
  assert.ok(call.kind === 'minigame');
  const lines = {
    before: '我推开了信号室的门。',
    success: '调查结束，我把线索写进了档案。',
    failure: '口令校验失败，我记下了这次尝试。',
    cancel: '我放弃调查，原样合上了档案。',
  };
  const line = (id: string, text: string) => ({ id, text, actions: [], textPresentation: { speed: 'instant' as const } });
  first.lines = [line('before_page', lines.before)];
  const next = first.next;
  first.next = call.id;
  Object.assign(call, {
    name: preset.name, template: 'preset', presetId: preset.id, presetInputs, presetOutputs,
    success: 'page_success', failure: 'page_failure', cancel: 'page_cancel',
  });
  project.nodes.push(call);
  for (const [index, port] of (['success', 'failure', 'cancel'] as const).entries()) {
    project.nodes.push({
      id: `page_${port}`, kind: 'passage', name: lines[port], sceneId: first.sceneId, x: 840, y: 80 + index * 210,
      lines: [line(`after_${port}`, lines[port])], next,
    });
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const { pageId, inputs } = gamePresetCall(parsed, call);
  return {
    project: parsed, callId: call.id, firstId: first.id, lines, pageId, inputs,
    defaults: uiPageOutputDefaults(parsed, pageId),
    bindings: presetOutputs,
    initial: Object.fromEntries(parsed.variables.map(variable => [variable.id, variable.initial])),
  };
}

export async function tideArchiveGamePage(resources: string, directory: string) {
  const library = new ExtensionLibrary(path.join(directory, 'extensions'), path.join(resources, 'extensions'));
  const source = await library.source('studio.tide-archive', '1.3.0');
  const project = expectCandidate(install(createProject('潮痕档案实机调查'), source));
  const preset = project.gamePresets?.find(item => item.scene);
  assert.ok(preset?.scene, '安装的潮痕档案缺少场景预设');
  const scene = readInvestigationScene(project, preset);
  assert.ok(scene.title && scene.backgroundAssetId, '信号室缺少标题或底图');
  assert.deepEqual(scene.points.map(point => point.id).sort(), ['key', 'logbook', 'window']);
  await library.prepare(source.manifest, directory, new Set(project.assets.flatMap(assetFiles)));
  project.variables.push(
    { id: 'received_clue', name: '已归档线索', type: 'string', initial: '旧线索', persistent: false },
    { id: 'received_point', name: '已归档地点', type: 'string', initial: '旧地点', persistent: false },
  );
  const { project: parsed, ...story } = pageStory(project, preset, { clue: 'received_clue', point_id: 'received_point' });
  const { completeId, cancelId, backgroundImageId, detailId, points } = preset.scene.bindings;
  const buttons = Object.fromEntries(points.map(point => [point.id, point.buttonId]));
  return {
    project: parsed,
    plan: {
      ...story, kind: 'scene' as const, title: scene.title, backgroundImageId, detailId, assetId: scene.backgroundAssetId,
      buttons: { ...buttons, complete: completeId, cancel: cancelId },
      points: Object.fromEntries(scene.points.map(point => [point.id, { content: point.content, result: point.result }])),
    },
    shots: ['before', 'scene', 'logbook', 'slots', 'window', 'cancel', 'loaded', 'completed', 'back', 'confirm', 'refused', 'accepted', 'escape'],
  };
}

export function failureGamePage() {
  const project = createProject('口令校验');
  const page = createCustomUiPage(project, '口令校验未通过');
  const button = page.components.find(item => item.kind === 'button')!;
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const close = graph.nodes.find(node => node.type === 'closeUiPage')!;
  project.ui.pageInterfaces = { [page.id]: {
    version: 1,
    inputs: [{ id: 'code', name: '口令', direction: 'input', dataType: 'string', required: false, defaultValue: '页面默认口令' }],
    outputs: [
      { id: 'attempt', name: '本次尝试', direction: 'output', dataType: 'string', required: false, defaultValue: '尚未校验' },
      { id: 'reviewed', name: '已校验', direction: 'output', dataType: 'boolean', required: false, defaultValue: false },
    ],
  } };
  const input = blueprintNodeDefaults('getPageInput');
  input.properties = { pageId: page.id, parameterId: 'code' };
  graph.nodes.push(input);
  close.properties.result = 'failure';
  close.properties.out_reviewed = true;
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, input.id, 'value', close.id, 'out_attempt'), undefined);
  const preset = { id: 'check_code', pageId: page.id, name: page.name, inputs: { code: '预设口令' } };
  saveGamePreset(project, preset);
  project.variables.push({ id: 'last_attempt', name: '上次口令', type: 'string', initial: '旧口令', persistent: false });
  const { project: parsed, ...story } = pageStory(project, preset, { attempt: 'last_attempt' }, { code: '雾港七号' });
  return {
    project: parsed,
    plan: { ...story, kind: 'failure' as const, title: page.name, buttons: { close: button.id } },
    shots: ['code', 'failure'],
  };
}
