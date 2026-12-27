import assert from 'node:assert/strict';
import test from 'node:test';
import { flowStageLiteralProblem, readFlowStageCommand } from '../src/core/blueprints/flow-stage-effects';
import type { IrExpr, IrValue } from '../src/core/blueprints/ir';
import type { FlowStageEffect } from '../src/core/blueprints/stage-flow-contracts';
import { createProject } from '../src/core/model';
import { expandStageActions } from '../src/core/stage-action-expansion';
import { compileGodotStory } from '../src/runtime/godot-story';

const literal = (value: IrValue): IrExpr => ({ kind: 'const', value, dataType: 'any' });
const dynamic: IrExpr = { kind: 'readArg', inputId: 'input' };

test('嵌套效果可重复展开，遇到原始命令时停止，Godot 诊断定位到剧情行', () => {
  const project = createProject('展开契约');
  project.effects = [
    { id: 'inner', name: '内层', commands: [], actions: [{ kind: 'pause', seconds: .25 }] },
    { id: 'outer', name: '外层', commands: [], actions: [{ kind: 'effect', effectId: 'inner' }, { kind: 'effect', effectId: 'inner' }] },
    { id: 'raw', name: '原始命令', commands: ['@等待：1'] },
    { id: 'cycle', name: '循环', commands: [], actions: [{ kind: 'effect', effectId: 'cycle' }] },
  ];
  const before = structuredClone(project.effects);
  const actions = [{ kind: 'effect', effectId: 'outer' }, { kind: 'effect', effectId: 'raw' }, { kind: 'showInterface' }] as const;
  const expected = [{ kind: 'pause', seconds: .25 }, { kind: 'pause', seconds: .25 }];
  const rawProblem = '暂不支持包含原始文本命令的工程效果「原始命令」，请改用结构化动作。';
  for (const runtime of ['剧情预览', 'Godot']) {
    assert.deepEqual(expandStageActions(project, actions, runtime), { actions: expected, problems: [`${runtime} ${rawProblem}`] });
    assert.deepEqual(expandStageActions(project, [{ kind: 'effect', effectId: 'cycle' }], runtime),
      { actions: [], problems: ['工程效果或角色能力存在循环引用：循环'] });
  }
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions = [...actions];
  const { book, diagnostics } = compileGodotStory(project, {}, 'stage-expansion');
  assert.deepEqual(book.nodes[passage.id]?.lines?.[0].actions, expected);
  assert.deepEqual(diagnostics.map(issue => [issue.nodeId, issue.lineId, issue.message]),
    [[passage.id, passage.lines[0].id, `Godot ${rawProblem}`]]);
  assert.deepEqual(project.effects, before);
});

test('共用舞台参数契约保持宿主校验提示，预检只推迟动态值', () => {
  const project = createProject('舞台动作参数');
  project.assets = [
    { id: 'garden', name: '花园', kind: 'image', path: 'assets/garden.png' },
    { id: 'wind', name: '风声', kind: 'audio', path: 'assets/wind.ogg' },
  ];
  const cases: [FlowStageEffect, string, IrValue[], string][] = [
    ['showBackground', 'none', ['garden', 1], '剧情舞台动作的参数数量无效。'],
    ['showBackground', 'unknown', ['garden', 1, true], '换景的过渡类型无效。'],
    ['showBackground', 'none', ['', 0, true], '换景引用的背景图像不存在或类型不符。'],
    ['showBackground', 'none', ['wind', 0, true], '换景引用的背景图像不存在或类型不符。'],
    ['showBackground', 'none', ['garden', -.1, true], '换景时长必须是有限非负秒数。'],
    ['showBackground', 'fade', ['garden', 1, 0], '换景的等待参数必须是布尔值。'],
    ['playMusic', 'music:1', ['wind', true, .3], '播放音乐的轨道无效。'],
    ['playMusic', 'music', [' ', false, 0], '播放音乐引用的音频素材不存在或类型不符。'],
    ['playMusic', 'music', ['', 0, 0], '播放音乐的循环参数必须是布尔值。'],
    ['playMusic', 'music', ['', true, Infinity], '音乐淡入时长必须是有限非负秒数。'],
    ['playSound', 'sound', ['', 'false'], '播放音效的循环参数必须是布尔值。'],
    ['playSound', 'music', ['wind', false], '音效频道只能为音效或环境音。'],
    ['playSound', 'ambient', ['garden', false], '播放音效引用的音频素材不存在或类型不符。'],
    ['stopMusic', 'voice', [0], '停止声音的频道或轨道无效。'],
    ['stopMusic', 'sound', [false], '声音淡出时长必须是有限非负秒数。'],
  ];
  for (const [type, scope, args, message] of cases) {
    assert.equal(flowStageLiteralProblem(project, type, scope, args.map(literal)), message);
    if (type !== 'playSound') assert.throws(() => readFlowStageCommand(project, type, scope, args), { message });
  }
  assert.equal(flowStageLiteralProblem(project, 'playSound', 'sound', [literal(''), literal(false)]), undefined);
  assert.equal(flowStageLiteralProblem(project, 'showBackground', 'fade', [dynamic, dynamic, dynamic]), undefined);
  assert.throws(() => readFlowStageCommand(project, 'showBackground', 'fade', ['wind', 1, false]), { message: '换景引用的背景图像不存在或类型不符。' });
  assert.equal(flowStageLiteralProblem(project, 'playMusic', 'music', [dynamic, literal(false), literal('0')]), '音乐淡入时长必须是有限非负秒数。');
  assert.deepEqual(readFlowStageCommand(project, 'showBackground', 'fade', ['garden', 1, false]), { kind: 'background', assetId: 'garden', transition: 'fade', duration: 1, wait: false });
  assert.deepEqual(readFlowStageCommand(project, 'playMusic', 'music', ['wind', true, .3]), { kind: 'music', assetId: 'wind', track: 1, loop: true, fade: .3 });
  assert.deepEqual(readFlowStageCommand(project, 'playMusic', 'music:3', ['', false, 0]), { kind: 'music', assetId: '', track: 3, loop: false, fade: 0 });
  assert.deepEqual(readFlowStageCommand(project, 'stopMusic', 'ambient', [.3]), { kind: 'stopChannel', channel: 'ambient', fade: .3 });
  assert.deepEqual(readFlowStageCommand(project, 'stopMusic', 'music', [0]), { kind: 'stopMusic', track: 1, fade: 0 });
});
