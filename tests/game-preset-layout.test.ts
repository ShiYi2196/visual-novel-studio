import assert from 'node:assert/strict';
import test from 'node:test';
import { gamePresetLayoutSchema, resolveGamePresetLayout, type GamePresetLayout } from '../src/core/game-preset-layout';
import { gamePresetCall, makeGamePreset, saveGamePreset } from '../src/core/game-presets';
import { createProject, newNode, type UiPageParameter } from '../src/core/model';
import { planExtension } from '../src/core/extensions';
import { expectCandidate, packageSource } from './helpers/extension-packages';

const layout: GamePresetLayout = { title: '随访记录', sections: [{ title: '证词', fields: [{ inputId: 'note', label: '现场笔录', multiline: true }] }, { title: '来访者', fields: [{ inputId: 'who' }] }] };
const ports: UiPageParameter[] = ['who', 'note', 'extra'].map(id => ({ id, name: id, direction: 'input', dataType: 'string', required: false }));

test('填写页顺序、控件与补充输入按稳定编号投影；删除及改型不改写数据', () => {
  assert.deepEqual(resolveGamePresetLayout(ports, layout).map(section => [section.title, section.fields.map(item => item.port?.id)]), [['证词', ['note']], ['来访者', ['who']], ['其他输入', ['extra']]]);
  const before = structuredClone(layout), missing = resolveGamePresetLayout(ports.filter(port => port.id !== 'note'), layout)[0].fields[0];
  assert.equal(missing.port, undefined); assert.equal(missing.field.inputId, 'note');
  assert.equal(resolveGamePresetLayout(ports.map(port => ({ ...port, dataType: 'number' })), layout)[0].fields[0].multiline, false);
  assert.equal(resolveGamePresetLayout(ports, layout)[0].fields[0].multiline, true);
  assert.deepEqual(layout, before); assert.deepEqual(resolveGamePresetLayout(ports)[0].fields.map(item => item.port?.id), ['who', 'note', 'extra']);
});

test('填写页拒绝重复端口、超额和未知脚本字段', () => {
  const field = { inputId: 'note' }, section = { title: '记录', fields: [field] };
  for (const candidate of [{ ...layout, sections: [section, section] }, { ...layout, sections: Array.from({ length: 25 }, () => ({ title: '记录', fields: [] })) }, { ...layout, title: '' }, { ...layout, script: 'run' }, { ...layout, sections: [{ ...section, fields: [{ ...field, widget: 'iframe' }] }] }]) assert.equal(gamePresetLayoutSchema.safeParse(candidate).success, false);
});

test('同编号游戏页跨作品重映射，布局随包更新和副本保留；调用只取原端口值', () => {
  const author = createProject('填写页作者'), packageId = 'test.form', presetId = 'research_form';
  author.ui.customPages = [{ id: 'form_page', name: '访谈', modal: true, components: [{ id: 'form_title', kind: 'text', page: 'custom', text: '访谈', x: .2, y: .3, width: .4, height: .1 }] }];
  author.ui.pageInterfaces = { form_page: { version: 1, inputs: ports, outputs: [] } };
  const preset = { id: presetId, name: '调查', pageId: 'form_page', inputs: { note: '初始\n笔录' }, editorLayout: structuredClone(layout) };
  saveGamePreset(author, preset);
  const recipient = createProject(); recipient.ui.customPages = [{ id: 'form_page', name: '本地已有页面', modal: false, components: [] }];
  const offer = [{ kind: 'gamePreset' as const, id: presetId, name: '调查' }];
  const install = (target: typeof recipient, version: string) => expectCandidate(planExtension(target, { kind: 'install', packageId }, packageSource(packageId, version, author, offer)));
  const installed = install(recipient, '1.0.0'), original = installed.gamePresets![0]; assert.notEqual(original.pageId, preset.pageId); assert.deepEqual(original.editorLayout, layout);
  const duplicate = { ...structuredClone(original), ...makeGamePreset(original.pageId, '第二现场') }; saveGamePreset(installed, duplicate);
  saveGamePreset(author, { ...preset, editorLayout: { ...layout, title: '新版填写页' } });
  const updated = install(installed, '1.1.0'); assert.equal(updated.gamePresets!.find(item => item.id === original.id)?.editorLayout?.title, '新版填写页'); assert.deepEqual(updated.gamePresets!.find(item => item.id === duplicate.id)?.editorLayout, layout);
  const node = newNode('minigame', updated.scenes[0].id); assert.ok(node.kind === 'minigame'); node.template = 'preset'; node.presetId = duplicate.id; node.presetInputs = { note: '本次\n记录' };
  assert.deepEqual(gamePresetCall(updated, node).inputs, { who: '', note: '本次\n记录', extra: '' });
});
