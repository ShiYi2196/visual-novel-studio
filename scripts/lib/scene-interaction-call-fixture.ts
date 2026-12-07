import { applyInvestigationScene, investigationSceneOutputIds, makeInvestigationPoint, makeInvestigationSceneDraft } from '../../src/core/investigation-scene';
import { createProject, type PassageNode, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { editScenePointOperations } from '../../src/core/scene-point-operations';
import { createUiActionModule } from '../../src/core/ui-action-module';
import type { UiValueStack } from '../../src/core/ui-value-stack-schema';

export const sceneCallIds = {
  editorPage: 'scene_editor', preset: 'signal_room', page: 'signal_room_page', graph: 'signal_room_events',
  note: 'note', door: 'door', call: 'scene_call', after: 'after', detailA: 'detail_a', detailB: 'detail_b',
  departure: 'departure', detailInput: 'detail_target', exitInput: 'exit_target', visited: 'visited', tail: 'tail', clue: 'scene_clue',
} as const;

export const sceneCallText = {
  title: '信号室的夜潮', note: '灯塔便签', door: '通往北堤的门', detailA: '便签写着东堤昨夜停航。',
  detailB: '便签上的新记录写着北堤今晚开门。', detailBSecond: '值班人把记录折回原处。',
  departure: '你沿着北堤离开了信号室。', after: '你合上了信号室的档案。', clue: '北堤开门',
} as const;

function makeFixture(legacy: boolean): Project {
  const ids = sceneCallIds, text = sceneCallText;
  const project = createProject('场景交互调用验收');
  project.id = legacy ? 'scene_call_legacy_fixture' : 'scene_call_fixture';
  project.playerDefaults = { fullscreen: false, textSpeed: 0, windowSize: '1280x720' };
  project.variables.push(
    { id: ids.visited, name: '便签播放次数', type: 'number', initial: 0, persistent: false },
    { id: ids.tail, name: '跳转后执行次数', type: 'number', initial: 0, persistent: false },
    { id: ids.clue, name: '场景返回线索', type: 'string', initial: '原有线索', persistent: false },
  );
  const draft = makeInvestigationSceneDraft(text.title);
  draft.title = text.title;
  draft.description = '调查灯塔便签，也可沿北堤离开。';
  draft.points = [
    makeInvestigationPoint(0, { id: ids.note, name: text.note, x: .29, y: .32, content: '便签夹在航线图后。', result: text.clue }),
    makeInvestigationPoint(1, { id: ids.door, name: text.door, x: .65, y: .4, content: '信号室的门朝北堤开着。', result: '北堤出口' }),
  ];
  const preset = applyInvestigationScene(project, draft, undefined, { presetId: ids.preset, pageId: ids.page, graphId: ids.graph });
  const place = { x: 0, y: 0, sceneId: project.scenes[0].id };
  const passage = (id: string, name: string, lines: readonly string[], next: string): PassageNode => ({
    ...place, id, name, kind: 'passage', next, lines: lines.map((line, index) => ({ id: `${id}_line_${index + 1}`, text: line, actions: [] })),
  });
  const beginning = { ...place, id: 'start', name: '开始', kind: 'start' as const, next: ids.call };
  project.entryId = beginning.id;
  project.nodes = [
    beginning,
    { ...place, id: ids.call, name: text.title, kind: 'minigame', template: 'preset', presetId: preset.id, title: text.title, prompt: '', password: '1234', caseSensitive: false, attempts: 3, targetClicks: 5, timeLimit: 10,
      ...(!legacy ? { presetInputs: { [ids.detailInput]: ids.detailB } } : {}),
      presetOutputs: { [investigationSceneOutputIds.clue]: ids.clue }, success: ids.after, failure: ids.after, cancel: ids.after },
    passage(ids.after, '信号室档案', [text.after], 'over'),
    passage(ids.detailA, '便签旧记录', [text.detailA], 'detail_return'),
    passage(ids.detailB, '便签新记录', [text.detailB, text.detailBSecond], 'detail_return'),
    { ...place, id: 'detail_return', name: '回到信号室', kind: 'return' },
    passage(ids.departure, '沿北堤出发', [text.departure], 'over'),
    { ...place, id: 'over', name: '结束', kind: 'end' },
  ];
  if (legacy) return project;
  project.editorPages = [{ id: ids.editorPage, name: '场景交互', kind: 'gamePresets', presetIds: [preset.id] }];
  preset.editorPageId = ids.editorPage;
  project.ui.pageInterfaces![preset.pageId].inputs.push(
    { id: ids.detailInput, name: '便签剧情位置', direction: 'input', dataType: 'story', required: false, defaultValue: ids.detailA },
    { id: ids.exitInput, name: '出口剧情位置', direction: 'input', dataType: 'story', required: false, defaultValue: ids.departure },
  );
  const target = (parameterId: string): UiValueStack => ({ version: 1, type: 'story', base: { kind: 'pageInput', pageId: ids.page, parameterId } });
  const number = (value: number): UiValueStack => ({ version: 1, type: 'number', base: { kind: 'literal', value } });
  const blueprintModule = createUiActionModule(project, 'blueprint'), scriptModule = createUiActionModule(project, 'script');
  editScenePointOperations(project, ids.preset, ids.note, plan => {
    plan.steps = [
      { id: 'read_story', kind: 'playStory', mode: 'call', target: target(ids.detailInput) },
      { id: 'blueprint_module', kind: 'module', graphId: blueprintModule },
      { id: 'script_module', kind: 'module', graphId: scriptModule },
      { id: 'remember_read', kind: 'setVariable', variableId: ids.visited, value: { version: 1, type: 'number',
        base: { kind: 'variable', variableId: ids.visited }, modifiers: [{ id: 'increment', kind: 'number', operation: 'add', value: 1 }] } },
    ];
  });
  editScenePointOperations(project, ids.preset, ids.door, plan => {
    plan.steps = [
      { id: 'depart_story', kind: 'playStory', mode: 'jump', target: target(ids.exitInput) },
      { id: 'unexpected_write', kind: 'setVariable', variableId: ids.tail, value: number(1) },
    ];
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

export const sceneInteractionCallFixture = (): Project => makeFixture(false);
export const legacySceneInteractionCallFixture = (): Project => makeFixture(true);
