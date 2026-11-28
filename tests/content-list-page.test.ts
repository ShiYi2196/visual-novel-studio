import assert from 'node:assert/strict';
import test from 'node:test';
import { contentListPage, contentPageSize } from '../src/renderer/ContentListPage';

test('混合包、文件夹和素材共用页容量，分页不改变键盘与范围选择的完整顺序', () => {
  const groups = [51, 131, 57].map((length, category) => Array.from({ length }, (_, index) => `${category}:${index}`));
  const counts = [groups[0].length, groups[1].length, groups[2].length] as const;
  const first = contentListPage(0, ...counts);
  const collected = Array.from({ length: first.pages }, (_, index) => {
    const page = contentListPage(index, ...counts);
    const visible = [...groups[0].slice(...page.packages), ...groups[1].slice(...page.folders), ...groups[2].slice(...page.resources)];
    assert.ok(visible.length <= contentPageSize);
    assert.deepEqual(visible, groups.flat().slice(page.start, page.end));
    return visible;
  });
  assert.deepEqual(collected.flat(), groups.flat());
});

test('列表缩短、空列表与恰满整页时不显示不存在的末页', () => {
  assert.equal(contentListPage(11, 0, 0, contentPageSize + 1).index, 1);
  assert.deepEqual(contentListPage(11, 0, 0, contentPageSize + 1).resources, [contentPageSize, contentPageSize + 1]);
  assert.equal(contentListPage(1, 0, 0, contentPageSize).pages, 1);
  assert.equal(contentListPage(-1, 0, 0, 3).index, 0);
  const empty = contentListPage(99, 0, 0, 0);
  assert.deepEqual([empty.index, empty.pages, empty.start, empty.end], [0, 1, 0, 0]);
});
