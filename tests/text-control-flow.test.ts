import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, projectSchema, type Project, type VariableValue } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { expandTextControlFlow } from '../src/core/text-control-flow';
import { previewStoryPath } from '../src/core/ui-story-preview';
import { parseTextCondition } from '../src/core/text-conditions';
import { matches, previewRoute } from '../src/core/preview-route';
import { parameterTextReferences, rewriteParameterReferences } from '../src/core/parameter-references';
import { refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { projectReferences, rewriteScopedProjectIdentity } from '../src/core/project-references';
import { readDialogueRevision } from '../src/core/text-exchange';
import { patchStoryDialogueSource } from '../src/core/story-dialogue-source';

function fixture() {
  const project = createProject('结构化剧本');
  project.variables.push({ id: 'favor', name: '好感度', type: 'number', initial: 60, persistent: false }, { id: 'quest', name: '任务状态', type: 'string', initial: '进行中', persistent: false }, { id: 'ready', name: '已准备', type: 'boolean', initial: true, persistent: false });
  return project;
}
function parse(body: string, base = fixture()) {
  const result = applyTextScript(base, body);
  assert.deepEqual(result.issues, []);
  return result;
}
function play(project: Project, overrides: Record<string, VariableValue> = {}) {
  const first = project.nodes.find(node => node.name === '入口'); assert.ok(first);
  const variables = { ...Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial])), ...overrides };
  const generator = previewStoryPath(project, first.id, 'ui:say', 'ui:choice', { variables, write: (id, value) => { variables[id] = value; return true; }, actions: function* () {} });
  const text: string[] = [];
  for (let count = 0; count < 100; count++) {
    const next = generator.next();
    if (next.done) return { text, variables, result: next.value };
    if (next.value.kind === 'storyBeat' && next.value.text) text.push(next.value.text);
  }
  throw Error('预演没有结束');
}
const start = '# 段落：入口\n旁白：开始';

test('中文条件块及单条指令只执行命中内容并自动汇合', () => {
  const { project } = parse(`${start}\n@条件：好感度 >= 50\n@满足：{\n旁白：亲近\n@设置：好感度 += 2\n}\n@不满足：@设置：好感度 = 9\n旁白：继续\n@返回标题界面`);
  assert.equal(project.schemaVersion, 41);
  assert.deepEqual(play(project).text, ['开始', '亲近', '继续']);
  assert.equal(play(project).variables.favor, 62);
  assert.deepEqual(play(project, { favor: 1 }).text, ['开始', '继续']);
  assert.equal(play(project, { favor: 1 }).variables.favor, 9);
  assert.ok(previewRoute(project, project.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.text === '继续'))!.id));
});

test('if else、else if、括号与逻辑运算支持嵌套，注释不执行', () => {
  const { project } = parse(`${start}\nif (好感度 >= 50 && 已准备) {\n/* 旁白：不能执行 */\nif (!已准备) { 旁白：错误 } else { 旁白：亲近 }\n} else if (好感度 > 0) {\n旁白：普通\n} else {\n旁白：陌生\n}\n旁白：继续\n@返回标题界面`);
  assert.deepEqual(play(project).text, ['开始', '亲近', '继续']);
  assert.deepEqual(play(project, { favor: 10 }).text, ['开始', '普通', '继续']);
  assert.deepEqual(play(project, { favor: 0 }).text, ['开始', '陌生', '继续']);
  assert.equal(matches(parseTextCondition(project, '(好感度 > 1 && 已准备) || !已准备'), { favor: 0, ready: false }), true);
});

test('switch 和中文分支等价，命中后不贯穿其余情况', () => {
  for (const block of [
    'switch (任务状态) {\ncase "未开始":\n旁白：未开始\nbreak;\ncase "进行中": {\n旁白：进行中\n@设置：任务状态 = "已完成"\n}\ndefault: { 旁白：其他 }\n}',
    '@分支：任务状态 {\n@情况："未开始" { 旁白：未开始 }\n@情况："进行中" {\n旁白：进行中\n@设置：任务状态 = "已完成"\n}\n@其他：{ 旁白：其他 }\n}',
  ]) {
    const { project } = parse(`${start}\n${block}\n旁白：继续\n@返回标题界面`);
    assert.deepEqual(play(project).text, ['开始', '进行中', '继续']);
    assert.equal(play(project).variables.quest, '已完成');
    assert.deepEqual(play(project, { quest: '未知' }).text, ['开始', '其他', '继续']);
  }
});

test('分支结构持久化、文本往返和台词改写保留图身份与执行范围', () => {
  const source = `${start}\nif (好感度 > 1) {\n旁白：第一分支\nswitch (任务状态) {\ncase "进行中": { 旁白：内层 }\ndefault: { 旁白：其他 }\n}\n} else { 旁白：第二分支 }\n旁白：继续\n@返回标题界面`;
  const first = parse(source), text = projectToText(first.project);
  assert.match(text, /if \(/); assert.match(text, /switch \(/);
  const reopened = parse(text, projectSchema.parse(JSON.parse(JSON.stringify(first.project))));
  assert.deepEqual(reopened.project.nodes, first.project.nodes);
  assert.equal(projectToText(reopened.project), text);
  const edited = parse(text.replace('第一分支', '改写后'), reopened.project);
  assert.deepEqual(play(edited.project).text, ['开始', '改写后', '内层', '继续']);
});

test('未写稳定编号的开始段落重复应用时，不占用同名自动入口', () => {
  for (const firstAction of ['旁白：准备', '@剧本调用：商店', '@条件：已准备\n@满足：{ 旁白：就绪 }\n@不满足：{ 旁白：等待 }']) {
    const source = `# 章节：主线\n# 小章节：庭院\n# 段落：开始\n${firstAction}\nif (已准备) { 旁白：继续 } else { 旁白：稍后 }\n@返回标题界面\n# 段落：商店\n旁白：欢迎\n@剧本调用返回`;
    let previous = parse(source).project;
    const canonical = projectToText(previous);
    for (let iteration = 0; iteration < 3; iteration++) {
      const next = parse(source, previous).project;
      assert.equal(projectToText(next), canonical);
      assert.equal(next.entryId, previous.entryId);
      assert.deepEqual(next.nodes.map(node => node.id), previous.nodes.map(node => node.id));
      previous = next;
    }
  }
});

test('流程卡单句改词保留结构块缩进和注释，同句多处仍只修改所属行', () => {
  const source = `${start}\n// 分支备注\nif (已准备) {\n  旁白：同一句 // 行尾备注\n} else {\n  旁白：同一句\n}\n旁白：继续\n@返回标题界面`;
  const before = parse(source).project, after = structuredClone(before);
  const node = after.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.text === '同一句'));
  assert.ok(node?.kind === 'passage');
  node.lines[0].text = '只改这句';
  const patched = patchStoryDialogueSource(before, after);
  assert.equal(patched, source.replace('同一句 //', '只改这句 //'));
  assert.equal(projectToText(parse(patched!, after).project), projectToText(after));
});

test('行内块改词保留外部括号，结构变更或引入注释语法不错误套用局部替换', () => {
  const source = `${start}\nif (已准备) { 旁白：旧句 } else { 旁白：另一句 }\n@返回标题界面`;
  const before = parse(source).project, after = structuredClone(before);
  const node = after.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.text === '旧句'));
  assert.ok(node?.kind === 'passage');
  node.lines[0].text = '新句';
  assert.equal(patchStoryDialogueSource(before, after), source.replace('旧句', '新句'));
  node.lines[0].text = '新句 // 原样显示';
  assert.equal(patchStoryDialogueSource(before, after), undefined);
  node.lines[0].text = '新句';
  node.lines.push({ id: 'added_line', text: '新增', actions: [] });
  assert.equal(patchStoryDialogueSource(before, after), undefined);
});

test('缺括号、重复情况、类型错误与无范围标题均明确诊断', () => {
  for (const [body, message] of [
    ['if (好感度 > 1) {\n旁白：未结束', '尚未结束'],
    ['switch (任务状态) {\ncase "同值": {}\ncase "同值": {}\n}', '匹配值重复'],
    ['switch (好感度) {\ncase "文字": {}\n}', '类型不匹配'],
    ['switch (任务状态) {\ncase "进行中": {}', '尚未结束'],
    ['if (好感度 > 1) {\n# 段落：不允许\n}', '标题请放在分支块外'],
  ]) assert.ok(applyTextScript(fixture(), `${start}\n${body}`).issues.some(issue => issue.message.includes(message)), body);
});

test('分支源位置回指原文，JSON指令参数与正文花括号不误拆', () => {
  const source = `${start}\nif (已准备) {\n旁白：包含 {文字}与{标点}\n@剧本调用返回\n}\n旁白：继续`;
  const parsed = parse(source);
  const inside = parsed.sourceMap.find(item => item.sourceLine === 4 && !item.reference);
  assert.ok(inside);
  const passage = parsed.project.nodes.find(node => node.id === inside.nodeId);
  assert.ok(passage?.kind === 'passage');
  assert.equal(passage.lines[0].text, '包含 {文字}与{标点}');
  const scan = expandTextControlFlow('if (已准备) {\n@显示角色：变换={"位置":[0.2,1],"旋转":20}\n}');
  assert.deepEqual(scan.problems, []);
  assert.ok(scan.rows.some(row => row.text.includes('变换={"位置":[0.2,1],"旋转":20}')));
});

test('条件与Switch中的参数引用可改名且稳定编号不显示在正文', () => {
  const project = fixture(), line = 'if ((好感度【favor】 > 2 && 已准备【ready】) || !已准备【ready】) {';
  assert.deepEqual(parameterTextReferences(project, line).map(item => item.variableId), ['favor', 'ready', 'ready']);
  assert.equal(parameterTextReferences(project, 'switch (任务状态【quest】) {')[0]?.variableId, 'quest');
  assert.match(rewriteParameterReferences(project, line, 'favor', { id: 'favor', name: '信任' }), /信任【favor】/);
  assert.equal(textDocument(line).text, 'if ((好感度 > 2 && 已准备) || !已准备) {');
  const inline = 'if (已准备【ready】) { @设置：好感度【favor】 += 1 }';
  assert.deepEqual(parameterTextReferences(project, inline).map(item => item.variableId).sort(), ['favor', 'ready']);
  assert.equal(textDocument(inline).text, 'if (已准备) { @设置：好感度 += 1 }');
  assert.equal(textDocument('@满足：@剧本跳转：出口【destination】').text, '@满足：@剧本跳转：出口');
});

test('剧本调用按目标范围自动返回，旧调用仍需显式返回', () => {
  const source = `${start}\n@剧本调用：购买物品\n旁白：买完回来\n@返回标题界面\n# 段落：购买物品\n旁白：商店内容\nif (已准备) { @设置：好感度 += 1 }\n# 段落：无关剧情\n旁白：不应进入`;
  const { project } = parse(source);
  assert.deepEqual(play(project).text, ['开始', '商店内容', '买完回来']);
  const restored = parse(projectToText(project), projectSchema.parse(project));
  assert.deepEqual(play(restored.project).text, ['开始', '商店内容', '买完回来']);
  const legacy = parse(source.replace('@剧本调用：', '@调用：'));
  assert.equal(legacy.project.nodes.find(node => node.kind === 'call')?.callScope, undefined);
  assert.ok(play(legacy.project).text.includes('不应进入'));
  assert.match(projectToText(legacy.project), /@剧本调用：[^\n]+自动返回=否/);
});

test('剧本目标改名包含标点时，普通与块内跳转调用保持同一目标', () => {
  for (const command of ['剧本跳转', '剧本调用', '跳转', '调用', 'jump', 'call']) {
    for (const branch of [false, true]) {
      const action = `@${command}：商店【shop】`;
      const source = `${start}\n${branch ? `if (已准备) { ${action} }` : action}\n@返回标题界面\n# 段落：商店【shop】\n旁白：商店内容`;
      const first = parse(source);
      first.project.nodes.find(node => node.id === 'shop')!.name = '商店，"营业中"';
      const renamed = refreshTextReferenceNames(first.project, source);
      assert.ok(renamed.includes(JSON.stringify('商店，"营业中"【shop】')));
      const restored = parse(renamed, first.project);
      assert.deepEqual(play(restored.project), play(first.project));
      const originalCalls = first.project.nodes.filter(node => node.kind === 'call').map(node => ({ target: node.target, scope: node.callScope }));
      assert.deepEqual(restored.project.nodes.filter(node => node.kind === 'call').map(node => ({ target: node.target, scope: node.callScope })), originalCalls);
      const stable = refreshTextReferenceNames(first.project, projectToText(first.project));
      assert.deepEqual(JSON.parse(JSON.stringify(parse(stable, first.project).project.nodes)), JSON.parse(JSON.stringify(first.project.nodes)));
    }
  }
});

test('结构内的标识进入统一引用表及跨作品重映射', () => {
  const { project } = parse(`${start}\nif (已准备) { 旁白：一 } else { 旁白：二 }\n旁白：继续`);
  const root = project.nodes.find(node => node.kind === 'condition' && node.textBlock)!;
  assert.ok(root.kind === 'condition' && root.textBlock);
  const ending = root.textBlock.endId;
  const references = projectReferences(project);
  assert.ok(references.some(item => item.kind === 'node' && item.id === ending && item.path.includes('textBlock')));
  const remapped = rewriteScopedProjectIdentity(project, { kind: 'node', id: ending }, 'renamed_merge');
  const mappedRoot = remapped.nodes.find(node => node.id === root.id);
  assert.ok(mappedRoot?.kind === 'condition');
  assert.equal(mappedRoot.textBlock?.endId, 'renamed_merge');
  assert.deepEqual(play(remapped).text, ['开始', '一', '继续']);
});

test('对白修订忽略分支语法并保留原文行号', () => {
  const source = 'if (已准备) {\n旁白：准备好\n} else { 旁白：未准备 }\nswitch (任务状态) {\ncase "进行中": { 旁白：进行中 }\n}\n@剧本调用返回';
  const result = readDialogueRevision(source);
  assert.deepEqual(result.entries.map(entry => [entry.text, entry.row]), [['准备好', 2], ['未准备 ', 3], ['进行中 ', 5]]);
});
