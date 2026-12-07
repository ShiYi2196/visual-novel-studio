import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { dialogueDisplayDefinition, dialogueDisplayMount, isDialogueDisplayDefinition } from '../src/core/ui-dialogue-display';
import { adoptExistingDialogueTargets, existingDialogueTargets } from '../src/core/ui-dialogue-display-adoption';
import { localButtonActionCandidate, moveActionToButton } from '../src/core/ui-local-button-action';
import { attachRouteComponent } from '../scripts/lib/route-component-fixture';
import { uiComponentRouteNodeProblems } from '../src/core/ui-behavior-graph';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { indexUiAuthorRoutes } from '../src/core/ui-author-routes';
import { dialoguePreviewBody } from '../src/core/dialogue-ui-preview';
import { uiActionGroups } from '../src/core/ui-action-authoring';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { placeSystemUiPrefab, systemPrefabPlacementProblem } from '../src/core/ui-system-prefab-placement';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { mutateProject } from '../src/core/project-mutation';

const dialoguePage = (project: Project) => project.ui.components.filter(item => item.page === 'say');

test('新对白框的两个目标属于可编辑蓝图，预演、反向定位、可选发言人及序列化一致', () => {
  const project = projectSchema.parse(createAuthoringProject());
  const graph = project.blueprints.find(isDialogueDisplayDefinition)!;
  assert.deepEqual(uiComponentRouteNodeProblems(graph), []);
  assert.equal(graph.links.length, 2);
  const peers = dialoguePage(project), owner = peers.find(item => item.name === '对白窗口')!;
  const mount = owner.scriptBehaviors![0];
  assert.equal(mount.graphId, graph.id);
  const body = dialoguePreviewBody(project)!;
  const links = indexUiAuthorRoutes(project, peers, 'ui:say').get(body.id)!;
  assert.deepEqual(links.map(link => [link.owner.id, link.behavior?.behaviorId, link.behavior?.pinId]), [[owner.id, mount.id, 'body']]);
  assert.ok(peers.every(item => !item.binding && !item.controller?.routes.some(route => route.kind === 'text')));
  delete mount.inputs.speaker;
  const view = resolveUiControllerPage(project, peers, 'ui:say');
  assert.deepEqual(view.problems, []);
  assert.ok(!view.components.some(item => item.binding === 'speaker'));
  delete mount.inputs.body;
  assert.match(resolveUiControllerPage(project, peers, 'ui:say').problems[0].message, /台词文字/);
  assert.equal(dialoguePreviewBody(project), undefined);
});

test('只读放置预检不登记定义；同名或同编号旧图不被替换；拒绝历史操作不遗留蓝图', () => {
  const project = createProject();
  const occupied = dialogueDisplayDefinition(project);
  occupied.componentDefinition!.routes!.body = { kind: 'text', binding: 'title' };
  project.blueprints.push(occupied);
  const source = JSON.stringify(project);
  assert.equal(systemPrefabPlacementProblem(project, 'say', 'ui:say'), undefined);
  assert.equal(JSON.stringify(project), source);
  placeSystemUiPrefab(project, 'say', 'ui:say');
  const fresh = project.blueprints.find(isDialogueDisplayDefinition)!;
  assert.notEqual(fresh.id, occupied.id); assert.notEqual(fresh.name, occupied.name);
  assert.equal(JSON.stringify(project.blueprints[0]), JSON.stringify(occupied));
  assert.equal(dialogueDisplayDefinition(project), fresh);
  assert.deepEqual(resolveUiControllerPage(project, dialoguePage(project), 'ui:say').problems, []);
  const previous = JSON.stringify(project);
  assert.throws(() => placeSystemUiPrefab(project, 'say', 'ui:say'));
  assert.equal(JSON.stringify(project), previous);
});

test('新自定义对白页共享定义却不共享目标，普通页也可配置继续操作', () => {
  const project = createAuthoringProject();
  project.ui.customPages.push({ id: 'reader', name: '阅读', modal: true, components: [] });
  const root = insertUiObject(project, 'reader');
  const button = addUiObjectComponent(project, 'reader', root.id, 'button');
  const options = () => uiActionGroups(project, button, 'reader').flatMap(group => group.actions);
  assert.ok(options().includes('advanceDialogue'));
  addUiSystemPresenter(project, 'reader', root.id, 'say', true);
  assert.ok(options().includes('advanceDialogue'));
  const page = project.ui.customPages.find(candidate => candidate.id === 'reader')!, view = resolveUiControllerPage(project, page.components, page.id);
  assert.deepEqual(view.problems, []);
  assert.notEqual(view.components.find(item => item.binding === 'dialogue')!.id, dialoguePreviewBody(project)!.id);
  assert.equal(project.blueprints.filter(isDialogueDisplayDefinition).length, 1);
});

function oldPage() {
  const project = createProject(), graph = dialogueDisplayDefinition(project); project.blueprints.push(graph);
  const host = insertUiObject(project, 'ui:say');
  host.scriptBehaviors = [dialogueDisplayMount(graph.id, 'display')];
  for (const binding of ['speaker', 'dialogue'] as const) {
    const receiver = insertUiObject(project, 'ui:say');
    const text = addUiObjectComponent(project, 'ui:say', receiver.id, 'text', { text: '原文', style: { fontSize: 29 } });
    receiver.controller = { version: 1, routes: [{ kind: 'text', binding, targetId: text.id }] };
  }
  return { project, host };
}

test('明确接入原文字保留两个对象、样式与设计值；锁定时绝不移走半套接线', () => {
  const { project, host } = oldPage(), source = JSON.stringify(project);
  const result = mutateProject(project, draft => adoptExistingDialogueTargets(draft, 'ui:say', host.id, 'display'));
  const texts = (work: Project) => dialoguePage(work).filter(item => item.kind === 'text');
  assert.deepEqual(texts(result), texts(project));
  assert.equal(JSON.stringify(project), source);
  assert.deepEqual(resolveUiControllerPage(result, dialoguePage(result), 'ui:say').problems, []);
  assert.equal(dialoguePreviewBody(result)?.id, dialoguePreviewBody(project)?.id);
  const legacy = dialoguePage(project).filter(item => item.controller); legacy[1].editor = { locked: true };
  const locked = JSON.stringify(project);
  assert.equal(existingDialogueTargets(project, 'ui:say', host.id, 'display'), undefined);
  assert.throws(() => adoptExistingDialogueTargets(project, 'ui:say', host.id, 'display'));
  assert.equal(JSON.stringify(project), locked);
});

test('同对象旧退出操作可收回，保留按钮身份；跨对象、停用、锁定、有后备动作及多目标不能转换', () => {
  const project = createProject(), owner = insertUiObject(project, 'ui:main');
  const click = addUiObjectComponent(project, 'ui:main', owner.id, 'button'); delete click.action;
  const route = { kind: 'action', action: 'quit', targetId: click.id } as const;
  owner.controller = { version: 1, routes: [route] };
  const result = mutateProject(project, draft => moveActionToButton(draft, 'ui:main', click.id, 'quit'));
  assert.equal(result.ui.components.find(item => item.id === click.id)?.action, 'quit');
  assert.equal(result.ui.components.find(item => item.id === owner.id)?.controller, undefined);
  assert.equal(owner.controller!.routes.length, 1);
  for (const change of [(target: UiComponent) => { target.controller!.enabled = false; }, (target: UiComponent) => { target.editor = { locked: true }; },
    (target: UiComponent) => { target.controller!.openSlots = [{ kind: 'action', action: 'load' }]; }]) {
    const guarded = mutateProject(project, draft => change(draft.ui.components.find(item => item.id === owner.id)!));
    assert.equal(localButtonActionCandidate(guarded, 'ui:main', click.id), undefined);
  }
  click.action = 'start'; assert.equal(localButtonActionCandidate(project, 'ui:main', click.id), undefined); delete click.action;
  const remote = insertUiObject(project, 'ui:main'); remote.controller = owner.controller; delete owner.controller;
  assert.equal(localButtonActionCandidate(project, 'ui:main', click.id), undefined);
});

test('按钮只取回自身简单组件的操作；共享定义、其他实例及暂时停用的竞争接线受保护', () => {
  const project = createProject();
  const makeButton = () => {
    const owner = insertUiObject(project, 'ui:main');
    const button = addUiObjectComponent(project, 'ui:main', owner.id, 'button');
    delete button.action;
    return { owner, button };
  };
  const first = makeButton(), second = makeButton();
  const peers = project.ui.components.filter(item => item.page === 'main');
  const route = { kind: 'action', action: 'quit', targetId: first.button.id } as const;
  attachRouteComponent(project, first.owner, [route]);
  const instance = first.owner.scriptBehaviors![0];
  const [pinId] = Object.keys(instance.inputs);
  second.owner.scriptBehaviors = [{ ...instance, id: 'other_quit_mount', inputs: { [pinId]: { source: 'component', componentId: second.button.id } } }];
  const dormant = mutateProject(project, draft => {
    const owner = draft.ui.components.find(item => item.id === first.owner.id)!;
    owner.controller = { version: 1, enabled: false, routes: [route] };
  });
  const unchanged = JSON.stringify(dormant);
  assert.equal(localButtonActionCandidate(dormant, 'ui:main', first.button.id), undefined);
  assert.throws(() => moveActionToButton(dormant, 'ui:main', first.button.id, 'quit'));
  assert.equal(JSON.stringify(dormant), unchanged);
  const converted = mutateProject(project, draft => moveActionToButton(draft, 'ui:main', first.button.id, 'quit'));
  assert.deepEqual(converted.blueprints, project.blueprints);
  assert.deepEqual(converted.ui.components.find(item => item.id === second.owner.id), second.owner);
  assert.equal(converted.ui.components.find(item => item.id === first.owner.id)?.scriptBehaviors, undefined);
  const effective = resolveUiControllerPage(converted, converted.ui.components.filter(item => item.page === 'main'), 'ui:main');
  assert.deepEqual(effective.problems, []);
  assert.equal(effective.components.find(item => item.id === first.button.id)?.action, 'quit');
  assert.equal(effective.components.find(item => item.id === second.button.id)?.action, 'quit');
  assert.deepEqual([...effective.actionTargets!], [second.button.id]);
});
