import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintNumericCatalog, blueprintNumericInputs, blueprintNumericOutputType, evaluateBlueprintNumeric, type BlueprintNumericType } from '../src/core/blueprint-numeric';
import { blueprintNodePresentation } from '../src/core/blueprint-presentation';
import { createBlueprintNumericFixture, numericCases } from '../scripts/lib/blueprint-numeric-fixture';
import { previewActionContext, expandPreviewActions } from '../src/core/preview-actions';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { BlueprintTraceRecorder, type BlueprintTraceEntry } from '../src/core/blueprint-trace';
import { blueprintStaticOutput, unknownBlueprintValue, type StaticValueContext } from '../src/core/blueprint-static-values';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { projectSchema } from '../src/core/model';

for (const type of Object.keys(blueprintNumericCatalog) as BlueprintNumericType[]) test(type + ' is a typed, compact pure node with stable inputs', () => {
  const node = blueprintNodeDefaults(type), before = structuredClone(node);
  assert.deepEqual(node.pins.filter(pin => pin.direction === 'input').map(({ id, dataType, defaultValue }) => ({ id, dataType, defaultValue })), blueprintNumericInputs[type].map(({ id, dataType, defaultValue }) => ({ id, dataType, defaultValue })));
  assert.equal(node.pins.at(-1)?.id, 'result'); assert.equal(node.pins.at(-1)?.dataType, blueprintNumericOutputType(type));
  assert.ok(node.pins.every(pin => pin.dataType !== 'exec'));
  assert.deepEqual(blueprintNodePresentation(node), { family: 'value', compact: true }); assert.deepEqual(node, before);
});
for (const entry of numericCases) test('numeric value contract: ' + entry.id, () => {
  const values = { ...Object.fromEntries(blueprintNumericInputs[entry.type].map(pin => [pin.id, pin.defaultValue])), ...entry.inputs }, reads: string[] = [];
  const result = evaluateBlueprintNumeric(entry.type, id => { reads.push(id); return values[id]; }, entry.mode);
  assert.deepEqual(result, { ok: true, value: entry.expected }); assert.deepEqual(reads, blueprintNumericInputs[entry.type].map(pin => pin.id));
});
test('all numeric nodes work through connected execution, page events, trace and save parsing', () => {
  const { project, graph, rows, page } = createBlueprintNumericFixture(), before = structuredClone(project);
  assert.deepEqual(validateBlueprints(project), []);
  const context = previewActionContext(project); context.trace = new BlueprintTraceRecorder();
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
  assert.equal(context.incomplete, false);
  for (const row of rows) {
    assert.equal(context.variables[row.variableId], row.expected, row.id);
    const inputs: BlueprintTraceEntry[] = context.trace.snapshot().entries.filter(entry => entry.kind === 'input' && entry.nodeId === row.node.id);
    assert.deepEqual(inputs.map(entry => entry.pinId), blueprintNumericInputs[row.type].map(pin => pin.id), row.id);
    assert.ok(context.trace.snapshot().entries.some(entry => entry.kind === 'output' && entry.nodeId === row.node.id && entry.value === row.expected && entry.available === true));
  }
  const preview = previewUiLogic(project, page.components, page.id, {}, [], { trace: true });
  assert.equal(preview.incomplete, false); for (const row of rows) assert.equal(preview.variables[row.variableId], row.expected, row.id);
  assert.deepEqual(project, before);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(saved.blueprints.find(item => item.id === graph.id)?.nodes, JSON.parse(JSON.stringify(graph.nodes)));
});
test('invalid numeric bounds, modes, overflow and coercions remain diagnostic failures', () => {
  const invalid: { type: BlueprintNumericType; inputs: Record<string, unknown>; mode?: string; message: RegExp }[] = [
    { type: 'clamp', inputs: { min: 4, max: 2 }, message: /最小值/ },
    { type: 'inRange', inputs: { min: 4, max: 2 }, message: /最小值/ },
    { type: 'nearlyEqual', inputs: { tolerance: -1 }, message: /误差/ },
    { type: 'mapRange', inputs: { inputMin: 1, inputMax: 1 }, message: /不能相等/ },
    { type: 'round', inputs: { value: 2 }, mode: 'bankers', message: /取整方式/ },
    { type: 'lerp', inputs: { a: 1e308, b: -1e308, alpha: 4, clampAlpha: false }, message: /有限数值/ },
    { type: 'mapRange', inputs: { inputMin: -1e308, inputMax: 1e308 }, message: /有限数值/ },
    ...[true, '12', NaN, Infinity, -Infinity, undefined].map(value => ({ type: 'abs' as const, inputs: { value }, message: /有限数值/ })),
    { type: 'inRange', inputs: { includeMin: 1 }, message: /开关/ },
    { type: 'mapRange', inputs: { value: 1e308, inputMin: -1e308, inputMax: 0 }, message: /有限数值/ },
    { type: 'mapRange', inputs: { value: 2, inputMin: 0, inputMax: 1, outputMin: -1e308, outputMax: 1e308, clamp: false }, message: /有限数值/ },
  ];
  for (const entry of invalid) {
    const values: Record<string, unknown> = { ...Object.fromEntries(blueprintNumericInputs[entry.type].map(pin => [pin.id, pin.defaultValue])), ...entry.inputs };
    const result = evaluateBlueprintNumeric(entry.type, id => values[id], entry.mode);
    assert.equal(result.ok, false); if (!result.ok) assert.match(result.message, entry.message);
  }
  for (const entry of invalid.slice(0, 7)) {
    const { project, rows } = createBlueprintNumericFixture([{ id: 'invalid', type: entry.type, inputs: entry.inputs as Record<string, number | boolean>, mode: entry.mode, expected: 0 }]);
    assert.ok(validateBlueprints(project).some(issue => entry.message.test(issue.message)), entry.type);
    const context = previewActionContext(project); expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: project.blueprints[0].id }], context); assert.equal(context.incomplete, true);
    assert.equal(context.variables[rows[0].variableId], blueprintNumericOutputType(entry.type) === 'boolean' ? false : 0);
  }
});
test('static analysis never replaces a live numeric input with its initial value', () => {
  const { project, graph, rows } = createBlueprintNumericFixture([numericCases[3]]), input = blueprintNodeDefaults('getInput');
  graph.exposedInputs.push(blueprintPin('external', '输入值', 'input', 'number', -3.75)); input.properties.inputId = 'external'; graph.nodes.push(input); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, input.id, 'value', rows[0].node.id, 'value'), undefined);
  const context: StaticValueContext = { project, graph, inputs: new Map<string, typeof unknownBlueprintValue>([['external', unknownBlueprintValue]]), results: new Map(), onRead: () => undefined, uiValue: () => unknownBlueprintValue };
  assert.equal(blueprintStaticOutput(context, rows[0].node, 'result'), unknownBlueprintValue);
});

test('every declared input rejects coercion and nonfinite data at its own ordered read boundary', () => {
  for (const type of Object.keys(blueprintNumericCatalog) as BlueprintNumericType[]) {
    const pins = blueprintNumericInputs[type];
    for (const [index, pin] of pins.entries()) {
      const invalid = pin.dataType === 'number'
        ? [true, false, '12', '', undefined, null, NaN, Infinity, -Infinity, {}, [], new Number(12)]
        : [0, 1, 'true', '', undefined, null, NaN, {}, [], new Boolean(true)];
      for (const value of invalid) {
        const values: Record<string, unknown> = Object.fromEntries(pins.map(input => [input.id, input.defaultValue]));
        values[pin.id] = value;
        const reads: string[] = [], before = { ...values };
        const result = evaluateBlueprintNumeric(type, id => { reads.push(id); return values[id]; });
        assert.equal(result.ok, false, `${type}.${pin.id} must not coerce ${String(value)}`);
        if (!result.ok) assert.match(result.message, pin.dataType === 'number' ? /有限数值/ : /开关/);
        assert.deepEqual(reads, pins.slice(0, index + 1).map(input => input.id), `${type}.${pin.id} fail-fast read order`);
        assert.deepEqual(values, before);
      }
    }
  }
});

test('independent boundary vectors preserve zero, false, reverse mapping and the four round modes', () => {
  const cases: { type: BlueprintNumericType; inputs: Record<string, number | boolean>; mode?: string; expected: number | boolean }[] = [
    { type: 'clamp', inputs: { value: -0, min: -1, max: 1 }, expected: 0 },
    { type: 'abs', inputs: { value: Number.MIN_VALUE }, expected: Number.MIN_VALUE },
    { type: 'round', inputs: { value: 0.5000000000000001 }, expected: 1 },
    { type: 'round', inputs: { value: -0.5000000000000001 }, expected: -1 },
    { type: 'round', inputs: { value: -0 }, mode: 'floor', expected: 0 },
    { type: 'round', inputs: { value: -0.25 }, mode: 'ceil', expected: 0 },
    { type: 'round', inputs: { value: -0.25 }, mode: 'truncate', expected: 0 },
    { type: 'inRange', inputs: { value: 2, min: 2, max: 2, includeMin: true, includeMax: true }, expected: true },
    { type: 'inRange', inputs: { value: 2, min: 2, max: 2, includeMin: false, includeMax: true }, expected: false },
    { type: 'inRange', inputs: { value: 2, min: 2, max: 2, includeMin: true, includeMax: false }, expected: false },
    { type: 'nearlyEqual', inputs: { a: 0, b: -0, tolerance: 0 }, expected: true },
    { type: 'mapRange', inputs: { value: 25, inputMin: 100, inputMax: 0, outputMin: 10, outputMax: -10 }, expected: -5 },
    { type: 'mapRange', inputs: { value: -50, inputMin: 100, inputMax: 0, outputMin: 0, outputMax: 2, clamp: false }, expected: 3 },
    { type: 'mapRange', inputs: { value: 2, inputMin: 0, inputMax: 2, outputMin: 5, outputMax: 5 }, expected: 5 },
    { type: 'lerp', inputs: { a: -0, b: -0, alpha: 0, clampAlpha: false }, expected: 0 },
    { type: 'lerp', inputs: { a: 10, b: 30, alpha: 2, clampAlpha: false }, expected: 50 },
    { type: 'lerp', inputs: { a: 10, b: 30, alpha: 2, clampAlpha: true }, expected: 30 },
  ];
  for (const item of cases) {
    const values = { ...Object.fromEntries(blueprintNumericInputs[item.type].map(pin => [pin.id, pin.defaultValue])), ...item.inputs };
    const reads: string[] = [];
    const actual = evaluateBlueprintNumeric(item.type, id => { reads.push(id); return values[id]; }, item.mode);
    assert.deepEqual(actual, { ok: true, value: item.expected });
    assert.deepEqual(reads, blueprintNumericInputs[item.type].map(pin => pin.id));
    if (actual.ok && actual.value === 0) assert.equal(Object.is(actual.value, -0), false);
  }
  for (const mode of ['bankers', '', true, 1, null, {}, []]) {
    const result = evaluateBlueprintNumeric('round', () => 1.5, mode);
    assert.equal(result.ok, false); if (!result.ok) assert.match(result.message, /取整方式/);
  }
});

test('unknown and prototype operation names fail explicitly without sampling input data', () => {
  for (const type of ['unknownNumeric', '__proto__', 'prototype', 'constructor']) {
    let reads = 0;
    const result = evaluateBlueprintNumeric(type as BlueprintNumericType, () => { reads++; return 0; });
    assert.equal(result.ok, false, type);
    if (!result.ok) assert.match(result.message, /未知|不支持/);
    assert.equal(reads, 0);
  }
});

test('registration does not normalize malformed numeric pins or excuse exec contamination', () => {
  for (const type of Object.keys(blueprintNumericCatalog) as BlueprintNumericType[]) {
    const entry = numericCases.find(item => item.type === type)!;
    for (const corruption of ['missingInput', 'wrongDirection', 'wrongResultType', 'extraInput', 'exec'] as const) {
      const { project, rows } = createBlueprintNumericFixture([entry]), node = rows[0].node;
      if (corruption === 'missingInput') node.pins.shift();
      else if (corruption === 'wrongDirection') node.pins[0].direction = 'output';
      else if (corruption === 'wrongResultType') node.pins.at(-1)!.dataType = blueprintNumericOutputType(type) === 'number' ? 'boolean' : 'number';
      else if (corruption === 'extraInput') node.pins.push(blueprintPin('unexpected', '额外引脚', 'input', 'number', 0));
      else node.pins.push(blueprintPin('exec_in', '非法执行', 'input', 'exec'));
      const before = structuredClone(project);
      assert.ok(validateBlueprints(project).some(issue => /数值运算/.test(issue.message)), `${type}/${corruption}`);
      assert.deepEqual(project, before, '诊断不得自动恢复或改写作者工程');
      if (corruption === 'exec') assert.deepEqual(blueprintNodePresentation(node), { family: 'action', compact: false });
    }
  }
});
