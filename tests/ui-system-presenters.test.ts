import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { localComponentSourcesProjectFormat, systemPagesProjectFormat } from '../src/core/project-format';
import { uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { hasUiPresenterWiring, pageSupportsSystemRole, pageSystemRoles, systemPageTarget, uiSystemPresenterMountProblem } from '../src/core/ui-system-presenters';
import { addUiObjectComponent, uiObjectComponentOptions } from '../src/core/ui-objects';
import { uiStoryPlaybackProblems } from '../src/core/ui-story-playback-target';

const root = (id: string): UiComponent => ({ id, page: 'custom', kind: 'panel', objectRoot: true, name: '对白区域', text: '', x: 0, y: 0, width: 1, height: 1 });

test('自定义页面的系统呈现用途选择目标，并回退到内置页面', () => {
  const project = createProject('presenter');
  const host = root('host');
  project.ui.customPages.push({ id: 'custom_say', name: '我的对白', components: [host], modal: true });
  assert.equal(systemPageTarget(project, 'say'), 'ui:say');
  host.scriptBehaviors = [{ id: 'presenter', graphId: '', event: 'show', builtin: { type: 'systemPresenter', version: 1, fields: { role: 'say' } }, inputs: {} }];
  assert.equal(pageSupportsSystemRole(project, 'custom_say', 'say'), true);
  project.ui.systemPageDefaults = { say: 'custom_say' };
  assert.equal(systemPageTarget(project, 'say'), 'custom_say');
  assert.equal(uiBuiltinFieldProblem(project, host, host.scriptBehaviors[0].builtin!, [host]), undefined);
});

test('系统呈现结构由对白框分配文字目标，继续按钮直接执行动作', () => {
  const project = createProject('presenter');
  const host = root('host');
  project.ui.customPages.push({ id: 'custom_say', name: '我的对白', components: [host], modal: true });
  addUiSystemPresenter(project, 'custom_say', host.id, 'say', true);
  const page = project.ui.customPages[0];
  const result = resolveUiControllerPage(project, page.components, 'custom_say');
  assert.deepEqual(result.problems, []);
  assert.ok(page.components.filter(item => item.controller).every(item => hasUiPresenterWiring(item, page.components)));
  assert.deepEqual(result.behaviorRoutes?.map(item => [item.owner.name, item.route.kind === 'text' && item.route.binding]), [['对白窗口', 'dialogue'], ['对白窗口', 'speaker']]);
  assert.ok(page.components.some(component => component.kind === 'button' && component.action === 'advanceDialogue'));
  assert.ok(page.components.some(item => item.imageMode === 'color'));
  assert.equal(project.schemaVersion, localComponentSourcesProjectFormat);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: systemPagesProjectFormat }).success, false);
  assert.doesNotThrow(() => projectSchema.parse(project));
});

test('连接现有对象只添加对白显示，不猜测正文或发言人，也不接管按钮', () => {
  const project = createProject('presenter');
  const host = root('host');
  const text: UiComponent = { id: 'manual_text', page: 'custom', kind: 'text', objectId: host.id, name: '手动正文', text: '', x: 0, y: 0, width: 1, height: 1 };
  const button: UiComponent = { id: 'manual_button', page: 'custom', kind: 'button', objectId: host.id, name: '手动按钮', text: '按钮', x: 0, y: 0, width: 1, height: 1 };
  project.ui.customPages.push({ id: 'custom_manual', name: '手动接线', components: [host, text, button], modal: true });
  addUiSystemPresenter(project, 'custom_manual', host.id, 'say', false);
  assert.deepEqual(pageSystemRoles(project, 'custom_manual'), ['say']);
  assert.equal(host.controller, undefined);
  assert.equal(host.scriptBehaviors?.length, 2);
  assert.deepEqual(host.scriptBehaviors?.find(instance => instance.definition)?.inputs, {});
  const result = resolveUiControllerPage(project, project.ui.customPages[0].components, 'custom_manual');
  assert.deepEqual(result.problems.map(problem => problem.message), ['请选择“台词文字”的同页目标。']);
  assert.equal(result.components.find(component => component.id === text.id)?.binding, undefined);
  assert.equal(result.components.find(component => component.id === button.id)?.action, undefined);
  assert.equal(project.schemaVersion, systemPagesProjectFormat);
  assert.doesNotThrow(() => projectSchema.parse(project));
});

test('对象添加菜单不依赖系统用途，设置和历史组件仍保留各自能力', () => {
  const project = createProject('能力与对象添加');
  const host = root('host'), slider = root('slider'), list = root('list'), pageId = 'reader';
  project.ui.customPages.push({ id: pageId, name: '阅读', components: [host, slider, list], modal: true });
  const available = (owner: string, kind: UiComponent['kind']) => uiObjectComponentOptions(project, pageId, owner).find(option => option.kind === kind)?.problem;
  assert.equal(available(list.id, 'historyList'), undefined);
  assert.deepEqual(pageSystemRoles(project, pageId), []);
  addUiSystemPresenter(project, pageId, host.id, 'preferences', false);
  addUiSystemPresenter(project, pageId, host.id, 'history', false);
  assert.equal(available(slider.id, 'preference'), undefined);
  assert.equal(available(list.id, 'historyList'), undefined);
  assert.equal(addUiObjectComponent(project, pageId, slider.id, 'preference').preference, 'musicVolume');
  assert.equal(addUiObjectComponent(project, pageId, list.id, 'historyList').objectId, list.id);
  assert.equal(available(host.id, 'galleryGrid'), undefined);
  assert.doesNotThrow(() => projectSchema.parse(project));
});

test('停用、祖先停用、重复编号和重复列表行不提供系统呈现能力', () => {
  const project = createProject('presenter');
  const disabled = root('disabled');
  disabled.active = false;
  disabled.scriptBehaviors = [{ id: 'presenter_disabled', graphId: '', event: 'show', builtin: { type: 'systemPresenter', version: 1, fields: { role: 'say' } }, inputs: {} }];
  const parent = root('parent');
  parent.active = false;
  const nested: UiComponent = { ...root('nested'), parentId: parent.id, scriptBehaviors: [{ id: 'presenter_nested', graphId: '', event: 'show', builtin: { type: 'systemPresenter', version: 1, fields: { role: 'choice' } }, inputs: {} }] };
  const repeated: UiComponent = { ...root('repeated'), repeat: { source: 'choices' }, scriptBehaviors: [{ id: 'presenter_repeated', graphId: '', event: 'show', builtin: { type: 'systemPresenter', version: 1, fields: { role: 'save' } }, inputs: {} }] };
  const repeatedChild: UiComponent = { ...root('repeated_child'), parentId: repeated.id, scriptBehaviors: [{ id: 'presenter_repeated_child', graphId: '', event: 'show', builtin: { type: 'systemPresenter', version: 1, fields: { role: 'save' } }, inputs: {} }] };
  const duplicate = { ...root('duplicate') };
  const components = [disabled, parent, nested, repeated, repeatedChild, duplicate, { ...duplicate }];
  project.ui.customPages.push({ id: 'custom_invalid', name: '无效呈现', components, modal: true });
  assert.deepEqual(pageSystemRoles(project, 'custom_invalid'), []);
  assert.equal(pageSupportsSystemRole(project, 'custom_invalid', 'say'), false);
  assert.match(uiSystemPresenterMountProblem(disabled, components)!, /停用/);
  assert.match(uiSystemPresenterMountProblem(repeatedChild, components)!, /重复/);
  assert.match(uiSystemPresenterMountProblem(duplicate, components)!, /重复/);
  assert.equal(systemPageTarget(project, 'say'), 'ui:say');
});

test('停用内置宿主不会被全局默认页复活，显式剧情页仍可单独使用', () => {
  const project = createProject('presenter');
  const pages = (['say', 'choice', 'messageBox'] as const).map(role => {
    const pageId = `custom_${role}`;
    const host = root(`host_${role}`);
    project.ui.customPages.push({ id: pageId, name: pageId, components: [host], modal: true });
    addUiSystemPresenter(project, pageId, host.id, role, true);
    return [role, pageId] as const;
  });
  project.ui.systemPageDefaults = Object.fromEntries(pages);
  project.ui.disabledPages = ['say', 'choice', 'messageBox'];

  for (const [role, pageId] of pages) {
    assert.equal(pageSupportsSystemRole(project, pageId, role), true);
    assert.equal(systemPageTarget(project, role), `ui:${role}`);
  }

  const passage = { id: 'explicit_story', sceneId: project.scenes[0]!.id, name: '显式剧情', kind: 'passage' as const, x: 0, y: 0, lines: [] };
  project.nodes.push(passage);
  assert.deepEqual(uiStoryPlaybackProblems(project, { nodeId: passage.id, dialoguePageId: 'custom_say', mode: 'call' }), []);
  assert.deepEqual(project.ui.systemPageDefaults, Object.fromEntries(pages));
});

