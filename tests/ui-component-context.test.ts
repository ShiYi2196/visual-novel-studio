import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, usesUiComponentContexts, withAuthorWorkflowFormat } from '../src/core/project-format';
import { uiComponentContextAvailable, uiComponentContextRole } from '../src/core/ui-component-context';
import { dialogueDisplayDefinition, dialogueDisplayMount } from '../src/core/ui-dialogue-display';
import { createScreens } from '../src/runtime/screens';
import { uiComponentContextRuntime } from '../src/runtime/ui-component-context-runtime';
import { evaluateUiValueStack, uiValueSourceDesignContext } from '../src/core/ui-value-source';
import { createUiValueStackRuntime } from '../src/runtime/ui-value-stack-runtime';
import type { UiValueStack } from '../src/core/ui-value-stack-schema';
import { musicRoomEntries, musicCollectionView } from '../src/core/music-preview';
import { insertUiObjectRecipe, uiObjectRecipeProblem } from '../src/core/ui-object-recipes';
import { insertUiTemplate, readUiTemplate, setUiTemplateChannel, templatePage, uiTemplateInsertProblem, uiTemplateSlotProblem } from '../src/core/ui-component-templates';
import { addUiPart, removeUiPart, uiPartOptions } from '../src/core/ui-component-parts';
import { systemPresenterFixture } from './fixtures/system-presenter-hosts';

const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'text', page: 'custom', text: '', x: .1, y: .1, width: .8, height: .2, ...patch });
const screen = (source: string, name: string) => source.split(`screen ${name}(`)[1]?.split(/\n(?:screen |init |style |define |default )/)[0] ?? '';

test('音量对象预设、旧模板和可装卸滑条共用跨页能力，仍保护原生槽位和输入层级', () => {
  for (const pageId of ['ui:main', 'plain']) {
    const project = createProject();
    project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [] });
    assert.equal(uiObjectRecipeProblem(project, pageId, 'volumeRow'), undefined);
    assert.equal(uiTemplateInsertProblem(project, pageId, 'volumeRow'), undefined);
    const owner = insertUiObjectRecipe(project, pageId, 'volumeRow');
    const components = templatePage(project, pageId)!.components;
    assert.ok(components.some(item => item.kind === 'preference' && components.some(parent => parent.id === item.objectId && parent.parentId === owner.id)));
    const legacy = insertUiTemplate(project, pageId, 'volumeRow');
    setUiTemplateChannel(project, pageId, legacy.id, 'voiceVolume');
    assert.equal(readUiTemplate(project, pageId, legacy.id)?.slider?.preference, 'voiceVolume');
    assert.match(uiTemplateSlotProblem(project, pageId, legacy.id, 'voiceVolume') ?? '', /仅设置页/);
    removeUiPart(project, pageId, legacy.id, 'slider');
    assert.equal(uiPartOptions(project, pageId, legacy.id).find(item => item.kind === 'slider')?.problem, undefined);
    const slider = addUiPart(project, pageId, legacy.id, 'slider');
    assert.equal(slider.kind, 'preference');
    assert.match(uiPartOptions(project, pageId, slider.id).find(item => item.kind === 'button')?.problem ?? '', /输入控件/);
    assert.equal(project.schemaVersion, 43);
    assert.equal(projectSchema.parse(project).schemaVersion, 43);
  }
  const legacy = createProject();
  insertUiTemplate(legacy, 'ui:main', 'volumeRow');
  assert.equal(legacy.schemaVersion, 43);
});

test('普通页面音乐列表的曲目进入共享播放目录，不需要先在剧情或音乐室使用', () => {
  const project = createProject(); project.schemaVersion = 43;
  project.assets = [{ id: 'local_music', name: '独立曲目', kind: 'audio', path: 'assets/local.wav' }];
  const music = component('music', { kind: 'musicTrackList', list: { assetIds: ['local_music'] } });
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [music] });
  assert.deepEqual(musicRoomEntries(project).map(asset => asset.id), ['local_music']);
  assert.deepEqual(musicCollectionView(project, music).entries.map(asset => asset.id), ['local_music']);
  assert.match(createScreens(project), /vn_music_entries = \[\s*\("独立曲目", "assets\/local.wav"\)/);
});

test('运行需求由组件声明而非所属页面决定，缺少请求不生成数据', () => {
  for (const page of ['main', 'say', 'preferences', 'custom'] as const) {
    for (const [kind, role] of [['choiceList', 'choice'], ['saveSlots', 'save'], ['chapterTitle', 'chapterTitle'], ['keyboard', 'keyboard']] as const) {
      const value = component('view', { page, kind });
      assert.equal(uiComponentContextRole(value), role);
      assert.equal(uiComponentContextAvailable(value, {}), false);
      assert.equal(uiComponentContextAvailable(value, { role }), true);
      assert.equal(uiComponentContextAvailable(value, { role: 'say' }), false);
    }
    for (const kind of ['historyList', 'galleryGrid', 'musicTrackList', 'preference', 'text'] as const) assert.equal(uiComponentContextAvailable(component('global', { page, kind }), {}), true);
    assert.equal(uiComponentContextAvailable(component('words', { page, binding: 'dialogue' }), {}), false);
    assert.equal(uiComponentContextAvailable(component('words', { page, binding: 'speaker' }), { role: 'say' }), true);
  }
  assert.equal(uiComponentContextAvailable(component('slot', { kind: 'saveSlots', saveMode: 'load' }), { role: 'save', saveMode: 'save' }), false);
  assert.equal(uiComponentContextAvailable(component('slot', { kind: 'saveSlots', saveMode: 'load' }), { role: 'save', saveMode: 'load' }), true);
  assert.equal(uiComponentContextAvailable(component('keyboard', { kind: 'keyboard' }), { minigame: true }), true);
});

test('旧作品和原系统呈现不升级；跨页面控件实际使用才需43', () => {
  const old = createProject();
  assert.equal(pageAndBindingFormat(old), 1);
  assert.equal(usesUiComponentContexts(createAuthoringProject()), false);
  assert.equal(usesUiComponentContexts(systemPresenterFixture()), false);
  old.ui.components = [component('history', { page: 'main', kind: 'historyList' })];
  assert.equal(usesUiComponentContexts(old), true);
  assert.equal(pageAndBindingFormat(old), 43);
  assert.equal(projectSchema.safeParse(old).success, false);
  assert.equal(projectSchema.parse(withAuthorWorkflowFormat(old)).schemaVersion, 43);
});

test('组件定义的实际挂载路线及显式剧情页面也检测跨页格式', () => {
  const project = createProject();
  const graph = dialogueDisplayDefinition(project);
  project.blueprints.push(graph);
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [component('owner', { kind: 'panel', objectRoot: true, scriptBehaviors: [dialogueDisplayMount(graph.id, 'display', 'body')] }), component('body')] });
  assert.equal(usesUiComponentContexts(project), true);
  project.ui.customPages[0].components[0].scriptBehaviors = [];
  assert.equal(usesUiComponentContexts(project), false);
  project.ui.clickPlans = [{ id: 'story', name: '播放', version: 1, steps: [{ id: 'play', kind: 'playStory', nodeId: project.nodes[1].id, dialoguePageId: 'plain', mode: 'call' }] }];
  assert.equal(usesUiComponentContexts(project), true);
});

test('确认文字在普通页为空，真实请求按实例读取，TS与Python一致', () => {
  const project = createProject();
  const stack: UiValueStack = { version: 1, type: 'string', base: { kind: 'content', binding: 'confirmation' } };
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: false, components: [component('message', { propertyControls: { text: { mode: 'follow', stack } } })] });
  assert.equal(pageAndBindingFormat(project), 43);
  project.schemaVersion = 43;
  const page = { id: 'plain', instance: 1, inputs: { message: '普通输入不是确认请求' }, variables: {} };
  assert.equal(evaluateUiValueStack(project, stack, { page }), '');
  assert.equal(evaluateUiValueStack(project, stack), '');
  assert.equal(evaluateUiValueStack(project, stack, uiValueSourceDesignContext(project, { pageId: 'plain' })), '');
  const expected = [evaluateUiValueStack(project, stack, { page: { ...page, confirmation: true, inputs: { message: '请求甲' } } }),
    evaluateUiValueStack(project, stack, { page: { ...page, instance: 2, dialog: true, inputs: { message: '' } }, content: { confirmation: '不应回退' } }),
    evaluateUiValueStack(project, stack, { page: { ...page, instance: 3, dialog: true, inputs: {} }, content: { confirmation: '请求乙' } })];
  const source = `import json
if True:
${createUiValueStackRuntime(project)}
stack = json.loads(${JSON.stringify(JSON.stringify(stack))})
vn_ui_interface_recovery = {}
vn_ui_interface_key = lambda task: ('page', task['page'], task['pageToken'])
vn_bp_task_alive = lambda task: task['pageToken'] != 99
vn_ui_interface_records = {}
results = []
for token, request, message in [(1, True, '请求甲'), (2, True, ''), (3, True, '请求乙'), (4, False, '不能借用'), (99, True, '已关闭')]:
    owner = ('page', 'plain', token)
    vn_ui_interface_records[owner] = dict(version=1, confirmation=request, task=dict(page='plain', pageToken=token, native=dict(message=message)), inputs={} if token == 3 else dict(message=message))
    results.append(vn_ui_value_stack(stack, dict(owner=owner)))
print(json.dumps(results))
`;
  const result = spawnSync(path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe'), ['-I', '-B', '-'], { input: source, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [...expected, '', '']);
});

test('所有页面生成安全缺省字段和请求守卫，不引用其他宿主的裸变量', () => {
  const project = createProject();
  project.schemaVersion = 43;
  const widgets = [component('words', { binding: 'dialogue' }), component('speaker', { binding: 'speaker' }), component('choices', { kind: 'choiceList' }), component('slots', { kind: 'saveSlots' }), component('chapter', { kind: 'chapterTitle' }), component('keys', { kind: 'keyboard' }), component('confirm', { binding: 'confirmation' }), component('yes', { kind: 'button', action: 'confirmYes' }), component('advance', { kind: 'button', action: 'advanceDialogue' })];
  project.ui.components = widgets.map(value => ({ ...value, page: 'main', id: 'main_' + value.id }));
  project.ui.customPages = [{ id: 'plain', name: '普通页面', modal: false, components: widgets }];
  const source = createScreens(project);
  for (const name of ['vn_components_main', 'vn_components_custom_plain']) {
    for (const [id, role] of [['words', 'say'], ['choices', 'choice'], ['slots', 'save'], ['chapter', 'chapterTitle'], ['keys', 'keyboard']] as const) {
      const body = screen(source, `${name}_component_${name.endsWith('main') ? 'main_' : ''}${id}`);
      assert.match(body, /vn_ui_component_context\(/);
      assert.ok(body.includes(`_vn_context["role"] == "${role}"`));
    }
  }
  assert.match(screen(source, 'vn_components_main_component_main_yes'), /VnUiContextAction\("ui:main", "confirmYes", _vn_context\)/);
  assert.match(screen(source, 'vn_custom_page_body_plain'), /_vn_host=None, _vn_request=None/);
  assert.match(source, /vn_system_dialogue_presenters = frozenset\(\["plain"\]\)/);
  assert.match(createScreens(createProject()), /def vn_ui_component_context\(/);
});

test('原生上下文拒绝其他实例、过期会话和伪造角色，动作不会误确认', () => {
  const native = uiComponentContextRuntime.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const source = `
from types import SimpleNamespace
class Action: pass
class DictEquality: pass
class Accepted(Action):
    def get_sensitive(self): return True
screen = SimpleNamespace(screen_name=('say',))
other_screen = SimpleNamespace(screen_name=('confirm',))
owner = {'token': 7, 'page': 'plain', 'confirmation': False}
other = {'token': 8, 'page': 'plain', 'confirmation': True}
vn_ui_native_page_sessions = {7: owner, 8: other}
vn_system_host_roles = {'say':'say','confirm':'messageBox'}
renpy = SimpleNamespace(current_screen=lambda: screen, is_sensitive=lambda action: action.get_sensitive(), run=lambda action: 'executed')
def vn_ui_native_page_scope(page, create=False): return owner
def vn_ui_native_page_alive(value): return not value.get('closed')
def vn_ui_native_page_screen(value): return screen if value is owner else other_screen
def vn_system_screen_page(value): return 'plain'
def vn_minigame_owns_page(page): return False
def vn_ui_confirmation_current(page): return other
def VnAdvanceDialogue(): return Accepted()
def VnUiConfirmationAnswer(token, accepted): return Accepted()
${native}
valid = vn_ui_component_context('plain', 'say', owner, {'who':'角色','what':'本句'})
assert valid['what'] == '本句'
assert VnUiContextAction('plain','advanceDialogue',valid).get_sensitive()
assert not VnUiContextAction('plain','confirmYes',valid).get_sensitive()
assert vn_ui_component_context('plain','choice',owner,{'items':['不能借用']})['items'] == ()
assert vn_ui_component_context('plain','say',other,{'what':'别的实例'})['what'] == ''
assert vn_ui_component_context('other','say',owner,{'what':'别的页面'})['what'] == ''
ordinary = {'token':7, 'owner':None}
assert vn_ui_component_context('plain','say',ordinary,{'what':'普通页面'})['what'] == ''
assert not VnUiContextAction('plain','confirmYes',{'owner':ordinary,'role':'messageBox'}).get_sensitive()
saved = VnUiContextAction('plain','advanceDialogue',valid)
owner['closed'] = True
assert not saved.get_sensitive()
assert saved() is None
assert vn_ui_component_context('plain','say',owner,{'what':'已关闭'})['what'] == ''
print('context ownership passed')
`;
  const result = spawnSync(path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe'), ['-c', source], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /context ownership passed/);
});
