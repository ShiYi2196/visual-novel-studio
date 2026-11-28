import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema } from '../src/core/model';
import { uiStageDisplayProjectFormat } from '../src/core/project-format';
import { uiComponentTargetLabels } from '../src/core/ui-component-targets';
import { resolveUiControllerPage, uiControllerChoices, uiControllerTargetMatches } from '../src/core/ui-controller-routes';
import { captureUiControllerLogic, mergeUiControllerLogic, parseUiControllerLogic, serializeUiControllerLogic } from '../src/core/ui-controller-sharing';
import { addUiObjectComponent, addUiObjectStageDisplay, insertUiObject, removeUiObjectComponent, setUiObjectStageDisplayFit, uiObjectMembers, uiObjectStageDisplayProblem } from '../src/core/ui-objects';
import { isUiStageDisplayActive } from '../src/core/ui-stage-display';

const say = 'ui:say';
const receiver = { kind: 'stageDisplay' } as const;

test('installing a stage display attaches one ordinary panel, without selecting a source or editing old stage settings', () => {
  const project = createProject(), holder = insertUiObject(project, say, undefined, { name: '演出容器', x: .25, width: .45 });
  project.ui.pages = { say: { stageViewport: { x: .1, y: .2, width: .3, height: .4, fit: 'cover' } } };
  const oldPages = structuredClone(project.ui.pages), oldHolder = structuredClone(holder);
  assert.equal(uiObjectStageDisplayProblem(project, say, holder.id), undefined);
  const display = addUiObjectStageDisplay(project, say, holder.id);
  assert.deepEqual(holder, oldHolder);
  assert.deepEqual(project.ui.pages, oldPages);
  assert.deepEqual(uiObjectMembers(project.ui.components, holder.id), [display]);
  assert.equal(display.name, '演出显示');
  assert.deepEqual([display.kind, display.objectId, display.x, display.y, display.width, display.height], ['panel', holder.id, 0, 0, 1, 1]);
  assert.equal(display.controller, undefined);
  assert.deepEqual(display.stageDisplay, { version: 1, fit: 'contain' });
  assert.equal(isUiStageDisplayActive(resolveUiControllerPage(project, project.ui.components, say).components.find(item => item.id === display.id)), false);
  assert.equal(project.schemaVersion, uiStageDisplayProjectFormat);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(reopened.ui.components.find(item => item.id === display.id)?.stageDisplay, display.stageDisplay);
  assert.throws(() => projectSchema.parse({ ...project, schemaVersion: 15 }), /工程格式 16/);
});

test('same-name stage receivers are distinguishable and ordinary or foreign panels cannot be connected', () => {
  const project = createProject(), firstHolder = insertUiObject(project, say, undefined, { name: '放映框' }), nextHolder = insertUiObject(project, say, undefined, { name: '放映框' });
  const panel = addUiObjectComponent(project, say, firstHolder.id, 'image', { name: '演出显示' });
  const first = addUiObjectStageDisplay(project, say, firstHolder.id), next = addUiObjectStageDisplay(project, say, nextHolder.id);
  const other = insertUiObject(project, 'ui:main');
  const foreign = addUiObjectStageDisplay(project, 'ui:main', other.id);
  const page = effectiveUiComponents(project.ui).filter(item => item.page === 'say');
  const labels = new Map(uiComponentTargetLabels(page).map(({ component, label }) => [component.id, label]));
  assert.match(labels.get(panel.id)!, /演出显示（图像）/);
  assert.match(labels.get(first.id)!, /放映框 \/ 演出显示 #1$/);
  assert.match(labels.get(next.id)!, /放映框 \/ 演出显示 #2$/);
  const candidates = page.filter(item => uiControllerTargetMatches(project, receiver, item, page, say));
  assert.deepEqual(candidates.map(item => item.id), [first.id, next.id]);
  assert.equal(uiControllerTargetMatches(project, receiver, foreign, page, say), false);
});

test('fit changes make a scheme-local override and cannot mutate a locked component', () => {
  const project = createProject(), holder = insertUiObject(project, say);
  const display = addUiObjectStageDisplay(project, say, holder.id);
  project.ui.instances = [{ id: 'variant', name: '另一套界面', components: [] }];
  project.ui.activeInstanceId = 'variant';
  setUiObjectStageDisplayFit(project, say, display.id, 'contain');
  assert.equal(project.ui.instances[0].components.length, 0, 'no-op edits must not detach inherited configuration');
  setUiObjectStageDisplayFit(project, say, display.id, 'cover');
  assert.equal(display.stageDisplay?.fit, 'contain');
  const override = project.ui.instances[0].components[0];
  assert.deepEqual(override, { ...display, stageDisplay: { version: 1, fit: 'cover' } });
  holder.editor = { locked: true };
  assert.throws(() => setUiObjectStageDisplayFit(project, say, display.id, 'contain'), /解锁/);
  assert.equal(override.stageDisplay?.fit, 'cover');
});

test('explicit route controls the receiver, prevents removal while linked, and shares as an unconnected slot', () => {
  const project = createProject(), holder = insertUiObject(project, say), controller = insertUiObject(project, say);
  const display = addUiObjectStageDisplay(project, say, holder.id);
  controller.controller = { version: 1, routes: [{ ...receiver, targetId: display.id }] };
  const connected = resolveUiControllerPage(project, project.ui.components, say);
  assert.deepEqual(connected.problems, []);
  assert.equal(isUiStageDisplayActive(connected.components.find(item => item.id === display.id)), true);
  const before = structuredClone(project);
  assert.throws(() => removeUiObjectComponent(project, say, display.id), /页面控制器.*演出显示.*清除引用/);
  assert.deepEqual(project, before);
  const shared = serializeUiControllerLogic(captureUiControllerLogic(project, 'say', controller.controller, say));
  assert.doesNotMatch(shared, new RegExp(display.id));
  const otherScheme = createProject();
  const open = mergeUiControllerLogic(otherScheme, 'say', undefined, parseUiControllerLogic(shared), new Map(), say);
  assert.deepEqual(open, { version: 1, routes: [], openSlots: [receiver] });
  controller.controller = open;
  removeUiObjectComponent(project, say, display.id);
  assert.deepEqual(uiObjectMembers(project.ui.components, holder.id), []);
  assert.ok(project.ui.components.includes(holder));
});

test('custom pages can add the display source, but repeated rows or a non-object component cannot install it', () => {
  const project = createProject(), pageId = 'custom_stage';
  project.ui.customPages.push({ id: pageId, name: '独立演出页', modal: true, components: [] });
  const owner = insertUiObject(project, pageId), repeated = insertUiObject(project, pageId, undefined, { parentId: owner.id });
  const stage = addUiObjectStageDisplay(project, pageId, owner.id);
  assert.equal(stage.page, 'custom');
  assert.ok(uiControllerChoices(project, 'custom', pageId).some(choice => choice.key === 'stageDisplay'));
  repeated.repeat = { source: 'history' };
  const child = insertUiObject(project, pageId, undefined, { parentId: repeated.id });
  const before = structuredClone(project);
  assert.match(uiObjectStageDisplayProblem(project, pageId, child.id)!, /按数据重复/);
  assert.throws(() => addUiObjectStageDisplay(project, pageId, child.id), /按数据重复/);
  assert.throws(() => addUiObjectComponent(project, pageId, owner.id, 'text', { stageDisplay: { version: 1, fit: 'contain' } }), /添加演出显示组件/);
  assert.deepEqual(project, before);
});
