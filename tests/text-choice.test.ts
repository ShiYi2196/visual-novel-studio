import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Project } from '../src/core/model';
import { choiceCommandText, projectChoiceHints } from '../src/core/text-choice';
import { textAssistance } from '../src/core/text-completion';
import { applyTextDocumentEdit, refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { applyTextScript, projectToText } from '../src/core/text-script';

const labels = ['立即前往码头', '乘船 -> 离岛 → 终点', '“前往”还是 "留下 ->"？', '  前往 \\ 港口【literal】  ', '"整段带双引号"', "船长's 原话", '两行\n选项', '普通选项'];

function choiceProject() {
  const project = createProject(), base = { sceneId: project.scenes[0].id, x: 0, y: 0 };
  project.entryId = 'entry';
  project.nodes = [{ ...base, kind: 'start', id: 'entry', name: '开始', next: 'choice' },
    { ...base, kind: 'choice', id: 'choice', name: '航线', prompt: '去哪？', choices: labels.map((text, index) => ({ id: 'option_' + index, text, target: index === labels.length - 1 ? undefined : 'ending' })), transitions: { option_0: { mode: 'none' } } },
    { ...base, kind: 'end', id: 'dock', name: '码头' }, { ...base, kind: 'end', id: 'ending', name: '结局' }];
  return project;
}

function options(project: Project) {
  const choice = project.nodes.find(node => node.id === 'choice');
  assert.ok(choice?.kind === 'choice');
  return choice.choices.map(option => [option.id, option.text, option.target]);
}

test('无歧义选项可导出再导入空剧情；关键字、箭头、原样引号、留白及无连接出口均保真', () => {
  const project = choiceProject();
  project.nodes.find(node => node.id === 'ending')!.name = '目标 "前往 →" 北港 -> 归家';
  const raw = projectToText(project);
  assert.equal(raw.split('\n').filter(row => row.startsWith('@选项：')).length, labels.length);
  assert.ok(raw.includes('@选项：普通选项 -> 无'));
  const withoutNodes = { ...project, nodes: [] };
  for (const input of [project, withoutNodes]) {
    const roundtrip = applyTextScript(input, raw);
    assert.deepEqual(roundtrip.issues.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(options(roundtrip.project), options(project));
  }
});

test('旧无引号写法优先读真实目标 ID，不可猜接同名节点；旧标签的字面引号不被剥掉', () => {
  const project = choiceProject();
  const generated = projectToText(project), first = choiceCommandText(labels[0], '结局【ending】');
  const old = generated.replace(first, '@选项：立即前往码头 -> 码头【ending】')
    .replace(choiceCommandText(labels[4], '结局【ending】'), '@选项："整段带双引号" → 结局【ending】');
  assert.notEqual(old, generated);
  const restored = applyTextScript(project, old);
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(options(restored.project), options(project));
  const invalid = applyTextScript(project, old.replace('码头【ending】', '码头【missing_target】'));
  assert.ok(invalid.issues.some(issue => issue.severity === 'error' && issue.message.includes('missing_target')));
  assert.equal(options(invalid.project)[0][2], undefined);
  const shorthand = applyTextScript(project, generated.replace(first, '@选项：立即前往码头 前往 结局【ending】'));
  assert.deepEqual(options(shorthand.project), options(project));
  const quoted = applyTextScript(project, generated.replace(first, "@选项：'立即 -> 前往 → 码头' 前往 '标牌 → 码头【ending】'"));
  assert.deepEqual(options(quoted.project)[0], ['option_0', '立即 -> 前往 → 码头', 'ending']);
});

test('编辑与刷新目标不误损选项；补全只替换真正的目标，不修改引号里的箭头', () => {
  const project = choiceProject(), generated = projectToText(project), before = textDocument(generated);
  const labelAt = before.text.indexOf('立即前往码头'), changed = applyTextDocumentEdit(before, { start: labelAt + 2, end: labelAt + 4, text: '赶往' });
  const changedOptions = options(applyTextScript(project, changed.source).project);
  assert.deepEqual(changedOptions[0], ['option_0', '立即赶往码头', 'ending']);
  assert.ok(before.text.includes('港口【literal】'));
  const ordinary = projectToText(project).split('\n').find(line => line.includes('立即前往码头'))!;
  const renamed = structuredClone(project), ending = renamed.nodes.find(node => node.id === 'ending')!;
  ending.name = '右岸 -> "前往北港"';
  assert.equal(refreshTextReferenceNames(renamed, ordinary), choiceCommandText(labels[0], ending.name + '【ending】'));
  const text = '@选项："点 -> 前往 → 码头" -> 右岸';
  assert.deepEqual(textAssistance(renamed, text, text.indexOf('前往'))?.items, []);
  const completion = textAssistance(renamed, text, text.length)!;
  assert.equal(text.slice(completion.start, completion.end), '右岸');
  const item = completion.items.find(option => option.id === 'ending')!;
  assert.equal(text.slice(0, completion.start) + item.insertText, choiceCommandText('点 -> 前往 → 码头', ending.name + '【ending】'));
});

test('旧稿目标名本身含箭头，按已有选项与显式目标分割；改名、导入空工程、目标补全不吞文案', () => {
  const project = choiceProject(), dock = project.nodes.find(node => node.id === 'dock')!, choice = project.nodes.find(node => node.kind === 'choice')!;
  const dest = '东岸 -> 西岸'; dock.name = dest;
  project.nodes.find(node => node.id === 'ending')!.name = '西岸';
  Object.assign(choice.choices[0], { text: '出发', target: dock.id });
  const canonical = choiceCommandText('出发', dest + '【dock】'), row = '@选项：出发 -> 东岸 -> 西岸【dock】';
  const serialized = projectToText(project); assert.ok(serialized.includes(canonical));
  const legacy = serialized.replace(canonical, row);
  for (const base of [project, { ...project, nodes: [] }]) {
    const parsed = applyTextScript(base, legacy);
    assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(options(parsed.project), options(project));
  }
  const stale = legacy.replace(row, '@选项：出发 -> 旧东 -> 旧西【dock】');
  const existing = applyTextScript(project, stale);
  assert.deepEqual(existing.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(options(existing.project)[0], ['option_0', '出发', 'dock']);
  const uncertain = applyTextScript({ ...project, nodes: [] }, stale);
  assert.ok(uncertain.issues.some(issue => issue.severity === 'error' && issue.message.includes('多个无法区分的分隔符')));
  assert.ok(!options(uncertain.project).some(option => option[0] === 'option_0'));
  const renamedLabel = applyTextScript(project, legacy.replace(row, row.replace('出发', '出发 -> 登船')));
  assert.deepEqual(renamedLabel.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(options(renamedLabel.project)[0], ['option_0', '出发 -> 登船', 'dock']);
  const shorterName = applyTextScript(project, legacy.replace('# 段落：东岸 -> 西岸【dock】', '# 段落：西岸【dock】'));
  assert.deepEqual(shorterName.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(options(shorterName.project)[0], ['option_0', '出发', 'dock']);
  assert.equal(refreshTextReferenceNames(shorterName.project, row), choiceCommandText('出发', '西岸【dock】'));
  const doc = textDocument(row, [], { choiceHints: projectChoiceHints(project) });
  assert.equal(doc.text.slice(doc.references[0].start, doc.references[0].end), dest);
  const completion = textAssistance(project, doc.text, doc.text.indexOf('东岸') + 1)!;
  assert.equal(doc.text.slice(completion.start, completion.end), dest);
  dock.name = '新港 -> 登船处';
  const refreshed = refreshTextReferenceNames(project, row);
  assert.equal(refreshed, choiceCommandText('出发', dock.name + '【dock】'));
  assert.equal(refreshTextReferenceNames(project, refreshed), refreshed);
});
