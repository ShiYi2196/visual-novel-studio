import assert from 'node:assert/strict';
import test from 'node:test';
import { changeChoiceGroups, choiceGroupExpanded, type ChoiceGroupState } from '../src/renderer/choice-group-state';

test('浏览折叠与搜索折叠独立，清空和切换搜索不会隐藏新匹配', () => {
  let state: ChoiceGroupState = { browsing: {} };
  assert.equal(choiceGroupExpanded(state, '剧情', ''), true);
  state = changeChoiceGroups(state, ['剧情', '界面'], false, '');
  assert.equal(choiceGroupExpanded(state, '剧情', ''), false);
  assert.equal(choiceGroupExpanded(state, '剧情', ' 剧情 '), true);
  const browsing = state.browsing;
  state = changeChoiceGroups(state, ['剧情'], false, ' 剧情 ');
  assert.equal(state.browsing, browsing);
  assert.equal(choiceGroupExpanded(state, '剧情', '剧情'), false);
  assert.equal(choiceGroupExpanded(state, '剧情', '进入'), true);
  assert.equal(choiceGroupExpanded(state, '界面', ''), false);
  state = changeChoiceGroups(state, ['剧情', '界面'], true, '');
  assert.equal(choiceGroupExpanded(state, '剧情', ''), true);
  assert.equal(choiceGroupExpanded(state, '剧情', '剧情'), false);
});

test('作者自定义分类名不读取对象原型，批量折叠不修改输入状态', () => {
  const original: ChoiceGroupState = { browsing: {} };
  const names = ['__proto__', 'constructor', 'toString', '商店 / 赠品'];
  for (const name of names) assert.equal(choiceGroupExpanded(original, name, ''), true);
  const folded = changeChoiceGroups(original, names, false, '');
  for (const name of names) {
    assert.equal(choiceGroupExpanded(folded, name, ''), false);
    assert.equal(choiceGroupExpanded(original, name, ''), true);
  }
  assert.equal(Object.getPrototypeOf(folded.browsing), Object.prototype);
  assert.deepEqual(original, { browsing: {} });
});
