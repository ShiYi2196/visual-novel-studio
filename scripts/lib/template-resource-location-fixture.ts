import { createBlueprintGraph } from '../../src/core/blueprint';
import { createContentFolder, moveContentSelection } from '../../src/core/content-browser';
import { createProject } from '../../src/core/model';
import { requireProjectFormat, withStoredTextFormat } from '../../src/core/project-format';
import { graphResourceKey } from '../../src/core/project-resources';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { createUiPrefab } from '../../src/core/ui-prefab';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../../src/core/ui-animation-preset-authoring';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../../src/core/investigation-scene';
import { saveEditorPage } from '../../src/core/editor-pages';

export function templateResourceLocationFixture(name = '旧单文件模板') {
  const project = createProject(name);
  const folder = createContentFolder(project, '界面与逻辑')!;
  project.resourceSettings!.syncFolders = false;
  project.ui.customPages.push({ id: 'confirmation_fixture', name: '确认对话框', modal: true, components: [
    { id: 'confirm_owner', objectRoot: true, kind: 'panel', page: 'custom', name: '确认文字', text: '', x: .1, y: .2, width: .8, height: .1 },
    { id: 'confirm_label', objectId: 'confirm_owner', kind: 'text', page: 'custom', text: '磁盘中的确认文字', x: 0, y: 0, width: 1, height: 1 },
  ] });
  const event = createUiEventGraph(project, 'confirmation_fixture', '确认页事件');
  const clip = createUiAnimationClip(project, 'confirmation_fixture');
  addUiAnimationTrack(clip, project.ui.customPages[0].components.find(item => item.id === 'confirm_label')!, 'opacity');
  const animation = saveUiAnimationPresetDraft(project, newUiAnimationPresetDraft(project));
  const prefab = createUiPrefab(project, 'confirmation_fixture', ['confirm_owner'], '确认文字预制体');
  const blueprint = createBlueprintGraph('function', '作者蓝图');
  const component = createBlueprintGraph('function', '作者组件');
  component.componentDefinition = { version: 2 };
  const timeline = { ...createBlueprintGraph('effect', '演出时间轴'), timelineComponent: true };
  project.blueprints.push(blueprint, component);
  project.timelinePresets = [timeline];
  project.characters.push({ id: 'lead', name: '主角', color: '#aabbcc', expressions: [] });
  project.parameterSets = [{ id: 'shared_params', name: '共享参数', kind: 'story' }];
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 7, persistent: false, parameterSetId: 'shared_params' });
  const game = applyInvestigationScene(project, makeInvestigationSceneDraft('互动场景'));
  saveEditorPage(project, { id: 'scene_editor', name: '场景编辑页', kind: 'gamePresets', presetIds: [game.id] });
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '游戏运行时常驻对象', objects: [] };
  requireProjectFormat(project, 38);
  const keys = ['ui-page:confirmation_fixture', 'parameterSet:shared_params', 'character:lead', graphResourceKey(blueprint), graphResourceKey(component), graphResourceKey(timeline), `prefab:${prefab.id}`, `animationPreset:${animation.id}`, 'editorPage:scene_editor', 'gameRuntime:game_runtime'];
  moveContentSelection(project, keys, folder);
  project.contentBrowser!.assignments[`animationPreset:${animation.id}`] = folder;
  return { project: withStoredTextFormat(project), folder, keys, event, clip };
}
