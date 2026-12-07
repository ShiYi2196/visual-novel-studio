import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorSelectActiveRow, editorSelectPlacement, editorSelectRows, filterEditorSelectOptions, hasSearchableSelectChoices, indexEditorSelectOptions, moveEditorSelectOption, type EditorSelectOption } from '../src/renderer/editor-select-options';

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

test('可折叠树保留未分组项、同名分类身份、重复值及禁用状态', () => {
  const options = indexEditorSelectOptions([
    { index: 0, label: '未选择', value: '', group: '', disabled: false },
    { index: 2, label: '同名', value: 'same', group: '角色', groupKey: 'role-a', disabled: false },
    { index: 4, label: '同名', value: 'same', group: '角色', groupKey: 'role-a', disabled: true },
    { index: 7, label: '同名', value: 'same', group: '角色', groupKey: 'role-b', disabled: false },
    { index: 8, label: '末项', value: 'end', group: '', disabled: false },
  ]);
  const rows = editorSelectRows(options, key => key !== 'role-a');
  assert.deepEqual(rows.map(row => row.key), ['option:0', 'role-a', 'role-b', 'option:7', 'option:8']);
  assert.deepEqual(rows.filter(row => row.kind === 'group').map(row => [row.count, row.expanded]), [[2, false], [1, true]]);
  assert.equal(rows[3].kind === 'option' && rows[3].row, options[3]);
  const expanded = editorSelectRows(options, () => true);
  assert.equal(expanded[3].disabled, true);
  assert.equal(moveEditorSelectOption(expanded, 2, 1), 4);
});

test('搜索默认选首个可用选项，收起已选分类时定位其标题而非其他功能', () => {
  const options: EditorSelectOption[] = [
    { index: 4, label: '禁用', value: 'off', group: '第一组', groupKey: 'first', disabled: true },
    { index: 7, label: '允许', value: 'on', group: '第一组', groupKey: 'first', disabled: false },
    { index: 8, label: '已选', value: 'selected', group: '第二组', groupKey: 'second', disabled: false },
  ];
  const rows = editorSelectRows(options, () => true);
  assert.equal(editorSelectActiveRow(rows), 2);
  assert.equal(editorSelectActiveRow(rows, options[2]), 4);
  assert.equal(editorSelectActiveRow(rows, 'first'), 0);
  const folded = editorSelectRows(options, key => key !== 'second');
  assert.equal(editorSelectActiveRow(folded, options[2]), 3);
  assert.equal(editorSelectActiveRow(editorSelectRows(options, () => false)), 0);
  assert.equal(editorSelectActiveRow([], options[2]), -1);
});

test('大量分组选项折叠和重新搜索不改原始索引或候选数量', () => {
  const options = indexEditorSelectOptions(Array.from({ length: 1500 }, (_, index) => ({ index, value: 'value-' + index, label: '条目' + index, group: '组' + Math.floor(index / 100), groupKey: 'group-' + Math.floor(index / 100), disabled: false })));
  const collapsed = editorSelectRows(options, () => false);
  assert.equal(collapsed.length, 15);
  assert.equal(collapsed.reduce((sum, row) => sum + (row.kind === 'group' ? row.count : 0), 0), 1500);
  const matches = filterEditorSelectOptions(options, '条目1499');
  const rows = editorSelectRows(matches, () => true);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].kind === 'option' && rows[1].row, options[1499]);
  assert.equal(editorSelectActiveRow(rows), 1);
});
