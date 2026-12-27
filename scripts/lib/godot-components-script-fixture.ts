import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { addGameRuntimeObject } from '../../src/core/game-runtime';
import { attachGameRuntimeBlueprint } from '../../src/core/game-runtime-blueprint-authoring';
import { ensureGameRuntimeUiObject } from '../../src/core/game-runtime-ui';
import type { Project } from '../../src/core/model';
import { attachStoryObjectBlueprint } from '../../src/core/story-object-authoring';
import { godotComponentsFixture } from './godot-components-fixture';

const source = `function arrive(current: string, reader: string, logs: list, rows: list, pose: uiTransform, divisor: number,
                count: number, elapsed: number, amount: number, shipment: list, topic: string): void {
  let total = 0;
  for (let index = 0; index < listLength(rows); index++) {
    total += listNumber(rows, index);
  }
  const base = callBlueprintNumber("ledger_double", total);
  setState("base", base);
  setState("history", listAppend(listWith(rows, 0, base), getStateNumber("base")));
  setState("pose", transformWith(pose, "x", transformNumber(pose, "x", 0) + 0.25));
  setVariable("current", base);
  setVariable("logs:0", getVariableNumber("logs:0") + 1);
  emitMessage("counter.ready", getVariableNumber("reader"));
  emitMessage("ledger.rows", getStateList("history"));
  setState("history", listAppend(getStateList("history"), round(-1.5)));
  setState("base", base / divisor);
}
function pulse(count: number, elapsed: number): number {
  if (count < 1) { return 0; }
  setState("count", count);
  setState("elapsed", elapsed);
  setVariable("current", getStateNumber("base") + count);
  return count;
}
function receive(amount: number, shipment: list, topic: string): void {
  if (topic === "ledger.rows") {
    setState("snapshot", shipment);
    return;
  }
  setState("messages", getStateNumber("messages") + amount);
  const valid = amount > 0 || 1 / 0 > 0;
  setState("caption", topic + "=" + String(amount) + "/" + valid);
}
function depart(): void {
  setVariable("logs:1", getVariableNumber("logs:1") + 1);
}
function unbound(): string { return "未挂载的脚本函数"; }`;

function addDouble(project: Project) {
  const graph = createBlueprintGraph('function', '账本数值翻倍');
  graph.id = 'ledger_double';
  graph.exposedInputs = [blueprintPin('amount', '原值', 'input', 'number', 0)];
  graph.exposedOutputs = [blueprintPin('total', '总数', 'output', 'number', 0)];
  const input = blueprintNodeDefaults('getInput');
  input.properties.inputId = 'amount';
  const double = blueprintNodeDefaults('math');
  double.properties = { operation: 'multiply', b: 2 };
  const output = blueprintNodeDefaults('setOutput');
  output.properties.outputId = 'total';
  graph.nodes.push(input, double, output);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  const problem = connectBlueprintPins(graph, graph.nodes[0].id, 'exec', output.id, 'exec_in')
    ?? connectBlueprintPins(graph, input.id, 'value', double.id, 'a')
    ?? connectBlueprintPins(graph, double.id, 'result', output.id, 'value');
  if (problem) throw new Error(problem);
}

function bind(project: Project, behavior: UiScriptBehavior, id: string, name: string, values: number[]) {
  for (const [suffix, label] of [['value', '总数'], ['starts', '进入次数'], ['exits', '离开次数']]) {
    project.variables.push({ id: `${id}_${suffix}`, name: name + label, type: 'number', initial: 0, persistent: false });
  }
  behavior.id = id;
  behavior.inputs = {
    current: { source: 'variable', variableId: id + '_value', access: 'readWrite' },
    reader: { source: 'variable', variableId: id + '_value', access: 'read' },
    logs: { source: 'list', itemType: 'variable', access: 'readWrite', values: [id + '_starts', id + '_exits'] },
    rows: { source: 'list', itemType: 'number', values },
    pose: { source: 'constant', value: { opacity: .5 } },
    divisor: { source: 'parameter', parameterId: 'ledger_divisor' },
    count: { source: 'count' }, elapsed: { source: 'elapsed' },
    amount: { source: 'message' }, shipment: { source: 'value' }, topic: { source: 'messageName' },
  };
}

export function godotComponentScriptsFixture(): Project {
  const project = godotComponentsFixture();
  project.playerDefaults = { textSpeed: 0 };
  project.variables.push({ id: 'ledger_divisor', name: '分账份数', type: 'number', initial: 1, persistent: false });
  addDouble(project);
  const graph = createBlueprintGraph('function', '报时账本');
  graph.id = 'script_ledger';
  graph.nodes = [];
  graph.script = { language: 'vns-ts', version: 2, source };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  graph.componentDefinition = {
    version: 2,
    fields: {
      current: { type: 'variable', variableType: 'number', access: 'readWrite' },
      reader: { type: 'variable', variableType: 'number', access: 'read' },
      logs: { type: 'list', itemType: 'variable', variableType: 'number', access: 'readWrite' },
      rows: { type: 'list', itemType: 'number' }, shipment: { type: 'list', itemType: 'number' },
    },
    state: [
      { id: 'base', name: '起始值', type: 'number', initial: 0 },
      { id: 'count', name: '定时次数', type: 'number', initial: 0 },
      { id: 'elapsed', name: '累计秒数', type: 'number', initial: 0 },
      { id: 'history', name: '记录', type: 'list', itemType: 'number', initial: [] },
      { id: 'snapshot', name: '收到的记录', type: 'list', itemType: 'number', initial: [] },
      { id: 'pose', name: '位置', type: 'uiTransform', initial: {} },
      { id: 'messages', name: '消息总数', type: 'number', initial: 0 },
      { id: 'caption', name: '最后一笔', type: 'string', initial: '' },
    ],
    events: [
      { id: 'open', event: 'show' },
      { id: 'tick', event: 'timer', intervalSeconds: .5, scriptFunction: 'pulse' },
      { id: 'counter', event: 'message', message: 'counter.ready', scriptFunction: 'receive' },
      { id: 'rows', event: 'message', message: 'ledger.rows', scriptFunction: 'receive' },
      { id: 'close', event: 'hide', scriptFunction: 'depart' },
    ],
    messages: [{ name: 'counter.ready', payloadType: 'number' }, { name: 'ledger.rows', payloadType: 'list' }],
    capabilities: {
      variables: [{ fieldId: 'current', access: 'readWrite' }, { fieldId: 'reader', access: 'read' }, { fieldId: 'logs', access: 'readWrite' }],
      emits: ['counter.ready', 'ledger.rows'], receives: ['counter.ready', 'ledger.rows'], functions: ['ledger_double'],
    },
  };
  project.blueprints.push(graph);
  const home = addGameRuntimeObject(project, '常驻账本', () => 'home_host');
  const resident = attachGameRuntimeBlueprint(project, home.id, graph.id);
  resident.id = 'ledger_home';
  bind(project, resident.behavior, resident.id, '常驻账本', [1, 2]);
  ensureGameRuntimeUiObject(project, home.id).propertyControls = { active: { mode: 'follow', parameterId: 'active_b' } };
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const { sceneId, next } = passage;
  const scene = attachStoryObjectBlueprint(project, { kind: 'scene', sceneId }, graph.id);
  bind(project, scene.behavior, 'ledger_scene', '场景账本', [3, 4]);
  const last = passage.lines.pop()!;
  passage.next = 'ledger_choice';
  project.nodes.push({ id: 'ledger_choice', name: '核对账本', kind: 'choice', x: 900, y: 160, sceneId, prompt: '钟声在账本上留下了几笔？', choices: [
    { id: 'wait', text: '再听一会儿', target: 'ledger_end' },
    { id: 'complete', text: '记下第八笔', target: 'ledger_end', condition: { kind: 'compare', variableId: 'ledger_home_value', operator: 'gte', value: 8 } },
  ] }, { id: 'ledger_end', name: '核对完毕', kind: 'passage', sceneId, x: 1250, y: 160, lines: [last], next });
  return project;
}
