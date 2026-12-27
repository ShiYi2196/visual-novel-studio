import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, usesUiComponentContexts, withAuthorWorkflowFormat } from '../src/core/project-format';
import { uiComponentContextAvailable, uiComponentContextRole } from '../src/core/ui-component-context';
import { dialogueDisplayDefinition, dialogueDisplayMount } from '../src/core/ui-dialogue-display';
import { evaluateUiValueStack, uiValueSourceDesignContext } from '../src/core/ui-value-source';
import type { UiValueStack } from '../src/core/ui-value-stack-schema';
import { musicRoomEntries, musicCollectionView } from '../src/core/music-preview';
import { insertUiObjectRecipe, uiObjectRecipeProblem } from '../src/core/ui-object-recipes';
import { templatePage, uiSliderSlotProblem } from '../src/core/ui-object-authoring';
import { addUiObjectComponent, insertUiObject, removeUiObjectComponent, uiObjectComponentOptions, uiObjectMembers, uiObjectRoot } from '../src/core/ui-objects';
import { systemPresenterFixture } from './fixtures/system-presenter-hosts';

const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'text', page: 'custom', text: '', x: .1, y: .1, width: .8, height: .2, ...patch });

test('音量行和重新添加的滑条均可跨页使用，仍保护原生槽位和输入层级', () => {
  for (const pageId of ['ui:main', 'plain']) {
    const project = createProject();
    project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [] });
    assert.equal(uiObjectRecipeProblem(project, pageId, 'volumeRow'), undefined);
    const owner = insertUiObjectRecipe(project, pageId, 'volumeRow', { preference: 'voiceVolume' });
    const components = templatePage(project, pageId)!.components;
    const slider = components.find(item => item.kind === 'preference')!;
    const child = uiObjectRoot(components, slider.id)!;
    assert.equal(child.parentId, owner.id);
    assert.equal(slider.preference, 'voiceVolume');
    assert.match(uiSliderSlotProblem(project, pageId, slider.id, 'voiceVolume') ?? '', /仅设置页/);
    removeUiObjectComponent(project, pageId, slider.id);
    const available = uiObjectComponentOptions(project, pageId, child.id).find(item => item.kind === 'preference');
    assert.ok(available && !available.problem);
    const added = addUiObjectComponent(project, pageId, child.id, 'preference', { preference: 'voiceVolume' });
    assert.notEqual(added.id, slider.id);
    assert.match(uiObjectComponentOptions(project, pageId, child.id).find(item => item.kind === 'button')?.problem ?? '', /只能有一个接收输入/);
    assert.throws(() => addUiObjectComponent(project, pageId, child.id, 'button'), /只能有一个接收输入/);
    assert.equal(project.schemaVersion, 43);
    const saved = projectSchema.parse(project);
    assert.equal(saved.schemaVersion, 43);
    assert.equal(uiObjectMembers(templatePage(saved, pageId)!.components, child.id)[0].preference, 'voiceVolume');
  }
});

test('普通页面音乐列表的曲目进入共享播放目录，不需要先在剧情或音乐室使用', () => {
  const project = createProject(); project.schemaVersion = 43;
  project.assets = [{ id: 'local_music', name: '独立曲目', kind: 'audio', path: 'assets/local.wav' }];
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [] });
  const owner = insertUiObject(project, 'plain', 'musicTrackList', { list: { assetIds: ['local_music'] } });
  const [music] = uiObjectMembers(project.ui.customPages[0].components, owner.id);
  assert.deepEqual(musicRoomEntries(project).map(asset => asset.id), ['local_music']);
  assert.deepEqual(musicCollectionView(project, music).entries.map(asset => asset.id), ['local_music']);
});

test('运行需求由组件声明而非所属页面决定，缺少请求不生成数据', () => {
  for (const page of ['main', 'say', 'preferences', 'custom'] as const) {
    for (const [kind, role] of [['choiceList', 'choice'], ['saveSlots', 'save'], ['chapterTitle', 'chapterTitle'], ['keyboard', 'keyboard']] as const) {
      const value = component('view', { page, kind });
      assert.equal(uiComponentContextRole(value), role);
      assert.equal(uiComponentContextAvailable(value, {}), false);
      assert.equal(uiComponentContextAvailable(value, { role }), true);
      assert.equal(uiComponentContextAvailable(value, { role: 'say' }), false);
    }
    for (const kind of ['historyList', 'galleryGrid', 'musicTrackList', 'preference', 'text'] as const) assert.equal(uiComponentContextAvailable(component('global', { page, kind }), {}), true);
    assert.equal(uiComponentContextAvailable(component('words', { page, binding: 'dialogue' }), {}), false);
    assert.equal(uiComponentContextAvailable(component('words', { page, binding: 'speaker' }), { role: 'say' }), true);
  }
  assert.equal(uiComponentContextAvailable(component('slot', { kind: 'saveSlots', saveMode: 'load' }), { role: 'save', saveMode: 'save' }), false);
  assert.equal(uiComponentContextAvailable(component('slot', { kind: 'saveSlots', saveMode: 'load' }), { role: 'save', saveMode: 'load' }), true);
  assert.equal(uiComponentContextAvailable(component('keyboard', { kind: 'keyboard' }), { minigame: true }), true);
});

test('旧作品和原系统呈现不升级；跨页面控件实际使用才需43', () => {
  const old = createProject();
  assert.equal(pageAndBindingFormat(old), 1);
  assert.equal(usesUiComponentContexts(createAuthoringProject()), false);
  assert.equal(usesUiComponentContexts(systemPresenterFixture()), false);
  insertUiObject(old, 'ui:main', 'historyList');
  old.schemaVersion = 13;
  assert.equal(usesUiComponentContexts(old), true);
  assert.equal(pageAndBindingFormat(old), 43);
  assert.equal(projectSchema.safeParse(old).success, false);
  assert.equal(projectSchema.parse(withAuthorWorkflowFormat(old)).schemaVersion, 43);
});

test('组件定义的实际挂载路线及显式剧情页面也检测跨页格式', () => {
  const project = createProject();
  const graph = dialogueDisplayDefinition(project);
  project.blueprints.push(graph);
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [] });
  const owner = insertUiObject(project, 'plain');
  const body = addUiObjectComponent(project, 'plain', owner.id, 'text');
  owner.scriptBehaviors = [dialogueDisplayMount(graph.id, 'display', body.id)];
  assert.equal(usesUiComponentContexts(project), true);
  owner.scriptBehaviors = [];
  assert.equal(usesUiComponentContexts(project), false);
  project.ui.clickPlans = [{ id: 'story', name: '播放', version: 1, steps: [{ id: 'play', kind: 'playStory', nodeId: project.nodes[1].id, dialoguePageId: 'plain', mode: 'call' }] }];
  assert.equal(usesUiComponentContexts(project), true);
});

test('确认文字在普通页为空，真实请求按实例读取，支持确认请求上下文', () => {
  const project = createProject();
  const stack: UiValueStack = { version: 1, type: 'string', base: { kind: 'content', binding: 'confirmation' } };
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [] });
  insertUiObject(project, 'plain', 'text', { propertyControls: { text: { mode: 'follow', stack } } });
  assert.equal(pageAndBindingFormat(project), 43);
  project.schemaVersion = 43;
  const page = { id: 'plain', instance: 1, inputs: { message: '普通输入不是确认请求' }, variables: {} };
  assert.equal(evaluateUiValueStack(project, stack, { page }), '');
  assert.equal(evaluateUiValueStack(project, stack), '');
  assert.equal(evaluateUiValueStack(project, stack, uiValueSourceDesignContext(project, { pageId: 'plain' })), '');
});
