import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { blueprintNumericInputs, blueprintNumericOutputType, type BlueprintNumericType } from '../../src/core/blueprint-numeric';
import { componentBlueprintTransactionProblem } from '../../src/core/component-transaction-blueprint';
import { createCustomUiPage } from '../../src/core/game-flow';
import { createProject, newNode, projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';

export interface NumericCase { id: string; type: BlueprintNumericType; inputs: Record<string, number | boolean>; mode?: string; expected: number | boolean }
/** Independent expected values, shared by authored preview/native fixtures. */
export const numericCases: readonly NumericCase[] = [
  { id: 'clamp_lower', type: 'clamp', inputs: { value: -3, min: 0, max: 10 }, expected: 0 },
  { id: 'clamp_upper', type: 'clamp', inputs: { value: 13, min: 0, max: 10 }, expected: 10 },
  { id: 'clamp_equal', type: 'clamp', inputs: { value: 13, min: 4, max: 4 }, expected: 4 },
  { id: 'absolute', type: 'abs', inputs: { value: -3.75 }, expected: 3.75 },
  { id: 'negative_zero', type: 'abs', inputs: { value: -0 }, expected: 0 },
  { id: 'round_positive', type: 'round', inputs: { value: 2.5 }, expected: 3 },
  { id: 'round_negative', type: 'round', inputs: { value: -2.5 }, expected: -3 },
  { id: 'round_negative_half', type: 'round', inputs: { value: -.5 }, expected: -1 },
  { id: 'round_below_half', type: 'round', inputs: { value: .49999999999999994 }, expected: 0 },
  { id: 'round_above_negative_half', type: 'round', inputs: { value: -.49999999999999994 }, expected: 0 },
  { id: 'round_large_integer', type: 'round', inputs: { value: 4503599627370497 }, expected: 4503599627370497 },
  { id: 'round_large_negative_integer', type: 'round', inputs: { value: -4503599627370497 }, expected: -4503599627370497 },
  { id: 'round_floor', type: 'round', inputs: { value: -1.2 }, mode: 'floor', expected: -2 },
  { id: 'round_ceil', type: 'round', inputs: { value: -1.2 }, mode: 'ceil', expected: -1 },
  { id: 'round_truncate', type: 'round', inputs: { value: -1.8 }, mode: 'truncate', expected: -1 },
  { id: 'range_min', type: 'inRange', inputs: { value: 0, min: 0, max: 1 }, expected: true },
  { id: 'range_min_exclusive', type: 'inRange', inputs: { value: 0, min: 0, max: 1, includeMin: false }, expected: false },
  { id: 'range_max', type: 'inRange', inputs: { value: 1, min: 0, max: 1 }, expected: true },
  { id: 'range_max_exclusive', type: 'inRange', inputs: { value: 1, min: 0, max: 1, includeMax: false }, expected: false },
  { id: 'nearly_boundary', type: 'nearlyEqual', inputs: { a: 1, b: 1.25, tolerance: .25 }, expected: true },
  { id: 'nearly_outside', type: 'nearlyEqual', inputs: { a: 1, b: 1.5, tolerance: .25 }, expected: false },
  { id: 'nearly_exact', type: 'nearlyEqual', inputs: { a: -5, b: -5, tolerance: 0 }, expected: true },
  { id: 'mapping', type: 'mapRange', inputs: { value: 25, inputMin: 0, inputMax: 100, outputMin: 0, outputMax: 1 }, expected: .25 },
  { id: 'mapping_reversed', type: 'mapRange', inputs: { value: 75, inputMin: 100, inputMax: 0, outputMin: 0, outputMax: 1 }, expected: .25 },
  { id: 'mapping_clamped', type: 'mapRange', inputs: { value: 150, inputMin: 0, inputMax: 100, outputMin: 0, outputMax: 2 }, expected: 2 },
  { id: 'mapping_extrapolate', type: 'mapRange', inputs: { value: 150, inputMin: 0, inputMax: 100, outputMin: 0, outputMax: 2, clamp: false }, expected: 3 },
  { id: 'lerp', type: 'lerp', inputs: { a: 10, b: 30, alpha: .25 }, expected: 15 },
  { id: 'lerp_clamped', type: 'lerp', inputs: { a: 10, b: 30, alpha: -1 }, expected: 10 },
  { id: 'lerp_extrapolate', type: 'lerp', inputs: { a: 10, b: 30, alpha: -1, clampAlpha: false }, expected: -10 },
  { id: 'lerp_large_alpha_binary64', type: 'lerp', inputs: { a: 1, b: 1, alpha: 18014398509481984, clampAlpha: false }, expected: 0 },
];
export function createBlueprintNumericFixture(cases = numericCases) {
  const project = createProject('通用数值节点验收'); project.id = 'blueprint_numeric_matrix';
  const graph = createBlueprintGraph('function', '范围、取整与映射'); project.blueprints.push(graph);
  const wire = (owner: BlueprintGraph, a: BlueprintNode, from: string, b: BlueprintNode, to: string) => assert.equal(connectBlueprintPins(owner, a.id, from, b.id, to), undefined);
  let previous = graph.nodes[0];
  const rows = cases.map((entry, index) => {
    const variableId = 'numeric_' + entry.id, type = blueprintNumericOutputType(entry.type);
    project.variables.push({ id: variableId, name: variableId, type, initial: type === 'boolean' ? false : 0, persistent: false });
    const node = blueprintNodeDefaults(entry.type, index), write = blueprintNodeDefaults('setVariable', index);
    node.id = 'numeric_node_' + entry.id; Object.assign(node.properties, entry.inputs, entry.mode ? { mode: entry.mode } : {});
    node.x = 80; node.y = 80 + index * 390; write.x = 620; write.y = node.y;
    write.properties = { variableId }; graph.nodes.push(node, write); synchronizeBlueprintSignatures(project);
    wire(graph, previous, previous.type === 'event' ? 'exec' : 'exec_out', write, 'exec_in'); wire(graph, node, 'result', write, 'value'); previous = write;
    return { ...entry, variableId, node, write };
  });
  const page = createCustomUiPage(project, '数值页面');
  const pageGraph = project.blueprints.find(graph => graph.uiPageId === page.id)!;
  const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = graph.id; pageGraph.nodes.push(call); synchronizeBlueprintSignatures(project);
  wire(pageGraph, pageGraph.nodes[0], 'exec', call, 'exec_in');
  const callPage = createBlueprintGraph('function', '打开数值页面'), show = blueprintNodeDefaults('showUiPage'); show.properties = { pageId: page.id, wait: true }; callPage.nodes.push(show); project.blueprints.push(callPage); wire(callPage, callPage.nodes[0], 'exec', show, 'exec_in');
  const start = project.nodes.find(node => node.kind === 'passage')!;
  if (start.kind !== 'passage') throw new Error('Missing fixture passage');
  start.lines[0].text = '数值运算准备完成。'; start.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  const after = newNode('passage', start.sceneId); if (after.kind !== 'passage') throw new Error('Missing fixture passage');
  after.lines[0].text = '数值页面已返回。'; after.lines[0].actions = [{ kind: 'blueprint', blueprintId: callPage.id }]; after.next = start.next; start.next = after.id; project.nodes.push(after);
  synchronizeBlueprintSignatures(project);
  return { project, graph, rows, page, pageGraph, start, after };
}

/** Build a standalone pure helper function eligible for V2 synchronous component calls. */
export function createPureNumericHelperGraph(project: Project, entry: NumericCase, index: number) {
  const graph = createBlueprintGraph('function', `V2 纯数值 · ${entry.id}`);
  graph.id = `qa_v2_numeric_${entry.id}`;
  const outputType = blueprintNumericOutputType(entry.type);
  graph.exposedOutputs = [blueprintPin('result', '结果', 'output', outputType, outputType === 'boolean' ? false : 0)];
  const calculation = blueprintNodeDefaults(entry.type, index);
  calculation.id = `qa_v2_calc_${entry.id}`;
  Object.assign(calculation.properties, entry.inputs, entry.mode ? { mode: entry.mode } : {});
  calculation.x = 120; calculation.y = 140;
  const output = blueprintNodeDefaults('setOutput', index);
  output.id = `qa_v2_out_${entry.id}`;
  output.properties.outputId = 'result';
  output.x = 460; output.y = 120;
  graph.nodes.push(calculation, output);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', output.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, calculation.id, 'result', output.id, 'value'), undefined);
  assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
  return { entry, graph, calculation, output };
}

/** Build a parameterized pure helper so invalid numeric domains arrive via dynamic V2 script arguments. */
export function createParameterizedNumericHelperGraph(project: Project, type: BlueprintNumericType, id: string, name: string) {
  const graph = createBlueprintGraph('function', name);
  graph.id = id;
  const inputs = blueprintNumericInputs[type];
  const outputType = blueprintNumericOutputType(type);
  graph.exposedInputs = inputs.map((pin, index) => blueprintPin(`arg_${index}`, pin.name, 'input', pin.dataType, pin.defaultValue));
  graph.exposedOutputs = [blueprintPin('result', '结果', 'output', outputType, outputType === 'boolean' ? false : 0)];
  const calculation = blueprintNodeDefaults(type);
  calculation.id = `${id}_calc`;
  calculation.x = 340; calculation.y = 140;
  const output = blueprintNodeDefaults('setOutput');
  output.id = `${id}_out`;
  output.properties.outputId = 'result';
  output.x = 660; output.y = 120;
  graph.nodes.push(calculation, output);
  inputs.forEach((pin, index) => {
    const reader = blueprintNodeDefaults('getInput', index);
    reader.id = `${id}_in_${index}`;
    reader.properties.inputId = `arg_${index}`;
    reader.x = 40; reader.y = 60 + index * 110;
    graph.nodes.push(reader);
    synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(graph, reader.id, 'value', calculation.id, pin.id), undefined);
  });
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', output.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, calculation.id, 'result', output.id, 'value'), undefined);
  assert.equal(componentBlueprintTransactionProblem(project, graph.id), undefined);
  return { graph, calculation, output };
}

export interface Slice1bBadDomainSpec {
  readonly id: string;
  readonly eventId: string;
  readonly scriptFunction: string;
  readonly helperId: string;
  readonly calcNodeId: string;
  readonly type: BlueprintNumericType;
  readonly callArgs: string;
  readonly expectedError: string;
  readonly buttonId: string;
}

export function createBlueprintNumericSlice1bFixture(cases = numericCases) {
  const base = createBlueprintNumericFixture(cases);
  const { project, page, pageGraph } = base;
  project.width = 1280;
  project.height = 720;
  // Also place a round node directly on the page event graph so 199px inspector checks can edit selectFields on both mounts.
  const pageRound = blueprintNodeDefaults('round', 99);
  pageRound.id = 'qa_page_round';
  pageRound.x = 240;
  pageRound.y = 260;
  pageGraph.nodes.push(pageRound);

  const helpers = cases.map((entry, index) => createPureNumericHelperGraph(project, entry, index));
  const numberHelpers = helpers.filter(item => blueprintNumericOutputType(item.entry.type) === 'number');
  const booleanHelpers = helpers.filter(item => blueprintNumericOutputType(item.entry.type) === 'boolean');

  const badSpecs: readonly Slice1bBadDomainSpec[] = [
    { id: 'clamp', eventId: 'bad_clamp', scriptFunction: 'failClamp', helperId: 'qa_bad_clamp', calcNodeId: 'qa_bad_clamp_calc', type: 'clamp', callArgs: '0, 2, 1', expectedError: '最小值不能大于最大值', buttonId: 'qa_btn_bad_clamp' },
    { id: 'inRange', eventId: 'bad_in_range', scriptFunction: 'failInRange', helperId: 'qa_bad_in_range', calcNodeId: 'qa_bad_in_range_calc', type: 'inRange', callArgs: '0, 2, 1, true, true', expectedError: '最小值不能大于最大值', buttonId: 'qa_btn_bad_in_range' },
    { id: 'nearlyEqual', eventId: 'bad_nearly_equal', scriptFunction: 'failNearlyEqual', helperId: 'qa_bad_nearly_equal', calcNodeId: 'qa_bad_nearly_equal_calc', type: 'nearlyEqual', callArgs: '0, 0, -1', expectedError: '允许误差不能是负数', buttonId: 'qa_btn_bad_nearly_equal' },
    { id: 'mapRange', eventId: 'bad_map_range', scriptFunction: 'failMapRange', helperId: 'qa_bad_map_range', calcNodeId: 'qa_bad_map_range_calc', type: 'mapRange', callArgs: '0, 1, 1, 0, 1, true', expectedError: '输入起点和终点不能相等', buttonId: 'qa_btn_bad_map_range' },
    { id: 'lerp', eventId: 'bad_lerp', scriptFunction: 'failLerp', helperId: 'qa_bad_lerp', calcNodeId: 'qa_bad_lerp_calc', type: 'lerp', callArgs: '1e308, -1e308, 4, false', expectedError: '有限数值', buttonId: 'qa_btn_bad_lerp' },
  ];
  const badHelpers = badSpecs.map(spec => createParameterizedNumericHelperGraph(project, spec.type, spec.helperId, `V2 非法域 · ${spec.id}`));

  const host = insertUiObject(project, page.id, undefined, { name: 'V2数值事务容器', x: 0.08, y: 0.14, width: 0.84, height: 0.56 });
  host.id = 'qa_numeric_host';
  const targetOwner = insertUiObject(project, page.id, undefined, { name: 'V2数值文本容器', x: 0.04, y: 0.06, width: 0.92, height: 0.18, parentId: host.id });
  targetOwner.id = 'qa_numeric_target_owner';
  const target = addUiObjectComponent(project, page.id, targetOwner.id, 'text', { name: 'V2数值文本', text: '初始数值文本' });
  target.id = 'qa_numeric_target';

  const commitOwner = insertUiObject(project, page.id, undefined, { name: 'V2提交对照容器', x: 0.04, y: 0.28, width: 0.28, height: 0.16, parentId: host.id });
  commitOwner.id = 'qa_commit_owner';
  const commitButton = addUiObjectComponent(project, page.id, commitOwner.id, 'button', { name: '提交对照', text: '提交对照' });
  commitButton.id = 'qa_btn_commit';

  const badButtons = badSpecs.map((spec, index) => {
    const owner = insertUiObject(project, page.id, undefined, { name: `非法域按钮容器_${spec.id}`, x: 0.04 + index * 0.18, y: 0.52, width: 0.16, height: 0.16, parentId: host.id });
    owner.id = `qa_bad_owner_${spec.eventId}`;
    const btn = addUiObjectComponent(project, page.id, owner.id, 'button', { name: `非法域_${spec.id}`, text: spec.id });
    btn.id = spec.buttonId;
    return { spec, button: btn };
  });

  const scoreVariableId = 'qa_numeric_score';
  project.variables.push({ id: scoreVariableId, name: 'V2验收分数', type: 'number', initial: 0, persistent: false });

  const onShowLines = [
    'function onShow(target: component, score: string): void {',
    '  let nums = getStateList("v2_numbers");',
    ...numberHelpers.map(item => `  nums = listAppend(nums, callBlueprintNumber("${item.graph.id}"));`),
    '  setState("v2_numbers", nums);',
    '  let bools = getStateList("v2_booleans");',
    ...booleanHelpers.map(item => `  bools = listAppend(bools, callBlueprintBoolean("${item.graph.id}"));`),
    '  setState("v2_booleans", bools);',
    '  setText(target, "V2数值已就绪");',
    '  setVariable("score", 11);',
    '  setState("published", 1);',
    '  emitMessage("numeric.committed", 11);',
    '}',
  ];
  const commitLines = [
    'function onCommit(target: component, score: string): void {',
    '  setText(target, "存档后已修改");',
    '  setVariable("score", 42);',
    '  setState("published", getStateNumber("published") + 1);',
    '  emitMessage("numeric.committed", 42);',
    '}',
  ];
  const badFnLines = badSpecs.map(spec => {
    const returnsBool = blueprintNumericOutputType(spec.type) === 'boolean';
    const returnType = returnsBool ? 'boolean' : 'number';
    const caller = returnsBool ? 'callBlueprintBoolean' : 'callBlueprintNumber';
    return [
      `function ${spec.scriptFunction}(target: component, score: string): ${returnType} {`,
      '  setText(target, "不应提交");',
      '  setVariable("score", 999);',
      '  setState("published", getStateNumber("published") + 1);',
      '  emitMessage("numeric.committed", 999);',
      `  return ${caller}("${spec.helperId}", ${spec.callArgs});`,
      '}',
    ].join('\n');
  });
  const source = [...onShowLines, ...commitLines, ...badFnLines].join('\n');
  const program = compileBehaviorScript(source, { version: 2 });
  const componentGraph = createBlueprintGraph('function', 'V2数值事务组件');
  Object.assign(componentGraph, {
    id: 'qa_numeric_component',
    nodes: [],
    links: [],
    script: { language: 'vns-ts' as const, version: 2 as const, source },
    ...behaviorScriptPins(program),
    componentDefinition: {
      version: 2 as const,
      fields: {
        target: { type: 'component' as const, targetKind: 'text' },
        score: { type: 'variable' as const, variableType: 'number' as const, access: 'readWrite' as const },
      },
      events: [
        { id: 'on_show', event: 'show' as const, scriptFunction: 'onShow' },
        { id: 'commit_step', event: 'click' as const, scriptFunction: 'onCommit' },
        ...badSpecs.map(spec => ({ id: spec.eventId, event: 'click' as const, scriptFunction: spec.scriptFunction })),
      ],
      state: [
        { id: 'published', name: '成功提交计数', type: 'number' as const, initial: 0 },
        { id: 'v2_numbers', name: '数值向量结果', type: 'list' as const, itemType: 'number' as const, initial: [] },
        { id: 'v2_booleans', name: '开关向量结果', type: 'list' as const, itemType: 'boolean' as const, initial: [] },
      ],
      messages: [{ name: 'numeric.committed', payloadType: 'number' as const }],
      capabilities: {
        objects: [{ fieldId: 'target', access: 'write' as const }],
        variables: [{ fieldId: 'score', access: 'readWrite' as const }],
        emits: ['numeric.committed'],
        functions: [...helpers.map(item => item.graph.id), ...badHelpers.map(item => item.graph.id)],
      },
    },
  });
  project.blueprints.push(componentGraph);
  const mountId = 'qa_numeric_mount';
  host.scriptBehaviors = [{
    id: mountId,
    graphId: componentGraph.id,
    version: 2,
    definition: true,
    event: 'show',
    inputs: {
      target: { source: 'component', componentId: target.id },
      score: { source: 'variable', variableId: scoreVariableId, access: 'readWrite' },
    },
    eventSources: Object.fromEntries([
      ['commit_step', commitButton.id],
      ...badButtons.map(({ spec, button }) => [spec.eventId, button.id]),
    ]),
  }];

  synchronizeBlueprintSignatures(project);
  ensureAssetAssignments(project);
  project.schemaVersion = 49;
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), [], 'Slice 1B 实机夹具必须通过真实诊断。');
  return {
    ...base,
    pageRound,
    v2: {
      host,
      target,
      commitButton,
      componentGraph,
      mountId,
      scoreVariableId,
      helpers,
      numberCases: numberHelpers.map(item => item.entry),
      booleanCases: booleanHelpers.map(item => item.entry),
      badSpecs,
      badHelpers,
      badButtons,
    },
  };
}
