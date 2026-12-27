import assert from 'node:assert/strict';
import test from 'node:test';
import { findSettingsTopics } from '../src/renderer/project-settings-navigation';

test('设置搜索支持作者常用说法和组合关键词', () => {
  assert.deepEqual(findSettingsTopics('分辨率').map(topic => topic.section), ['project']);
  assert.deepEqual(findSettingsTopics('编辑器内 窗口').map(topic => topic.label), ['试玩方式']);
  assert.deepEqual(findSettingsTopics('深色').map(topic => topic.label), ['编辑器配色']);
  assert.deepEqual(findSettingsTopics('浅色').map(topic => topic.label), ['编辑器配色']);
});

test('导出搜索仅指向 Windows 与 Godot 发布设置', () => {
  assert.deepEqual(findSettingsTopics(' Windows pck ').map(topic => topic.label), ['导出平台']);
  assert.deepEqual(findSettingsTopics('Godot EXE').map(topic => topic.label), ['导出平台']);
  assert.deepEqual(findSettingsTopics('输出目录 文件名').map(topic => topic.label), ['导出文件位置']);
  assert.deepEqual(findSettingsTopics('Godot 发行模板').map(topic => topic.label), ['Godot 发布检查']);
  for (const term of ['Android', 'Web', 'ZIP', 'RenPy', '游戏图标', '一键配置']) assert.deepEqual(findSettingsTopics(term), [], term);
});

test('空白或无匹配的关键词不触发导航', () => {
  assert.deepEqual(findSettingsTopics('  '), []);
  assert.deepEqual(findSettingsTopics('无对应的稿件'), []);
});
