import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type Project } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { exportResourceShare, importResourceShare, readResourceShare } from '../src/desktop/resource-share';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { uiFixturePng } from './lib/ui-fixture-image';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { link, node, openPage, stationButton, stationPage } from './lib/ux26-native-shared';

const ids = { page: 'share_receipt', graph: 'share_record_receipt', parameter: 'share_receipt_count', group: 'share_receipt_parameters', image: 'share_receipt_picture', asset: 'share_receipt_texture', caption: 'share_receipt_label' };
const labels = { page: '跨作品登记台', graph: '登记回执组件', parameter: '登记次数', group: '登记参数', image: '登记台测试图片', button: '登记回执', caption: '登记结果文字', initial: '等待登记', result: '回执登记成功', story: '验收作品已进入剧情。' };
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const family = path.resolve('artifacts/resource-sharing-2026-12-03/runtime');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function donor(directory: string) {
  const project = createProject('资源分享供方');
  const page = stationPage(project, ids.page, labels.page);
  const button = stationButton(page, 'share_receipt_button', labels.button, .38, .62);
  page.components.push({ id: ids.caption, name: labels.caption, page: 'custom', kind: 'text', text: labels.initial,
    x: .18, y: .43, width: .64, height: .10, style: { align: 'center', textColor: '#ffffff', fontSize: 30 } });
  page.components.push({ id: ids.image, name: labels.image, page: 'custom', kind: 'image', text: '', assetId: ids.asset, imageMode: 'image',
    x: .40, y: .19, width: .20, height: .21 });
  const bytes = uiFixturePng(), relative = 'assets/receipt.png';
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, relative), bytes);
  project.assets.push({ id: ids.asset, name: labels.image, kind: 'image', category: 'ui', path: relative, width: 8, height: 8 });
  project.parameterSets = [{ id: ids.group, name: labels.group, kind: 'story' }];
  project.variables.push({ id: ids.parameter, name: labels.parameter, type: 'number', initial: 0, persistent: false, parameterSetId: ids.group },
    { id: 'share_unrelated_parameter', name: '无关参数', type: 'number', initial: 404, persistent: false, parameterSetId: ids.group });

  const graph = createBlueprintGraph('function', labels.graph);
  graph.id = ids.graph;
  graph.exposedInputs = [blueprintPin('count', '作品计数', 'input', 'string'), blueprintPin('caption', '结果文字', 'input', 'component')];
  graph.componentDefinition = { version: 2, fields: { count: { type: 'variable', variableType: 'number', access: 'readWrite' }, caption: { type: 'component', targetKind: 'text' } },
    events: [{ id: 'click', event: 'click', entryNodeId: graph.nodes[0].id }],
    capabilities: { variables: [{ fieldId: 'count', access: 'readWrite' }], objects: [{ fieldId: 'caption', access: 'write' }] } };
  project.blueprints.push(graph);
  const read = node(graph, 'getComponentVariable', { fieldId: 'count' });
  const increment = node(graph, 'math', { operation: 'add', b: 1 });
  const write = node(graph, 'setComponentVariable', { fieldId: 'count' });
  const target = node(graph, 'getInput', { inputId: 'caption' });
  const output = node(graph, 'setUiProperty', { property: 'text', value: labels.result, writeMode: 'override' });
  link(project, graph, graph.nodes[0], 'exec', write);
  link(project, graph, read, 'value', increment, 'a');
  link(project, graph, increment, 'result', write, 'value');
  link(project, graph, write, 'exec_out', output);
  link(project, graph, target, 'value', output, 'componentId');
  button.receiver.scriptBehaviors = [{ id: 'share_receipt_mount', version: 2, definition: true, event: 'click', graphId: graph.id,
    inputs: { count: { source: 'variable', variableId: ids.parameter, access: 'readWrite' }, caption: { source: 'component', componentId: ids.caption } } }];
  return { project: withAuthorWorkflowFormat(project), bytes };
}

function recipient() {
  const project = createProject('资源分享收件');
  project.playerDefaults = { fullscreen: false, textSpeed: 0, windowSize: '1280x720' };
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.variables.push({ id: ids.parameter, name: '收件作品原有计数', type: 'number', initial: 99, persistent: false });
  const passage = project.nodes.find(item => item.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = labels.story;
  return project;
}

function installedResources(project: Project) {
  const page = project.ui.customPages.find(item => item.name === labels.page);
  const graph = project.blueprints.find(item => item.name === labels.graph);
  const parameter = project.variables.find(item => item.name === labels.parameter);
  const group = project.parameterSets?.find(item => item.name === labels.group);
  const asset = project.assets.find(item => item.name === labels.image);
  const image = page?.components.find(item => item.kind === 'image' && item.assetId === asset?.id);
  const caption = page?.components.find(item => item.name === labels.caption);
  const button = page?.components.find(item => item.scriptBehaviors?.some(mount => mount.graphId === graph?.id));
  assert.ok(page && graph && parameter && group && asset && image && caption && button);
  const replacements = { page: page.id, graph: graph.id, parameter: parameter.id, group: group.id, image: image.id, asset: asset.id, caption: caption.id };
  for (const key of Object.keys(ids) as (keyof typeof ids)[]) assert.notEqual(replacements[key], ids[key], `${key} 必须重新编号`);
  assert.equal(parameter.parameterSetId, group.id);
  assert.deepEqual(button.scriptBehaviors?.[0].inputs, {
    count: { source: 'variable', variableId: parameter.id, access: 'readWrite' }, caption: { source: 'component', componentId: caption.id },
  });
  assert.equal(project.variables.some(item => item.id === 'share_unrelated_parameter' || item.name === '无关参数'), false);
  assert.equal(project.variables.find(item => item.id === ids.parameter)?.initial, 99);
  return { ...replacements, imagePath: asset.path, button: button.id };
}

await fs.mkdir(family, { recursive: true });
const run = await fs.mkdtemp(path.join(family, 'run-'));
const source = path.join(run, 'source'), game = path.join(run, 'game'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output: run };
let failure: unknown;
try {
  const senderRoot = path.join(source, 'sender'), stagingRoot = path.join(source, 'staging'), receiverRoot = path.join(source, 'receiver');
  await fs.mkdir(stagingRoot, { recursive: true });
  await isolateRenpySaves(run);
  const sender = await donor(senderRoot), receiver = recipient();
  const pack = path.join(source, 'receipt.vnsresource');
  const exported = await exportResourceShare(pack, sender.project, senderRoot, ['ui-page:' + ids.page]);
  const inspected = await readResourceShare(pack);
  assert.equal(inspected.digest, exported.digest);
  assert.deepEqual(new Set(inspected.dependencies.map(item => item.key)), new Set(['blueprint:' + ids.graph, 'parameterSet:' + ids.group, 'asset:' + ids.asset]));
  const imported = await importResourceShare(pack, receiver, stagingRoot, { expectedDigest: inspected.digest });
  const destination = path.join(receiverRoot, PROJECT_FILENAME);
  await saveProject(destination, imported.project, stagingRoot, undefined, null);
  const { project } = await loadProject(destination);
  const joined = installedResources(project);
  assert.deepEqual(await fs.readFile(path.join(receiverRoot, joined.imagePath)), sender.bytes);
  report.share = { digest: inspected.digest, sender: sender.project.id, receiver: project.id, ids: joined, textureSha256: sha256(sender.bytes) };

  const asset = py(joined.asset), image = py(joined.image), caption = py(joined.caption), page = py(joined.page);
  const counter = 'vn_var_' + joined.parameter, originalCounter = 'vn_var_' + ids.parameter;
  const native = nativeSuite([['imported_receipt_updates_designated_variable_and_renders', [
    'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', `pause until ${py(labels.story)}`,
    ...openPage(joined.page), `pause until eval vn_ui_get(${image}, "imageStatus") == "loaded"`,
    `assert eval renpy.loadable(vn_bp_asset(${asset}, "image"))`,
    `assert eval vn_ui_page_interactive(${page}) and vn_ui_get(${image}, "imageSource") == ${asset}`,
    `assert eval (vn_ui_get(${image}, "imageSourceWidth"), vn_ui_get(${image}, "imageSourceHeight")) == (8, 8)`,
    `assert eval ${counter} == 0 and ${originalCounter} == 99 and vn_ui_get(${caption}, "text") == ${py(labels.initial)}`,
    'screenshot "01-receipt-asset-loaded.png"', nativeWidget(joined.button),
    `pause until eval ${counter} == 1 and ${py(labels.result)} in vns_test_rendered_texts("vn_blueprint_pages")`,
    `assert eval ${originalCounter} == 99 and vn_ui_get(${caption}, "text") == ${py(labels.result)}`,
    nativeWidget(joined.button), `pause until eval ${counter} == 2`,
    `assert eval ${originalCounter} == 99 and vn_ui_get(${image}, "imageSource") == ${asset}`,
    `$ qa_trace("receipt", page=${page}, picture=${asset}, text=vn_ui_get(${caption}, "text"), count=${counter}, existing=${originalCounter})`,
    'screenshot "02-receipt-click-result.png"',
  ]]], nativeHeader(run)).source;
  await fs.writeFile(path.join(run, 'testcases.rpy'), native);
  const built = await buildProject({ project, projectDir: receiverRoot, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(run, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_check_resource_share.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(run, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(run, 'native.log'), result.log);
  recordFlowNativeResult(report, native, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(run, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
