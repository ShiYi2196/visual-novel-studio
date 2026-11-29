import test from 'node:test';
import assert from 'node:assert/strict';
import { projectComparison } from '../src/desktop/project-comparison';

test('save conflict comparison distinguishes another work and same-sized changed content', () => {
  const current = { id: 'work-a', name: '本地稿', chapters: [{}], assets: [{}], nodes: [{ lines: [{ text: '甲' }] }], ui: { components: [{}] } };
  const disk = { ...structuredClone(current), id: 'work-b', name: '磁盘稿' };
  disk.nodes[0].lines[0].text = '乙';
  const result = projectComparison(current, disk);
  assert.match(result, /磁盘上的作品标识与当前工程不同/);
  assert.match(result, /作品信息与版本、剧本内容与流程/);
  assert.match(result, /1 章 · 1 行对白 · 1 项素材 · 1 个界面/);
  assert.equal(current.nodes[0].lines[0].text, '甲');
});

test('save comparison reports UI and unknown changes without opening external paths', () => {
  const current = { id: 'same', name: '作品', assets: [{ path: 'local.png', externalPath: '\\\\unread-server\\share\\image.png' }], ui: { components: [] }, future: 1 };
  const disk = { ...structuredClone(current), ui: { components: [{ text: '新值' }] }, future: 2 };
  assert.match(projectComparison(current, disk), /内容不同：界面、组件与预制体、其他工程字段/);
  assert.doesNotMatch(projectComparison(current, disk), /unread-server/);
  assert.match(projectComparison(current, structuredClone(current)), /结构化内容相同/);
});

test('an unreadable conflict file does not imply an empty or safe replacement', () => {
  assert.match(projectComparison({ id: 'work', name: '稿件' }, null), /磁盘文件无法作为工程比较.*覆盖会替换该文件/);
  assert.match(projectComparison({ id: 'work', name: '稿件' }, []), /另存可同时保留两边/);
});
