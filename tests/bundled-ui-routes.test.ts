import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledDialoguePresentationId, bundledDialogueRoutes, migrateBundledUiRoutes } from '../scripts/lib/bundled-ui-routes';
import type { BundledUiObjectMap } from '../scripts/lib/bundled-ui-objects';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { setStageViewport, stageViewport } from '../src/core/stage-viewport';
import { uiControlDefinition } from '../src/core/ui-control-properties';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { isUiStageDisplayActive } from '../src/core/ui-stage-display';
import { uiScriptTextTargetIds } from '../src/core/ui-component-targets';
import { uiBehaviorIsRouteOnly } from '../src/core/ui-behavior-definition';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { compileProject } from '../src/runtime/compiler';

function object(id: string, page: UiComponent['page'], geometry: Partial<Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>> = {}): UiComponent {
  return { id, page, kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, ...geometry };
}

function attach(owner: UiComponent, suffix: string, properties: Partial<UiComponent>): UiComponent {
  return { id: `${owner.id}_${suffix}`, page: owner.page, objectId: owner.id, kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...properties };
}

function finish(project: Project, original = structuredClone(project), ids: BundledUiObjectMap = new Map()) {
  migrateBundledUiRoutes(project, ids, original);
  const checked = projectSchema.safeParse(JSON.parse(JSON.stringify(project)));
  assert.ok(checked.success, checked.success ? undefined : checked.error.message);
  const resolved = resolveUiControllerProject(checked.data);
  assert.deepEqual(resolved.diagnostics, []);
  return resolved.project;
}

function dialogueAppearance(id: string, color: string) {
  const speaker = object(`${id}_name`, 'say', { x: .1, y: .73, width: .35, height: .08 });
  const body = object(`${id}_body`, 'say', { x: .1, y: .83, width: .8, height: .17 });
  return [speaker, attach(speaker, 'text', { kind: 'text', name: '说话人', binding: 'speaker', style: { textColor: color } }),
    body, attach(body, 'text', { kind: 'text', name: '台词', binding: 'dialogue', style: { textColor: color } })];
}

test('随附对白由一份定义连接不同外观，原来的绘制目标与内容等价', () => {
  const layouts = [['neutral', '#D3D5DB'], ['wayfarer', '#A47742']] as const;
  const results = layouts.map(([id, color]) => {
    const project = createProject(id);
    const original = dialogueAppearance(id, color);
    project.ui.components = [...original];
    const playback = finish(project);
    const definitions = project.blueprints.filter(graph => graph.id === bundledDialoguePresentationId);
    assert.equal(definitions.length, 1);
    assert.ok(uiBehaviorIsRouteOnly(definitions[0]));
    assert.ok(definitions[0].exposedInputs.every(pin => !pin.required && pin.defaultValue === undefined));
    assert.deepEqual(definitions[0].componentDefinition?.routes, bundledDialogueRoutes);
    const owner = project.ui.components.find(component => component.scriptBehaviors?.some(behavior => behavior.graphId === bundledDialoguePresentationId))!;
    assert.equal(owner.objectRoot, true);
    assert.deepEqual(owner.scriptBehaviors![0].inputs, { speaker: { source: 'component', componentId: original[1].id }, dialogue: { source: 'component', componentId: original[3].id } });
    assert.equal(project.ui.components.some(component => component.binding), false);
    assert.deepEqual(playback.ui.components.slice(0, original.length).map(component => JSON.parse(JSON.stringify(component))), original);
    assert.equal(playback.ui.components.some(isUiStageDisplayActive), false);
    assert.deepEqual(uiBehaviorPageDispatch(playback, playback.ui.components), { entries: new Map(), problems: [] });
    return { definition: definitions[0], targets: owner.scriptBehaviors![0].inputs };
  });
  assert.deepEqual(results[0].definition, results[1].definition);
  assert.notDeepEqual(results[0].targets, results[1].targets);
});

test('带同页覆盖的两套随附外观继承同一组逻辑身份，不保留重复的直连', () => {
  const project = createProject('双色外观');
  project.ui.components = dialogueAppearance('shared', '#D3D5DB');
  project.ui.instances = [{ id: 'night', name: '夜色外观', components: project.ui.components.map(component => component.kind === 'text'
    ? { ...component, style: { ...component.style, textColor: '#A47742' } } : { ...component }) }];
  const playback = finish(project);
  for (const instanceId of [undefined, 'night']) {
    const components = effectiveUiComponents({ ...playback.ui, activeInstanceId: instanceId });
    assert.deepEqual(components.filter(component => component.binding).map(component => [component.binding, component.style?.textColor]),
      [['speaker', instanceId ? '#A47742' : '#D3D5DB'], ['dialogue', instanceId ? '#A47742' : '#D3D5DB']]);
  }
  assert.equal(project.blueprints.filter(graph => graph.id === bundledDialoguePresentationId).length, 1);
});

test('专用列表、确认按钮与独立设置滑条接管后各只保留一份功能', () => {
  const project = createProject('列表与确认');
  project.ui.pages = { preferences: { layout: 'custom' }, messageBox: { layout: 'custom' } };
  const list = object('options', 'choice'), message = object('confirm_message', 'messageBox'), yes = object('confirm_yes', 'messageBox');
  const no = object('confirm_no', 'messageBox'), settings = object('volume', 'preferences');
  project.ui.components = [list, attach(list, 'view', { kind: 'choiceList', list: { itemHeight: 54, gapY: 12 } }),
    message, attach(message, 'text', { kind: 'text', binding: 'confirmation' }), yes, attach(yes, 'button', { kind: 'button', action: 'confirmYes' }),
    no, attach(no, 'button', { kind: 'button', action: 'confirmNo' }), settings, attach(settings, 'slider', { kind: 'preference', preference: 'musicVolume', slider: { showPercentage: true } })];
  const before = structuredClone(project), playback = finish(project);
  assert.equal(project.ui.components.some(component => component.kind === 'choiceList' || component.binding || component.action || component.preference), false);
  assert.deepEqual(playback.ui.components.filter(component => component.kind === 'choiceList').map(component => component.list), [{ itemHeight: 54, gapY: 12 }]);
  assert.equal(playback.ui.components.filter(component => component.action === 'confirmYes').length, 1);
  assert.equal(playback.ui.components.filter(component => component.action === 'confirmNo').length, 1);
  assert.deepEqual(nativeConfirmationSlots(playback.ui.components), { message: false, yes: false, no: false });
  assert.deepEqual(uiControlDefinition(playback, playback.ui.components.find(component => component.id === 'volume_slider')!),
    uiControlDefinition(before, before.ui.components.find(component => component.id === 'volume_slider')!));
});

test('旧全屏、静态矩形和对象几何保持原回退，新演出接线只由显式的目标激活', () => {
  const project = createProject('舞台');
  const frame = object('frame', 'say', { x: .1, y: .1, width: .7, height: .55 });
  project.ui.components = [...dialogueAppearance('look', '#D3D5DB'), frame];
  const region = { x: .1, y: .1, width: .7, height: .55, fit: 'cover' as const };
  for (const settings of [undefined, region, { ...region, objectId: frame.id }]) {
    const candidate = structuredClone(project);
    if (settings) setStageViewport(candidate, settings);
    const before = stageViewport(candidate), playback = finish(candidate);
    assert.deepEqual(stageViewport(playback), before);
    assert.equal(candidate.ui.components.some(component => component.controller?.routes.some(route => route.kind === 'stage')), !!(settings && 'objectId' in settings));
    assert.equal(playback.ui.components.some(isUiStageDisplayActive), false);
    const compiled = compileProject(candidate);
    assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
    assert.doesNotMatch(compiled.files['game/story.rpy'], /label vn_blueprint_studio_dialogue_presentation/);
    assert.doesNotMatch(compiled.files['game/options.rpy'], /vn_stage_display_/);
    assert.equal(compiled.files['game/options.rpy'].includes('def vn_stage_viewport_master('), !!settings);
  }
  setStageViewport(project, region);
  finish(project);
  const owner = project.ui.components.find(component => component.scriptBehaviors?.length)!;
  const display = attach(frame, 'display', { stageDisplay: { version: 1, fit: 'cover' } });
  project.ui.components.push(display);
  const projectPage = () => resolveUiControllerPage(project, project.ui.components, 'ui:say');
  assert.equal(projectPage().components.some(isUiStageDisplayActive), false);
  owner.scriptBehaviors![0].inputs.stage_display = { source: 'component', componentId: display.id };
  const active = projectPage();
  assert.deepEqual(active.components.filter(isUiStageDisplayActive).map(component => component.id), [display.id]);
  assert.equal(active.stageObjectId, undefined);
  assert.deepEqual(stageViewport(project), region);
  assert.deepEqual(projectPage(), active);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.equal([...compiled.files['game/screens.rpy'].matchAll(/if vn_stage_display_receiving\("frame_display"\):/g)].length, 1);
  assert.match(compiled.files['game/options.rpy'], /add vn_stage_viewport_master\(Layer\("master"\)\)/);
  assert.doesNotMatch(compiled.files['game/options.rpy'], /config\.layer_transforms\["master"\] =/);
});

test('再次投影不把组件生成的文字关联视为直接关联，也保留真实冲突', () => {
  const project = createProject('重复投影');
  project.ui.components = dialogueAppearance('look', '#D3D5DB');
  finish(project);
  const source = project.variables[0] = { id: 'caption', name: '标题', type: 'string', initial: '标签', persistent: false };
  const graph = project.blueprints.find(item => item.id === bundledDialoguePresentationId)!;
  graph.componentDefinition!.routes!.dialogue = { kind: 'display', property: 'text', parameterId: source.id };
  const first = resolveUiControllerProject(project);
  assert.deepEqual(first.diagnostics, []);
  assert.equal(first.project.ui.components.find(part => part.id === 'look_body_text')?.propertyControls?.text?.parameterId, source.id);
  assert.deepEqual(resolveUiControllerProject(first.project).diagnostics, []);
  const second = resolveUiControllerPage(first.project, first.project.ui.components, 'ui:say');
  assert.deepEqual(second.problems, []);
  assert.deepEqual(second.components, first.project.ui.components);
  const body = project.ui.components.find(part => part.id === 'look_body_text')!;
  body.propertyControls = { text: { mode: 'follow', parameterId: source.id } };
  assert.ok(resolveUiControllerProject(project).diagnostics.some(problem => problem.message.includes('已有直接绑定')));
});

test('脚本可写旧系统文字的临时显示，但声明式联动的文字仍由该联动独占', () => {
  const project = createProject('文字目标');
  const look = dialogueAppearance('look', '#D3D5DB');
  project.ui.components = look;
  assert.ok(uiScriptTextTargetIds(project, project.ui.components, 'ui:say').has('look_body_text'));
  finish(project);
  assert.equal(uiScriptTextTargetIds(project, project.ui.components, 'ui:say').has('look_body_text'), false);
});

test('组件与页面控制器共用冲突规则，并定位损坏的具体实例字段', () => {
  const project = createProject('声明式字段');
  project.ui.components = dialogueAppearance('look', '#D3D5DB');
  finish(project);
  const owner = project.ui.components.find(component => component.scriptBehaviors?.length)!;
  const behavior = owner.scriptBehaviors![0];
  const conflicting = { ...object('other_controller', 'say'), controller: { version: 1 as const,
    routes: [{ kind: 'text' as const, binding: 'dialogue' as const, targetId: 'look_body_text' }] } };
  project.ui.components.push(conflicting);
  const projection = resolveUiControllerPage(project, project.ui.components, 'ui:say');
  assert.equal(projection.components.find(component => component.id === 'look_body_text')?.binding, undefined);
  assert.ok(projection.problems.some(problem => problem.ownerId === conflicting.id && problem.routeIndex === 0));
  assert.ok(projection.problems.some(problem => problem.ownerId === owner.id && problem.behavior?.behaviorId === behavior.id && problem.behavior.pinId === 'dialogue'));
  assert.equal(resolveUiControllerPage(project, projection.components, 'ui:say').components.find(component => component.id === 'look_body_text')?.binding, undefined);
  project.ui.components.pop();
  behavior.inputs.dialogue = { source: 'component', componentId: 'foreign_target' };
  assert.ok(resolveUiControllerProject(project).diagnostics.some(problem => problem.message.includes('组件字段 dialogue') && problem.message.includes('不在当前页面')));
});

function mountedDialogue() {
  const project = createProject('对白联动守卫');
  project.ui.components = dialogueAppearance('look', '#D3D5DB');
  finish(project);
  const graph = project.blueprints.find(item => item.id === bundledDialoguePresentationId)!;
  const owner = project.ui.components.find(component => component.scriptBehaviors?.some(behavior => behavior.graphId === graph.id))!;
  const behavior = owner.scriptBehaviors!.find(instance => instance.graphId === graph.id)!;
  return { graph, owner, behavior, resolve: () => resolveUiControllerPage(project, project.ui.components, 'ui:say') };
}

test('原生、缺少同名字段或声明无效的定义都不投影任何联动', () => {
  for (const [damage, message] of [
    ['native', /只有独立的脚本函数或普通函数蓝图/],
    ['missingPin', /需要同名的组件输入/],
    ['invalidRoute', /声明式联动无效/],
  ] as const) {
    const { graph, owner, behavior, resolve } = mountedDialogue();
    if (damage === 'native') graph.native = { packageId: 'author.package', entryId: 'entry' };
    if (damage === 'missingPin') {
      graph.exposedInputs = graph.exposedInputs.filter(pin => pin.id !== 'dialogue');
      delete graph.componentDefinition!.targets!.dialogue;
    }
    if (damage === 'invalidRoute') graph.componentDefinition!.routes!.dialogue = { kind: 'action', action: 'blueprint' };
    const projection = resolve();
    assert.deepEqual(projection.components.filter(component => component.binding), [], damage);
    for (const pinId of ['speaker', 'dialogue']) {
      const problem = projection.problems.find(item => item.ownerId === owner.id && item.behavior?.behaviorId === behavior.id && item.behavior.pinId === pinId);
      assert.ok(problem, `${damage}: ${pinId}`);
      assert.match(problem.message, message);
    }
  }
});

test('同对象重复挂载编号即使第二个实例没接线，也不投影任何联动', () => {
  const { owner, behavior, resolve } = mountedDialogue();
  owner.scriptBehaviors!.push({ ...behavior, inputs: {} });
  const projection = resolve();
  assert.deepEqual(projection.components.filter(component => component.binding), []);
  const problem = projection.problems.find(item => item.ownerId === owner.id && item.behavior?.behaviorId === behavior.id && item.behavior.pinId === 'dialogue');
  assert.ok(problem);
  assert.match(problem.message, /组件实例标识重复/);
});

test('目标不具备字段声明的能力时仅拒绝该字段，并保留其他接线', () => {
  const { graph, owner, behavior, resolve } = mountedDialogue();
  graph.componentDefinition!.targets!.dialogue = 'button';
  const projection = resolve();
  assert.deepEqual(projection.components.filter(component => component.binding).map(component => [component.id, component.binding]), [['look_name_text', 'speaker']]);
  const problem = projection.problems.find(item => item.ownerId === owner.id && item.behavior?.behaviorId === behavior.id && item.behavior.pinId === 'dialogue');
  assert.ok(problem);
  assert.match(problem.message, /请选择具备相应功能的目标/);
});
