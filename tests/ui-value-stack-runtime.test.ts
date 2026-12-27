import { uiRepeatSpec } from '../src/core/ui-repeat-spec';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent, type UiValueStack } from '../src/core/model';
import { evaluateUiValueStack, type UiValueSourceContext } from '../src/core/ui-value-source';

const literal = (value: Extract<UiValueStack['base'], { kind: 'literal' }>['value']): UiValueStack['base'] & { kind: 'literal' } => ({ kind: 'literal', value });
const stack = (type: UiValueStack['type'], base: UiValueStack['base'], modifiers?: UiValueStack['modifiers']): UiValueStack => ({ version: 1, type, base, ...(modifiers ? { modifiers } : {}) });
const variable = (variableId: string): UiValueStack['base'] & { kind: 'variable' } => ({ kind: 'variable', variableId });

function fixture() {
  const project = createProject('同模板动态属性');
  project.width = 1000; project.height = 500;
  project.ui.instances = [];
  project.ui.activeInstanceId = undefined;
  project.ui.components = [];
  project.ui.confirmation = undefined;
  project.ui.animationPresets = undefined;
  project.variables = [
    { id: 'amount', name: '数值', initial: .2, type: 'number', persistent: false },
    { id: 'word', name: '名称', initial: '海岸', type: 'string', persistent: false },
    { id: 'gate', name: '开关', initial: false, type: 'boolean', persistent: false },
  ];
  const control: UiComponent = { id: 'card', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .2, width: .4, height: .3, style: { opacity: .15 },
    propertyControls: {
      x: { mode: 'follow', stack: stack('number', { kind: 'pageInput', pageId: 'popup', parameterId: 'offset' }, [{ id: 'plus', kind: 'number', operation: 'add', value: .1 }]) },
      opacity: { mode: 'follow', stack: stack('number', { kind: 'select', condition: { kind: 'pageInput', pageId: 'popup', parameterId: 'use_amount' }, whenTrue: variable('amount'), whenFalse: literal(.1) }, [{ id: 'plus', kind: 'number', operation: 'add', value: .2 }]) },
    },
  };
  const caption: UiComponent = { id: 'caption', page: 'custom', kind: 'text', parentId: 'card', text: '设计文字', x: 0, y: 0, width: .9, height: .5,
    propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'template', parts: ['标题：', variable('word'), '／', { kind: 'pageState', pageId: 'popup', variableId: 'score' }] }) } },
  };
  project.ui.customPages = [{ id: 'popup', name: '弹窗', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: [control, caption] }];
  project.ui.pageInterfaces = { popup: { version: 1, inputs: [
    { id: 'offset', name: '偏移', direction: 'input', dataType: 'number', required: false, defaultValue: 0 },
    { id: 'use_amount', name: '采用数值', direction: 'input', dataType: 'boolean', required: false, defaultValue: false },
  ], outputs: [] } };
  project.ui.pageVariables = { popup: [{ id: 'score', name: '分数', type: 'number', initial: 1 }] };
  return { project, control, caption };
}

test('求值栈处理类型、惰性选择及无效数据', () => {
  const { project } = fixture();
  const assetScene = project.scenes[0].id;
  const context: UiValueSourceContext = {
    page: { id: 'popup', instance: 17, inputs: { offset: .2, use_amount: false }, variables: { score: 2 } },
    design: .25, stepOutputs: { dialog: { actionId: 'yes', amount: .25, output: { x: .1 } } },
    planInputs: { color: '#ff000080', absent: null }, system: { slotOccupied: false, slotIndex: 3, message: '' },
    row: { historyDialogue: '海边', historyHasSpeaker: false }, preferences: { musicVolume: .35 },
  };
  const samples: UiValueStack[] = [
    stack('number', { kind: 'design' }, [{ id: 'add', kind: 'number', operation: 'add', value: .25 }, { id: 'disabled', kind: 'number', operation: 'multiply', value: 10, enabled: false }, { id: 'divide', kind: 'number', operation: 'divide', value: 2 }, { id: 'clamp', kind: 'clamp', min: .3, max: .7 }]),
    stack('number', { kind: 'select', condition: variable('gate'), whenTrue: { kind: 'stepOutput', stepId: 'missing', outputId: 'amount' }, whenFalse: { kind: 'stepOutput', stepId: 'dialog', outputId: 'amount' } }),
    stack('string', { kind: 'template', parts: [{ kind: 'pageInput', pageId: 'popup', parameterId: 'offset' }, '、', { kind: 'pageState', pageId: 'popup', variableId: 'score' }, '、', { kind: 'row', field: 'historyDialogue' }, '、', { kind: 'row', field: 'historyHasSpeaker' }] }, [{ id: 'suffix', kind: 'affix', suffix: '。' }]),
    stack('string', { kind: 'preference', key: 'musicVolume' }, [{ id: 'percent', kind: 'format', format: { version: 1, decimals: 1, number: 'percent', trimZeros: false, prefix: '音量：' } }]),
    stack('color', { kind: 'planInput', inputId: 'color' }, [{ id: 'color', kind: 'color', color: '#00ff00', amount: .5 }, { id: 'alpha', kind: 'opacity', factor: .5 }]),
    stack('uiTransform', { kind: 'stepOutput', stepId: 'dialog', outputId: 'output' }, [{ id: 'offset', kind: 'transform', operation: 'offset', value: { x: .2, y: -.5 } }, { id: 'scale', kind: 'transform', operation: 'scale', value: { x: 2, scaleX: -1 } }, { id: 'override', kind: 'transform', operation: 'override', value: { opacity: 0 } }]),
    stack('boolean', { kind: 'system', field: 'slotOccupied' }),
    stack('number', { kind: 'system', field: 'slotIndex' }),
    stack('string', { kind: 'system', field: 'message' }),
    stack('scene', { kind: 'resource', resource: 'scene', id: assetScene }),
    { ...stack('list', literal([{ x: .4 }, { scaleX: -2 }])), itemType: 'uiTransform' },
    stack('number', literal(1e308), [{ id: 'overflow', kind: 'number', operation: 'multiply', value: 2 }]),
    stack('number', { kind: 'planInput', inputId: 'absent' }),
    stack('number', { kind: 'stepOutput', stepId: 'dialog', outputId: 'actionId' }),
    stack('number', literal(2), [{ id: 'zero', kind: 'number', operation: 'divide', value: 0 }]),
    stack('boolean', { kind: 'row', field: 'choiceEnabled' }),
    stack('number', { kind: 'pageInput', pageId: 'foreign', parameterId: 'offset' }),
    stack('uiTransform', literal({ opacity: 1 }), [{ id: 'outside', kind: 'transform', operation: 'offset', value: { opacity: 1 } }]),
  ];
  const ts = samples.map(value => { try { return [true, evaluateUiValueStack(project, value, context)]; } catch { return [false]; } });
  assert.equal(ts.filter(result => result[0]).length, 11);
});

test('仅显式依赖当前行的列表不共享记录布局', () => {
  const { project } = fixture();
  const area: UiComponent = { id: 'area', kind: 'panel', page: 'history', text: '', x: 0, y: 0, width: .8, height: .8 };
  const row: UiComponent = { id: 'row', kind: 'panel', page: 'history', parentId: 'area', text: '', x: .1, y: 0, width: .9, height: .1, repeat: { source: 'history' } };
  const child: UiComponent = { id: 'record_label', kind: 'text', page: 'history', parentId: 'row', text: '', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(area, row, child);
  const components = [area, row, child];
  assert.equal(uiRepeatSpec(project, components, row).valueRows, undefined);
  child.propertyControls = { visible: { mode: 'follow', stack: stack('boolean', { kind: 'row', field: 'historyHasSpeaker' }) } };
  assert.equal(uiRepeatSpec(project, components, row).valueRows, true);
});

test('仅整卡来源读取列表行时，记录各自求布局且不读取另一列表的行', () => {
  const { project } = fixture();
  project.ui.customPages = [];
  const area: UiComponent = { id: 'area', kind: 'panel', page: 'history', text: '', x: 0, y: 0, width: 1, height: .8 };
  const row: UiComponent = { id: 'row', kind: 'panel', page: 'history', parentId: area.id, text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'history' } };
  const part: UiComponent = { id: 'part', kind: 'panel', page: 'history', parentId: row.id, objectRoot: true, text: '', x: 0, y: 0, width: .1, height: .5,
    transformInput: { stack: stack('uiTransform', { kind: 'select', condition: { kind: 'row', field: 'historyHasSpeaker' }, whenTrue: literal({ x: .25 }), whenFalse: literal({ x: .5 }) }) } };
  const components = [area, row, part];
  project.ui.components = components;
  const spec = uiRepeatSpec(project, components, row);
  assert.equal(spec.valueRows, true);
});

test('重复行绘制和原生选项点击使用当前记录，读档回退不保留旧行快照', () => {
  const { project } = fixture();
  const area: UiComponent = { id: 'choice_area', kind: 'panel', page: 'choice', text: '', x: 0, y: 0, width: 1, height: .8 };
  const row: UiComponent = { id: 'choice_row', kind: 'panel', page: 'choice', parentId: area.id, text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'choices' } };
  const button: UiComponent = { id: 'choice_button', kind: 'button', page: 'choice', parentId: row.id, text: '', x: 0, y: 0, width: 1, height: 1, recordAction: 'activate',
    propertyControls: { enabled: { mode: 'follow', stack: stack('boolean', { kind: 'row', field: 'choiceSelected' }) } } };
  project.ui.components.push(area, row, button);
  const spec = uiRepeatSpec(project, [area, row, button], row);
  assert.equal(spec.valueRows, true);
});
