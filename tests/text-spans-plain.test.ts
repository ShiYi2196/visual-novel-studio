import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type StoryLine, type TextSpanStyle } from '../src/core/model';
import { dialogueMarkupRows, lineMarkupSyntax, normalizeTextMarks, parseTextMarkup, quotedTextMarkupDeclaration, readMarkedRow, textMarkupRows } from '../src/core/text-spans';
import { applyTextScript, projectToText } from '../src/core/text-script';

const noStyle = (_style: TextSpanStyle): string => { throw new Error('无局部样式的台词不应写入样式参数。'); };

test('unmarked legacy prose retains exact Unicode, escapes, closing brackets and empty rows', () => {
  for (const text of ['', '\n', '\n普通\n\n', '𠮷😀é\uD800〗〗', '字面\\n\\r\\t\\路径', ' {玩家} [名字] ｜|：\t\r\n 尾 ']) {
    for (const marks of [{}, { textSpans: [], textPauses: [] }]) {
      const rows = textMarkupRows({ text, ...marks }, noStyle);
      assert.deepEqual(rows, text.split('\n'));
      assert.deepEqual(rows.map(row => parseTextMarkup(row)), rows.map(row => ({ text: row, spans: [], pauses: [] })));
    }
  }
});

test('literal legacy opening brackets retain the existing escaping rules and never become marks', () => {
  const samples = [
    ['〖书名｜无效〗', '〖〖书名｜无效〗'],
    ['〖停顿=1〗', '〖〖停顿=1〗'],
    ['〖〖原文〗', '〖〖〖原文〗'],
    ['〖普通未闭合', '〖普通未闭合'],
    ['〖"旧\\n"|粗体〗〗', '〖〖"旧\\n"|粗体〗〗'],
  ];
  for (const [text, expected] of samples) {
    const rows = textMarkupRows({ text }, noStyle);
    assert.deepEqual(rows, [expected]);
    assert.deepEqual(parseTextMarkup(rows[0]), { text, spans: [], pauses: [] });
  }
});

test('unmarked quoted prose preserves whitespace, literal syntax, carriage returns and empty continuations', () => {
  const samples: [string, string[]][] = [
    ['', ['〖""〗']],
    ['普通\n\n尾', ['普通', '〖""〗', '尾']],
    ['\n 甲 \r\n\t尾\n', ['〖""〗', '〖" 甲 \\r"〗', '〖"\\t尾"〗', '〖""〗']],
    ['〖停顿=1〗与〗', ['〖"〖停顿=1〗与〗"〗']],
    ['😀\\n"引号"｜|', ['😀\\n"引号"｜|']],
  ];
  for (const [text, expected] of samples) {
    const rows = textMarkupRows({ text }, noStyle, 'quoted');
    assert.deepEqual(rows, expected);
    const parsed = rows.map(row => parseTextMarkup(row, 'quoted'));
    assert.equal(parsed.map(row => row.text).join('\n'), text);
    assert.ok(parsed.every(row => !row.spans.length && !row.pauses.length));
  }
});

test('mutable lines and font names remain live across plain, styled and plain-again writes', () => {
  const project = createProject();
  project.assets = [{ id: 'font_live', name: '原字体', kind: 'font', path: 'assets/font.ttf' }];
  const line: StoryLine = { id: 'live', text: '普通😀', actions: [] };
  assert.deepEqual(dialogueMarkupRows(project, line, '旁白：'), ['旁白：普通😀']);
  line.textSpans = [{ start: 0, end: 2, style: { fontAssetId: 'font_live' } }];
  line.textPauses = [{ at: 2, seconds: .5 }];
  assert.equal(lineMarkupSyntax(project, line), 'legacy');
  assert.match(dialogueMarkupRows(project, line, '旁白：').join('\n'), /原字体【font_live】/);
  project.assets[0].name = '新字体，带逗号';
  line.textSpans[0].style.bold = true;
  assert.equal(lineMarkupSyntax(project, line), 'quoted');
  const styled = dialogueMarkupRows(project, line, '旁白：');
  assert.equal(styled[0], quotedTextMarkupDeclaration);
  assert.ok(styled[1].includes('新字体，带逗号'));
  assert.deepEqual(readMarkedRow(project, styled[1].slice('旁白：'.length), 0, 'quoted'), {
    text: line.text, ...normalizeTextMarks(line.text, { spans: line.textSpans, pauses: line.textPauses }),
  });
  line.textSpans.length = 0;
  line.textPauses.length = 0;
  line.text = ' 〖停顿=1〗\n\r尾 ';
  const plain = dialogueMarkupRows(project, line, '旁白：');
  assert.deepEqual(plain, [quotedTextMarkupDeclaration, '旁白：〖" 〖停顿=1〗"〗', '@续行：〖"\\r尾 "〗']);
});

test('plain dialogue export keeps line IDs, actions, voices and exact multiline words through reparsing', () => {
  const project = createProject('普通文字完整导出');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.characters = [{ id: 'speaker', name: '发言人', color: '#ffffff', expressions: [] }];
  project.assets = [{ id: 'voice_plain', name: '配音', kind: 'audio', path: 'assets/voice.wav' }];
  passage.lines = [
    { id: 'first', text: '普通😀\\n字面文本', speakerId: 'speaker', voiceId: 'voice_plain', actions: [{ kind: 'pause', seconds: .25 }] },
    { id: 'second', text: '\n 〖字面｜粗体〗 \r\n\n尾 ', actions: [] },
    { id: 'third', text: '', actions: [] },
  ];
  const source = projectToText(project), parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const restored = parsed.project.nodes.find(node => node.id === passage.id);
  assert.ok(restored?.kind === 'passage');
  assert.deepEqual(restored.lines, passage.lines);
  assert.equal(restored.next, passage.next);
  assert.equal(parsed.project.entryId, project.entryId);
  assert.equal(projectToText(parsed.project), source);
});
