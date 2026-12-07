import assert from 'node:assert/strict';
import test from 'node:test';
import { applyTextDocumentEdit, sourceTextOffset, sourceTextSelection, textDocument, textEdit, unfoldedTextOffset, visibleLineNumberAt, visibleLineRange, visibleTextOffset } from '../src/core/text-document';
import { foldTextDocument, textSections, textSourceLineIsCollapsed, visibleTextSections } from '../src/core/text-folding';

const source = '# 章节：一\n# 小章节：庭院\n# 段落：相遇\n旁白：藏起来的台词。\n# 段落：离开\n旁白：仍可编辑。\n# 章节：二\n旁白：后续。';
test('定位折叠段落标题也须展开正文，未折叠标题不受影响', () => {
  for (const newline of ['\n', '\r\n']) {
    const base = textDocument(source.replaceAll('\n', newline));
    const section = textSections(base.text).find(section => section.name === '相遇')!;
    const folded = foldTextDocument(base, new Set([section.key]));
    assert.equal(folded.projection[2].hidden, false);
    assert.equal(textSourceLineIsCollapsed(folded, 3), true);
    assert.equal(textSourceLineIsCollapsed(folded, 4), true);
    assert.equal(textSourceLineIsCollapsed(folded, 5), false);
    assert.equal(textSourceLineIsCollapsed(base, 3), false);
  }
});
test('章节、小章节、段落按层级折叠，嵌套状态保留且原文不变', () => {
  const base = textDocument(source), sections = textSections(base.text);
  const collapsed = new Set(sections.filter(section => ['一', '相遇'].includes(section.name)).map(section => section.key));
  const folded = foldTextDocument(base, collapsed);
  assert.equal(folded.source, source);
  assert.equal(folded.text, '# 章节：一\n# 章节：二\n旁白：后续。');
  assert.equal(visibleTextSections(folded, collapsed).length, 2);
  collapsed.delete(sections.find(section => section.name === '一')!.key);
  const inner = foldTextDocument(base, collapsed);
  assert.ok(inner.text.includes('# 小章节：庭院'));
  assert.ok(!inner.text.includes('藏起来'));
  assert.equal(foldTextDocument(base, new Set()).text, source);
});
test('折叠中改标题和后文不丢失正文，删除整个折叠章节会删除其内容', () => {
  const base = textDocument(source), key = textSections(source)[0].key;
  const folded = foldTextDocument(base, new Set([key]));
  const title = folded.text.indexOf('一');
  const renamed = applyTextDocumentEdit(folded, { start: title, end: title + 1, text: '第一章' });
  assert.equal(renamed.source, source.replace('一', '第一章'));
  const after = folded.text.indexOf('后续');
  const edited = applyTextDocumentEdit(folded, { start: after, end: after + 2, text: '新后文' });
  assert.equal(edited.source, source.replace('后续', '新后文'));
  assert.equal(sourceTextOffset(folded, after), source.indexOf('后续'));
  assert.equal(visibleTextOffset(folded, source.indexOf('后续')), after);
  const deleted = applyTextDocumentEdit(folded, { start: 0, end: folded.text.indexOf('# 章节：二'), text: '' });
  assert.equal(deleted.source, '# 章节：二\n旁白：后续。');
});

const identified = '# 章节：一【chapter_one】\n# 小章节：庭院【scene】\n# 段落：相遇【meeting】\n@对白标记：kept_line\n@等待：0.5\n旁白：藏起来的台词。\n# 段落：离开【leave】\n@对白标记：other_line\n旁白：仍可编辑。\n# 章节：二【chapter_two】\n旁白：后续。';

test('紧接折叠段落的 Backspace 与标题末尾 Delete 首次只展开，原始字节、隐藏演出和光标不变', () => {
  for (const newline of ['\n', '\r\n']) for (const scoped of [false, true]) {
    const raw = identified.replaceAll('\n', newline);
    const base = textDocument(raw, [], { performances: [{ sourceLine: 5, targetLine: 6 }], range: scoped ? { start: 0, end: raw.indexOf(newline + '# 章节：二') } : undefined });
    const key = textSections(base.text).find(section => section.name === '相遇')!.key;
    const folded = foldTextDocument(base, new Set([key])), boundary = folded.text.indexOf('# 段落：离开');
    const ranges = folded.folding!.ranges;
    assert.equal(unfoldedTextOffset(ranges, boundary, 'left'), base.text.indexOf('旁白：藏起来'));
    assert.equal(unfoldedTextOffset(ranges, boundary, 'right'), base.text.indexOf('# 段落：离开'));
    for (const caret of [boundary, boundary - 1]) {
      const before = { start: caret, end: caret }, changed = folded.text.slice(0, boundary - 1) + folded.text.slice(boundary);
      const diff = textEdit(folded.text, changed, before);
      assert.deepEqual(diff, { start: boundary - 1, end: boundary, text: '' });
      const result = applyTextDocumentEdit(folded, diff, before);
      assert.equal(result.source, raw);
      assert.deepEqual(result.revealFolds, [key]);
      assert.equal(result.sourceOffset(boundary - 1), sourceTextOffset(folded, caret));
    }
    const selection = { start: folded.text.indexOf('# 段落：相遇'), end: boundary };
    const deletion = textEdit(folded.text, folded.text.slice(0, selection.start) + folded.text.slice(selection.end), selection);
    const removed = applyTextDocumentEdit(folded, deletion, selection);
    assert.equal(removed.revealFolds, undefined);
    assert.doesNotMatch(removed.source, /相遇|meeting|kept_line|等待|藏起来/);
    assert.match(removed.source, /离开【leave】/);
    assert.match(removed.source, /@对白标记：other_line/);
    assert.ok(removed.source.includes('旁白：后续。'));
  }
});

test('零宽折叠边界打字与 IME 替换落在后文；部分框选不吞隐藏区，选中末尾整块可删', () => {
  const base = textDocument(source), sections = textSections(base.text);
  const meet = sections.find(section => section.name === '相遇')!, last = sections.find(section => section.name === '二')!;
  const collapsed = new Set([meet.key, last.key]);
  const folded = foldTextDocument(base, collapsed), boundary = folded.text.indexOf('# 段落：离开');
  const insert = applyTextDocumentEdit(folded, { start: boundary, end: boundary, text: '候选' }, { start: boundary, end: boundary });
  assert.equal(insert.source, source.replace('# 段落：离开', '候选# 段落：离开'));
  assert.equal(insert.sourceOffset(boundary + 2), source.indexOf('# 段落：离开') + 2);
  for (const replacement of ['', '覆盖\n']) {
    const partial = { start: boundary - 2, end: boundary + 1 };
    const edit = applyTextDocumentEdit(folded, { ...partial, text: replacement }, partial);
    assert.equal(edit.source, source);
    assert.deepEqual(edit.revealFolds, [meet.key]);
  }
  const selected = { start: folded.text.indexOf('# 章节：二'), end: folded.text.length };
  const deleted = applyTextDocumentEdit(folded, { ...selected, text: '' }, selected);
  assert.equal(deleted.source, source.slice(0, source.indexOf('# 章节：二')));
});

test('Shift+Right 只选中折叠段标题后的换行；展开后第二次 Delete 不删除原先不可见的台词', () => {
  for (const newline of ['\n', '\r\n']) {
    const raw = identified.replaceAll('\n', newline), base = textDocument(raw, [], { performances: [{ sourceLine: 5, targetLine: 6 }] });
    const key = textSections(base.text).find(section => section.name === '相遇')!.key, folded = foldTextDocument(base, new Set([key]));
    const boundary = folded.text.indexOf('# 段落：离开'), newlineOnly = { start: boundary - 1, end: boundary };
    const first = applyTextDocumentEdit(folded, { ...newlineOnly, text: '' }, newlineOnly);
    assert.deepEqual(first.revealFolds, [key]); assert.equal(first.source, raw);
    const stored = sourceTextSelection(folded, newlineOnly), restored = { start: visibleTextOffset(base, stored.start), end: visibleTextOffset(base, stored.end) };
    assert.equal(base.text.slice(restored.start, restored.end), '\n');
    assert.equal(restored.end, base.text.indexOf('旁白：藏起来'));
    const nextCaret = sourceTextSelection(folded, { start: boundary, end: boundary });
    assert.deepEqual(nextCaret, { start: raw.indexOf('# 段落：离开'), end: raw.indexOf('# 段落：离开') });
    const second = applyTextDocumentEdit(base, { ...restored, text: '' }, restored);
    assert.ok(second.source.includes('旁白：藏起来的台词。') && second.source.includes('@对白标记：kept_line') && second.source.includes('@等待：0.5'));
    assert.ok(second.source.includes('# 段落：离开【leave】'));
  }
});

test('同文档复用投影，修改折叠集合、原文身份及章节范围时索引仍能定位到正确标题和隐藏引用', () => {
  const base = textDocument(identified), sections = textSections(base.text);
  const meet = sections.find(section => section.name === '相遇')!, leave = sections.find(section => section.name === '离开')!;
  const keys = new Set([meet.key]), first = foldTextDocument(base, keys);
  assert.equal(foldTextDocument(base, new Set(keys)), first);
  const visible = first.text.split('\n');
  for (let index = 0; index < visible.length; index++) {
    const range = visibleLineRange(first, index + 1);
    assert.equal(first.text.slice(range.start, range.end), visible[index]);
    assert.equal(visibleLineNumberAt(first, range.end), index + 1);
  }
  for (const line of first.projection) assert.equal(visibleLineNumberAt(first, line.start), first.text.slice(0, line.start).split('\n').length);
  const ref = first.references.find(reference => reference.text === '【leave】')!;
  assert.equal(first.text.slice(ref.start, ref.end), '离开');
  const right = sourceTextOffset(first, first.text.indexOf('# 段落：离开'));
  assert.equal(right, identified.indexOf('# 段落：离开'));
  keys.add(leave.key);
  assert.notEqual(foldTextDocument(base, keys), first);
  assert.ok(!foldTextDocument(base, keys).text.includes('仍可编辑'));
  assert.ok(foldTextDocument(textDocument(identified.replace('后续', '另一版本')), keys).text.includes('另一版本'));
  const slice = textDocument(identified, [], { range: { start: identified.indexOf('# 段落：离开'), end: identified.indexOf('\n# 章节：二') } });
  assert.equal(sourceTextOffset(foldTextDocument(slice, keys), 0), identified.indexOf('# 段落：离开'));
});
