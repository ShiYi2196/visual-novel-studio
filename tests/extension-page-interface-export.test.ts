import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, shareablePages, type ExtensionMetadata } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { createProject, projectSchema, uiPageParameterSchema, type Project, type UiPageInterface, type UiPageParameter } from '../src/core/model';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { addUiObjectComponent } from '../src/core/ui-objects';
import { control, graphOf, pageGraphOf, pageProject, sha256 } from './helpers/extension-packages';

const selection = { pages: ['preferences' as const], blueprints: [] };
const metadata: ExtensionMetadata = { id: 'sample.page-ports', name: '设置页', version: '1.0.0', author: '作者', license: '允许使用' };
const address = 'ui:preferences';
const parameter = (id: string, direction: UiPageParameter['direction'], dataType: UiPageParameter['dataType'], defaultValue?: UiPageParameter['defaultValue']): UiPageParameter =>
  ({ id, name: id, direction, dataType, required: false, ...(defaultValue === undefined ? {} : { defaultValue }) });
const definition = (): UiPageInterface => ({ version: 1, inputs: [parameter('heading', 'input', 'string')], outputs: [parameter('answer', 'output', 'string')] });
const portProject = (ports = definition()) => pageProject([control('caption', 'preferences', 'text')], project => { project.ui.pageInterfaces = { [address]: ports }; });
const reason = (project: Project) => draftExtension(project, selection, metadata).problems.join('\n');

test('本页对象获取及成员线可随页面分享；安装时改写设计标识，不写入运行实例或引脚默认值', () => {
  const project = pageProject([control('package_root', 'preferences', 'panel', { objectRoot: true })]);
  const caption = addUiObjectComponent(project, address, 'package_root', 'text');
  pageGraphOf(project, 'owned_lookup', '对象取值', [
    { id: 'root_lookup', type: 'getUiObject', properties: { pageId: address, objectId: 'package_root' } },
    { id: 'member_lookup', type: 'getUiObjectComponent', properties: { pageId: address, memberId: caption.id, memberKind: 'text' } },
    { id: 'member_read', type: 'getUiProperty', properties: { property: 'text' } },
  ], [['root_lookup', 'object', 'member_lookup', 'object'], ['member_lookup', 'component', 'member_read', 'componentId']], address).uiInstanceId = 'base';
  const built = buildExtension(project, selection, metadata, {}); assert.deepEqual(built.problems, []);
  const source = { manifest: { ...built.manifest!, project: sha256(JSON.stringify(built.project)) }, project: projectSchema.parse(built.project) };
  const contents = packageContents(source); assert.deepEqual(contents.problems, []);
  const idFor = (key: string) => 'copy_' + key.replaceAll('/', '_');
  const [placed] = placePackage(source, contents, { idFor, variables: new Map() }); assert.equal(placed.kind, 'page');
  const graph = placed.baseline.logic!.graphs[0], [owner, member, read] = graph.nodes;
  assert.deepEqual(owner.properties, { pageId: address, objectId: idFor('page_preferences/control/package_root') });
  assert.deepEqual(member.properties, { pageId: address, memberId: idFor('page_preferences/control/' + caption.id), memberKind: 'text' });
  assert.equal(member.pins.find(pin => pin.id === 'object')?.defaultValue, undefined);
  assert.deepEqual(graph.links.map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]), [[owner.id, 'object', member.id, 'object'], [member.id, 'component', read.id, 'componentId']]);
});

test('瞬时对象类型不能成为扩展公开参数、页面接口或伪造的页面参数节点', () => {
  const project = portProject(), callable = graphOf(project, 'lookup_function', '公开函数', [{ id: 'lookup_entry', type: 'event' }]);
  for (const direction of ['input', 'output'] as const) {
    const ports = direction === 'input' ? callable.exposedInputs : callable.exposedOutputs;
    ports.push({ id: 'instance_ref', name: '当前实例', direction, dataType: 'uiObject', required: false });
    assert.match(draftExtension(project, { pages: [], blueprints: [callable.id] }, metadata).problems.join(), /当前实例.*不能用作公开接口/);
    assert.ok(validateBlueprints(project).some(issue => issue.message.includes('当前实例') && issue.message.includes('不能用作公开接口')));
    assert.equal(uiPageParameterSchema.safeParse(ports[0]).success, false); ports.pop();
  }
  const page = pageGraphOf(project, 'forged_page_reader', '页面参数读取', [{ id: 'forged_reader', type: 'getPageInput', properties: { pageId: address, parameterId: 'heading' } }], [], address);
  const value = page.nodes[0].pins.find(pin => pin.id === 'value')!; value.dataType = 'uiObject';
  assert.match(reason(project), /不能作为普通值/);
  value.dataType = 'string'; Object.assign(project.ui.pageInterfaces![address].inputs[0], { dataType: 'uiObject' });
  assert.match(reason(project), /输入“heading”.*不是页面接口支持的类型/);
});

test('整页重读及跨作品放置：公开编号、实参与连线稳定，引用型默认值跟随素材和控件', () => {
  const ports: UiPageInterface = { version: 1, inputs: [
    { ...parameter('heading', 'input', 'string', 'portrait'), required: true, name: 'portrait', description: '显示用文字' }, parameter('image', 'input', 'asset', 'portrait'),
    parameter('widget', 'input', 'component', 'caption'), parameter('menu', 'input', 'ui', 'ui:save'), parameter('legacy', 'input', 'ui', 'load'),
    parameter('role', 'input', 'character', ''), parameter('room', 'input', 'scene'), parameter('scale', 'input', 'number', 0), parameter('visible', 'input', 'boolean', false),
  ], outputs: [parameter('answer', 'output', 'string'), parameter('thumbnail', 'output', 'asset', 'portrait'), parameter('chosen', 'output', 'component', 'caption')] };
  const project = portProject(ports);
  project.assets.push({ id: 'portrait', name: '立绘', kind: 'image', path: 'assets/portrait.png' }, { id: 'private_photo', name: '私人图片', kind: 'image', path: 'assets/private.png' });
  project.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  project.ui.activeInstanceId = 'night';
  pageGraphOf(project, 'settings_events', '设置事件', [
    { id: 'entered', type: 'eventPage', properties: { pageId: address, phase: 'created' } },
    { id: 'heading_reader', type: 'getPageInput', properties: { pageId: address, parameterId: 'heading' } },
    { id: 'answer_writer', type: 'setPageOutput', properties: { pageId: address, parameterId: 'answer' } },
    { id: 'chosen_reader', type: 'getPageOutput', properties: { pageId: address, parameterId: 'chosen' } },
    { id: 'open_settings', type: 'showUiPage', properties: { pageId: address, arg_heading: 'private_photo', arg_widget: 'caption', arg_image: 'portrait' } },
    { id: 'close_settings', type: 'closeUiPage', properties: { pageId: address } },
  ], [['entered', 'exec', 'answer_writer', 'exec_in'], ['heading_reader', 'value', 'answer_writer', 'value'], ['chosen_reader', 'value', 'close_settings', 'out_chosen'],
    ['entered', 'out_thumbnail', 'open_settings', 'arg_image'], ['open_settings', 'out_answer', 'close_settings', 'out_answer']], address);
  const before = structuredClone(project);
  assert.deepEqual(shareablePages(project), [{ slot: 'preferences', name: '设置页', controls: 1, pageInterface: true }]);
  const built = buildExtension(project, selection, metadata, { 'assets/portrait.png': sha256('肖像') });
  assert.deepEqual(built.problems, []);
  assert.deepEqual(built.project!.ui.pageInterfaces, { [address]: ports });
  assert.deepEqual(built.project!.assets.map(asset => asset.id), ['portrait']);
  assert.equal(built.manifest!.files.length, 1);
  const serialized = JSON.stringify(built.project), source = { manifest: { ...built.manifest!, project: sha256(serialized) }, project: projectSchema.parse(JSON.parse(serialized)) };
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  const idFor = (key: string) => 'copy_' + key.replaceAll('/', '_');
  const [placed] = placePackage(source, contents, { idFor, variables: new Map() });
  assert.ok(placed.kind === 'page');
  const contract = placed.baseline.pageInterface!, graph = placed.baseline.logic!.graphs[0], [caption] = placed.baseline.components;
  assert.equal(caption.id, idFor('page_preferences/control/caption'));
  assert.deepEqual(contract.inputs.map(pin => [pin.id, pin.defaultValue]), [['heading', 'portrait'], ['image', idFor('portrait')], ['widget', caption.id], ['menu', 'ui:save'], ['legacy', 'load'], ['role', ''], ['room', undefined], ['scale', 0], ['visible', false]]);
  assert.deepEqual(contract.outputs.map(pin => [pin.id, pin.defaultValue]), [['answer', undefined], ['thumbnail', idFor('portrait')], ['chosen', caption.id]]);
  const [event, reader, writer, resultReader, open, close] = graph.nodes;
  assert.deepEqual([reader, writer, resultReader].map(node => node.properties.parameterId), ['heading', 'answer', 'chosen']);
  assert.equal(reader.pins.find(pin => pin.id === 'value')!.defaultValue, 'portrait');
  assert.equal(resultReader.pins.find(pin => pin.id === 'value')!.defaultValue, caption.id);
  assert.equal(open.properties.arg_heading, 'private_photo');
  assert.equal(open.properties.arg_widget, caption.id);
  assert.equal(open.properties.arg_image, idFor('portrait'));
  assert.equal(event.pins.find(pin => pin.id === 'out_thumbnail')!.defaultValue, idFor('portrait'));
  assert.deepEqual(graph.links.map(wire => [wire.fromNodeId, wire.fromPinId, wire.toNodeId, wire.toPinId]), [[event.id, 'exec', writer.id, 'exec_in'], [reader.id, 'value', writer.id, 'value'], [resultReader.id, 'value', close.id, 'out_chosen'],
    [event.id, 'out_thumbnail', open.id, 'arg_image'], [open.id, 'out_answer', close.id, 'out_answer']]);
  assert.deepEqual(source.project.ui.pageInterfaces, { [address]: ports });
  assert.deepEqual(project, before);
});

test('只有接口的原生页也能分享；空签名、停用页或原生布局下的旧控件不冒充可分享内容', () => {
  const project = createProject();
  project.ui.components = [];
  project.ui.pageInterfaces = { [address]: definition() };
  assert.deepEqual(shareablePages(project), [{ slot: 'preferences', name: '设置页', controls: 0, native: true, pageInterface: true }]);
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.equal(built.project!.ui.pages!.preferences!.layout, 'native');
  assert.deepEqual(built.project!.ui.pageInterfaces, { [address]: definition() });
  project.ui.disabledPages = ['preferences'];
  assert.deepEqual(shareablePages(project), []);
  delete project.ui.disabledPages;
  project.ui.components = [control('hidden_control', 'preferences', 'text')];
  assert.deepEqual(shareablePages(project), []);
  assert.match(reason(project), /原生布局/);
  project.ui.components = [];
  project.ui.pageInterfaces[address] = { version: 1, inputs: [], outputs: [] };
  assert.deepEqual(shareablePages(project), []);
  assert.match(reason(project), /没有控件/);
});

test('制包说明具体输入或结果为什么无法迁移，不携带原作对象或恢复快照', () => {
  const cases: [UiPageInterface, RegExp, ((project: Project) => void)?][] = [
    [{ version: 9, inputs: [], outputs: [] }, /接口版本 9 不受支持/],
    [{ ...definition(), recovery: '{"secret":"原作数据"}' }, /恢复快照/],
    [{ ...definition(), inputs: [{ ...parameter('needed', 'input', 'string'), required: true }] }, /输入“needed”.*系统打开模板页.*默认值/],
    [{ ...definition(), inputs: [parameter('count', 'input', 'number', '3')] }, /输入“count”.*数值类型不符/],
    [{ ...definition(), inputs: [parameter('role', 'input', 'character', 'hero')] }, /输入“role”的默认值.*角色/, project => { project.characters.push({ id: 'hero', name: '主角', color: '#ffffff', expressions: [] }); }],
    [{ ...definition(), outputs: [parameter('next', 'output', 'scene', 'level')] }, /结果“next”的默认值.*小章节/],
    [{ ...definition(), outputs: [parameter('view', 'output', 'component', 'elsewhere')] }, /结果“view”的默认值.*不在这一页的控件/, project => { project.ui.components.push(control('elsewhere', 'history', 'text')); }],
    [{ ...definition(), inputs: [parameter('target', 'input', 'ui', 'bonus')] }, /输入“target”的默认值.*自定义页面/, project => { project.ui.customPages.push({ id: 'bonus', name: '番外', modal: true, components: [] }); }],
    [{ ...definition(), inputs: [parameter('target', 'input', 'ui', 'ui:unknown')] }, /输入“target”.*不存在的页面/],
    [{ ...definition(), outputs: [parameter('target', 'output', 'ui', 'removed')] }, /结果“target”.*不存在的页面/],
    [{ ...definition(), outputs: [parameter('preview', 'output', 'asset', 'gone')] }, /结果“preview”的默认值.*素材“gone”不存在/],
    [{ ...definition(), inputs: [parameter('code', 'input', 'asset', 'source')] }, /输入“code”的默认值.*不能携带脚本/, project => { project.assets.push({ id: 'source', name: '脚本', kind: 'script', path: 'scripts/local.rpy' }); }],
    [{ ...definition(), outputs: [parameter('wrong', 'input', 'number')] }, /结果“wrong”的方向与页面接口不符/],
    [{ ...definition(), inputs: [parameter('same', 'input', 'string'), parameter('same', 'input', 'number')] }, /输入“same”的标识“same”重复/],
    [{ ...definition(), outputs: [{ ...parameter('heading', 'output', 'string'), name: '副标题' }] }, /结果“副标题”的标识“heading”重复/],
    [{ ...definition(), outputs: [{ ...parameter('answer', 'output', 'string', ''), required: true }] }, /结果“answer”不能设为必填/],
  ];
  for (const [ports, expected, setup] of cases) { const project = portProject(ports); setup?.(project); assert.match(reason(project), expected); }
});

test('只有能确定目标是本页的节点能带有页面端口，普通不传值的系统菜单跳转照旧', () => {
  const setup = (nodes: Parameters<typeof pageGraphOf>[3], wires: Parameters<typeof pageGraphOf>[4] = []) => {
    const project = portProject();
    pageGraphOf(project, 'owned', '页面逻辑', nodes, wires, address);
    return project;
  };
  assert.match(reason(setup([{ id: 'read', type: 'getPageOutput', properties: { pageId: address, parameterId: 'heading' } }])), /结果“heading”不存在或方向不符/);
  assert.match(reason(setup([{ id: 'read', type: 'getPageInput', properties: { pageId: 'ui:history', interfacePageId: address, parameterId: 'heading' } }])), /使用了其他页面的输入或结果/);
  assert.match(reason(setup([{ id: 'read', type: 'getPageInput', properties: { pageId: address, parameterId: 'heading' } }, { id: 'runtime_target', type: 'getInput', properties: { inputId: 'take_page' } }], [['runtime_target', 'value', 'read', 'pageId']])), /动态选择页面/);
  assert.match(reason(setup([{ id: 'close_settings', type: 'closeUiPage', properties: { pageId: address, out_removed: '遗留实参' } }])), /参数或连线与页面接口不同步/);
  assert.match(reason(setup([{ id: 'set', type: 'setPageOutput', properties: { pageId: address, parameterId: 'answer', value: false } }])), /参数“answer”.*与声明的文字类型不符/);
  assert.match(reason(setup([{ id: 'entered', type: 'eventPage', properties: { pageId: address, phase: 'created' } }, { id: 'close_settings', type: 'closeUiPage', properties: { pageId: address } }], [['entered', 'out_removed', 'close_settings', 'out_answer']])), /参数或连线与页面接口不同步/);
  assert.deepEqual(draftExtension(setup([{ id: 'menu', type: 'showUiPage', properties: { pageId: 'ui:history' } }]), selection, metadata).problems, []);
  assert.deepEqual(draftExtension(setup([{ id: 'read', type: 'getPageInput', properties: { interfacePageId: address, parameterId: 'heading' } }, { id: 'fixed', type: 'literal', properties: { value: address } }], [['fixed', 'value', 'read', 'pageId']]), selection, metadata).problems, []);
  const otherPage = portProject();
  otherPage.ui.pageInterfaces!['ui:history'] = definition();
  pageGraphOf(otherPage, 'owned', '页面逻辑', [{ id: 'menu', type: 'showUiPage', properties: { pageId: 'ui:history' } }], [], address);
  assert.match(reason(otherPage), /使用了其他页面的输入或结果/);
  const project = portProject();
  graphOf(project, 'caller', '独立模块', [{ id: 'open', type: 'showUiPage', properties: { pageId: address } }]);
  assert.match(draftExtension(project, { ...selection, blueprints: ['caller'] }, metadata).problems.join(), /独立模块.*不能依赖某一页已被采用/);
});

test('遗失动态引脚快照但仍依赖声明页或静态目标的调用不可打包', () => {
  const external = 'ui:history', neutral = 'ui:save';
  for (const type of ['showUiPage', 'closeUiPage', 'eventPage'] as const) {
    const project = portProject(), graph = pageGraphOf(project, 'owned', '旧事件图', [{ id: 'menu', type, properties: { pageId: external } }], [], address);
    project.ui.pageInterfaces![external] = type === 'closeUiPage' ? { version: 1, inputs: [parameter('source', 'input', 'string')], outputs: [] } : definition();
    assert.equal(graph.nodes[0].pins.some(pin => pin.id.startsWith('arg_') || pin.id.startsWith('out_')), false);
    assert.match(reason(project), /使用了其他页面的输入或结果/);
  }
  const project = portProject();
  const graph = pageGraphOf(project, 'owned', '旧事件图', [{ id: 'menu', type: 'showUiPage', properties: { interfacePageId: neutral } }, { id: 'page_literal', type: 'literal', properties: { value: external } }], [['page_literal', 'value', 'menu', 'pageId']], address);
  project.ui.pageInterfaces![external] = definition();
  assert.match(reason(project), /使用了其他页面的输入或结果/);
  delete project.ui.pageInterfaces![external];
  assert.deepEqual(draftExtension(project, selection, metadata).problems, []);
  graph.nodes[0].properties.interfacePageId = external;
  graph.nodes[1].properties.value = neutral;
  project.ui.pageInterfaces![external] = definition();
  assert.match(reason(project), /使用了其他页面的输入或结果/);
  const standalone = portProject();
  graphOf(standalone, 'caller', '旧模块', [{ id: 'open', type: 'showUiPage', properties: { pageId: external } }]);
  standalone.ui.pageInterfaces![external] = definition();
  assert.match(draftExtension(standalone, { pages: [], blueprints: ['caller'] }, metadata).problems.join(), /旧模块.*不能依赖某一页已被采用/);
});
