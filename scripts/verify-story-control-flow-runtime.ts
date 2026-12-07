import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, projectSchema, type Project, type VariableValue } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { previewStoryPath } from '../src/core/ui-story-preview';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const family = path.resolve('artifacts/story-control-flow-2026-12-04');
const selected = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? path.join(family, 'runtime'));
const relative = path.relative(family, selected);
if (relative.startsWith('..') || path.isAbsolute(relative) || process.env.VNS_INSTALLED_EXE) throw new Error('本用例只能使用本轮独立证据目录和开发源码。');
process.env.VNS_ARTIFACT_ROOT = selected;
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const output = flowRuntimeOutput('story-control');
const source = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;

const scriptText = `#章节：主测试章节
#小章节：测试入口
#段落：验收入口
旁白：等待选择验收案例。
@返回标题界面

#段落：中文分支入口
旁白：中：开始
@条件：好感度 >= 50
@满足：{
旁白：中：满足
if (!已准备) { 旁白：错误：未准备 } else { 旁白：中：嵌套 }
}
@不满足：@设置：计数 = 999
@分支：任务状态 {
@情况："进行中" {
旁白：中：进行中
@设置：任务状态 = "已完成"
@设置：计数 += 1
}
@情况："已完成" { 旁白：错误：贯穿已完成 }
@其他：{ 旁白：错误：贯穿默认 }
}
旁白：中：结束
@返回标题界面

#段落：代码分支入口
旁白：英：开始
if (好感度 >= 50 && 已准备) {
旁白：英：满足
} else if (好感度 > 0) {
旁白：英：普通
} else {
旁白：英：陌生
}
switch (任务状态) {
case "未开始": { 旁白：英：未开始 }
case "进行中":
旁白：英：进行中
@设置：任务状态 = "已完成"
break;
case "已完成": { 旁白：错误：英文贯穿 }
default: {
if (!已准备) { 旁白：英：默认嵌套 } else { 旁白：错误：默认条件 }
@设置：计数 += 2
}
}
旁白：英：结束
@返回标题界面

#段落：嵌套调用入口
旁白：嵌套：开始
@剧本调用：外层段落
旁白：嵌套：回到主线
@返回标题界面
#段落：外层段落
旁白：外层：开始
@剧本调用：内层段落
旁白：外层：内层已结束
@剧本调用：提前返回段落
旁白：外层：提前返回完成
@剧本跳转：越界不可执行
#段落：内层段落
旁白：内层：开始
@设置：计数 += 1
旁白：内层：结束
#段落：提前返回段落
旁白：提前：开始
@剧本调用返回
旁白：错误：提前返回后的正文
#段落：越界不可执行
旁白：错误：越界正文
@返回标题界面

#段落：小章节调用入口
旁白：场景：开始
@剧本调用：范围子场景
旁白：场景：主线继续
@返回标题界面
#段落：章节调用入口
旁白：章节：开始
@剧本调用：子范围章节
旁白：章节：主线继续
@返回标题界面

#段落：旧调用入口
旁白：旧：开始
@调用：旧子段落
旁白：旧：返回完成
@返回标题界面
#段落：旧子段落
旁白：旧：第一段
#段落：旧第二段
旁白：旧：第二段
@剧本调用返回
旁白：错误：旧返回后的正文

#段落：存档调用入口
旁白：恢复：开始
@剧本调用：存档外层
旁白：恢复：主线完成
@返回标题界面
#段落：存档外层
旁白：恢复：外层
@剧本调用：存档内层
@设置：计数 += 10
旁白：恢复：外层完成
#段落：存档内层
@设置：计数 += 1
旁白：恢复：存档点
@设置：计数 += 1
旁白：恢复：修改后
#段落：存档外部
旁白：错误：存档范围外
@返回标题界面

#段落：标题调用入口
旁白：标题：开始
@剧本调用：标题子段落
旁白：错误：标题后续
@返回标题界面
#段落：标题子段落
旁白：标题：明确终止
@返回标题界面

#章节：子范围章节
#小章节：范围子场景
#段落：范围甲
旁白：范围：甲
@设置：计数 += 1
#段落：范围乙
旁白：范围：乙
@设置：计数 += 1
#小章节：范围第二场景
#段落：范围丙
旁白：范围：丙
@设置：计数 += 1
#章节：范围外章节
#小章节：范围外场景
#段落：范围外标题
旁白：错误：章节范围外
@返回标题界面
`;

function fixture() {
  const seed = createProject('剧本条件与范围调用');
  seed.variables = [
    { id: 'scope_favor', name: '好感度', type: 'number', initial: 60, persistent: false },
    { id: 'scope_ready', name: '已准备', type: 'boolean', initial: true, persistent: false },
    { id: 'scope_state', name: '任务状态', type: 'string', initial: '进行中', persistent: false },
    { id: 'scope_count', name: '计数', type: 'number', initial: 0, persistent: false },
  ];
  const parsed = applyTextScript(seed, scriptText);
  assert.deepEqual(parsed.issues, []);
  const project = projectSchema.parse(parsed.project);
  assert.equal(project.schemaVersion, 41);
  project.chapters.forEach(chapter => { chapter.flowchart = { visible: false }; });
  project.nodes.forEach(node => { if (node.kind === 'passage') node.flowchart = { visible: true }; });
  const serialized = projectToText(project), reopened = applyTextScript(project, serialized);
  assert.deepEqual(reopened.issues, []);
  assert.equal(reopened.project.nodes.find(node => node.kind === 'call' && !node.callScope)?.kind, 'call');
  return { project, serialized, reopened: reopened.project };
}

function preview(project: Project, entryName: string, overrides: Record<string, VariableValue> = {}) {
  const entry = project.nodes.find(node => node.name === entryName && node.kind === 'passage');
  assert.ok(entry, entryName);
  const variables = { ...Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial])), ...overrides };
  const iterator = previewStoryPath(project, entry.id, 'ui:say', 'ui:choice', {
    variables, write: (id, value) => { variables[id] = value; return true; }, actions: function* () {},
  });
  const text: string[] = [];
  for (let count = 0; count < 1000; count++) {
    const current = iterator.next();
    if (current.done) return { text, variables, result: current.value };
    if (current.value.kind === 'storyBeat' && current.value.text) text.push(current.value.text);
  }
  throw new Error('TS预演没有结束：' + entryName);
}

try {
  await fs.mkdir(source, { recursive: true });
  await isolateRenpySaves(output);
  const { project, serialized, reopened } = fixture();
  await fs.writeFile(path.join(output, 'authored-script.txt'), scriptText);
  await fs.writeFile(path.join(output, 'serialized-script.txt'), serialized);
  await fs.writeFile(path.join(output, 'project.snapshot.json'), JSON.stringify(project, null, 2));
  const expected: Record<string, ReturnType<typeof preview>> = {};
  const cases: [string, string[]][] = [];
  const start = (entryName: string, overrides: Record<string, VariableValue> = {}) => {
    const entry = project.nodes.find(node => node.kind === 'passage' && node.name === entryName)!;
    assert.ok(entry, entryName);
    return ['if eval not main_menu:', '    run MainMenu(confirm=False)', 'pause until screen "main_menu"', 'run Start()', 'pause until "等待选择验收案例。"', `run Function(qa_scope_reset, ${py(overrides)})`, `run Jump(${py('vn_node_' + entry.id)})`];
  };
  const expectedFor = (name: string, entry: string, overrides: Record<string, VariableValue> = {}) => {
    const result = preview(project, entry, overrides);
    assert.deepEqual(preview(reopened, entry, overrides), result, '文本往返改变了执行结果：' + name);
    assert.ok(!result.text.some(text => text.startsWith('错误：')), name);
    expected[name] = result;
    return result;
  };
  const done = (name: string, entry: string, overrides: Record<string, VariableValue> = {}, extra: string[] = []) => {
    const result = expectedFor(name, entry, overrides);
    cases.push([name, [...start(entry, overrides), `advance until ${py(result.text.at(-1))}`, ...extra,
      `assert eval list(qa_scope_lines) == ${py(result.text)}`,
      `assert eval qa_scope_values() == ${py(result.variables)}`,
      'assert eval len(vn_scoped_story_frames) == 0',
      `$ qa_scope_finish(${py(name)})`, `screenshot ${py(name + '.png')}`,
    ]]);
  };
  done('chinese_match_without_fallthrough', '中文分支入口', {}, ['assert eval vn_var_scope_state == "已完成" and vn_var_scope_count == 1']);
  done('english_default_and_nested_if', '代码分支入口', { scope_favor: 0, scope_ready: false, scope_state: '未知' }, ['assert eval vn_var_scope_count == 2']);
  done('english_else_if_and_match', '代码分支入口', { scope_favor: 10 }, ['assert eval vn_var_scope_state == "已完成" and vn_var_scope_count == 0']);
  done('nested_passage_early_and_outside_jump', '嵌套调用入口', {}, ['assert eval vn_var_scope_count == 1']);
  done('scene_boundary', '小章节调用入口', {}, ['assert eval vn_var_scope_count == 2']);
  done('chapter_boundary', '章节调用入口', {}, ['assert eval vn_var_scope_count == 3']);
  done('legacy_manual_call', '旧调用入口');

  const outer = project.nodes.find(node => node.kind === 'passage' && node.name === '外层段落')!;
  const inner = project.nodes.find(node => node.kind === 'passage' && node.name === '内层段落')!;
  const outerCall = project.nodes.find(node => node.kind === 'call' && node.target === outer.id)!;
  const innerCall = project.nodes.find(node => node.kind === 'call' && node.target === inner.id)!;
  const replayTrail = [{ callId: outerCall.id, viewId: `call-body:${outer.id}:passage:${outer.id}` }, { callId: innerCall.id, viewId: `call-body:${inner.id}:passage:${inner.id}` }];
  const nestedExpected = expected.nested_passage_early_and_outside_jump;
  expected.player_flow_replay_restores_scope = { ...nestedExpected, text: nestedExpected.text.slice(nestedExpected.text.indexOf('内层：开始')) };
  cases.push(['player_flow_replay_restores_scope', [
    'if eval not main_menu:', '    run MainMenu(confirm=False)', 'pause until screen "main_menu"', 'run Function(qa_scope_reset, {})',
    `run VnFlowRestart(":native-flow", ${py(inner.id)}, ${py(replayTrail)})`,
    'pause until "内层：开始"', 'assert eval len(vn_scoped_story_frames) == 2',
    'advance until "嵌套：回到主线"',
    `assert eval list(qa_scope_lines) == ${py(expected.player_flow_replay_restores_scope.text)}`,
    `assert eval qa_scope_values() == ${py(nestedExpected.variables)}`,
    'assert eval len(vn_scoped_story_frames) == 0',
    '$ qa_scope_finish("player_flow_replay_restores_scope")', 'screenshot "player-flow-restored-return.png"',
  ]]);

  const savedExpected = expectedFor('save_load_and_rollback', '存档调用入口');
  cases.push(['save_load_and_rollback', [...start('存档调用入口'),
    'advance until "恢复：存档点"', 'assert eval vn_var_scope_count == 1 and len(vn_scoped_story_frames) == 2',
    'run FileSave("scope-nested", confirm=False, slot=True)', 'assert eval renpy.can_load("scope-nested")',
    'screenshot "restore-before-save.png"', 'advance until "恢复：修改后"', 'assert eval vn_var_scope_count == 2 and len(vn_scoped_story_frames) == 2',
    'run Rollback() until "恢复：存档点"', 'assert eval vn_var_scope_count == 1 and len(vn_scoped_story_frames) == 2',
    'screenshot "restore-after-rollback.png"', 'advance until "恢复：修改后"', 'run FileLoad("scope-nested", confirm=False, slot=True)',
    'pause until "恢复：存档点"', 'assert eval vn_var_scope_count == 1 and len(vn_scoped_story_frames) == 2',
    'screenshot "restore-after-load.png"', 'advance until "恢复：主线完成"',
    `assert eval list(qa_scope_lines) == ${py(savedExpected.text)}`,
    `assert eval qa_scope_values() == ${py(savedExpected.variables)}`,
    'assert eval vn_var_scope_count == 12 and len(vn_scoped_story_frames) == 0',
    '$ qa_scope_finish("save_load_and_rollback")', 'screenshot "restore-returned-once.png"',
  ]]);

  const titleExpected = expectedFor('explicit_title_ends_every_scope', '标题调用入口');
  cases.push(['explicit_title_ends_every_scope', [...start('标题调用入口'),
    'advance until "标题：明确终止"', 'assert eval len(vn_scoped_story_frames) == 1',
    `assert eval list(qa_scope_lines) == ${py(titleExpected.text)}`,
    '$ qa_scope_finish("explicit_title_ends_every_scope")', 'screenshot "explicit-title-before-exit.png"',
    'advance until screen "main_menu"', 'assert eval not vn_scoped_story_frames', 'screenshot "explicit-title-returned.png"',
  ]]);

  const lineText = Object.fromEntries(project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => [line.id, line.text]) : []));
  const initial = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const header = `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
default qa_scope_lines = ()
default qa_scope_last_line = None
init python:
    qa_scope_text = ${py(lineText)}
    def qa_scope_reset(overrides):
        store.qa_scope_lines = ()
        store.qa_scope_last_line = None
        store.vn_scoped_story_frames = ()
        values = dict(${py(initial)})
        values.update(overrides)
        for identity, value in values.items():
            setattr(store, "vn_var_" + identity, value)
    def qa_scope_say(event, interact=True, **kwargs):
        identity = getattr(store, "vn_current_line", None)
        if event == "begin" and interact and identity in qa_scope_text and identity != qa_scope_last_line:
            store.qa_scope_lines = qa_scope_lines + (qa_scope_text[identity],)
            store.qa_scope_last_line = identity
    def qa_scope_values():
        return {identity: getattr(store, "vn_var_" + identity) for identity in ${py(Object.keys(initial))}}
    def qa_scope_finish(name):
        qa_trace(name, text=list(qa_scope_lines), variables=qa_scope_values(), frames=[dict(frame) for frame in vn_scoped_story_frames], engine=list(qa_engine.version_tuple[:3]))
    config.all_character_callbacks.append(qa_scope_say)
testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .1
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.fullscreen = False
        $ preferences.text_cps = 0
        move pos (8, 8)
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit
`;
  const native = header + cases.map(([name, lines]) => `\ntestcase ${name}:\n${lines.map(line => '    ' + line).join('\n')}\n`).join('');
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  await fs.writeFile(path.join(output, 'ts-expected.json'), JSON.stringify(expected, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_story_control_acceptance.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 240000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, native, result, cases.length);
  const comparisons = [];
  for (const [name, reference] of Object.entries(expected)) {
    const trace = JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')) as { values: { text: string[]; variables: Record<string, VariableValue>; engine: number[] } };
    assert.deepEqual(trace.values.engine, [8, 5, 3]);
    assert.deepEqual(trace.values.text, reference.text, name + ': 台词路径');
    assert.deepEqual(trace.values.variables, reference.variables, name + ': 参数结果');
    comparisons.push({ name, text: reference.text, variables: reference.variables, matched: true });
  }
  await fs.writeFile(path.join(output, 'cross-runtime-comparison.json'), JSON.stringify(comparisons, null, 2));
  report.crossRuntimeMatches = comparisons.length;
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.error = String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
