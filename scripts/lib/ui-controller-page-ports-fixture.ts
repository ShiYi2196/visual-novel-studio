import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createCustomUiPage } from '../../src/core/game-flow';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type UiComponent, type UiPageParameter } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat, uiControllerReuseProjectFormat } from '../../src/core/project-format';
import type { UiControllerRoute } from '../../src/core/ui-controller-schema';

const port = {
  title: 'port_title', fraction: 'port_fraction', visibility: 'port_visibility',
  number: 'port_number', flag: 'port_flag', text: 'port_text',
} as const;

export const pagePortQa = {
  port, firstTitle: '甲页 · 首次传入', reopenTitle: '甲页 · 重新传入', lastTitle: '甲页 · 取消后传入', otherTitle: '乙页 · 独立传入',
  firstOnly: '仅在开关输入为真时显示', finished: '页面端口验收全部返回。', firstEdit: 'FIRST', cancelledEdit: 'DISCARD',
  localName: '本机保留值', localValue: 'UNCHANGED',
};

export function createUiControllerPagePortsFixture() {
  const project = createProject('控制器页面端口原生验收');
  project.id = 'ui_controller_page_ports_qa';
  project.variables.push({ id: port.text, name: pagePortQa.localName, type: 'string', initial: pagePortQa.localValue, persistent: true });
  for (const prefix of ['first', 'other', 'cancel', 'last']) project.variables.push(
    { id: `${prefix}_number`, name: `${prefix}_number`, type: 'number', initial: -1, persistent: false },
    { id: `${prefix}_flag`, name: `${prefix}_flag`, type: 'boolean', initial: false, persistent: false },
    { id: `${prefix}_text`, name: `${prefix}_text`, type: 'string', initial: '', persistent: false },
    { id: `${prefix}_reason`, name: `${prefix}_reason`, type: 'string', initial: '', persistent: false },
  );

  const node = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const next = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(next.properties, properties);
    graph.nodes.push(next);
    return next;
  };
  const connect = (graph: BlueprintGraph, from: BlueprintNode, target: BlueprintNode, output = 'exec_out', input = 'exec_in') => {
    synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(graph, from.id, from.type.startsWith('event') && output === 'exec_out' ? 'exec' : output, target.id, input), undefined);
  };
  const parameter = (id: string, name: string, direction: UiPageParameter['direction'], dataType: UiPageParameter['dataType'], defaultValue: UiPageParameter['defaultValue']): UiPageParameter => ({
    id, name, direction, dataType, defaultValue, required: false,
  });

  project.ui.pageInterfaces = {};
  const makePage = (name: string, prefix: string, column: number, defaults: { number: number; flag: boolean; text: string }) => {
    const page = createCustomUiPage(project, name);
    const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
    page.components = [];
    graph.nodes = graph.nodes.filter(item => item.type === 'event');
    graph.links = [];
    const ids = {
      owner: prefix + '_owner', title: prefix + '_title', progress: prefix + '_progress', visible: prefix + '_visible',
      number: prefix + '_number', flag: prefix + '_flag', text: prefix + '_text', complete: prefix + '_complete', cancel: prefix + '_cancel', other: prefix + '_other',
    };
    project.ui.pageInterfaces![page.id] = { version: 1,
      inputs: [parameter(port.title, '标题', 'input', 'string', '输入默认'), parameter(port.fraction, '进度', 'input', 'number', .12), parameter(port.visibility, '显示提示', 'input', 'boolean', false)],
      outputs: [parameter(port.number, '数值结果', 'output', 'number', defaults.number), parameter(port.flag, '确认标记', 'output', 'boolean', defaults.flag), parameter(port.text, '文本结果', 'output', 'string', defaults.text)],
    };
    const add = (key: keyof typeof ids, kind: UiComponent['kind'], text: string, y: number, extra: Partial<UiComponent> = {}) => {
      const component: UiComponent = { id: ids[key], kind, text, name: text || key, page: 'custom', x: column, y, width: .40, height: .09, ...extra };
      page.components.push(component);
      return component;
    };
    const addOutput = (key: 'number' | 'flag' | 'text', kind: 'preference' | 'preferenceChoice', text: string, y: number) => {
      const objectId = ids[key] + '_object';
      page.components.push({ id: objectId, name: `${text}对象`, kind: 'panel', objectRoot: true, text: '', page: 'custom', x: column, y, width: .40, height: .09 });
      add(key, kind, text, 0, { objectId, x: 0, width: 1, height: 1 });
    };
    const owner = add('owner', 'panel', '', 0, { objectRoot: true, width: .001, height: .001 });
    add('title', 'text', '不应显示的标题占位', .08);
    add('progress', 'progress', '进度', .20, { value: .01, height: .04 });
    add('visible', 'text', pagePortQa.firstOnly, .25);
    addOutput('number', 'preference', '设置数值结果', .35);
    addOutput('flag', 'preferenceChoice', '切换返回开关', .46);
    addOutput('text', 'preferenceChoice', '输入返回文字', .57);
    const routes: UiControllerRoute[] = [
      { kind: 'pageInput', pageId: page.id, parameterId: port.title, targetId: ids.title, property: 'text' },
      { kind: 'pageInput', pageId: page.id, parameterId: port.fraction, targetId: ids.progress, property: 'value' },
      { kind: 'pageInput', pageId: page.id, parameterId: port.visibility, targetId: ids.visible, property: 'visible' },
      { kind: 'pageOutput', pageId: page.id, parameterId: port.number, targetId: ids.number },
      { kind: 'pageOutput', pageId: page.id, parameterId: port.flag, targetId: ids.flag },
      { kind: 'pageOutput', pageId: page.id, parameterId: port.text, targetId: ids.text },
    ];
    owner.controller = { version: 1, routes };
    add('complete', 'button', '完成并返回', .71);
    add('cancel', 'button', '取消并丢弃', .82);
    for (const [suffix, reason] of [['complete', 'completed'], ['cancel', 'cancelled']] as const) {
      const click = node(graph, 'eventClick', { componentId: ids[suffix] });
      connect(graph, click, node(graph, 'closeUiPage', { pageId: page.id, result: reason, reason }));
    }
    return { page, graph, ids, add };
  };

  const first = makePage('甲页', 'qa_ports_first', .07, { number: .20, flag: false, text: '' });
  const other = makePage('乙页', 'qa_ports_other', .53, { number: .43, flag: true, text: 'OTHER_DEFAULT' });
  const open = (graph: BlueprintGraph, previous: BlueprintNode, page: { id: string }, values: { title: string; fraction: number; visibility: boolean }, prefix: string, overlay = false) => {
    const shown = node(graph, 'showUiPage', { pageId: page.id, wait: true, arg_port_title: values.title, arg_port_fraction: values.fraction, arg_port_visibility: values.visibility });
    if (overlay) shown.pageOpening = { presentation: 'overlay', wait: true, input: 'controls', lifetime: 'owner' };
    connect(graph, previous, shown);
    let tail = shown;
    for (const [pin, variable] of [[`out_${port.number}`, 'number'], [`out_${port.flag}`, 'flag'], [`out_${port.text}`, 'text'], ['reason', 'reason']]) {
      const save = node(graph, 'setVariable', { variableId: `${prefix}_${variable}` });
      connect(graph, shown, save, pin, 'value');
      connect(graph, tail, save);
      tail = save;
    }
    return tail;
  };
  first.add('other', 'button', '打开乙页', .90, { height: .07 });
  open(first.graph, node(first.graph, 'eventClick', { componentId: first.ids.other }), other.page, { title: pagePortQa.otherTitle, fraction: .71, visibility: false }, 'other', true);
  const sequence = createBlueprintGraph('function', '验收甲页完成、取消与重开');
  project.blueprints.push(sequence);
  const firstTail = open(sequence, sequence.nodes[0], first.page, { title: pagePortQa.firstTitle, fraction: .32, visibility: true }, 'first');
  const cancelTail = open(sequence, firstTail, first.page, { title: pagePortQa.reopenTitle, fraction: .95, visibility: false }, 'cancel');
  open(sequence, cancelTail, first.page, { title: pagePortQa.lastTitle, fraction: 0, visibility: false }, 'last');
  const passage = project.nodes.find(item => item.kind === 'passage');
  assert.ok(passage);
  passage.lines[0].text = pagePortQa.finished;
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: sequence.id }];
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  assert.equal(project.schemaVersion, uiControllerReuseProjectFormat);
  return { project: projectSchema.parse(project), first, other };
}
