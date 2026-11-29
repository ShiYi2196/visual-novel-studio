import assert from 'node:assert/strict';
import test from 'node:test';
import { findSettingsTopics } from '../src/renderer/project-settings-navigation';

test('settings search recognizes author wording and can narrow across aliases', () => {
  assert.deepEqual(findSettingsTopics('分辨率').map(topic => topic.section), ['project']);
  assert.deepEqual(findSettingsTopics(' Android ZIP ').map(topic => topic.label), ['导出平台']);
  assert.deepEqual(findSettingsTopics('编辑器内 窗口').map(topic => topic.label), ['试玩方式']);
  assert.deepEqual(findSettingsTopics('深色').map(topic => topic.label), ['编辑器配色']);
  assert.deepEqual(findSettingsTopics('浅色').map(topic => topic.label), ['编辑器配色']);
});

test('settings search does not turn empty or unmatched text into navigation', () => {
  assert.deepEqual(findSettingsTopics('  '), []);
  assert.deepEqual(findSettingsTopics('无对应的稿件'), []);
});
