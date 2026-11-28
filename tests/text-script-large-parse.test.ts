import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, targets, type StoryNode } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { largeProjectFixture, largeProjectIds } from './fixtures/large-project';

test('the hundred-chapter source preserves marked lines and indexed cross-chapter links', () => {
  const original = largeProjectFixture();
  const source = projectToText(original);
  const firstPassageId = largeProjectIds.passage(0, 0, 0);
  const firstLineId = largeProjectIds.line(0, 0, 0, 0);
  const marker = `@对白标记：${firstLineId}`;
  assert.ok(source.includes(marker));
  const parsed = applyTextScript(original, source.replace(marker, `旁白：插入未标记的台词。\n${marker}`));
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.project.entryId, original.entryId);
  const actualNodes = new Map(parsed.project.nodes.map(node => [node.id, node]));
  const lastPassage = actualNodes.get(largeProjectIds.passage(99, 1, 9));
  assert.ok(lastPassage?.kind === 'passage');
  assert.notStrictEqual(lastPassage.lines[0].textPresentation, lastPassage.lines[1].textPresentation);
  assert.equal(actualNodes.size, original.nodes.length);
  for (const node of original.nodes) {
    const actual = actualNodes.get(node.id);
    assert.ok(actual);
    assert.deepEqual(targets(actual), targets(node));
    if (node.kind !== 'passage') continue;
    assert.ok(actual.kind === 'passage');
    if (node.id === firstPassageId) {
      assert.equal(actual.lines[0].text, '插入未标记的台词。');
      assert.notEqual(actual.lines[0].id, firstLineId);
      assert.deepEqual(actual.lines.slice(1), node.lines);
    } else assert.deepEqual(actual.lines, node.lines);
  }
});

test('the empty-loop check shares tails but reports every explicit source with an empty cycle', () => {
  const source = [
    '# 小章节：验证',
    '# 段落：分支甲【node_first】',
    '@跳转：环首【node_loop_first】',
    '# 段落：分支乙【node_second】',
    '@跳转：环首【node_loop_first】',
    '# 段落：环首【node_loop_first】',
    '@跳转：环尾【node_loop_last】',
    '# 段落：环尾【node_loop_last】',
    '@跳转：环首【node_loop_first】',
    '# 段落：有等待【node_wait】',
    '@等待：0.2',
    '旁白：',
    '@跳转：有等待【node_wait】',
  ].join('\n');
  const parsed = applyTextScript(createProject(), source);
  assert.deepEqual(parsed.issues.map(issue => issue.sourceLine), [3, 5, 7, 9]);
  assert.ok(parsed.issues.every(issue => issue.message.includes('空循环')));
  const waiting = parsed.project.nodes.find((node): node is Extract<StoryNode, { kind: 'passage' }> => node.id === 'node_wait' && node.kind === 'passage');
  assert.equal(waiting?.next, 'node_wait');
});
