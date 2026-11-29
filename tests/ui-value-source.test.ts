import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { setUiPropertyControl } from '../src/core/ui-property-control';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiRepeatGrowingText } from '../src/core/ui-repeat';
import { uiRepeatPreviewRows, uiRepeatRecordCanActivate } from '../src/core/ui-repeat-preview';
import { evaluateUiStackInputs, evaluateUiValueStack, previewUiValueStack, uiValueSourceDesignContext, uiValueStackProblem, type UiValueSourceContext } from '../src/core/ui-value-source';
import type { UiStackInputs, UiValueSource, UiValueStack } from '../src/core/ui-value-stack-schema';

const expression = (type: UiValueStack['type'], base: UiValueSource, modifiers?: UiValueStack['modifiers']): UiValueStack => ({ version: 1, type, base, ...(modifiers ? { modifiers } : {}) });
const pageInput = (parameterId: string): UiValueSource => ({ kind: 'pageInput', pageId: 'shop', parameterId });
const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, name: id, page: 'main', kind: 'text', x: 0, y: 0, width: .5, height: .1, text: '', ...patch });

function fixture() {
  const project = createProject('动态来源');
  project.ui.instances = undefined; project.ui.activeInstanceId = undefined;
  project.variables = [{ id: 'score', type: 'number', name: '分数', initial: 2, persistent: false }, { id: 'old_row', type: 'string', name: '选项', initial: '只在设计时显示', source: 'choiceText', persistent: false }];
  project.assets = [{ id: 'portrait', name: '头像', kind: 'image', path: 'portrait.png' }];
  const text = component('label', { page: 'custom', text: '设计值' });
  project.ui.customPages = [{ id: 'shop', name: '商店', modal: true, components: [text] }];
  project.ui.pageInterfaces = { shop: { version: 1, inputs: [
    { id: 'price', name: '价格', dataType: 'number', direction: 'input', required: true },
    { id: 'colour', name: '强调色', dataType: 'string', direction: 'input', required: false, defaultValue: '#f08000' },
  ], outputs: [] } };
  project.ui.pageVariables = { shop: [{ id: 'visited', name: '已访问', type: 'boolean', initial: true }] };
  return { project, text };
}

test('数值修改器严格按数组顺序，停用保留配置；零、负数和限幅不写回参数', () => {
  const { project } = fixture(), value = expression('number', { kind: 'variable', variableId: 'score' }, [
    { id: 'add', kind: 'number', operation: 'add', value: 1 }, { id: 'skip', enabled: false, kind: 'number', operation: 'subtract', value: 200 },
    { id: 'multiply', kind: 'number', operation: 'multiply', value: 6 }, { id: 'divide', kind: 'number', operation: 'divide', value: 3 },
    { id: 'clamp', kind: 'clamp', min: 0, max: 8 },
  ]), initial = structuredClone(value);
  assert.equal(evaluateUiValueStack(project, value), 6);
  assert.equal(evaluateUiValueStack(project, value, { variables: { score: 0 } }), 2);
  assert.equal(evaluateUiValueStack(project, value, { variables: { score: -2 } }), 0);
  assert.equal(evaluateUiValueStack(project, value, { variables: { score: 20 } }), 8);
  assert.deepEqual(value, initial); assert.equal(project.variables[0].initial, 2);
  assert.throws(() => evaluateUiValueStack(project, value, { variables: { score: false } }), /类型/);
  assert.throws(() => evaluateUiValueStack(project, expression('number', { kind: 'literal', value: 3 }, [{ kind: 'number', id: 'bad', operation: 'divide', value: 0 }])), /不能为零/);
  assert.throws(() => evaluateUiValueStack(project, value, { variables: { score: Number.MAX_VALUE } }), /multiply.*有限/);
});

test('仅从当前页面实例、当前行和当前调用取值；缺失、错类型、未定义的伪输出不会放行', () => {
  const { project } = fixture(), price = expression('number', pageInput('price'));
  const first = { id: 'shop', instance: 1, inputs: { price: 11 }, variables: { visited: false } }, second = { id: 'shop', instance: 2, inputs: { price: 70 }, variables: {} };
  assert.equal(evaluateUiValueStack(project, price, { page: first }), 11);
  assert.equal(evaluateUiValueStack(project, price, { page: second }), 70);
  assert.throws(() => evaluateUiValueStack(project, price, { page: { ...second, inputs: {} } }), /当前页面输入/);
  assert.throws(() => evaluateUiValueStack(project, price, { page: { ...second, id: 'another' } }), /同一页面实例/);
  const state = expression('boolean', { kind: 'pageState', pageId: 'shop', variableId: 'visited' });
  assert.equal(evaluateUiValueStack(project, state, { page: first }), false); assert.equal(evaluateUiValueStack(project, state, { page: second }), true);
  const deferred = expression('string', { kind: 'select', condition: { kind: 'system', field: 'slotOccupied' }, whenTrue: { kind: 'system', field: 'slotTitle' }, whenFalse: { kind: 'literal', value: '空槽' } });
  assert.equal(evaluateUiValueStack(project, deferred, { system: { slotOccupied: false } }), '空槽');
  assert.throws(() => evaluateUiValueStack(project, deferred, { system: { slotOccupied: true } }), /slotTitle/);
  assert.throws(() => evaluateUiValueStack(project, deferred, { system: { slotOccupied: 'false' } }), /类型/);
  const record = expression('string', { kind: 'row', field: 'choiceText' });
  assert.equal(evaluateUiValueStack(project, record, { row: { choiceText: '' } }), '');
  assert.throws(() => evaluateUiValueStack(project, expression('string', { kind: 'variable', variableId: 'old_row' })), /列表行/);
  const pick = expression('string', { kind: 'stepOutput', stepId: 'dialog', outputId: 'actionId' });
  assert.equal(evaluateUiValueStack(project, pick, { stepOutputs: { dialog: { actionId: 'purchase' } } }), 'purchase');
  const inherited = Object.create({ dialog: { actionId: 'not_current' } });
  assert.throws(() => evaluateUiValueStack(project, pick, { stepOutputs: inherited }), /结果/);
  assert.equal(evaluateUiValueStack(project, expression('boolean', { kind: 'planInput', inputId: 'pass' }), { planInputs: { pass: false } }), false);
  assert.equal(evaluateUiValueStack(project, expression('number', { kind: 'preference', key: 'dialogueOpacity' }), { preferences: { dialogueOpacity: 0 } }), 0);
  assert.throws(() => evaluateUiValueStack(project, expression('number', { kind: 'preference', key: 'dialogueOpacity' }), { preferences: { dialogueOpacity: null } }), /类型/);
});

test('模板与格式分开；颜色逐通道半入舍整；变换补丁和列表结果不会共享引用', () => {
  const { project } = fixture();
  const text = expression('string', { kind: 'template', parts: ['得分', { kind: 'variable', variableId: 'score' }, ' · ', { kind: 'literal', value: false }] }, [{ id: 'affix', kind: 'affix', prefix: '[', suffix: ']' }]);
  assert.equal(evaluateUiValueStack(project, text), '[得分2 · 否]');
  assert.equal(evaluateUiValueStack(project, expression('string', { kind: 'literal', value: -1.25 }, [{ id: 'fmt', kind: 'format', format: { version: 1, decimals: 1, suffix: ' 分' } }])), '-1.3 分');
  const color = expression('color', { kind: 'literal', value: '#00000080' }, [{ id: 'mix', kind: 'color', color: '#ffffff', amount: .5 }, { id: 'alpha', kind: 'opacity', factor: .5 }]);
  assert.equal(evaluateUiValueStack(project, color), '#80808060');
  const transform = expression('uiTransform', { kind: 'planInput', inputId: 'pose' }, [
    { id: 'offset', kind: 'transform', operation: 'offset', value: { x: .25, rotation: -15 } },
    { id: 'scale', kind: 'transform', operation: 'scale', value: { scaleX: -2, scaleY: 3 } },
    { id: 'override', kind: 'transform', operation: 'override', value: { width: .4 } },
  ]);
  const input = { x: .25, y: .1, width: .75, scaleX: .5 };
  assert.deepEqual(evaluateUiValueStack(project, transform, { planInputs: { pose: input } }), { x: .5, y: .1, width: .4, rotation: -15, scaleX: -1, scaleY: 3 });
  assert.deepEqual(input, { x: .25, y: .1, width: .75, scaleX: .5 });
  const array = [input], list: UiValueStack = { ...expression('list', { kind: 'planInput', inputId: 'list' }), itemType: 'uiTransform' };
  const result = evaluateUiValueStack(project, list, { planInputs: { list: array } });
  assert.deepEqual(result, array); assert.ok(Array.isArray(result)); assert.notEqual(result[0], input);
  assert.throws(() => evaluateUiValueStack(project, list, { planInputs: { list: new Array(3) } }), /类型/);
  assert.throws(() => evaluateUiValueStack(project, list, { planInputs: { list: [Object.create({ x: .1 })] } }), /类型/);
});

test('引用与作用域检查会检查两条分支；运行只求选中值，整份参数任一失败不给部分结果', () => {
  const { project } = fixture(), choose = expression('asset', { kind: 'select', condition: { kind: 'literal', value: true }, whenTrue: { kind: 'resource', resource: 'asset', id: 'portrait' }, whenFalse: { kind: 'resource', resource: 'asset', id: 'removed' } });
  assert.match(uiValueStackProblem(project, choose)!, /removed/);
  assert.equal(evaluateUiValueStack(project, choose), 'portrait');
  assert.deepEqual(evaluateUiValueStack(project, expression('list', { kind: 'literal', value: ['removed'] })), ['removed']);
  const list: UiValueStack = { ...expression('list', { kind: 'literal', value: ['portrait', 'removed'] }), itemType: 'asset' };
  assert.throws(() => evaluateUiValueStack(project, list), /资源不存在/);
  assert.match(uiValueStackProblem(project, expression('string', { kind: 'row', field: 'choiceText' }), { rowList: 'history' })!, /列表行/);
  assert.match(uiValueStackProblem(project, expression('number', pageInput('price')), { pageId: 'other' })!, /当前页面/);
  const order = expression('number', { kind: 'variable', variableId: 'score' }, [{ id: 'format', kind: 'format', format: { version: 1 } }, { id: 'add', kind: 'number', operation: 'add', value: 1 }]);
  assert.match(uiValueStackProblem(project, order)!, /第 2 项/);
  const inputs = { art: choose, price: expression('number', pageInput('price')) };
  assert.throws(() => evaluateUiStackInputs(project, inputs), /实参 price/);
  const reserved = Object.fromEntries([['constructor', choose]]) as UiStackInputs;
  assert.throws(() => evaluateUiStackInputs(project, reserved), /标识/);
  assert.deepEqual(evaluateUiStackInputs(project, inputs, { page: { id: 'shop', instance: 1, inputs: { price: 0 }, variables: {} } }), { art: 'portrait', price: 0 });
});

test('属性写入一次可撤销、保留设计值、实用才升版；拒绝同步堆栈时不改工程', () => {
  const { project, text } = fixture(), original = structuredClone(project);
  setUiPropertyControl(project, text.id, 'shop', 'text', { mode: 'follow', stack: expression('string', { kind: 'design' }) });
  assert.deepEqual(project, original);
  const stack = expression('string', { kind: 'design' }, [{ id: 'tail', kind: 'affix', suffix: '！' }]);
  const edit = mutateProject(project, draft => setUiPropertyControl(draft, text.id, 'shop', 'text', { mode: 'follow', stack }));
  const authored = edit.ui.customPages[0].components[0];
  assert.equal(edit.schemaVersion, 25); assert.equal(authored.text, '设计值'); assert.equal(uiPropertyControlDesignSnapshot(edit, authored).component.text, '设计值！');
  assert.deepEqual(project, original);
  const before = structuredClone(edit);
  assert.throws(() => setUiPropertyControl(edit, text.id, 'shop', 'text', { mode: 'sync', stack }), /单向|双向/);
  assert.throws(() => setUiPropertyControl(edit, text.id, 'shop', 'text', { mode: 'follow', stack, parameterId: 'score' }), /直连/);
  assert.throws(() => setUiPropertyControl(edit, text.id, 'shop', 'text', { mode: 'follow', stack: expression('string', { kind: 'stepOutput', stepId: 'old', outputId: 'value' }) }), /前序/);
  assert.deepEqual(edit, before);
  const restored = mutateProject(edit, draft => setUiPropertyControl(draft, text.id, 'shop', 'text'));
  assert.equal(restored.ui.customPages[0].components[0].text, '设计值'); assert.equal(restored.ui.customPages[0].components[0].propertyControls, undefined);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(edit)));
  assert.deepEqual(saved.ui.customPages[0].components[0].propertyControls, authored.propertyControls);
});

test('素材变量空值也必须符合属性的资源种类，未取的分支也受该契约约束', () => {
  const { project } = fixture(), picture = component('picture', { kind: 'image' });
  project.ui.components = [picture];
  project.variables.push({ id: 'theme', name: '音轨', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  const source = expression('asset', { kind: 'select', condition: { kind: 'literal', value: true }, whenTrue: { kind: 'resource', resource: 'asset', id: 'portrait' }, whenFalse: { kind: 'variable', variableId: 'theme' } });
  assert.throws(() => setUiPropertyControl(project, picture.id, 'ui:main', 'image', { mode: 'follow', stack: source }), /素材类型/);
  assert.equal(picture.propertyControls, undefined);
});

test('必填但没有设计初值的页面输入可绑定；快照仅回退失败的属性、保留具体原因', () => {
  const { project, text } = fixture();
  setUiPropertyControl(project, text.id, 'shop', 'x', { mode: 'follow', stack: expression('number', pageInput('price')) });
  setUiPropertyControl(project, text.id, 'shop', 'text', { mode: 'follow', stack: expression('string', { kind: 'literal', value: '正常' }) });
  const design = uiPropertyControlDesignSnapshot(project, text);
  assert.equal(design.component.text, '正常'); assert.equal(design.component.x, 0); assert.equal(design.problems?.[0].property, 'x');
  assert.match(previewUiValueStack(project, expression('number', pageInput('price')), uiValueSourceDesignContext(project, { component: text })).problem!, /当前页面输入/);
  const context: UiValueSourceContext = { page: { id: 'shop', instance: 5, inputs: { price: .7 }, variables: {} } };
  const real = uiPropertyControlSnapshot(project, text, {}, {}, context);
  assert.equal(real.component.x, .7); assert.equal(real.problems, undefined); assert.equal(text.x, 0);
});

test('同页重复行各自显示真实字段，列表行文字参与增长，点击也读取当前行', () => {
  const { project } = fixture();
  const area = component('area', { kind: 'panel', page: 'choice' }), row = component('row', { kind: 'panel', page: 'choice', parentId: 'area', repeat: { source: 'choices' } });
  const button = component('row_button', { kind: 'button', page: 'choice', parentId: row.id, recordAction: 'activate', propertyControls: {
    text: { mode: 'follow', stack: expression('string', { kind: 'template', parts: ['选项：', { kind: 'row', field: 'choiceText' }] }) },
    enabled: { mode: 'follow', stack: expression('boolean', { kind: 'row', field: 'choiceEnabled' }) },
  } });
  project.ui.components = [area, row, button];
  const records = [{ key: 'a', enabled: true, values: { choiceText: '购买', choiceEnabled: true } }, { key: 'b', enabled: true, values: { choiceText: '离开', choiceEnabled: false } }];
  assert.equal(uiRepeatGrowingText(project, project.ui.components, row)?.id, button.id);
  const rendered = uiRepeatPreviewRows(project, project.ui.components, row, records, {}, 640, 400, 60);
  assert.deepEqual(rendered.rows.map(item => item.components.find(child => child.component.id === button.id)?.component.text), ['选项：购买', '选项：离开']);
  assert.deepEqual(records.map(record => uiRepeatRecordCanActivate(project, project.ui.components, button.id, record, {})), [true, false]);
});
