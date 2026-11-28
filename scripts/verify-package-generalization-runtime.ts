import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript, defaultUiBehaviorScript } from '../src/core/behavior-script';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../src/core/model';
import { uiPageComponents } from '../src/core/ui-logic';
import { createUiPrefab, instantiateUiPrefab, uiPrefabInstanceFor } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, setUiPrefabExposedField, setUiPrefabInstanceField, uiPrefabOverrides, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { compileProject } from '../src/runtime/compiler';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';

type BehaviorMode = 'blueprint' | 'direct';
type SettingRow = { rootId: string; titleId: string; sliderId: string; readoutId: string; instanceId: string; title: string; opacity: number };
type SettingKind = 'preferences' | 'voiceSettings';
type SettingPage = { id: `ui:${SettingKind}`; screen: 'preferences' | 'voice_settings'; mode: BehaviorMode; openId: string; closeId: string; delayId: string; startedId: string; completedId: string; rows: SettingRow[] };
type NativeRecord = Record<string, unknown> & { name: string; game: string; savedir: string; code?: number; status?: string; expectedCases?: number; expectedAssertions?: number; evidencePreserved?: boolean };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const runtimeRoot = path.join(root, 'artifacts/package-generalization-2026-11-25/runtime');
const owner = randomUUID();
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const checkOnly = process.argv.includes('--check-only');
const quote = JSON.stringify;
const updatedBackground = '#345168';
const pageBackground = '#101923';
const narrative = '通用化原生验收：故事、设置与外观各自保留自己的状态。';
const modes: BehaviorMode[] = ['blueprint', 'direct'];
const channels = ['musicVolume', 'soundVolume'] as const;
const report: Record<string, unknown> = { status: 'running', owner, mode: checkOnly ? 'static' : 'native', native: [], sampleVerification: 'scripts/verify-generalization-samples-runtime.ts', boundaries: [
  '数值变化直接挂载文本函数；页面首次显示用独立蓝图读取真实玩家设置，不用蓝图转发直接挂载的数值变化。',
  '文本行为是同步受限语言；关闭取消用页面所属的延迟蓝图工作验证，不声称存在异步文本函数。',
  '玩家设置行使用系统菜单；剧情读档不恢复临时菜单，重新打开后读数必须与仍然生效的实际玩家设置一致。',
  '第二套件和武侠样品由独立样品验收脚本负责，本脚本不重复运行或累计其结果。',
] };
const nativeRecords: NativeRecord[] = [];
let output = '', scratch = '';
let scratchIdentity: { dev: number; ino: number } | undefined;

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function ordinaryDirectory(directory: string) {
  const absolute = path.resolve(directory), stat = await fs.lstat(absolute);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), '验收路径必须是普通目录：' + absolute);
  assert.equal((await fs.realpath(absolute)).toLowerCase(), absolute.toLowerCase(), '验收路径不能经过链接：' + absolute);
  return stat;
}

async function createRun() {
  await ordinaryDirectory(root);
  await fs.mkdir(runtimeRoot, { recursive: true }); await ordinaryDirectory(runtimeRoot);
  output = await fs.mkdtemp(path.join(runtimeRoot, 'run-')); await ordinaryDirectory(output);
  assert.equal(path.dirname(output).toLowerCase(), runtimeRoot.toLowerCase());
  assert.match(path.basename(output), /^run-[a-zA-Z0-9]+$/);
  scratch = path.join(output, 'scratch'); await fs.mkdir(scratch);
  const stat = await ordinaryDirectory(scratch); scratchIdentity = { dev: stat.dev, ino: stat.ino };
  await fs.writeFile(path.join(scratch, '.runtime-owner.json'), JSON.stringify({ owner, output, scratch }));
  report.output = output; report.scratch = scratch;
  await isolateRenpySaves(scratch);
}

async function saveReport() {
  if (output) await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}

function wire(graph: BlueprintGraph, from: BlueprintNode, outputId: string, to: BlueprintNode, inputId: string) {
  assert.equal(connectBlueprintPins(graph, from.id, outputId, to.id, inputId), undefined, graph.name + '：连线必须有效。');
}

function callTextFunction(graph: BlueprintGraph, script: BlueprintGraph, readoutId: string) {
  const call = blueprintNodeDefaults('callFunction');
  call.properties = { graphId: script.id, arg_target: readoutId }; call.pins = callablePins(script);
  graph.nodes.push(call); return call;
}

function sourcePrefab(project: Project, mode: BehaviorMode, script: BlueprintGraph): string {
  const prefix = 'qa_source_' + mode;
  const controls: UiComponent[] = [
    { id: prefix + '_root', name: '设置行根', page: 'preferences', kind: 'panel', text: '', x: .05, y: .2, width: .9, height: .16,
      style: { background: '#24313A', opacity: .8 }, propertyControls: { opacity: { mode: 'follow', parameterId: 'qa_source_opacity' } } },
    { id: prefix + '_title', name: '局部标题', parentId: prefix + '_root', page: 'preferences', kind: 'text', text: '公共标题', x: .035, y: .2, width: .23, height: .55, style: { fontSize: 24, textColor: '#FFFFFF' } },
    { id: prefix + '_slider', name: '频道滑条', parentId: prefix + '_root', page: 'preferences', kind: 'preference', text: '', preference: 'musicVolume', x: .28, y: .2, width: .54, height: .55,
      slider: { showLabel: false, showPercentage: false, thumbWidth: 26, thumbHeight: 26, trackHeight: 10 } },
    { id: prefix + '_readout', name: '实例读数', parentId: prefix + '_root', page: 'preferences', kind: 'text', text: '等待真实设置', x: .85, y: .2, width: .13, height: .55, style: { fontSize: 25, textColor: '#F6D68B' } },
  ];
  const initialize = createBlueprintGraph('ui', mode + ' · 页面显示时读取玩家设置');
  initialize.uiPageId = 'ui:preferences'; initialize.uiInstanceId = 'base';
  const preference = blueprintNodeDefaults('getPlayerPreference'); preference.properties = { preference: 'musicVolume' };
  initialize.nodes.push(preference);
  const initialCall = callTextFunction(initialize, script, controls[3].id);
  wire(initialize, initialize.nodes[0], 'exec', initialCall, 'exec_in'); wire(initialize, preference, 'value', initialCall, 'arg_value');
  controls[0].events = { onShow: initialize.id }; project.blueprints.push(initialize);
  if (mode === 'direct') {
    controls[2].scriptBehaviors = [{ id: 'qa_direct_value_changed', graphId: script.id, event: 'valueChanged', inputs: {
      value: { source: 'value' }, target: { source: 'component', componentId: controls[3].id },
    } }];
  } else {
    const changed = createBlueprintGraph('ui', '蓝图数值变化调用同一文本函数');
    changed.uiPageId = 'ui:preferences'; changed.uiInstanceId = 'base'; changed.nodes = [];
    const event = blueprintNodeDefaults('eventValueChanged'); event.properties = { componentId: controls[2].id, uiInstanceId: 'base' }; changed.nodes.push(event);
    const changedCall = callTextFunction(changed, script, controls[3].id);
    wire(changed, event, 'exec', changedCall, 'exec_in'); wire(changed, event, 'value', changedCall, 'arg_value'); project.blueprints.push(changed);
  }
  project.ui.components.push(...controls); synchronizeBlueprintSignatures(project);
  const created = createUiPrefab(project, 'ui:preferences', [controls[0].id], mode === 'direct' ? '验收 · 直接文本设置行' : '验收 · 蓝图调用设置行');
  const stored = project.ui.prefabs!.find(prefab => prefab.id === created.id)!;
  setUiPrefabExposedField(project, stored.id, stored.components.find(component => component.name === '局部标题')!.id, 'text', '实例标题');
  setUiPrefabExposedField(project, stored.id, stored.components.find(component => component.name === '频道滑条')!.id, 'preference', '玩家设置频道');
  assert.ok(stored.graphs.some(graph => graph.script?.source === defaultUiBehaviorScript), '文本函数必须进入预制体闭包。');
  assert.equal(stored.graphs.some(graph => graph.nodes.some(node => node.type === 'eventValueChanged')), mode === 'blueprint', '直接挂载不能用隐藏的数值变化蓝图转发。');
  project.ui.components = project.ui.components.filter(component => !controls.some(source => source.id === component.id));
  const sourceGraphs = new Set([initialize.id, ...project.blueprints.filter(graph => graph.uiPageId === 'ui:preferences' && graph.nodes.some(node => node.type === 'eventValueChanged' && node.properties.componentId === controls[2].id)).map(graph => graph.id)]);
  project.blueprints = project.blueprints.filter(graph => !sourceGraphs.has(graph.id));
  return stored.id;
}

function settingsProject(name: string, identity: string) {
  const project = createProject(name); project.id = identity; project.width = 1280; project.height = 720;
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', musicVolume: .67, soundVolume: .68 };
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage'); passage.lines[0].text = narrative;
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom', showQuickMenu: false },
    preferences: { layout: 'custom', background: pageBackground }, voiceSettings: { layout: 'custom', background: pageBackground } };
  project.ui.components.push(
    { id: 'qa_start', page: 'main', kind: 'button', text: '进入隔离验收', action: 'start', x: .35, y: .4, width: .3, height: .15, style: { fontSize: 30, background: '#24313A', textColor: '#FFFFFF' } },
    { id: 'qa_story', page: 'say', kind: 'text', text: '', binding: 'dialogue', x: .08, y: .75, width: .84, height: .17, style: { fontSize: 25, textColor: '#FFFFFF' } },
  );
  return project;
}

function addSettingPages(project: Project, prefabIds: Record<BehaviorMode, string>, role: string): SettingPage[] {
  return modes.map((mode, modeIndex) => {
    const kind: SettingKind = mode === 'direct' ? 'voiceSettings' : 'preferences';
    const page: SettingPage = { id: `ui:${kind}`, screen: mode === 'direct' ? 'voice_settings' : 'preferences', mode, openId: 'qa_open_' + mode, closeId: 'qa_close_' + mode,
      delayId: 'qa_delay_' + mode, startedId: 'qa_started_' + mode, completedId: 'qa_completed_' + mode, rows: [] };
    project.ui.components.push(
      { id: page.closeId, page: kind, kind: 'button', text: mode === 'direct' ? '返回设置' : '关闭设置页', action: 'return', x: .7, y: .8, width: .23, height: .11, style: { fontSize: 24, background: '#273B4F', textColor: '#FFFFFF' } },
      { id: page.delayId, page: kind, kind: 'button', text: '启动页面延迟工作', x: .07, y: .8, width: .4, height: .11, style: { fontSize: 24, background: '#273B4F', textColor: '#FFFFFF' } },
      { id: 'qa_heading_' + mode, page: kind, kind: 'text', text: mode === 'direct' ? '数值变化：控件直接挂载' : '数值变化：蓝图调用', x: .07, y: .06, width: .86, height: .09, style: { fontSize: 30, textColor: '#FFFFFF' } },
      { id: page.openId, page: 'say', kind: 'button', text: mode === 'direct' ? '直接挂载设置' : '蓝图调用设置', action: kind,
        x: .08 + modeIndex * .46, y: .35, width: .38, height: .13, style: { fontSize: 27, background: '#273B4F', textColor: '#FFFFFF' } },
    );
    for (const [channelIndex, channel] of channels.entries()) {
      const prefab = project.ui.prefabs!.find(prefab => prefab.id === prefabIds[mode])!;
      assert.equal(prefab.bindings.length, 1, '设置行必须有一个明确的数值绑定入口。');
      const opacityId = 'qa_' + role + '_' + mode + '_alpha_' + channelIndex, opacity = channelIndex === 0 ? .74 : .92;
      project.variables.push({ id: opacityId, name: role + ' · 独立透明度 ' + mode + channelIndex, type: 'number', initial: opacity, persistent: false });
      const rootId = instantiateUiPrefab(project, prefab.id, page.id, { [prefab.bindings[0].id]: opacityId });
      const instance = uiPrefabInstanceFor(project, rootId, page.id)!;
      const peers = uiPageComponents(project, page.id);
      const sourceTitle = prefab.components.find(component => component.name === '局部标题')!, sourceSlider = prefab.components.find(component => component.name === '频道滑条')!, sourceReadout = prefab.components.find(component => component.name === '实例读数')!;
      const title = (channelIndex === 0 ? '音乐' : '音效') + (role === 'author' ? ' · 作者标题' : ' · 接收标题');
      const row = { rootId, titleId: instance.ids[sourceTitle.id], sliderId: instance.ids[sourceSlider.id], readoutId: instance.ids[sourceReadout.id], instanceId: instance.id, title, opacity };
      peers.find(component => component.id === rootId)!.y = .22 + channelIndex * .25;
      setUiPrefabInstanceField(project, instance.id, prefab.exposed.find(field => field.componentId === sourceTitle.id && field.path === 'text')!.id, title);
      setUiPrefabInstanceField(project, instance.id, prefab.exposed.find(field => field.componentId === sourceSlider.id && field.path === 'preference')!.id, channel);
      for (const graph of project.blueprints.filter(graph => Object.values(instance.ids).includes(graph.id))) for (const node of graph.nodes) if (node.type === 'getPlayerPreference') node.properties.preference = channel;
      page.rows.push(row);
    }
    project.variables.push({ id: page.startedId, name: page.id + ' · 延迟已开始', type: 'number', initial: 0, persistent: false }, { id: page.completedId, name: page.id + ' · 延迟已完成', type: 'number', initial: 0, persistent: false });
    const delayed = createBlueprintGraph('ui', kind + ' · 页面所属延迟'); delayed.uiPageId = page.id; delayed.nodes = [];
    const event = blueprintNodeDefaults('eventClick'); event.properties = { componentId: page.delayId };
    const started = blueprintNodeDefaults('setVariable'); started.properties = { variableId: page.startedId, scope: 'project', value: 1 };
    const delay = blueprintNodeDefaults('delay'); delay.properties = { seconds: 1.5 };
    const completed = blueprintNodeDefaults('setVariable'); completed.properties = { variableId: page.completedId, scope: 'project', value: 1 };
    delayed.nodes.push(event, started, delay, completed); wire(delayed, event, 'exec', started, 'exec_in'); wire(delayed, started, 'exec_out', delay, 'exec_in'); wire(delayed, delay, 'exec_out', completed, 'exec_in'); project.blueprints.push(delayed);
    return page;
  });
}

function updateCommonAppearance(project: Project, prefabIds: Record<BehaviorMode, string>, pages: SettingPage[]) {
  const before = pages.flatMap(page => page.rows.map(row => ({ instanceId: row.instanceId, overrides: uiPrefabOverrides(project, row.instanceId) })));
  for (const id of Object.values(prefabIds)) {
    const prefab = project.ui.prefabs!.find(candidate => candidate.id === id)!;
    const background = prefab.components.find(component => component.id === prefab.rootId)!;
    background.style = { ...background.style, background: updatedBackground };
    prefab.components.find(component => component.name === '局部标题')!.text = '来源更新后的公共标题'; prefab.revision++;
  }
  for (const page of pages) for (const row of page.rows) {
    const plan = planUiPrefabUpdate(project, row.instanceId); assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); assert.ok(plan.changes > 0);
    updateUiPrefabInstance(project, row.instanceId);
    const peers = uiPageComponents(project, page.id);
    assert.equal(peers.find(component => component.id === row.rootId)!.style?.background, updatedBackground);
    assert.equal(peers.find(component => component.id === row.titleId)!.text, row.title, '更新公共外观不能覆盖实例标题。');
    const channel = channels[page.rows.indexOf(row)];
    assert.equal(peers.find(component => component.id === row.sliderId)!.preference, channel);
    const instance = uiPrefabInstanceFor(project, row.rootId, page.id)!;
    const readers = project.blueprints.filter(graph => Object.values(instance.ids).includes(graph.id)).flatMap(graph => graph.nodes.filter(node => node.type === 'getPlayerPreference'));
    assert.deepEqual(readers.map(node => node.properties.preference), [channel]);
  }
  return { before, after: pages.flatMap(page => page.rows.map(row => ({ instanceId: row.instanceId, overrides: uiPrefabOverrides(project, row.instanceId) }))) };
}

async function installRoundtrip(source: Project, selection: ExtensionSelection, metadata: ExtensionMetadata, target: Project, bindings: Record<string, string> = {}) {
  const built = buildExtension(source, selection, metadata, {}); assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest); assert.equal(built.files?.length ?? 0, 0, '本验收包不得读取原作或历史素材。');
  const directory = path.join(scratch, 'packages', metadata.id); await fs.mkdir(directory, { recursive: true });
  const projectText = JSON.stringify(built.project, null, 2) + '\n';
  await fs.writeFile(path.join(directory, 'project.vns.json'), projectText);
  await fs.writeFile(path.join(directory, 'extension.vns.json'), JSON.stringify({ ...built.manifest, project: createHash('sha256').update(projectText).digest('hex') }, null, 2) + '\n');
  const packageSource = await readExtensionFolder(directory);
  const before = structuredClone(target.nodes), plan = planExtension(target, { kind: 'install', packageId: metadata.id, bindings }, packageSource);
  assert.deepEqual(plan.problems, []); assert.ok(plan.canApply && plan.candidate, '真正写盘后安装扩展必须成功。'); assert.deepEqual(plan.candidate.nodes, before, '安装扩展不能替换接收作品的故事。');
  await fs.mkdir(path.join(output, 'packages'), { recursive: true });
  await fs.copyFile(path.join(directory, 'extension.vns.json'), path.join(output, 'packages', metadata.id + '.manifest.json'));
  return { project: plan.candidate, manifest: packageSource.manifest, source: packageSource };
}

const nativeHelpers = `${renderedScreenTextHelper}
init python:
    import math as qa_math
    def qa_volume_text(value):
        return "静音" if value == 0 else str(int(qa_math.floor(max(0, min(1, value)) * 100 + 0.5))) + "%"
    def qa_slider_fraction(component_id, value):
        width = int(round(vn_ui_layout_row(component_id)["bounds"][2]))
        return (13 + value * (width - 26)) / max(1, width - 1)
`;

function nativeSuite(name: string, body: string[]) {
  return ['testsuite global:', '    before testcase:', '        $ _test.timeout = 45.0', '        $ _test.transition_timeout = 0.5', '        $ _test.screenshot_directory = "tests/screenshots"', '        $ preferences.text_cps = 0', '    teardown:', '        exit', '', 'testcase ' + name.replaceAll('-', '_') + ':',
    '    $ qa_trace(' + quote(name + '-process') + ', pid=qa_trace_os.getpid(), savedir=config.savedir, redirected=qa_trace_os.environ.get("RENPY_PATH_TO_SAVES"))',
    ...body.map(line => '    ' + line), '    run MainMenu(confirm=False)', '    pause until screen "main_menu"', ''].join('\n');
}

function drag(row: SettingRow, value: number) {
  const identity = quote('vn_component_' + row.sliderId + '_control');
  return 'drag id ' + identity + ' pos (.85, .5) to id ' + identity + ' pos (' + (value === 0 ? '0.0' : 'qa_slider_fraction(' + quote(row.sliderId) + ', ' + value + ')') + ', .5) steps 20';
}

const clickComponent = (id: string) => 'click id ' + quote('vn_component_' + id);
const settingVisible = (page: SettingPage) => 'vn_ui_native_page_is_open(' + quote(page.id) + ')';
const renderedSetting = (page: SettingPage) => 'vns_test_rendered_texts(' + quote(page.screen) + ')';
const returnToStory = ['pause until ' + quote(narrative), 'assert eval (not renpy.get_screen("preferences") and not renpy.get_screen("voice_settings"))'];

function openSetting(page: SettingPage) {
  return [clickComponent(page.openId), 'pause until screen ' + quote(page.screen), 'pause until eval (' + settingVisible(page) + ')'];
}

function closeSetting(page: SettingPage, preferences: SettingPage) {
  return [clickComponent(page.closeId), 'pause until eval (not ' + settingVisible(page) + ')',
    ...(page.mode === 'direct' ? ['pause until screen "preferences"', clickComponent(preferences.closeId)] : []), ...returnToStory];
}

function settingsBody(role: string, pages: SettingPage[]) {
  const preferences = pages.find(page => page.mode === 'blueprint')!;
  const body = ['pause until screen "main_menu"', 'click id "vn_component_qa_start"', ...returnToStory];
  for (const page of pages) {
    const [music, sound] = page.rows, slot = role + '_' + page.mode + '_settings';
    const text = (row: SettingRow) => 'vn_ui_get(' + quote(row.readoutId) + ', "text")';
    const value = (channel: string) => 'vn_preference_get(' + quote(channel) + ')';
    body.push(...openSetting(page),
      'pause until eval (' + text(music) + ' == qa_volume_text(' + value('musicVolume') + ') and ' + text(sound) + ' == qa_volume_text(' + value('soundVolume') + '))',
      'assert eval (' + text(music) + ' == qa_volume_text(' + value('musicVolume') + '))', 'assert eval (' + text(sound) + ' == qa_volume_text(' + value('soundVolume') + '))',
      '$ qa_other_before = ' + value('soundVolume'), '$ qa_other_text_before = ' + text(sound), drag(music, 0), 'pause until eval (' + text(music) + ' == "静音")',
      'assert eval (' + value('musicVolume') + ' == 0 and ' + text(music) + ' == "静音")', 'assert eval (' + value('soundVolume') + ' == qa_other_before and ' + text(sound) + ' == qa_other_text_before)',
      'screenshot ' + quote(role + '-' + page.mode + '-music-muted.png'), drag(music, .42), 'pause until eval (' + text(music) + ' == "42%")',
      'assert eval (abs(' + value('musicVolume') + ' - .42) < .004 and ' + text(music) + ' == "42%")', 'assert eval (' + value('soundVolume') + ' == qa_other_before and ' + text(sound) + ' == qa_other_text_before)',
      '$ qa_music_before = ' + value('musicVolume'), drag(sound, 0), 'pause until eval (' + text(sound) + ' == "静音")',
      'assert eval (' + value('soundVolume') + ' == 0 and ' + text(sound) + ' == "静音")', 'assert eval (' + value('musicVolume') + ' == qa_music_before and ' + text(music) + ' == "42%")',
      'screenshot ' + quote(role + '-' + page.mode + '-sound-muted.png'), drag(sound, .42), 'pause until eval (' + text(sound) + ' == "42%")',
      'assert eval (abs(' + value('soundVolume') + ' - .42) < .004 and ' + text(sound) + ' == "42%")', 'assert eval (' + value('musicVolume') + ' == qa_music_before and ' + text(music) + ' == "42%")',
      'assert eval (' + renderedSetting(page) + '.count("42%") == 2)');
    for (const row of page.rows) body.push('assert eval (vn_ui_get(' + quote(row.titleId) + ', "text") == ' + quote(row.title) + ')', 'assert eval (abs(vn_ui_get(' + quote(row.rootId) + ', "opacity") - ' + row.opacity + ') < .000001)');
    body.push('screenshot ' + quote(role + '-' + page.mode + '-two-42.png'), '$ qa_trace(' + quote(role + '-' + page.mode + '-drag') + ', music=' + value('musicVolume') + ', sound=' + value('soundVolume') + ', titles=[' + page.rows.map(row => 'vn_ui_get(' + quote(row.titleId) + ', "text")').join(', ') + '], rendered=' + renderedSetting(page) + ', bounds=[' + page.rows.map(row => 'vn_ui_layout_row(' + quote(row.rootId) + ')["bounds"]').join(', ') + '])',
      'run FileSave(' + quote(slot) + ', confirm=False, slot=True)', 'assert eval renpy.can_load(' + quote(slot) + ')', drag(music, 0), 'pause until eval (' + text(music) + ' == "静音")',
      ...closeSetting(page, preferences), 'run FileLoad(' + quote(slot) + ', confirm=False, slot=True)', ...returnToStory,
      'assert eval (' + value('musicVolume') + ' == 0 and abs(' + value('soundVolume') + ' - .42) < .004)',
      ...openSetting(page),
      'pause until eval (' + text(music) + ' == qa_volume_text(' + value('musicVolume') + ') and ' + text(sound) + ' == qa_volume_text(' + value('soundVolume') + '))',
      'assert eval (' + text(music) + ' == qa_volume_text(' + value('musicVolume') + ') and ' + text(sound) + ' == qa_volume_text(' + value('soundVolume') + '))',
      '$ qa_trace(' + quote(role + '-' + page.mode + '-load-observed') + ', music=' + value('musicVolume') + ', sound=' + value('soundVolume') + ', texts=[' + text(music) + ', ' + text(sound) + '])',
      'screenshot ' + quote(role + '-' + page.mode + '-same-process-load.png'), drag(music, .42), 'pause until eval (' + text(music) + ' == "42%")',
      'run FileSave(' + quote(slot) + ', confirm=False, slot=True)', clickComponent(page.delayId), 'pause until eval (vn_var_' + page.completedId + ' == 1)',
      'assert eval (vn_var_' + page.startedId + ' == 1 and vn_var_' + page.completedId + ' == 1)', '$ vn_var_' + page.startedId + ' = 0', '$ vn_var_' + page.completedId + ' = 0',
      clickComponent(page.delayId), 'pause until eval (vn_var_' + page.startedId + ' == 1)', ...closeSetting(page, preferences),
      'pause 1.75', 'assert eval (vn_var_' + page.completedId + ' == 0)', ...openSetting(page),
      'pause until eval (' + text(music) + ' == "42%" and ' + text(sound) + ' == "42%")', 'assert eval (' + text(music) + ' == qa_volume_text(' + value('musicVolume') + ') and ' + text(sound) + ' == qa_volume_text(' + value('soundVolume') + '))',
      '$ qa_trace(' + quote(role + '-' + page.mode + '-lifecycle') + ', cancelled=vn_var_' + page.completedId + ', music=' + value('musicVolume') + ', sound=' + value('soundVolume') + ', texts=[' + text(music) + ', ' + text(sound) + '])',
      'screenshot ' + quote(role + '-' + page.mode + '-reopened.png'), ...closeSetting(page, preferences));
  }
  return body;
}

async function native(name: string, project: Project, body: string[], saveGroup: string, existingGame?: string) {
  const source = path.join(scratch, 'sources', name), game = existingGame ?? path.join(scratch, 'games', name), savedir = path.join(scratch, 'saves', saveGroup);
  const record: NativeRecord = { name, game, savedir, status: 'running' }; nativeRecords.push(record); report.native = nativeRecords;
  await fs.mkdir(source, { recursive: true }); await fs.mkdir(savedir, { recursive: true }); await fs.mkdir(path.join(output, 'fixtures'), { recursive: true });
  const snapshot = JSON.stringify(projectSchema.parse(project), null, 2);
  await fs.writeFile(path.join(source, 'project.vns.json'), snapshot); await fs.writeFile(path.join(output, 'fixtures', name + '.project.json'), snapshot);
  if (!existingGame) {
    const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    await fs.writeFile(path.join(output, name + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, name + '：' + JSON.stringify(built.diagnostics));
  }
  const tests = nativeSuite(name, body);
  await fs.writeFile(path.join(game, 'game', 'qa-generalization.rpy'), flowRuntimeTraceSource(output) + '\n' + nativeHelpers);
  await fs.writeFile(path.join(game, 'game', 'qa-generalization-test.rpy'), tests);
  await fs.writeFile(path.join(output, 'fixtures', name + '.tests.rpy'), tests);
  for (const cached of ['qa-generalization.rpyc', 'qa-generalization-test.rpyc']) await fs.rm(path.join(game, 'game', cached), { force: true });
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 240000, env: { RENPY_PATH_TO_SAVES: path.join(scratch, 'renpy-saves') }, onData: data => process.stdout.write(data) });
  await fs.writeFile(path.join(output, name + '-native.log'), result.log);
  record.status = 'failed'; recordFlowNativeResult(record, tests, result, 1); record.status = 'passed';
  const observation = await trace(name + '-process');
  assert.ok(typeof observation.pid === 'number' && Number.isInteger(observation.pid) && observation.pid > 0, '必须记录真实原生进程。');
  assert.equal(typeof observation.savedir, 'string'); assert.equal(path.resolve(String(observation.savedir)).toLowerCase(), savedir.toLowerCase(), '原生游戏必须使用本轮私有存档。');
  record.process = observation;
  await preserveNativeEvidence(record); await saveReport(); return game;
}

async function trace(name: string) {
  return (JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')) as { values: Record<string, unknown> }).values;
}

async function settingPixels(name: string, screenshot: string, rows: SettingRow[]) {
  const values = await trace(name), bounds = values.bounds as number[][];
  assert.ok(Array.isArray(bounds) && bounds.length === rows.length && bounds.every(rectangle => Array.isArray(rectangle) && rectangle.length === 4 && rectangle.every(Number.isFinite)));
  const recordName = name.startsWith('author-') ? 'author-settings' : 'recipient-settings';
  const file = await findScreenshot(path.join(output, 'screenshots', recordName), screenshot); assert.ok(file, '缺少真实游戏截图：' + screenshot);
  const image = PNG.sync.read(await fs.readFile(file));
  return rows.map((setting, index) => {
    const rectangle = bounds[index];
    const column = Math.round((rectangle[0] + rectangle[2] * .02) * image.width / 1280), row = Math.round((rectangle[1] + rectangle[3] * .5) * image.height / 720);
    assert.ok(column >= 0 && row >= 0 && column < image.width && row < image.height);
    const expected = [52, 81, 104].map((channel, channelIndex) => Math.round(channel * setting.opacity + [16, 25, 35][channelIndex] * (1 - setting.opacity)));
    const actual = [...image.data.subarray((row * image.width + column) * 4, (row * image.width + column) * 4 + 3)];
    assert.ok(actual.every((channel, channelIndex) => Math.abs(channel - expected[channelIndex]) <= 2), '公共外观更新必须真实绘制：' + JSON.stringify({ file, actual, expected, column, row }));
    return { file, componentId: setting.rootId, column, row, actual, expected };
  });
}

async function runSettings() {
  const author = settingsProject('隔离作者 · 设置行', 'qa_settings_author');
  author.variables.push({ id: 'qa_source_opacity', name: '预制体透明度入口', type: 'number', initial: .8, persistent: false });
  const script = createBlueprintGraph('function', '同一受限文本音量函数'); script.nodes = [];
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(defaultUiBehaviorScript)), { script: { language: 'vns-ts', version: 1, source: defaultUiBehaviorScript } }); author.blueprints.push(script);
  const prefabIds = { blueprint: sourcePrefab(author, 'blueprint', script), direct: sourcePrefab(author, 'direct', script) };
  const authorPages = addSettingPages(author, prefabIds, 'author'); report.authorUpdates = updateCommonAppearance(author, prefabIds, authorPages);
  const target = settingsProject('隔离接收作品 · 自己的故事', 'qa_settings_recipient');
  target.variables.push({ id: 'qa_install_opacity', name: '接收作品的扩展数值入口', type: 'number', initial: .8, persistent: false }, { id: 'qa_wrong_opacity', name: '不兼容的文字入口', type: 'string', initial: '不能作数值', persistent: false });
  const metadata = { id: 'verification.native-generalization', name: '原生验收 · 两种设置行', version: '1.0.0', author: '隔离验收', license: '本机原创验收数据，不包含第三方素材' };
  const installed = await installRoundtrip(author, { pages: [], blueprints: [], prefabs: Object.values(prefabIds) }, metadata, target, { qa_source_opacity: 'qa_install_opacity' });
  const bad = planExtension(target, { kind: 'install', packageId: metadata.id, bindings: { qa_source_opacity: 'qa_wrong_opacity' } }, installed.source);
  assert.equal(bad.canApply, false); assert.ok(bad.problems.length, '不兼容的跨作品绑定必须有明确提示。'); report.incompatibleBinding = bad.problems;
  const recipient = installed.project;
  const installedId = (mode: BehaviorMode) => {
    const name = author.ui.prefabs!.find(source => source.id === prefabIds[mode])!.name;
    const prefab = recipient.ui.prefabs!.find(prefab => prefab.name === name); assert.ok(prefab, '接收作品缺少预制体：' + name); return prefab.id;
  };
  const installedIds: Record<BehaviorMode, string> = { blueprint: installedId('blueprint'), direct: installedId('direct') };
  for (const mode of modes) {
    const prefab = recipient.ui.prefabs!.find(candidate => candidate.id === installedIds[mode])!;
    assert.ok(prefab.graphs.some(graph => graph.script?.source === defaultUiBehaviorScript));
    assert.equal(prefab.graphs.some(graph => graph.nodes.some(node => node.type === 'eventValueChanged')), mode === 'blueprint');
  }
  const recipientPages = addSettingPages(recipient, installedIds, 'recipient');
  for (const prefab of recipient.ui.prefabs ?? []) if (Object.values(installedIds).includes(prefab.id)) {
    prefab.components.find(component => component.id === prefab.rootId)!.style!.background = '#24313A'; prefab.revision++;
  }
  for (const page of recipientPages) for (const row of page.rows) updateUiPrefabInstance(recipient, row.instanceId);
  report.recipientUpdates = updateCommonAppearance(recipient, installedIds, recipientPages);
  synchronizeBlueprintSignatures(author); synchronizeBlueprintSignatures(recipient);
  report.settingsPages = { author: authorPages, recipient: recipientPages };
  const preflight = [{ role: 'author', project: author }, { role: 'recipient', project: recipient }]
    .map(({ role, project }) => ({ role, diagnostics: compileProject(project, { development: true }).diagnostics }));
  report.preflight = preflight;
  for (const { role, diagnostics } of preflight) assert.deepEqual(diagnostics.filter(item => item.severity === 'error'), [], role + '：设置页工程不能有编译错误。');
  if (checkOnly) return;
  await native('author-settings', author, settingsBody('author', authorPages), 'author-settings');
  const game = await native('recipient-settings', recipient, settingsBody('recipient', recipientPages), 'recipient-settings');
  const direct = recipientPages.find(page => page.mode === 'direct')!, [music, sound] = direct.rows;
  const preferences = recipientPages.find(page => page.mode === 'blueprint')!;
  await native('recipient-reload', recipient, ['pause until screen "main_menu"', 'assert eval renpy.can_load("recipient_direct_settings")', 'run FileLoad("recipient_direct_settings", confirm=False, slot=True)',
    ...returnToStory,
    'assert eval (abs(vn_preference_get("musicVolume") - .42) < .004 and abs(vn_preference_get("soundVolume") - .42) < .004)',
    ...openSetting(direct), 'pause until eval (vn_ui_get(' + quote(music.readoutId) + ', "text") == "42%" and vn_ui_get(' + quote(sound.readoutId) + ', "text") == "42%")',
    'assert eval (' + renderedSetting(direct) + '.count("42%") == 2)',
    ...direct.rows.map(row => 'assert eval (vn_ui_get(' + quote(row.titleId) + ', "text") == ' + quote(row.title) + ')'),
    '$ qa_trace("recipient-second-process", music=vn_preference_get("musicVolume"), sound=vn_preference_get("soundVolume"), texts=[vn_ui_get(' + quote(music.readoutId) + ', "text"), vn_ui_get(' + quote(sound.readoutId) + ', "text")])',
    'screenshot "recipient-second-process.png"', drag(music, 0), 'pause until eval (vn_ui_get(' + quote(music.readoutId) + ', "text") == "静音")',
    'assert eval (vn_preference_get("musicVolume") == 0 and vn_ui_get(' + quote(sound.readoutId) + ', "text") == "42%")',
    ...closeSetting(direct, preferences)], 'recipient-settings', game);
  const firstProcess = await trace('recipient-settings-process'), secondProcess = await trace('recipient-reload-process');
  assert.notEqual(firstProcess.pid, secondProcess.pid, '重新读档必须发生在不同的真实原生进程。'); assert.equal(firstProcess.savedir, secondProcess.savedir);
  report.recipientRestart = { first: firstProcess, second: secondProcess };
  report.settingsTraces = await Promise.all(['author', 'recipient'].flatMap(role => modes.flatMap(mode => [role + '-' + mode + '-drag', role + '-' + mode + '-load-observed', role + '-' + mode + '-lifecycle'])).map(async name => ({ name, values: await trace(name) })));
  report.settingsPixels = await Promise.all([{ role: 'author', pages: authorPages }, { role: 'recipient', pages: recipientPages }].flatMap(({ role, pages }) => pages.map(page => settingPixels(role + '-' + page.mode + '-drag', role + '-' + page.mode + '-two-42.png', page.rows))));
}

async function preserveNativeEvidence(record: NativeRecord) {
  if (record.evidencePreserved) return;
  await preserveRenpyScreenshots(record.game, path.join(output, 'screenshots', record.name));
  for (const relative of ['log.txt', 'traceback.txt', 'errors.txt', 'report.html', 'test-report.html', 'game/log.txt', 'game/traceback.txt', 'game/errors.txt', 'game/report.html']) {
    const source = path.join(record.game, relative);
    try {
      const info = await fs.lstat(source); if (!info.isFile() || info.isSymbolicLink()) continue;
      const destination = path.join(output, 'native-diagnostics', record.name, relative); await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.copyFile(source, destination);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  record.evidencePreserved = true;
}

async function preserveEvidence() {
  for (const record of nativeRecords) await preserveNativeEvidence(record);
}

async function cleanOwnedScratch() {
  const result: { removed: string[]; errors: { path: string; error: string }[] } = { removed: [], errors: [] };
  try {
    assert.ok(scratchIdentity && inside(root, output) && inside(runtimeRoot, output) && inside(output, scratch));
    assert.equal(path.dirname(output).toLowerCase(), runtimeRoot.toLowerCase()); assert.equal(path.dirname(scratch).toLowerCase(), output.toLowerCase()); assert.equal(path.basename(scratch), 'scratch');
    await ordinaryDirectory(runtimeRoot); await ordinaryDirectory(output); const current = await ordinaryDirectory(scratch);
    assert.deepEqual({ dev: current.dev, ino: current.ino }, scratchIdentity, '本轮临时目录身份已改变，拒绝清理。');
    const ownerFile = path.join(scratch, '.runtime-owner.json'), ownerInfo = await fs.lstat(ownerFile);
    assert.ok(ownerInfo.isFile() && !ownerInfo.isSymbolicLink(), '本轮所有权标记必须是普通文件。');
    assert.equal((await fs.realpath(ownerFile)).toLowerCase(), ownerFile.toLowerCase());
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(scratch, '.runtime-owner.json'), 'utf8')), { owner, output, scratch }, '清理目标不属于本次验收。');
    const inspect = async (directory: string): Promise<void> => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const target = path.join(directory, entry.name), stat = await fs.lstat(target); assert.ok(!stat.isSymbolicLink(), '临时目录内出现链接，拒绝递归清理：' + target);
        if (stat.isDirectory()) { assert.ok(inside(scratch, await fs.realpath(target))); await inspect(target); }
        else assert.ok(stat.isFile(), '临时目录内出现特殊文件，拒绝清理：' + target);
      }
    };
    await inspect(scratch); await fs.rm(scratch, { recursive: true, force: false, maxRetries: 0 }); result.removed.push(scratch);
    await assert.rejects(fs.lstat(scratch), { code: 'ENOENT' });
  } catch (error) { result.errors.push({ path: scratch, error: String(error) }); }
  report.cleanup = result; await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(result, null, 2));
  if (result.errors.length) { report.status = 'failed'; process.exitCode = 1; }
}

try {
  await createRun(); await saveReport(); await runSettings();
  await preserveEvidence();
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = String(error); process.exitCode = 1; console.error(error); }
finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  if (output) {
    let preserved = true;
    try { await preserveEvidence(); } catch (error) { preserved = false; report.evidenceError = String(error); report.status = 'failed'; process.exitCode = 1; }
    if (scratchIdentity && preserved) await cleanOwnedScratch();
    else if (scratchIdentity) {
      report.cleanup = { retained: true, path: scratch, reason: '未能保存全部原生证据，保留本轮临时目录；未删除或重试。' };
      await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(report.cleanup, null, 2));
    }
    await saveReport(); console.log(path.join(output, 'report.json'));
  }
}
