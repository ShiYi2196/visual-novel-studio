import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { commandSignature } from '../src/core/command-parameters';
import { textAssistance } from '../src/core/text-completion';
import { storyBlockEnter, storyControlSnippet } from '../src/core/text-control-authoring';
import { moveMenuGeometry } from '../src/renderer/menu-navigation';
import { textLineColor } from '../src/core/text-colors';

const fixture = () => {
  const project = createProject();
  project.variables = [
    { id: 'affinity', name: '好感度', type: 'number', initial: 20, persistent: false },
    { id: 'task', name: '任务状态', type: 'string', initial: '未开始', persistent: false, setting: { options: ['未开始', '进行中', '已完成'] } },
    { id: 'key_owned', name: '持有钥匙', type: 'boolean', initial: false, persistent: false },
  ];
  return project;
};
const help = (source: string, offset = source.length) => textAssistance(fixture(), source, offset)!;

test('canonical story commands keep old aliases and expose automatic-return choice', () => {
  for (const name of ['跳转', 'jump', '剧本跳转']) assert.equal(commandSignature(name)?.name, '剧本跳转');
  for (const name of ['调用', 'call', '剧本调用']) assert.equal(commandSignature(name)?.name, '剧本调用');
  for (const name of ['返回', 'return', '剧本调用返回']) assert.equal(commandSignature(name)?.name, '剧本调用返回');
  assert.deepEqual(commandSignature('剧本调用')?.parameters[1].values, ['是', '否']);
  assert.ok(help('@tz').items.some(item => item.label === '剧本跳转'));
});

test('Chinese and code completion insert full structures with editable expression caret', () => {
  const condition = help('@tj').items.find(item => item.label === '条件')!;
  assert.ok(condition.insertText.includes('@满足：{\n  \n}\n@不满足：{'));
  assert.equal(condition.insertText.slice(0, condition.caretOffset), '@条件：');
  const branch = help('@switch').items.find(item => item.label === '分支')!;
  assert.ok(branch.insertText.includes('@情况："值" {'));
  assert.equal(help('if').items[0].insertText, 'if () {\n  \n} else {\n  \n}');
  assert.ok(help('switch').items.some(item => item.insertText.startsWith('switch ()')));
  assert.equal(storyControlSnippet('条件', '  ').insertText.split('\n')[1], '  @满足：{');
});

test('conditions complete parameter then typed operators and compatible values', () => {
  const parameter = help('@条件：hgd').items[0];
  assert.equal(parameter.insertText, '好感度【affinity】 ');
  assert.ok(help('@条件：好感度【affinity】 ').items.some(item => item.insertText === '>= '));
  assert.deepEqual(help('@条件：持有钥匙 ').items.map(item => item.label), ['==', '!=']);
  assert.deepEqual(help('@条件：持有钥匙 == ').items.map(item => item.label), ['是', '否']);
  assert.ok(help('if (任务状态 == ').items.some(item => item.insertText === '"进行中"'));
  assert.ok(help('@条件：好感度 >= ').items.some(item => item.label === '20'));
});

test('logical tails and switch case values use ordinary project parameters', () => {
  const source = 'if (好感度 >= 20 && cyys';
  const assistance = help(source);
  assert.equal(source.slice(assistance.start, assistance.end), 'cyys');
  assert.equal(assistance.items[0].label, '持有钥匙');
  assert.equal(help('@分支：rw').items[0].label, '任务状态');
  assert.equal(help('switch (rw').items[0].label, '任务状态');
  assert.ok(help('@分支：任务状态 {\n  @情况：').items.some(item => item.label === '"已完成"'));
  assert.ok(help('@switch：任务状态 {\n  @情况：').items.some(item => item.label === '"已完成"'));
  assert.ok(help('switch (任务状态) {\n  case ').items.some(item => item.label === '"未开始"'));
  assert.ok(help('switch (任务状态) {\n  case "未开始": {\n    switch (好感度) { case 0: {} }\n  }\n  case ').items.some(item => item.label === '"已完成"'));
  assert.ok(help('if（持有钥匙 == ').items.some(item => item.label === '是'));
});

test('inline branch commands complete in place without replacing branch header', () => {
  const source = '@条件：好感度 > 0\n@满足：@jbtz';
  const assistance = help(source), item = assistance.items.find(item => item.label === '剧本跳转')!;
  assert.equal(source.slice(assistance.start, assistance.end), '@jbtz');
  assert.equal(source.slice(0, assistance.start) + item.insertText, '@条件：好感度 > 0\n@满足：@剧本跳转：');
  const target = help('@不满足：@剧本跳转 ');
  assert.ok(target.items.some(item => item.kind === '段落'));
  assert.equal(target.signature?.name, '剧本跳转');
  for (const prefix of ['if (好感度 > 0) ', 'else if (好感度 > 0) ', '} else if（好感度 > 0） ']) {
    const inline = help(prefix + '@jbtz');
    assert.ok(inline.items.some(item => item.label === '剧本跳转'));
    assert.equal(inline.start, prefix.length);
  }
  assert.ok(help('if (任务状态 == ")" || 持有钥匙 == ').items.some(item => item.label === '是'));
});

test('nested commands retain indentation and only command suggestions request two columns', () => {
  assert.equal(help('if (好感度 > 0) {\n  @').columns, 2);
  assert.equal(help('@剧本跳转：').columns, undefined);
  assert.equal(help('@条件：').columns, undefined);
  assert.equal(textAssistance(fixture(), '// @条件', 6), undefined);
});

test('Enter expands paired structural braces and keeps ordinary indented dialogue indentation', () => {
  const source = '  if (好感度 > 0) {}', caret = source.indexOf('}')!;
  const result = storyBlockEnter(source, caret, caret)!;
  assert.equal(source.slice(0, result.edit.start) + result.edit.text + source.slice(result.edit.end), '  if (好感度 > 0) {\n    \n  }');
  assert.equal(result.caret, caret + 5);
  assert.equal(storyBlockEnter('  旁白：夜色。', 8, 8)?.edit.text, '\n  ');
  assert.equal(storyBlockEnter('// if (x) {', 11, 11), undefined);
  assert.equal(storyBlockEnter('旁白：{', 4, 4), undefined);
});

test('two-column navigation follows actual geometry across odd groups', () => {
  const elements = [[0, 0], [140, 0], [0, 45], [0, 115], [140, 115]].map(([left, top]) => ({ getBoundingClientRect: () => ({ left, top, width: 135, height: 40 }) } as HTMLElement));
  assert.equal(moveMenuGeometry(elements, 0, 'ArrowRight'), 1);
  assert.equal(moveMenuGeometry(elements, 1, 'ArrowDown'), 2);
  assert.equal(moveMenuGeometry(elements, 2, 'ArrowDown'), 3);
  assert.equal(moveMenuGeometry(elements, 4, 'ArrowUp'), 2);
  assert.equal(moveMenuGeometry(elements, 2, 'ArrowRight'), 2);
  assert.equal(moveMenuGeometry(elements, 0, 'ArrowUp'), 0);
});

test('code structure keywords have command colour rather than speaker identity', () => {
  for (const row of ['if (好感度 > 0) {', '} else {', '  case "完成":', '  break;', '}']) assert.equal(textLineColor(row).kind, 'command');
  assert.equal(textLineColor('角色：if 只是这里的台词。').kind, 'speaker');
});
