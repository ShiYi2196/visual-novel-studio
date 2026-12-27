import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  BLUEPRINT_NUMERIC_TYPES, numericSemanticVersion,
  type BlueprintExecutionProfile, type NumericNodeDefinition, type NumericProfileBinding, type NumericSemanticVersion,
} from '../src/core/blueprints/contracts';
import * as registry from '../src/core/blueprints/numeric-registry';
import { createValidatedNumericProfileBindings, numericNodeDefinition, numericNodeDefinitions } from '../src/core/blueprints/numeric-registry';
import { blueprintCatalog, blueprintNodeDefaults } from '../src/core/blueprint';
import { blueprintNumericCatalog, blueprintNumericInputs, blueprintNumericOutputType, blueprintRoundModes, type BlueprintNumericResult } from '../src/core/blueprint-numeric';
import { blueprintNodeCapabilities } from '../src/core/blueprint-capability-types';
import { blueprintNodePresentation, blueprintNumericPresentation } from '../src/core/blueprint-presentation';
import { previewFlowNumericBindings } from '../src/core/preview-actions';
import { previewComponentTransactionNumericBindings } from '../src/core/component-transaction-blueprint';
import { numericCases } from '../scripts/lib/blueprint-numeric-fixture';

const profiles: readonly BlueprintExecutionProfile[] = ['preview-flow', 'preview-component-transaction', 'godot-flow', 'godot-component-transaction'];
type Handler = (input: (pin: string) => unknown, mode?: unknown) => BlueprintNumericResult;
const actualPreviewTables = [previewFlowNumericBindings, previewComponentTransactionNumericBindings] as const;
const expectedTypes = ['clamp', 'abs', 'round', 'inRange', 'nearlyEqual', 'mapRange', 'lerp'];
const expectedInputDefaults = {
  clamp: { value: 0, min: 0, max: 1 }, abs: { value: 0 }, round: { value: 0 },
  inRange: { value: 0, min: 0, max: 1, includeMin: true, includeMax: true },
  nearlyEqual: { a: 0, b: 0, tolerance: .0001 },
  mapRange: { value: 0, inputMin: 0, inputMax: 1, outputMin: 0, outputMax: 1, clamp: true },
  lerp: { a: 0, b: 1, alpha: .5, clampAlpha: true },
} as const;

function candidateBindings(): NumericProfileBinding<Handler>[] {
  return previewFlowNumericBindings.bindings.map(binding => ({ ...binding, semanticVersion: { ...binding.semanticVersion } }));
}
function assertMetadataFrozen(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertMetadataFrozen(child);
}

test('the registry is a closed seven-definition leaf with no fake profile support or writable map', () => {
  assert.deepEqual(BLUEPRINT_NUMERIC_TYPES, expectedTypes);
  assert.deepEqual(numericNodeDefinitions.map(definition => definition.storedType), expectedTypes);
  assert.equal(new Set(numericNodeDefinitions.map(definition => definition.id)).size, 7);
  assert.equal(Array.isArray(numericNodeDefinitions), true);
  assertMetadataFrozen(BLUEPRINT_NUMERIC_TYPES); assertMetadataFrozen(numericSemanticVersion);
  assertMetadataFrozen(numericNodeDefinitions);
  for (const name of ['register', 'unregister', 'numericBindingsForProfile', 'numericDefinitionsForProfile']) assert.equal(name in registry, false, name);
  for (const type of ['unknownNumeric', '__proto__', 'prototype', 'constructor', 'toString', 'Lerp', '']) assert.equal(numericNodeDefinition(type), undefined, type);
});

test('pins, mutable authored defaults, catalog and editor metadata are exact views of the same definition', () => {
  for (const definition of numericNodeDefinitions) {
    const type = definition.storedType, first = blueprintNodeDefaults(type), second = blueprintNodeDefaults(type);
    assert.equal(numericNodeDefinition(type), definition);
    assert.equal(definition.id, `core.numeric.${type}`);
    assert.equal(definition.contractVersion, 1); assert.deepEqual(definition.semanticVersion, { id: 'core.numeric.strict', version: 1 });
    assert.deepEqual([...first.pins], definition.pins);
    assert.deepEqual(definition.pins.filter(pin => pin.direction === 'input').map(pin => [pin.id, pin.defaultValue]), Object.entries(expectedInputDefaults[type]));
    assert.deepEqual(definition.pins.filter(pin => pin.direction === 'output').map(pin => [pin.id, pin.dataType]), [['result', type === 'inRange' || type === 'nearlyEqual' ? 'boolean' : 'number']]);
    assert.deepEqual({ ...first.properties }, definition.propertyDefaults);
    assert.deepEqual(blueprintNumericInputs[type], definition.pins.filter(pin => pin.direction === 'input').map(({ id, name, dataType, defaultValue }) => ({ id, name, dataType, defaultValue })));
    assert.equal(blueprintNumericOutputType(type), definition.pins.at(-1)?.dataType);
    assert.deepEqual(blueprintCatalog[type], definition.display); assert.deepEqual(blueprintNumericCatalog[type], definition.display);
    assert.deepEqual(blueprintNodePresentation(first), { family: 'value', compact: true });
    assert.deepEqual(blueprintNodeCapabilities(first), []); assert.deepEqual(definition.contextCapabilities, []);
    assert.equal(definition.pure, true); assert.equal(definition.compact, true);
    for (const pin of definition.pins) assert.deepEqual(blueprintNumericPresentation(first, pin.id), definition.pinHints[pin.id] ?? {});
    assert.notEqual(first.pins, definition.pins); assert.notEqual(first.pins, second.pins);
    assert.notEqual(first.properties, definition.propertyDefaults); assert.notEqual(first.properties, second.properties);
    assert.equal(Object.isFrozen(first.pins), false); assert.equal(Object.isFrozen(first.properties), false);
    const before = structuredClone(definition), secondBefore = structuredClone(second);
    first.pins[0].name = '作者修改'; first.pins[0].defaultValue = 123; first.properties.custom = '作者文本';
    assert.deepEqual(second, secondBefore); assert.deepEqual(definition, before);
    assert.equal(Reflect.set(definition.pins[0], 'name', '禁止覆盖'), false);
    assert.equal(Reflect.set(definition.propertyDefaults, 'custom', '禁止覆盖'), false);
    assert.deepEqual(definition, before);
  }
  const round = numericNodeDefinition('round')!;
  assert.deepEqual(round.selectFields, [{ id: 'mode', label: '取整方式', defaultValue: 'nearest', options: blueprintRoundModes }]);
  assert.deepEqual(round.propertyDefaults, { mode: 'nearest' });
  assert.deepEqual(Object.keys(round.selectFields[0].options), ['nearest', 'floor', 'ceil', 'truncate']);
  assert.equal(Reflect.set(round.selectFields[0].options, 'nearest', '禁止覆盖'), false);
  assert.deepEqual(numericNodeDefinition('nearlyEqual')!.pinHints.tolerance, { min: 0, step: 'any' });
  assert.deepEqual(numericNodeDefinition('lerp')!.pinHints.alpha, { unit: '比例', step: .01 });
  assert.equal(Reflect.set(numericNodeDefinition('lerp')!.pinHints.alpha, 'step', 2), false);
});

for (const table of actualPreviewTables) test(`${table.profile} contains real immutable callable bindings for every independent vector`, () => {
  assert.deepEqual(table.storedTypes, expectedTypes);
  assert.equal(table.bindings.length, 7);
  assert.equal(Object.isFrozen(table), true); assert.equal(Object.isFrozen(table.bindings), true); assert.equal(Object.isFrozen(table.storedTypes), true);
  assert.throws(() => (table.bindings as NumericProfileBinding<Handler>[]).pop(), TypeError);
  for (const binding of table.bindings) {
    assert.equal(Object.isFrozen(binding), true); assertMetadataFrozen(binding.semanticVersion);
    assert.equal(typeof binding.handler, 'function');
    assert.equal(binding.definitionId, numericNodeDefinition(binding.storedType)!.id);
    assert.equal(binding.contractVersion, 1); assert.deepEqual(binding.semanticVersion, numericSemanticVersion);
    assert.equal(table.get(binding.storedType), binding); assert.equal(table.require(binding.storedType), binding);
  }
  for (const entry of numericCases) {
    const values: Record<string, unknown> = { ...Object.fromEntries(blueprintNumericInputs[entry.type].map(pin => [pin.id, pin.defaultValue])), ...entry.inputs };
    const before = { ...values }, reads: string[] = [];
    const result = table.require(entry.type).handler(id => { reads.push(id); return values[id]; }, entry.mode);
    assert.deepEqual(result, { ok: true, value: entry.expected }, `${table.profile}/${entry.id}`);
    assert.deepEqual(reads, blueprintNumericInputs[entry.type].map(pin => pin.id)); assert.deepEqual(values, before);
  }
  for (const type of BLUEPRINT_NUMERIC_TYPES) {
    const pins = blueprintNumericInputs[type];
    for (const [index, pin] of pins.entries()) {
      const invalid = pin.dataType === 'number' ? [true, '12', undefined, NaN, Infinity, -Infinity] : [0, 1, 'true', undefined];
      for (const value of invalid) {
        const inputs: Record<string, unknown> = Object.fromEntries(pins.map(input => [input.id, input.defaultValue]));
        inputs[pin.id] = value;
        const reads: string[] = [];
        const result = table.require(type).handler(id => { reads.push(id); return inputs[id]; });
        assert.equal(result.ok, false, `${table.profile}/${type}.${pin.id}`);
        assert.deepEqual(reads, pins.slice(0, index + 1).map(input => input.id));
      }
    }
  }
  for (const type of ['missing', '__proto__', 'constructor', 'prototype']) {
    assert.equal(table.get(type), undefined); assert.throws(() => table.require(type), /缺少|未知/);
  }
  let reads = 0;
  assert.throws(() => table.require('lerp', { id: 'core.numeric.strict', version: 2 } as unknown as NumericSemanticVersion).handler(() => { reads++; return 0; }), /版本/);
  assert.equal(reads, 0, '版本拒绝发生在引脚读取之前');
});

for (const profile of profiles) test(`${profile} pure batch validation rejects missing, duplicate, mismatched and unknown bindings atomically`, () => {
  const definitions = structuredClone(numericNodeDefinitions);
  const base = candidateBindings(), graph = { nodes: [blueprintNodeDefaults('lerp')], links: [], originalText: '作者文本保持不变' };
  const graphBefore = structuredClone(graph), definitionBefore = structuredClone(definitions), baseBefore = base.map(binding => ({ ...binding, semanticVersion: { ...binding.semanticVersion } }));
  const cases: { name: string; values: NumericProfileBinding<Handler>[]; message: RegExp }[] = [
    { name: 'missing lerp', values: base.filter(binding => binding.storedType !== 'lerp'), message: /缺少.*lerp/ },
    { name: 'duplicate lerp', values: [...base, { ...base.at(-1)! }], message: /重复.*lerp/ },
    { name: 'unknown operation', values: [...base, { ...base[0], storedType: 'unknownNumeric' } as unknown as NumericProfileBinding<Handler>], message: /未知/ },
    { name: 'wrong identity', values: base.map((binding, index) => index ? binding : { ...binding, definitionId: 'core.numeric.lerp' } as NumericProfileBinding<Handler>), message: /身份|匹配/ },
    { name: 'wrong contract version', values: base.map((binding, index) => index ? binding : { ...binding, contractVersion: 2 } as unknown as NumericProfileBinding<Handler>), message: /版本|匹配/ },
  ];
  for (const semantic of [{ id: 'core.numeric.strict', version: 2 }, { id: 'core.numeric.strict', version: 0 }, { id: 'core.numeric.strict', version: '1' }, { id: 'core.numeric.strict', version: NaN }, { id: 'core.numeric.other', version: 1 }, {}, null, undefined]) {
    cases.push({ name: `bad semantic ${String(semantic)}`, values: base.map((binding, index) => index ? binding : { ...binding, semanticVersion: semantic } as unknown as NumericProfileBinding<Handler>), message: /版本|匹配/ });
  }
  for (const handler of [undefined, null, 'vn_bp_numeric', 1, {}, []]) cases.push({ name: `noncallable ${String(handler)}`, values: base.map((binding, index) => index ? binding : { ...binding, handler } as unknown as NumericProfileBinding<Handler>), message: /函数/ });
  for (const key of ['__proto__', 'prototype', 'constructor']) {
    const badType = { ...base[0], storedType: key } as unknown as NumericProfileBinding<Handler>;
    cases.push({ name: `prototype operation ${key}`, values: [...base.slice(0, -1), badType], message: /未知|原型/ });
    const badKey = { ...base[0] }; Object.defineProperty(badKey, key, { value: 'forbidden', enumerable: true });
    cases.push({ name: `prototype own key ${key}`, values: [badKey, ...base.slice(1)], message: /原型/ });
    const semantic = { ...base[0].semanticVersion }; Object.defineProperty(semantic, key, { value: 'forbidden', enumerable: true });
    cases.push({ name: `semantic prototype key ${key}`, values: [{ ...base[0], semanticVersion: semantic }, ...base.slice(1)], message: /原型/ });
  }
  const inherited = Object.assign(Object.create({ unexpected: true }), base[0]) as NumericProfileBinding<Handler>;
  cases.push({ name: 'custom prototype', values: [inherited, ...base.slice(1)], message: /原型/ });
  for (const item of cases) {
    const before = item.values.map(binding => ({ ...binding, semanticVersion: binding.semanticVersion && { ...binding.semanticVersion } }));
    assert.throws(() => createValidatedNumericProfileBindings(profile, definitions, item.values), item.message, item.name);
    assert.deepEqual(item.values.map(binding => ({ ...binding, semanticVersion: binding.semanticVersion && { ...binding.semanticVersion } })), before, item.name);
    assert.deepEqual(graph, graphBefore); assert.deepEqual(definitions, definitionBefore); assert.deepEqual(base, baseBefore);
  }
  const result = createValidatedNumericProfileBindings(profile, definitions, base);
  assert.equal(result.profile, profile); assert.deepEqual(result.storedTypes, expectedTypes);
  assert.deepEqual(base, baseBefore); assert.deepEqual(definitions, definitionBefore); assert.deepEqual(graph, graphBefore);
  assert.equal(Object.isFrozen(base), false); assert.equal(Object.isFrozen(base[0]), false); assert.equal(Object.isFrozen(base[0].semanticVersion), false);
  const captured = result.require('clamp'), replacement: Handler = () => ({ ok: true, value: 999 });
  assert.notEqual(captured, base[0]); base[0] = { ...base[0], handler: replacement };
  assert.notEqual(result.require('clamp').handler, replacement);
});

test('definition candidates and top-level arrays are checked before any handler can run', () => {
  const bindings = candidateBindings(); let calls = 0;
  const handlers = bindings.map(binding => {
    const descriptor = Object.getOwnPropertyDescriptor(binding, 'handler');
    const candidate = { ...binding } as NumericProfileBinding<Handler>;
    Object.defineProperty(candidate, 'handler', { enumerable: true, get: () => { calls++; return descriptor?.value; } });
    return candidate;
  });
  assert.throws(() => createValidatedNumericProfileBindings('preview-flow', numericNodeDefinitions, handlers), /访问器|纯数据/);
  assert.equal(calls, 0);

  const invalid: { definitions: NumericNodeDefinition[]; message: RegExp }[] = [
    { definitions: numericNodeDefinitions.filter(definition => definition.storedType !== 'lerp'), message: /缺少.*lerp/ },
    { definitions: [...numericNodeDefinitions, numericNodeDefinitions.at(-1)!], message: /重复.*lerp/ },
    { definitions: numericNodeDefinitions.map((definition, index) => index ? definition : { ...definition, id: 'core.numeric.lerp' } as NumericNodeDefinition), message: /身份|版本/ },
    { definitions: numericNodeDefinitions.map((definition, index) => index ? definition : { ...definition, semanticVersion: { id: 'core.numeric.strict', version: 2 } } as unknown as NumericNodeDefinition), message: /版本/ },
    { definitions: numericNodeDefinitions.map((definition, index) => index ? definition : { ...definition, storedType: '__proto__' } as unknown as NumericNodeDefinition), message: /未知|原型/ },
  ];
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const first = { ...numericNodeDefinitions[0] }; Object.defineProperty(first, key, { value: true, enumerable: true });
    invalid.push({ definitions: [first, ...numericNodeDefinitions.slice(1)], message: /原型/ });
    const top = [...numericNodeDefinitions]; Object.defineProperty(top, key, { value: true, enumerable: true });
    invalid.push({ definitions: top, message: /原型/ });
    const candidates = [...bindings]; Object.defineProperty(candidates, key, { value: true, enumerable: true });
    assert.throws(() => createValidatedNumericProfileBindings('preview-flow', numericNodeDefinitions, candidates), /原型/);
  }
  for (const item of invalid) assert.throws(() => createValidatedNumericProfileBindings('preview-flow', item.definitions, bindings), item.message);
  assert.throws(() => createValidatedNumericProfileBindings('unknown' as BlueprintExecutionProfile, numericNodeDefinitions, bindings), /未知.*Profile/);
  assert.throws(() => createValidatedNumericProfileBindings('preview-flow', {} as unknown as NumericNodeDefinition[], bindings), /数组/);
  assert.throws(() => createValidatedNumericProfileBindings('preview-flow', numericNodeDefinitions, {} as unknown as NumericProfileBinding<Handler>[]), /数组/);
  assert.equal(calls, 0);
});

test('accessor bindings are rejected without executing getters or changing the candidate', () => {
  for (const profile of profiles) {
    for (const key of ['handler', 'storedType', 'semanticVersion'] as const) {
      const bindings = candidateBindings(), candidate = { ...bindings[0] };
      let reads = 0;
      const getter = () => { reads++; return bindings[0][key]; };
      Object.defineProperty(candidate, key, { enumerable: true, configurable: true, get: getter });
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      assert.throws(() => createValidatedNumericProfileBindings(profile, numericNodeDefinitions, [candidate, ...bindings.slice(1)]), /访问器|纯数据/);
      assert.equal(reads, 0); assert.deepEqual(Object.getOwnPropertyDescriptor(candidate, key), descriptor);
    }
  }
});

test('fresh tsx processes can load model, definition and real adapters in different import orders', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
  const urls = {
    contracts: new URL('../src/core/blueprints/contracts.ts', import.meta.url).href,
    registry: new URL('../src/core/blueprints/numeric-registry.ts', import.meta.url).href,
    model: new URL('../src/core/model.ts', import.meta.url).href,
    blueprint: new URL('../src/core/blueprint.ts', import.meta.url).href,
    flow: new URL('../src/core/preview-actions.ts', import.meta.url).href,
    transaction: new URL('../src/core/component-transaction-blueprint.ts', import.meta.url).href,
    dispatch: new URL('../src/core/game-runtime-dispatch.ts', import.meta.url).href,
  };
  const orders: (keyof typeof urls)[][] = [
    ['contracts', 'registry', 'model', 'blueprint', 'flow', 'transaction', 'dispatch'],
    ['model', 'blueprint', 'registry', 'contracts', 'transaction', 'flow', 'dispatch'],
    ['blueprint', 'model', 'flow', 'transaction', 'dispatch', 'contracts', 'registry'],
    ['flow', 'transaction', 'dispatch', 'model', 'registry', 'blueprint', 'contracts'],
    ['transaction', 'flow', 'dispatch', 'registry', 'contracts', 'blueprint', 'model'],
    ['dispatch', 'transaction', 'model', 'flow', 'blueprint', 'registry', 'contracts'],
  ];
  for (const order of orders) {
    const source = `(async () => {
      const modules = {};
      for (const [name, url] of ${JSON.stringify(order.map(name => [name, urls[name]]))}) modules[name] = await import(url);
      const assert = (await import('node:assert/strict')).default;
      const types = modules.contracts.BLUEPRINT_NUMERIC_TYPES;
      assert.deepEqual(types, ${JSON.stringify(expectedTypes)});
      assert.equal(modules.registry.numericNodeDefinitions.length, 7);
      const project = modules.model.createProject('冷启动契约');
      // createProject is a minimal import/test seed, not the current authoring factory.
      // This fixture deliberately declares the current format without altering product creation.
      project.schemaVersion = 49;
      assert.equal(project.schemaVersion, 49);
      const graph = modules.blueprint.createBlueprintGraph('function', '数值定义');
      graph.nodes.push(...types.map(type => modules.blueprint.blueprintNodeDefaults(type)));
      project.blueprints.push(graph);
      const before = JSON.stringify(project);
      modules.model.projectSchema.parse(JSON.parse(before));
      assert.equal(JSON.stringify(project), before);
      assert.deepEqual(modules.dispatch.gameRuntimeOperations.filter(type => types.includes(type)), types);
      assert.equal(modules.dispatch.gameRuntimeGraphExecutionProblem(graph, new Map([[graph.id, graph]])), undefined);
      for (const table of [modules.flow.previewFlowNumericBindings, modules.transaction.previewComponentTransactionNumericBindings]) {
        assert.deepEqual(table.storedTypes, types);
        assert.deepEqual(table.require('lerp').handler(pin => ({a: 0, b: 10, alpha: 0.5, clampAlpha: false})[pin]), {ok: true, value: 5});
      }
      console.log(JSON.stringify({order: ${JSON.stringify(order)}, types: types.length}));
    })().catch(error => { console.error(error); process.exitCode = 1; });`;
    // Resolve the real package entry; never assume a non-existent dist/cli.js or rely on shell quoting.
    const child = spawnSync(process.execPath, [tsxCli, '--no-cache', '--eval', source], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.ifError(child.error); assert.equal(child.status, 0, `${order.join(' -> ')}\n${child.stderr || child.stdout}`);
    assert.deepEqual(JSON.parse(child.stdout.trim()), { order, types: 7 });
  }
});
