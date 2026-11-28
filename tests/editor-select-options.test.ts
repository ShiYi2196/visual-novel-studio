import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorSelectPlacement, filterEditorSelectOptions, hasSearchableSelectChoices, indexEditorSelectOptions, moveEditorSelectOption, type EditorSelectOption } from '../src/renderer/editor-select-options';

test('only nine usable choices open a search; short lists do no work and long lists stop at the threshold', () => {
  assert.equal(hasSearchableSelectChoices(Array(8), () => { throw Error('short list was inspected'); }), false);
  const options = [false, true, false, ...Array<boolean>(7).fill(true)];
  assert.equal(hasSearchableSelectChoices(options, Boolean), false);
  let visited = 0;
  assert.equal(hasSearchableSelectChoices([...options, true, true, true], allowed => { visited++; return allowed; }), true);
  assert.equal(visited, 11);
});

test('search combines normalized label, group, and native value without changing option order or identity', () => {
  const option = (index: number, label: string, group: string, value: string): EditorSelectOption => ({ index, label, group, value, disabled: false });
  const rows = indexEditorSelectOptions([option(1, '白色', '标题', 'A12'), option(3, '白色', '标题', 'B12'), option(4, '白色', '对白', 'B12'), option(8, '白色', '标题', 'B12'), option(9, '', '', '')]);
  assert.deepEqual(filterEditorSelectOptions(rows, '１２  标题　白').map(row => row.index), [1, 3, 8]);
  assert.deepEqual(filterEditorSelectOptions(rows, 'b12 对白').map(row => row.index), [4]);
  assert.equal(filterEditorSelectOptions(rows, ''), rows);
  assert.equal(rows[4].label, '（空值）');
  assert.deepEqual(rows.slice(0, 4).map(row => row.details), ['标题 · A12', '标题 · B12 · 第 4 项', '对白', '标题 · B12 · 第 9 项']);
});

test('keyboard navigation skips disabled choices at both ends and within page jumps', () => {
  const rows = [true, false, true, false, false, true].map(disabled => ({ disabled }));
  assert.equal(moveEditorSelectOption(rows, -1, 1), 1);
  assert.equal(moveEditorSelectOption(rows, rows.length, -1), 4);
  assert.equal(moveEditorSelectOption(rows, 1, 1), 3);
  assert.equal(moveEditorSelectOption(rows, 1, 8), 4);
  assert.equal(moveEditorSelectOption(rows, 3, -8), 1);
  assert.equal(moveEditorSelectOption(rows, 4, 1), 4);
  assert.equal(moveEditorSelectOption([{ disabled: true }], -1, 1), -1);
  assert.equal(moveEditorSelectOption([], -1, 1), -1);
});

test('purpose descriptions are searchable together with the group without changing stored values', () => {
  const rows = indexEditorSelectOptions([
    { index: 1, label: '打开存档界面', group: '打开界面', value: 'save', disabled: false, description: '保存游戏进度，由玩家选择存档位置。' },
    { index: 2, label: '打开读档界面', group: '打开界面', value: 'load', disabled: false, description: '读取玩家选择的存档。' },
  ]);
  assert.deepEqual(filterEditorSelectOptions(rows, '保存 进度 打开界面').map(row => row.value), ['save']);
  assert.deepEqual(filterEditorSelectOptions(rows, '读取').map(row => row.index), [2]);
  assert.equal(filterEditorSelectOptions(rows, '不存在').length, 0);
});

test('the search stays inside the viewport and switches sides before it covers the field', () => {
  const edge = editorSelectPlacement({ left: 590, width: 160, top: 412, bottom: 445 }, 680, 480, 1_000);
  assert.equal(edge.top, undefined);
  assert.equal(480 - edge.bottom!, 409);
  assert.ok(edge.left + edge.width <= 674 && edge.maxHeight <= 403);
  const narrow = editorSelectPlacement({ left: 0, width: 50, top: 20, bottom: 45 }, 220, 205, 10);
  assert.equal(narrow.width, 208);
  assert.equal(narrow.top, 48);
  assert.ok(narrow.top + narrow.maxHeight <= 199);
  const tiny = editorSelectPlacement({ left: 10, width: 80, top: 22, bottom: 88 }, 160, 110, 10);
  assert.equal(tiny.top, 6);
  assert.equal(tiny.maxHeight, 98);
});

test('descriptions reserve space without allowing the panel outside a narrow viewport', () => {
  const anchor = { left: 310, width: 180, top: 200, bottom: 230 };
  const plain = editorSelectPlacement(anchor, 520, 850, 10);
  const described = editorSelectPlacement(anchor, 520, 850, 10, 66);
  assert.equal(described.maxHeight - plain.maxHeight, 66);
  for (const height of [120, 260, 480]) {
    const placed = editorSelectPlacement({ left: 170, width: 90, top: height - 80, bottom: height - 50 }, 280, height, 40, 66);
    const top = placed.top ?? height - placed.bottom! - placed.maxHeight;
    assert.ok(placed.left >= 6 && placed.left + placed.width <= 274);
    assert.ok(top >= 6 && top + placed.maxHeight <= height - 6);
  }
});
