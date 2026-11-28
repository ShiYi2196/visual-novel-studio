import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { defaultShowCharacter } from '../src/core/character-presets';
import type { Project } from '../src/core/model';
import { cloneData } from '../src/core/project-mutation';
import { applyQuickPerformancePlan, planQuickPerformance } from '../src/core/quick-performance';
import { applyTextScript } from '../src/core/text-script';
import { quotedTextMarkupDeclaration } from '../src/core/text-spans';
import { quickPerformanceFixture } from './fixtures/quick-performance';

const lines = (project: Project) => project.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []);
const all = { kind: 'all' } as const;
const portrait = { kind: 'speakerPortrait' } as const;

test('quick performance previews only speakers with a usable default portrait and no hand-authored actor effect', () => {
  const { project, source, sourceMap, issues } = quickPerformanceFixture();
  assert.deepEqual(issues, []);
  const plan = planQuickPerformance(project, source, sourceMap, all, portrait);
  assert.deepEqual(plan.targets.map(target => target.line.id), ['free', 'derived', 'other']);
  assert.deepEqual(plan.skipped, { narration: 1, noPortrait: 2, existing: 2, unmapped: 0 });
  assert.deepEqual(plan.action, defaultShowCharacter());
  assert.match(plan.targets[0].line.text, /继续说。/);
  assert.deepEqual(plan.targets.map(target => target.speaker), ['有立绘', '继承立绘', '有立绘']);
  const selected = planQuickPerformance(project, source, sourceMap, { kind: 'lines', ids: new Set(['free', 'painted', 'narration']) }, portrait);
  assert.deepEqual(selected.targets.map(target => target.line.id), ['free']);
  const passage = planQuickPerformance(project, source, sourceMap, { kind: 'passages', ids: new Set(['second']) }, portrait);
  assert.deepEqual(passage.targets.map(target => target.line.id), ['derived']);
});

test('quick portraits preserve authored commands and effects inside blueprints, including nested calls', () => {
  const { project, source, sourceMap } = quickPerformanceFixture();
  project.effects.push(
    { id: 'portrait_effect', name: '角色亮相', commands: ['@显示角色：表情=笑'] },
    { id: 'wait_effect', name: '稍候', commands: ['@等待：0.2'] },
  );
  const performanceWith = (type: 'sceneAction' | 'effect', value: string) => {
    const graph = blueprintFromPerformance(project, [], '手写演出');
    const node = blueprintNodeDefaults(type);
    node.properties[type === 'sceneAction' ? 'command' : 'effectId'] = value;
    graph.nodes.push(node);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', node.id, 'exec_in'), undefined);
    project.blueprints.push(graph);
    return { graph, node };
  };
  const scene = performanceWith('sceneAction', '@隐藏角色：有立绘');
  const effect = performanceWith('effect', 'portrait_effect');
  const nested = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: effect.graph.id }], '嵌套的角色演出');
  project.blueprints.push(nested);
  const waitCommand = performanceWith('sceneAction', '@等待：0.2');
  const waitEffect = performanceWith('effect', 'wait_effect');
  const dynamic = performanceWith('sceneAction', '@等待：0.2');
  const command = blueprintNodeDefaults('literal');
  command.properties.value = '@显示角色';
  dynamic.node.pins.push(blueprintPin('command', '指令', 'input', 'string'));
  dynamic.graph.nodes.push(command);
  assert.equal(connectBlueprintPins(dynamic.graph, command.id, 'value', dynamic.node.id, 'command'), undefined);

  const line = lines(project).find(line => line.id === 'free')!;
  const scope = { kind: 'lines', ids: new Set([line.id]) } as const;
  for (const [graph, protectedPortrait] of [
    [scene.graph, true], [effect.graph, true], [nested, true], [dynamic.graph, true],
    [waitCommand.graph, false], [waitEffect.graph, false],
  ] as const) {
    line.actions.push({ kind: 'blueprint', blueprintId: graph.id });
    const plan = planQuickPerformance(project, source, sourceMap, scope, portrait);
    line.actions.pop();
    assert.deepEqual(plan.targets.map(target => target.line.id), protectedPortrait ? [] : [line.id], graph.id);
    assert.equal(plan.skipped.existing, protectedPortrait ? 1 : 0, graph.id);
  }
});

test('insert-only application preserves CRLF, manual commands, dialogue IDs, and reveal cue ordering without duplicates', () => {
  const fixture = quickPerformanceFixture(), source = '\uFEFF' + fixture.source.replaceAll('\n', '\r\n');
  const plan = planQuickPerformance(fixture.project, source, fixture.sourceMap, all, portrait);
  const next = cloneData(fixture.project);
  const changed = applyQuickPerformancePlan(next, plan);
  assert.equal(changed.source.replace(/^@显示角色\r\n/gm, ''), source);
  assert.match(changed.source, /  @等待：0\.00\r\n@显示角色\r\n  有立绘：  第一行。  \r\n@续行：继续说。/);
  assert.match(changed.source, /@显示角色\r\n@开始台词演出\r\n@等待：0\.2/);
  const oldOffset = source.indexOf('第一行。');
  assert.equal(changed.source.slice(changed.mapOffset(oldOffset), changed.mapOffset(oldOffset) + 4), '第一行。');
  const parsed = applyTextScript(next, changed.source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(lines(parsed.project).map(line => line.id), lines(fixture.project).map(line => line.id));
  for (const line of lines(fixture.project)) {
    const after = lines(parsed.project).find(nextLine => nextLine.id === line.id)!;
    assert.deepEqual(after.actions.filter(action => action.kind !== 'show' || action.expressionId), line.actions);
    assert.deepEqual({ ...after, actions: [] }, { ...line, actions: [] });
  }
  assert.equal(planQuickPerformance(parsed.project, changed.source, parsed.sourceMap, all, portrait).targets.length, 0);
});

test('quoted text declarations and advanced non-text actions round trip without rewriting source', () => {
  const fixture = quickPerformanceFixture();
  const source = fixture.source.replace('  有立绘：  第一行。  ', `${quotedTextMarkupDeclaration}\n  有立绘：  第一行。  `);
  const parsed = applyTextScript(fixture.project, source);
  assert.deepEqual(parsed.issues, []);
  const advanced = { kind: 'custom', includeNarration: true, action: { kind: 'audioClip', instanceId: 'quick_audio', name: '提示', assetId: 'missing_kind', duration: 1, offset: 0, volume: 1, fadeIn: 0, fadeOut: 0, bus: 'sound', wait: false } } as const;
  const scope = { kind: 'lines', ids: new Set(['free', 'narration']) } as const;
  const plan = planQuickPerformance(parsed.project, source, parsed.sourceMap, scope, advanced);
  assert.equal(plan.targets.length, 2);
  const next = cloneData(parsed.project);
  const changed = applyQuickPerformancePlan(next, plan);
  assert.equal(changed.source.replace(/^@演出实例[^\n]*\n/gm, ''), source);
  assert.match(changed.source, /@演出实例[^\n]*\n@局部文字语法：带引号\n  有立绘/);
  const reparsed = applyTextScript(next, changed.source);
  assert.deepEqual(reparsed.issues, []);
  assert.equal(lines(reparsed.project).filter(line => line.actions.some(action => action.kind === 'audioClip')).length, 2);
  assert.equal(planQuickPerformance(reparsed.project, changed.source, reparsed.sourceMap, scope, advanced).targets.length, 0);
});

test('advanced repeated blueprint call respects different authored input and can include narration', () => {
  const { project, source, sourceMap } = quickPerformanceFixture();
  const wait = project.blueprints.find(graph => graph.name === '现有等待演出')!;
  const action = { kind: 'blueprint', blueprintId: wait.id } as const;
  const scope = { kind: 'lines', ids: new Set(['derived', 'free', 'narration']) } as const;
  const speakerOnly = planQuickPerformance(project, source, sourceMap, scope, { kind: 'custom', action, includeNarration: false });
  assert.deepEqual(speakerOnly.targets.map(target => target.line.id), ['free']);
  const withNarration = planQuickPerformance(project, source, sourceMap, scope, { kind: 'custom', action, includeNarration: true });
  assert.deepEqual(withNarration.targets.map(target => target.line.id), ['free', 'narration']);
  assert.equal(withNarration.skipped.existing, 1);
});
