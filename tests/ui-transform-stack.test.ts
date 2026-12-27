import assert from 'node:assert/strict';
import test from 'node:test';
import { changeBlueprintVariable, removeBlueprintVariable } from '../src/core/blueprint-state';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { createProject, projectSchema, type UiComponent, type UiTransformInput, type UiValueAtom, type UiValueSource, type UiValueStack } from '../src/core/model';
import { changeParameterKind, parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { pageAndBindingFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { transformInputSchema } from '../src/core/ui-confirmation-schema';
import { uiGeometryContains, uiTransformPoint } from '../src/core/ui-layout';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { removeUiPageParameter, uiPageInterfaceUsages } from '../src/core/ui-page-interface';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiRepeatPreviewRows, uiRepeatRecordCanActivate } from '../src/core/ui-repeat-preview';
import { readUiTransformInput, setUiTransformInput, uiTransformInputStack } from '../src/core/ui-transform-binding';
import { sha256 } from './helpers/extension-packages';

const stack = (base: UiValueSource, modifiers?: UiValueStack['modifiers']): UiValueStack => ({ version: 1, type: 'uiTransform', base, ...(modifiers ? { modifiers } : {}) });
const port = (pageId = 'overlay'): UiValueAtom => ({ kind: 'pageInput', pageId, parameterId: 'pose' });
const design = { kind: 'design' } as const;
const object = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, name: id, objectRoot: true, page: 'custom', kind: 'panel', text: '', x: .125, y: .25, width: .5, height: .25, ...patch });

function fixture() {
  const project = createProject('整卡来源');
  project.schemaVersion = 22; project.width = 800; project.height = 400;
  const root = object('window', { style: { opacity: .75 }, layout: { version: 1, pivotX: .5, pivotY: .5 } });
  const caption = object('caption_object', { parentId: root.id, x: .5, y: .5, width: .25, height: .25 });
  const child: UiComponent = { id: 'caption', page: 'custom', kind: 'text', text: '提示', objectId: caption.id, x: 0, y: 0, width: 1, height: 1 };
  const page = { id: 'overlay', name: '叠加页', modal: true, components: [root, caption, child] };
  project.ui.components = []; project.ui.instances = []; project.ui.activeInstanceId = undefined; project.ui.customPages = [page];
  project.ui.pageInterfaces = { overlay: { version: 1, inputs: [{ id: 'pose', name: '窗口变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { x: .5, width: .75 } }], outputs: [] } };
  project.ui.pageVariables = { overlay: [{ id: 'flag', name: '本次窗口', type: 'boolean', initial: true }] };
  project.variables = [{ id: 'flag', name: '作品开关', type: 'boolean', initial: false, persistent: false }, { id: 'another', name: '另一个开关', type: 'boolean', initial: false, persistent: false }];
  return { project, root, child, page };
}

test('未启用和纯设计值不写工程，单一页面输入保持格式 22；只保存结构化来源才使用格式 26', () => {
  const { project, root, page } = fixture(), original = structuredClone(project);
  setUiTransformInput(project, page.id, root.id, { stack: stack(design) });
  setUiTransformInput(project, page.id, root.id, { stack: stack({ kind: 'literal', value: {} }, []) });
  assert.deepEqual(project, original);
  setUiTransformInput(project, page.id, root.id, { stack: stack(port()) });
  assert.deepEqual(root.transformInput, { pageId: page.id, parameterId: 'pose' });
  assert.equal(pageAndBindingFormat(project), 22); assert.equal(project.schemaVersion, 22);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.customPages[0].components[0].transformInput, root.transformInput);
  const linked = structuredClone(project), inactive = { id: 'later', enabled: false, kind: 'transform', operation: 'offset', value: { rotation: 40 } } as const;
  const updated = mutateProject(project, draft => setUiTransformInput(draft, page.id, root.id, { stack: stack(port(), [inactive]) }));
  assert.deepEqual(project, linked);
  assert.equal(updated.schemaVersion, 26); assert.equal(pageAndBindingFormat(updated), 26);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(updated))).ui.customPages[0].components[0];
  assert.deepEqual(saved.transformInput?.stack?.modifiers, [inactive]);
  assert.deepEqual(readUiTransformInput(updated, page.id, saved), { x: .5, width: .75 });
  setUiTransformInput(updated, page.id, root.id);
  assert.equal(updated.ui.customPages[0].components[0].transformInput, undefined);
  assert.equal(pageAndBindingFormat(updated), 22);
});

test('整卡修改器严格按序、零不丢；稀疏变换只改填写项，设计值以完整根对象为基础', () => {
  const { project, root, page } = fixture();
  const offset = { x: .125, rotation: 20 };
  const modifiers = [{ id: 'offset', kind: 'transform', operation: 'offset', value: offset },
    { id: 'scale', kind: 'transform', operation: 'scale', value: { x: 2, scaleX: -1 } },
    { id: 'hide', kind: 'transform', enabled: false, operation: 'override', value: { opacity: 0 } },
    { id: 'reset', kind: 'transform', operation: 'override', value: { y: 0 } }] satisfies NonNullable<UiValueStack['modifiers']>;
  setUiTransformInput(project, page.id, root.id, { stack: stack(design, modifiers) });
  const before = structuredClone(root), snap = uiPropertyControlDesignSnapshot(project, root);
  assert.equal(snap.component.x, .5); assert.equal(snap.component.y, 0); assert.equal(snap.component.style?.opacity, .75);
  assert.equal(snap.component.layout?.rotation, 20); assert.equal(snap.component.layout?.scaleX, -1); assert.equal(snap.problems, undefined);
  assert.deepEqual(root, before);
  const authored = stack({ kind: 'literal', value: { x: 0, opacity: 0 } }, modifiers);
  setUiTransformInput(project, page.id, root.id, { stack: authored });
  offset.x = 8;
  assert.deepEqual(readUiTransformInput(project, page.id, root), { x: .25, rotation: 20, scaleX: -1, y: 0, opacity: 0 });
  assert.equal(uiPropertyControlDesignSnapshot(project, root).component.height, root.height);
});

test('两个同模板实例只读自己的输入和状态；每项关联与实例值优先，无效整卡不应用部分字段', () => {
  const { project, page, root } = fixture();
  root.transformInput = { stack: stack({ kind: 'select', condition: { kind: 'pageState', pageId: page.id, variableId: 'flag' }, whenTrue: port(), whenFalse: { kind: 'literal', value: { y: 0, rotation: -12 } } }, [{ id: 'shift', kind: 'transform', operation: 'offset', value: { x: .125 } }]) };
  const first = { page: { id: page.id, instance: 11, inputs: { pose: { x: .5, width: .25, opacity: 0 } }, variables: { flag: true } } };
  const second = { page: { id: page.id, instance: 12, inputs: { pose: { x: 4 } }, variables: { flag: false } } };
  assert.deepEqual(readUiTransformInput(project, page.id, root, first), { x: .625, width: .25, opacity: 0 });
  assert.deepEqual(readUiTransformInput(project, page.id, root, second), { x: .125, y: 0, rotation: -12 });
  project.variables.push({ id: 'single', name: '单项位置', type: 'number', initial: .75, persistent: false });
  root.propertyControls = { x: { mode: 'follow', parameterId: 'single' } };
  const sample = uiPropertyControlSnapshot(project, root, { single: 0 }, { width: .125 }, first);
  assert.equal(sample.component.x, 0); assert.equal(sample.component.width, .125); assert.equal(sample.component.style?.opacity, 0);
  const before = structuredClone(project);
  const invalid = uiPropertyControlSnapshot(project, root, {}, undefined, { page: { ...first.page, inputs: { pose: { x: 99, width: -1, opacity: 0 } } } });
  assert.equal(invalid.component.style?.opacity, root.style?.opacity); assert.equal(invalid.component.width, root.width); assert.equal(invalid.component.x, .75);
  assert.ok(invalid.problems); assert.equal(invalid.problems[0].property, 'transformInput'); assert.match(invalid.problems[0].message, /类型/);
  assert.throws(() => readUiTransformInput(project, page.id, root, { page: { ...first.page, id: 'other' } }), /同一页面实例/);
  assert.deepEqual(project, before);
});

test('锁定、跨页、错类型、非法修改器及混合形态均在创建继承覆盖前拒绝', () => {
  const { project } = fixture(), parent = object('parent', { page: 'main' }), root = object('inherited', { page: 'main', parentId: parent.id });
  project.ui.components = [parent, root]; project.ui.instances = [{ id: 'variant', name: '派生方案', components: [] }]; project.ui.activeInstanceId = 'variant';
  const valid = { stack: stack(design, [{ id: 'shift', kind: 'transform', operation: 'offset', value: { x: .25 } }]) };
  for (const bad of [
    { stack: stack(port('overlay')) }, { stack: { ...stack(design), type: 'number' } },
    { stack: stack({ kind: 'select', condition: { kind: 'literal', value: true }, whenTrue: design, whenFalse: { kind: 'variable', variableId: 'flag' } }) },
    { stack: stack(design, [{ id: 'wrong', enabled: false, kind: 'number', operation: 'add', value: 1 }]) },
    { stack: stack(design, [{ id: 'bad_size', kind: 'transform', operation: 'offset', value: { width: -10 } }]) },
    { stack: stack({ kind: 'select', condition: { kind: 'literal', value: true }, whenTrue: { kind: 'literal', value: { width: 1 } }, whenFalse: { kind: 'literal', value: { width: .25 } } }, [{ id: 'too_small', kind: 'transform', operation: 'offset', value: { width: -.5 } }]) },
    { stack: valid.stack, pageId: 'ui:main', parameterId: 'pose' },
  ]) {
    const before = structuredClone(project);
    assert.throws(() => setUiTransformInput(project, 'ui:main', root.id, bad as UiTransformInput)); assert.deepEqual(project, before);
  }
  assert.equal(transformInputSchema.safeParse({ stack: valid.stack, pageId: 'ui:main', parameterId: 'pose' }).success, false);
  for (const invalidRoot of [object('bad_kind', { page: 'main', kind: 'button' }), object('bad_member', { page: 'main', objectId: parent.id })]) {
    project.ui.components.push(invalidRoot); const unchanged = structuredClone(project);
    assert.throws(() => setUiTransformInput(project, 'ui:main', invalidRoot.id, valid), /对象根/); assert.deepEqual(project, unchanged);
  }
  parent.editor = { locked: true }; const before = structuredClone(project);
  assert.throws(() => setUiTransformInput(project, 'ui:main', root.id, valid), /解锁/); assert.deepEqual(project, before);
  parent.editor.locked = false; setUiTransformInput(project, 'ui:main', root.id, valid);
  assert.equal(root.transformInput, undefined); assert.deepEqual(project.ui.instances[0].components[0].transformInput, valid);
});

test('实际预演按页面输入移动、镜像和旋转根，子对象绘制与点击共用变换；零缩放不可命中', () => {
  const { project, page, root, child } = fixture();
  setUiTransformInput(project, page.id, root.id, { stack: stack(port(), [{ id: 'pos', kind: 'transform', operation: 'offset', value: { x: .125, rotation: 30 } }]) });
  const snapshot = (scaleX: number) => previewUiLogic(project, page.components, page.id, {}, [], { pageInputs: { pose: { x: .25, scaleX, width: .375, y: .5 } } });
  const first = snapshot(-1), rootGeometry = first.components.find(row => row.component.id === root.id)!.geometry!;
  assert.equal(rootGeometry.width, 300);
  const childGeometry = first.components.find(row => row.component.id === child.id)!.geometry!;
  assert.equal(childGeometry.width, 75);
  const center = uiTransformPoint(childGeometry.renderMatrix, { x: childGeometry.width / 2, y: childGeometry.height / 2 });
  assert.ok(uiGeometryContains(childGeometry, center));
  assert.ok(!uiGeometryContains(childGeometry, uiTransformPoint(childGeometry.renderMatrix, { x: childGeometry.width + 1, y: 0 })));
  const hidden = snapshot(0).components.find(row => row.component.id === child.id)!.geometry!;
  assert.ok(hidden.clippedOut); assert.ok(!uiGeometryContains(hidden, center));
});

test('行内条件按当前记录求根变换，不从前一行带入坐标', () => {
  const { project } = fixture(), panel = object('area', { page: 'choice' }), row = object('row', { page: 'choice', parentId: panel.id, repeat: { source: 'choices' } });
  const tile = object('tile', { page: 'choice', parentId: row.id });
  const action: UiComponent = { id: 'activate', kind: 'button', text: '选择', page: 'choice', objectId: tile.id, x: 0, y: 0, width: 1, height: 1, recordAction: 'activate' };
  project.ui.components = [panel, row, tile, action];
  setUiTransformInput(project, 'ui:choice', tile.id, { stack: stack({ kind: 'select', condition: { kind: 'row', field: 'choiceSelected' }, whenTrue: { kind: 'literal', value: { scaleX: .5 } }, whenFalse: { kind: 'literal', value: { scaleX: 0 } } }) });
  const records = [true, false, true].map((selected, index) => ({ key: String(index), enabled: true, values: { choiceEnabled: true, choiceSelected: selected } }));
  const items = uiRepeatPreviewRows(project, project.ui.components, row, records, {}, 600, 400, 60).rows.map(record => record.components.find(item => item.component.id === tile.id)!);
  assert.deepEqual(items.map(item => !!item.geometry?.inverse), [true, false, true]);
  assert.deepEqual(records.map(record => uiRepeatRecordCanActivate(project, project.ui.components, action.id, record, {}, 'choices')), [true, false, true]);
});

test('页面输入、页面状态和作品参数分别登记、保护与重命名，不重写同名修改器 ID', () => {
  const { project, page, root } = fixture();
  const select = (condition: UiValueAtom) => stack({ kind: 'select', condition, whenTrue: port(), whenFalse: design }, [{ id: 'flag', kind: 'transform', operation: 'offset', value: { y: 0 } }]);
  setUiTransformInput(project, page.id, root.id, { stack: select({ kind: 'pageState', pageId: page.id, variableId: 'flag' }) });
  const owner = { kind: 'page', id: page.id } as const, stateOwner = { scope: 'page', pageId: page.id } as const;
  assert.equal(scopedReferenceUses(project, { kind: 'pageVariable', owner, id: 'flag' }).filter(use => use.path.includes('transformInput')).length, 1);
  assert.ok(uiPageInterfaceUsages(project, page.id, 'inputs', 'pose').some(use => use.label.includes('整卡来源')));
  const before = structuredClone(project);
  assert.throws(() => removeUiPageParameter(project, page.id, 'inputs', 'pose'), /整卡来源/);
  assert.throws(() => removeBlueprintVariable(project, stateOwner, 'flag'), /整卡来源/);
  assert.throws(() => changeBlueprintVariable(project, stateOwner, { id: 'flag', name: '开关', initial: 1, type: 'number' }), /整卡来源/);
  assert.deepEqual(project, before);
  const changed = rewriteScopedProjectIdentity(rewriteScopedProjectIdentity(project, { kind: 'pageVariable', owner, id: 'flag' }, 'checked'), { kind: 'pageInput', owner, id: 'pose' }, 'placement');
  const renamed = uiTransformInputStack(changed.ui.customPages[0].components[0].transformInput);
  assert.deepEqual(renamed.base, { kind: 'select', condition: { kind: 'pageState', pageId: page.id, variableId: 'checked' }, whenTrue: { kind: 'pageInput', pageId: page.id, parameterId: 'placement' }, whenFalse: design });
  assert.equal(renamed.modifiers![0].id, 'flag'); assert.equal(changed.variables[0].id, 'flag');
  root.transformInput = { stack: select({ kind: 'variable', variableId: 'flag' }) };
  assert.ok(parameterUsages(project, 'flag').some(use => use.label.includes('整卡来源')));
  assert.throws(() => removeParameter(project, 'flag'), /整卡来源/); assert.throws(() => changeParameterKind(project, 'flag', 'number'), /整卡来源/);
  removeParameter(project, 'flag', 'another'); assert.equal(root.transformInput.stack!.base.kind === 'select' && root.transformInput.stack!.base.condition.kind === 'variable' && root.transformInput.stack!.base.condition.variableId, 'another');
  assert.equal(project.ui.pageVariables![page.id][0].id, 'flag');
});

test('复制保留独立修改器，跨页不借用同名端口；静态变换允许跨页', () => {
  const { project, page, root } = fixture();
  const placement = stack({ kind: 'select', condition: { kind: 'literal', value: false }, whenTrue: port(), whenFalse: design }, [{ id: 'delta', kind: 'transform', operation: 'offset', value: { x: .125 } }]);
  setUiTransformInput(project, page.id, root.id, { stack: placement });
  const clip = captureUiSelection(project, page.id, [root.id]);
  const [duplicate] = pasteUiSelection(project, clip, page.id), copied = page.components.find(item => item.id === duplicate)!;
  assert.deepEqual(copied.transformInput, root.transformInput); assert.notEqual(copied.transformInput?.stack?.modifiers, root.transformInput?.stack?.modifiers);
  project.ui.pageInterfaces!['ui:main'] = structuredClone(project.ui.pageInterfaces![page.id]); const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, clip, 'ui:main'), /整卡关联/); assert.deepEqual(project, before);
  root.transformInput = { stack: stack({ kind: 'literal', value: { opacity: 0 } }) };
  const [staticCopy] = pasteUiSelection(project, captureUiSelection(project, page.id, [root.id]), 'ui:main');
  assert.deepEqual(project.ui.components.find(item => item.id === staticCopy)?.transformInput, root.transformInput);
});

test('预制体把条件用的作品开关公开为只读绑定，实例改用新参数；固定页面输入不能随预制体偷渡', () => {
  const { project, root, page } = fixture();
  setUiTransformInput(project, page.id, root.id, { stack: stack({ kind: 'select', condition: { kind: 'variable', variableId: 'flag' }, whenTrue: { kind: 'literal', value: { x: 0 } }, whenFalse: design }) });
  const prefab = createUiPrefab(project, page.id, [root.id], '提示窗口');
  assert.deepEqual(prefab.bindings.map(binding => [binding.id, binding.access]), [['flag', 'read']]);
  const placed = instantiateUiPrefab(project, prefab.id, 'ui:main', { flag: 'another' });
  const component = project.ui.components.find(item => item.id === placed)!;
  const branch = component.transformInput?.stack?.base;
  assert.ok(branch?.kind === 'select'); assert.deepEqual(branch.condition, { kind: 'variable', variableId: 'another' });
  assert.equal(readUiTransformInput(project, 'ui:main', component, { variables: { flag: false, another: true } }).x, 0);
  setUiTransformInput(project, page.id, root.id, { stack: stack(port(), [{ id: 'rotate', kind: 'transform', operation: 'offset', value: { rotation: 5 } }]) });
  const before = structuredClone(project);
  assert.throws(() => createUiPrefab(project, page.id, [root.id], '不便携窗口'), /页面.*输入/);
  assert.deepEqual(project, before);
});

test('打包再放入其他作品时，整卡的条件、输入和声明指向新页面及其真实页面状态', () => {
  const { project, page, root } = fixture();
  setUiTransformInput(project, page.id, root.id, { stack: stack({ kind: 'select', condition: { kind: 'pageState', pageId: page.id, variableId: 'flag' }, whenTrue: port(), whenFalse: design }, [{ id: 'flag', kind: 'transform', operation: 'offset', value: { x: .125 } }]) });
  const start = object('start_object', { page: 'main', x: .1, y: .1, width: .5, height: .2 });
  project.ui.components = [start, { id: 'start', objectId: start.id, page: 'main', kind: 'button', text: '确认', x: 0, y: 0, width: 1, height: 1, action: 'start', confirmBeforeClick: { pageId: page.id } }];
  const anotherRoot = object('hint', { transformInput: { stack: stack({ kind: 'select', condition: { kind: 'variable', variableId: 'flag' }, whenTrue: design, whenFalse: { kind: 'literal', value: { opacity: 0 } } }) } });
  page.components = [root, anotherRoot]; project.ui.pages = { main: { layout: 'custom' } };
  project.ui.customPages[0].opening = { presentation: 'overlay', wait: true, input: 'block' };
  const built = buildExtension(project, { pages: ['main'], blueprints: [] }, { id: 'sample.geometry', name: '变换组件', version: '1.0.0', author: '作者', license: '允许使用' }, {});
  assert.deepEqual(built.problems, []);
  assert.deepEqual(built.manifest!.bindings.map(binding => [binding.id, binding.access]), [['flag', 'read']]);
  const source = { manifest: { ...built.manifest!, project: sha256(JSON.stringify(built.project)) }, project: built.project! };
  const content = packageContents(source); assert.deepEqual(content.problems, []);
  const idFor = (id: string) => 'new_' + id.replaceAll('/', '_');
  const installed = placePackage(source, content, { idFor, variables: new Map([['flag', { id: 'target_flag', persistent: false }]]) }).find(resource => resource.kind === 'gamePage');
  assert.ok(installed?.kind === 'gamePage');
  const newPage = installed.baseline.page, newFlag = installed.baseline.logic!.variables[0];
  assert.equal(newPage.id, idFor(page.id)); assert.equal(newFlag.id, idFor(`${page.id}/variable/flag`));
  const actual = newPage.components[0].transformInput!.stack!;
  assert.deepEqual(actual.base, { kind: 'select', condition: { kind: 'pageState', pageId: newPage.id, variableId: newFlag.id }, whenTrue: { kind: 'pageInput', pageId: newPage.id, parameterId: 'pose' }, whenFalse: design });
  const otherBase = newPage.components[1].transformInput!.stack!.base;
  assert.ok(otherBase.kind === 'select'); assert.deepEqual(otherBase.condition, { kind: 'variable', variableId: 'target_flag' });
  assert.equal(actual.modifiers![0].id, 'flag'); assert.equal(pageAndBindingFormat(source.project), 26);
});
