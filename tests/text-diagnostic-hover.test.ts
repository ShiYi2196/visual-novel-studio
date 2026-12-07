import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textDiagnosticLineAt, textDiagnosticPosition } from '../src/renderer/text-diagnostic-position';
import { diagnosticVisibleTextLine } from '../src/core/diagnostic-location';
import { foldTextDocument, textSections } from '../src/core/text-folding';
import { textDocument } from '../src/core/text-document';

test('正文悬停按实际换行高度取逻辑行，边界不串到相邻行', () => {
  const offsets = [0, 22, 88, 110];
  assert.equal(textDiagnosticLineAt(offsets, 0), 1);
  assert.equal(textDiagnosticLineAt(offsets, 21.9), 1);
  assert.equal(textDiagnosticLineAt(offsets, 22), 2);
  assert.equal(textDiagnosticLineAt(offsets, 60), 2);
  assert.equal(textDiagnosticLineAt(offsets, 87.9), 2);
  assert.equal(textDiagnosticLineAt(offsets, 88), 3);
  assert.equal(textDiagnosticLineAt(offsets, 109.9), 3);
});

test('空文档、上下留白和无效坐标不产生诊断行', () => {
  for (const top of [-1, 44, 1000, NaN, Infinity]) assert.equal(textDiagnosticLineAt([0, 22, 44], top), undefined);
  assert.equal(textDiagnosticLineAt([], 0), undefined);
  assert.equal(textDiagnosticLineAt([0], 0), undefined);
});

test('纵向滚动和缩放后仍按当前可见高度取行', () => {
  const offsets = Array.from({ length: 101 }, (_, index) => index * 36);
  assert.equal(textDiagnosticLineAt(offsets, 720 + 65 - 14), 22);
  assert.equal(textDiagnosticLineAt(offsets, 720 + 85 - 14), 22);
});

test('悬停框靠近右下角时向内摆放，长消息仍能留在编辑区', () => {
  assert.deepEqual(textDiagnosticPosition({ x: 100, y: 80 }, { width: 250, height: 70 }, { width: 500, height: 350 }), { left: 112, top: 100 });
  assert.deepEqual(textDiagnosticPosition({ x: 490, y: 330 }, { width: 250, height: 70 }, { width: 500, height: 350 }), { left: 242, top: 248 });
  assert.deepEqual(textDiagnosticPosition({ x: 6, y: 15 }, { width: 484, height: 334 }, { width: 500, height: 350 }), { left: 8, top: 8 });
});

test('折叠内部错误归属折叠标题，不误标到后一个段落', () => {
  const source = '# 段落：有问题\n@错误指令：一\n@错误指令：二\n# 段落：下一段\n旁白：正常';
  const document = textDocument(source, []), section = textSections(source)[0];
  const folded = foldTextDocument(document, new Set([section.key]));
  assert.equal(diagnosticVisibleTextLine(folded, 2), 1);
  assert.equal(diagnosticVisibleTextLine(folded, 3), 1);
  assert.equal(diagnosticVisibleTextLine(folded, 4), 2);
  assert.equal(diagnosticVisibleTextLine(document, 2), 2);
});
