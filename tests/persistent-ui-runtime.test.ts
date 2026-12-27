import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { persistentUiFixture } from '../scripts/lib/persistent-ui-fixture';
import { addGameRuntimeObject, gameRuntimeProblems, gameRuntimeVisualPage } from '../src/core/game-runtime';
import { enableGameRuntimeCanvas } from '../src/core/game-runtime-ui';
import { createProject, projectSchema } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageOpenProblem } from '../src/core/ui-pages';

test('显式启用常驻画布时沿用已有对象，不添加系统设置；重复调用保留同一画布与对象根', () => {
  const project = createProject();
  const first = addGameRuntimeObject(project, '任务提示');
  const second = addGameRuntimeObject(project, '远航提示');
  second.enabled = false;
  const variables = structuredClone(project.variables);
  enableGameRuntimeCanvas(project);
  const page = gameRuntimeVisualPage(project)!;
  assert.deepEqual(page.components.map(item => item.id), [first.uiObjectId, second.uiObjectId]);
  assert.deepEqual(page.components.map(item => item.name), ['任务提示', '远航提示']);
  assert.equal(second.enabled, false);
  assert.deepEqual(project.variables, variables);
  const before = structuredClone(project);
  enableGameRuntimeCanvas(project);
  assert.deepEqual(project, before);
  assert.deepEqual(gameRuntimeProblems(projectSchema.parse(project)), []);
});

test('常驻画布按需使用格式39，并随资源包重映射页面、对象和素材', () => {
  const legacy = createProject();
  addGameRuntimeObject(legacy);
  assert.equal(legacy.schemaVersion, 38);
  assert.equal(pageAndBindingFormat(legacy), 38);
  const { project, page, interaction } = persistentUiFixture();
  assert.equal(project.schemaVersion, 39);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 38 }).success, false);
  assert.ok(uiPageOpenProblem(project, page.id)?.includes('自动启动'));
  assert.deepEqual(gameRuntimeProblems(project), []);
  const invalid = structuredClone(project);
  invalid.gameRuntime!.objects[0].uiObjectId = page.components.find(component => component.objectId === interaction.id)!.id;
  assert.ok(gameRuntimeProblems(invalid).some(problem => problem.message.includes('顶层对象')));
  const sharing = planResourceShare(project, ['gameRuntime:game_runtime']);
  assert.deepEqual(sharing.problems, []);
  assert.ok(sharing.data);
  const imported = mergeResourceShare(legacy, sharing.data).project;
  const importedPage = imported.ui.customPages.find(item => item.id === imported.gameRuntime?.pageId);
  const importedObject = imported.gameRuntime!.objects.find(item => item.name === '常驻点击');
  assert.ok(importedPage);
  assert.notEqual(importedPage.id, page.id);
  assert.notEqual(importedObject?.uiObjectId, interaction.id);
  assert.ok(importedPage.components.some(component => component.objectRoot && component.id === importedObject?.uiObjectId));
  assert.ok(importedPage.components.some(component => component.assetId === imported.assets[0].id));
  assert.throws(() => mergeResourceShare(imported, sharing.data!), /各有常驻画布/);
});

test('预演在普通叠加页上方保留一个常驻实例，模态期间屏蔽交互但继续计时', () => {
  const fixture = persistentUiFixture(), { project, page, interaction, disabled, underButton, openButton, button } = fixture;
  const ordinary = project.ui.customPages.find(item => item.id === fixture.overlay.id)!;
  const events: UiPreviewEvent[] = [{ kind: 'click', componentId: disabled.id }, { kind: 'click', componentId: underButton.id }, { kind: 'click', componentId: button.id }, { kind: 'click', componentId: openButton.id }, { kind: 'advance', seconds: .8 }, { kind: 'click', componentId: button.id }];
  const preview = (input: UiPreviewEvent[]) => previewUiLogic(project, ordinary.components, ordinary.id, {}, input, { timed: true, host: 'story' });
  const stopped = preview(events);
  const runtimeLayer = stopped.layers.find(layer => layer.pageId === page.id);
  assert.ok(runtimeLayer);
  assert.equal(runtimeLayer.interactive, false);
  assert.equal(runtimeLayer.components.find(row => row.component.id === disabled.id)?.visible, false);
  assert.equal(stopped.variables.overlay_taps, 1);
  assert.equal(stopped.variables.paint_taps, 1);
  const state = (sample: typeof stopped) => Object.values(sample.componentRuntime.instances).find(record => record.identity.hostId === interaction.id)?.state;
  assert.deepEqual(state(stopped), { starts: 1, clicks: 1, ticks: 2 });
  const resumed = preview([...events, { kind: 'cancelPage', pageId: 'ordinary_modal' }, { kind: 'click', componentId: button.id }]);
  assert.equal(resumed.layers.find(layer => layer.pageId === page.id)?.instance, runtimeLayer.instance);
  assert.equal(resumed.layers.find(layer => layer.pageId === page.id)?.interactive, true);
  assert.equal(resumed.variables.paint_taps, 2);
  assert.deepEqual(state(resumed), { starts: 1, clicks: 2, ticks: 2 });
});

test('常驻按钮的关联开关和显示条件同时控制界面预演中的绘制与点击', () => {
  const { project, page, interaction, button, overlay } = persistentUiFixture();
  project.variables.push({ id: 'signal', name: '允许发送', type: 'boolean', initial: true, persistent: false });
  interaction.propertyControls = { visible: { mode: 'follow', parameterId: 'signal' } };
  interaction.visibleWhen = { kind: 'compare', variableId: 'overlay_taps', operator: 'gt', value: 0 };
  const ordinary = project.ui.customPages.find(item => item.id === overlay.id)!;
  for (const signal of [true, false]) {
    for (const count of [0, 1]) {
      const sample = previewUiLogic(project, ordinary.components, ordinary.id, { signal, overlay_taps: count },
        [{ kind: 'click', componentId: button.id }], { timed: true, host: 'story' });
      const panel = sample.layers.find(layer => layer.pageId === page.id)!;
      const expected = signal && count > 0;
      assert.equal(panel.components.find(row => row.component.id === button.id)?.visible, expected);
      assert.equal(sample.variables.paint_taps, Number(expected));
    }
  }
});

test('隐藏保留旧宿主的计时和消息，根停用时暂停旧宿主及内置设置同步', () => {
  const { project, overlay, interaction } = persistentUiFixture();
  project.variables.push({ id: 'root_active', name: '启用', type: 'boolean', initial: true, persistent: false }, { id: 'root_visible', name: '显示', type: 'boolean', initial: true, persistent: false });
  interaction.propertyControls = { active: { mode: 'follow', parameterId: 'root_active' }, visible: { mode: 'follow', parameterId: 'root_visible' } };
  const ordinary = project.ui.customPages.find(page => page.id === overlay.id)!;
  const hidden: UiPreviewEvent[] = [{ kind: 'parameter', id: 'root_visible', value: false }, { kind: 'advance', seconds: .8 }];
  const inactive: UiPreviewEvent[] = [...hidden, { kind: 'parameter', id: 'root_active', value: false }, { kind: 'parameter', id: 'linked_music', value: .67 }, { kind: 'advance', seconds: .8 }];
  const restored: UiPreviewEvent[] = [...inactive, { kind: 'parameter', id: 'root_active', value: true }, { kind: 'advance', seconds: .8 }];
  const preview = (events: UiPreviewEvent[]) => previewUiLogic(project, ordinary.components, ordinary.id, {}, events, { timed: true });
  const state = (sample: ReturnType<typeof preview>, mountId: string) => Object.values(sample.componentRuntime.instances).find(record => record.identity.pageId === '@game_runtime' && record.identity.mountId === mountId);
  const first = preview(hidden), stopped = preview(inactive), resumed = preview(restored);
  assert.deepEqual(state(first, 'legacy_linked')?.state, { starts: 1, ticks: 2, messages: 2 });
  assert.equal(state(stopped, 'legacy_linked')?.active, false);
  assert.deepEqual(state(stopped, 'legacy_linked')?.state, state(first, 'legacy_linked')?.state);
  assert.deepEqual(state(stopped, 'legacy_unlinked')?.state, { starts: 1, ticks: 4, messages: 4 });
  assert.equal(stopped.variables.linked_music, .67);
  assert.equal(stopped.preferences.musicVolume, .58);
  assert.equal(state(resumed, 'legacy_linked')?.active, true);
  assert.deepEqual(state(resumed, 'legacy_linked')?.state, { starts: 1, ticks: 4, messages: 4 });
  assert.equal(resumed.preferences.musicVolume, .67);
});

test('常驻画布运行于独立顶层宿主，旧常驻逻辑继续使用旧身份', () => {
  const { project } = persistentUiFixture();
  assert.deepEqual(validateProject(project).filter(diagnostic => diagnostic.severity === 'error'), []);
  const legacy = createProject();
  addGameRuntimeObject(legacy);
});
