import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, performanceFromText, performanceNode } from '../src/core/blueprint-authoring';
import { boundInputsMessage } from '../src/core/blueprint-input-bindings';
import { blueprintNameError, renameBlueprint } from '../src/core/blueprint-names';
import { createProject, type Project, type StageAction } from '../src/core/model';
import { parameterTextReferences } from '../src/core/parameter-references';
import { gameParametersId } from '../src/core/parameter-sets';
import { renameParameter } from '../src/core/parameter-usages';
import { currentScriptText } from '../src/core/script-text';
import { editTextDocument, refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { performanceTextFolds } from '../src/core/text-performance';
import { applyTextScript, linePerformanceText, projectToText } from '../src/core/text-script';

function firstLine(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage.lines[0];
}

function fixture() {
  const project = createProject('剧情传入参数');
  const graph = createBlueprintGraph('function', '结算');
  graph.id = 'settle';
  graph.exposedInputs = [
    blueprintPin('amount', '数额', 'input', 'number', 0),
    blueprintPin('title', '标题', 'input', 'string', '奖励'),
    blueprintPin('ready', '启用', 'input', 'boolean', false),
    blueprintPin('limit', '上限', 'input', 'number', 100),
    blueprintPin('cover', '封面', 'input', 'asset'),
    blueprintPin('extra', '附加值', 'input', 'any'),
  ];
  graph.exposedOutputs = [blueprintPin('total', '合计', 'output', 'number', 0)];
  project.blueprints.push(graph);
  project.variables.push(
    { id: 'coins', name: '金币', type: 'number', initial: 5, persistent: false },
    { id: 'score', name: '积分', type: 'number', initial: 20, persistent: true },
    { id: 'label', name: '称号', type: 'string', initial: '新人', persistent: false },
    { id: 'enabled', name: '已启用', type: 'boolean', initial: true, persistent: false },
  );
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  const line = passage.lines[0];
  const call: Extract<StageAction, { kind: 'blueprint' }> = { kind: 'blueprint', blueprintId: graph.id };
  line.actions = [call];
  line.text = '奖励已结算。';
  const rows = () => linePerformanceText(project, passage, line);
  return { project, graph, line, call, rows };
}

test('同一句两次调用按动作分别传入、接收，固定值与绑定分行，允许原变量接收', () => {
  const { project, line, call, rows } = fixture();
  call.inputs = { limit: 0 };
  call.inputBindings = { amount: 'coins', title: 'label', ready: 'enabled' };
  call.outputs = { total: 'coins' };
  line.actions.push({ kind: 'blueprint', blueprintId: call.blueprintId, inputBindings: { amount: 'score', limit: 'score' } });
  const commands = rows();
  assert.deepEqual(commands, [
    '@结算【settle】：上限【limit】=0',
    '@传入参数：数额【amount】=金币【coins】，标题【title】=称号【label】，启用【ready】=已启用【enabled】',
    '@接收结果：合计【total】=金币【coins】',
    '@结算【settle】',
    '@传入参数：数额【amount】=积分【score】，上限【limit】=积分【score】',
  ]);
  const source = projectToText(project);
  const handwritten = source.replace(commands[1], '/传入参数: 数额＝金币；标题=称号, 启用=已启用 // 本轮')
    .replace(commands[2], '／接收结果：合计=金币').replace(commands[4], '@传入参数：amount=score，limit=积分');
  for (const text of [source, handwritten]) {
    const parsed = applyTextScript(project, text);
    assert.deepEqual(parsed.issues, []);
    assert.equal(parsed.project.schemaVersion, 56);
    assert.deepEqual(firstLine(parsed.project).actions, line.actions);
    const start = text.split('\n').indexOf(commands[0]) + 1;
    const locations = parsed.sourceMap.filter(location => location.sourceLine >= start && location.sourceLine < start + commands.length);
    assert.deepEqual(locations.map(location => location.actionCount), [1, 1, 1, 2, 2]);
    assert.ok(locations.every(location => location.lineId === line.id));
    const folds = performanceTextFolds(text, parsed);
    assert.ok(locations.every(location => folds.some(fold => fold.sourceLine === location.sourceLine)));
  }
});

test('独立演出只传入参数，支持后文设置声明的变量，沿用其稳定标识', () => {
  const { project } = fixture();
  const source = '@蓝图：结算\n@传入参数：数额=本轮奖励\n@独立演出：发放奖励\n@设置：本轮奖励=7\n旁白：继续。';
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const variable = parsed.project.variables.find(item => item.name === '本轮奖励');
  assert.ok(variable);
  const line = firstLine(parsed.project);
  assert.equal(line.silent, true);
  assert.deepEqual(line.actions, [{ kind: 'blueprint', blueprintId: 'settle', inputBindings: { amount: variable.id } }]);
  const written = projectToText(parsed.project);
  assert.ok(written.includes(`@结算【settle】\n@传入参数：数额【amount】=本轮奖励【${variable.id}】\n@独立演出`));
  const restored = applyTextScript(parsed.project, written);
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(firstLine(restored.project).actions, line.actions);
});

test('输入与来源名支持引号、标点、注释与改名，文本编辑只解除被改动一侧的标识', () => {
  const { project, graph, call, line, rows } = fixture();
  graph.exposedInputs[0].name = '数额，奖励=数量';
  project.variables[0].name = '金币//本轮';
  call.inputBindings = { amount: 'coins' };
  const binding = rows()[1];
  assert.equal(binding, '@传入参数："数额，奖励=数量"【amount】="金币//本轮"【coins】');
  const document = textDocument(binding);
  assert.equal(document.text, '@传入参数："数额，奖励=数量"="金币//本轮"');
  const handwritten = applyTextScript(project, projectToText(project).replace(binding, document.text));
  assert.deepEqual(handwritten.issues, []);
  assert.deepEqual(firstLine(handwritten.project).actions, line.actions);
  const edited = editTextDocument(document, { start: document.text.indexOf('"金币'), end: document.text.length, text: '积分' });
  assert.equal(edited, '@传入参数："数额，奖励=数量"【amount】=积分');
  assert.deepEqual(parameterTextReferences(project, binding).map(ref => ref.variableId), ['coins']);
  const comment = '/*\n' + binding + '\n*/';
  const annotated = binding.replace('【amount】=', '【amount】 /* 来源 */ = ') + ' // 金币【coins】';
  project.scriptText = currentScriptText(comment + '\n' + projectToText(project).replace(binding, annotated));
  renameParameter(project, 'coins', '余额；本轮/*可用*/');
  renameBlueprint(project, graph.id, { name: '确认奖励' });
  assert.ok(project.scriptText.content.startsWith(comment));
  assert.ok(project.scriptText.content.includes('@确认奖励【settle】\n@传入参数："数额，奖励=数量"【amount】 /* 来源 */ = "余额；本轮/*可用*/"【coins】 // 金币【coins】'));
  graph.exposedInputs[0].name = '新数额';
  const parsed = applyTextScript(project, refreshTextReferenceNames(project, project.scriptText.content));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(firstLine(parsed.project).actions, line.actions);
  assert.match(rows()[1], /^@传入参数：新数额【amount】=/);
  assert.match(blueprintNameError(project, graph.id, '传入参数')!, /基础指令/);
});

test('固定值、默认值和传入各自满足必填输入，未绑定的输入仍要检查', () => {
  const { project, graph, call, rows, line } = fixture();
  graph.exposedInputs[0].required = true;
  graph.exposedInputs[2].required = true;
  call.inputs = { title: '', ready: false, amount: 0 };
  assert.deepEqual(rows(), ['@结算【settle】：标题【title】=""，启用【ready】=否，数额【amount】=0']);
  const fixed = applyTextScript(project, projectToText(project));
  assert.deepEqual(fixed.issues, []);
  assert.deepEqual(firstLine(fixed.project).actions, line.actions);
  delete call.inputs;
  const source = projectToText(project);
  assert.deepEqual(applyTextScript(project, source).issues, []);
  delete graph.exposedInputs[0].defaultValue;
  assert.ok(applyTextScript(project, source).issues.some(issue => /必填.*数额/.test(issue.message)));
  const supplied = source.replace(rows()[0], rows()[0] + '\n@传入参数：数额=金币');
  assert.deepEqual(applyTextScript(project, supplied).issues, []);
  graph.exposedInputs[2].defaultValue = '错误类型';
  assert.ok(applyTextScript(project, supplied).issues.some(issue => /启用/.test(issue.message)));
  delete graph.exposedInputs[2].defaultValue;
  assert.ok(applyTextScript(project, supplied).issues.some(issue => /必填.*启用/.test(issue.message)));
});

test('传入失败定位到参数行，拒绝同端口固定值、重复项、歧义、失效标识与不支持的来源', () => {
  const { project } = fixture();
  project.variables.push(
    { id: 'setting', name: '游戏设置', type: 'number', initial: 1, persistent: true, parameterSetId: gameParametersId },
    { id: 'speaker', name: '说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
    { id: 'art', name: '封面图', type: 'asset', assetKind: 'image', initial: '', persistent: false },
    { id: 'other', name: '金币', type: 'number', initial: 1, persistent: false },
  );
  const before = structuredClone(project);
  for (const invalid of [
    '', '数额', '数额=', '数额=积分，', '数额=金币', '不存在=积分', '数额=不存在', '数额【gone】=积分', '数额=积分【gone】',
    '数额=积分，amount=积分', '上限=积分', '数额=称号', '标题=说话人', '数额=游戏设置', '标题=封面图', '封面=封面图', '附加值=积分',
  ]) {
    const parsed = applyTextScript(project, `@结算：上限=0\n@传入参数：${invalid}\n旁白：结算。`);
    assert.ok(parsed.issues.some(issue => issue.sourceLine === 2 && issue.message.includes('传入参数')), invalid);
    assert.deepEqual(firstLine(parsed.project).actions, [{ kind: 'blueprint', blueprintId: 'settle', inputs: { limit: 0 } }]);
  }
  const explicit = applyTextScript(project, '@结算\n@传入参数：旧名【amount】=金币【coins】\n旁白：结算。');
  assert.deepEqual(explicit.issues, []);
  assert.deepEqual(firstLine(explicit.project).actions, [{ kind: 'blueprint', blueprintId: 'settle', inputBindings: { amount: 'coins' } }]);
  assert.deepEqual(project, before);
});

test('传入只能紧随普通调用，拒绝孤儿、空行、插队、重复及效果内指令', () => {
  const { project, call, rows } = fixture();
  const binding = '@传入参数：数额=金币';
  const result = '@接收结果：合计=积分';
  call.actorTransitions = {};
  const snapshot = rows()[0];
  for (const previous of ['', '@等待：1', '@结算\n', '@结算\n// 间隔', '@结算\n旁白：结束。', '@结算\n' + result, '@结算\n' + binding, snapshot]) {
    const source = [previous, binding, '旁白：下一句。'].join('\n');
    const parsed = applyTextScript(project, source);
    assert.ok(parsed.issues.some(issue => issue.sourceLine === previous.split('\n').length + 1 && /传入参数.*紧接/.test(issue.message)), previous);
  }
  const duplicate = applyTextScript(project, ['@结算', binding, result, result, '旁白：结束。'].join('\n'));
  assert.ok(duplicate.issues.some(issue => issue.sourceLine === 4 && /接收结果.*紧接/.test(issue.message)));
  const effect = applyTextScript(project, '@效果定义：效果名\n@动作：@结算\n@动作：' + binding + '\n@效果结束\n旁白：结束。');
  assert.ok(effect.issues.some(issue => issue.sourceLine === 3 && issue.message.includes('传入参数')));
});

test('复杂或无法完整表示的调用按整句快照保留，重读失效来源时保留绑定供修复', () => {
  const { project, call, line, rows } = fixture();
  call.inputBindings = { amount: 'coins' };
  call.outputs = { total: 'score' };
  line.actions.push({ kind: 'pause', seconds: 1 });
  const fixedInputs: Record<string, string>[] = [{}, { title: '字面量【label】' }];
  for (const inputs of fixedInputs) {
    call.inputs = inputs;
    assert.match(rows()[0], /^@演出实例：/);
    const restored = applyTextScript(project, projectToText(project));
    assert.deepEqual(restored.issues, []);
    assert.deepEqual(firstLine(restored.project).actions, line.actions);
  }
  delete call.inputs;
  call.actorTransitions = {};
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(firstLine(parsed.project).actions, line.actions);
  firstLine(parsed.project).actions = [];
  const reloaded = applyTextScript(parsed.project, source);
  assert.deepEqual(reloaded.issues, []);
  assert.deepEqual(firstLine(reloaded.project).actions, line.actions);
  parsed.project.variables = parsed.project.variables.filter(variable => variable.id !== 'coins');
  const broken = applyTextScript(parsed.project, source);
  assert.ok(broken.issues.some(issue => issue.message.includes('传入参数') && source.split('\n')[issue.sourceLine - 1].startsWith('@演出实例：')));
  assert.deepEqual(firstLine(broken.project).actions, line.actions);
});

test('空绑定和被同名新端口替代的旧绑定保留在快照中', () => {
  const { project, graph, call, line, rows } = fixture();
  call.inputBindings = {};
  assert.match(rows()[0], /^@演出实例：/);
  const empty = applyTextScript(project, projectToText(project));
  assert.deepEqual(empty.issues, []);
  assert.deepEqual(firstLine(empty.project).actions, line.actions);
  call.inputBindings = { amount: 'coins' };
  graph.exposedInputs[0].id = 'replacement';
  assert.match(rows()[0], /^@演出实例：/);
  const stale = applyTextScript(project, projectToText(project));
  assert.ok(stale.issues.some(issue => issue.message.includes('传入参数')));
  assert.deepEqual(firstLine(stale.project).actions, line.actions);
});

test('全文、仅选调用、仅选绑定、折叠掉绑定及快照封装都明确阻止输入丢失', () => {
  const { project, call, rows } = fixture();
  call.inputBindings = { amount: 'coins' };
  call.outputs = { total: 'coins' };
  const source = rows().join('\n');
  const error = { message: boundInputsMessage };
  assert.throws(() => performanceFromText(project, source), error);
  for (const selection of [[1], [2], [1, 3]]) {
    assert.throws(() => performanceFromText(project, source, new Set(selection)), error);
  }
  assert.throws(() => performanceNode(project, call), error);
  assert.throws(() => blueprintFromPerformance(project, [call]), error);
  call.actorTransitions = {};
  assert.throws(() => performanceFromText(project, rows()[0]), error);
  const unbound = '@结算\n/*\n@传入参数：数额=金币\n*/\n' + source;
  assert.deepEqual(performanceFromText(project, unbound, new Set([1])), [{ kind: 'blueprint', blueprintId: 'settle' }]);
});
