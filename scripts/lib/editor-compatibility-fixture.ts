import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assetFiles, createProject, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { planExtension } from '../../src/core/extensions';
import { requireProjectFormat } from '../../src/core/project-format';
import { uiPageControllerProjection } from '../../src/core/ui-logic';
import { projectGraphs } from '../../src/core/project-resources';
import { uiPageNodePins } from '../../src/core/ui-page-interface';
import { containedPath, parseProject } from '../../src/desktop/project-store';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { pythonLiteral } from '../../src/runtime/literals';
import { flowRuntimeTraceSource } from './flow-runtime-verification';
import type { ReleasedProjectEntry } from './released-project-fixture';
import { authorReleasedRuntimeFixture } from './released-runtime-fixture';
import { retiredExtensionFixtureDirectory } from './retired-extension-fixtures';

export interface CompatibilityRelease {
  version: string;
  archive: string;
  archiveSha256: string;
  provenance: string;
  rootEntry: string;
  executableSha256: string;
  asarSha256: string;
  projects: ReleasedProjectEntry[];
}

export const compatibilityReleases: readonly CompatibilityRelease[] = [
  {
    version: '0.8.0', archive: 'release/Visual-Novel-Studio-0.8.0-portable-win-x64.zip',
    archiveSha256: 'b610fce7e8aca83bb4444919460eecdd9bb8c70e27d72ff50f8b840c07e657f9',
    provenance: 'tests/fixtures/releases/v0.8.0/manifest.json; release/verification-0.8.0.json',
    rootEntry: 'Visual-Novel-Studio-0.8.0',
    executableSha256: 'befad30381e0e825447b2725725015db1310a2020d7f34aee16631add22e65cb',
    asarSha256: 'fbfb0c93d5a6220d3ee7bb0948137cdc3cfea693198432937087e86f3c92748b',
    projects: [
      { id: 'example', file: 'example.project.vns.json', archiveEntry: 'Visual-Novel-Studio-0.8.0/resources/resources/example/project.vns.json', bytes: 26594, sha256: '09d3eebaae3d4604a940380a3458895759d76a6485abe1d6ff0b66839ff1c1b6', inventory: { projectId: 'project_rainy_day', componentPages: [], blueprints: 1, timelinePresets: 0 } },
      { id: 'aihong', file: 'aihong.project.vns.json', archiveEntry: 'Visual-Novel-Studio-0.8.0/resources/resources/templates/aihong/project.vns.json', bytes: 434833, sha256: '3ca4f97b084797bafdafbbf53a303208f88c9bee1c79e03652e56020b3a4023a', inventory: { projectId: 'project_aihong_ui_template', componentPages: ['chapterTitle', 'choice', 'flowchart', 'gallery', 'history', 'main', 'messageBox', 'musicRoom', 'pause', 'preferences', 'save', 'say', 'voiceCollection'], blueprints: 13, timelinePresets: 0 } },
    ],
  },
  {
    version: '0.8.1', archive: 'release/Visual-Novel-Studio-0.8.1-portable-win-x64.zip',
    archiveSha256: 'a69b7fdb9eee9816a18d63cc95b4d8e1e753b3526acb9e6a5802741df740635c',
    provenance: 'release/SHA256SUMS-0.8.1.txt; read-only ZIP entry capture 2026-11-26',
    rootEntry: 'Visual-Novel-Studio-0.8.1',
    executableSha256: '99ca749c2ccd00517c147b3f66c0b5cc2403b7697715e1fedfb15fc4a78c43ab',
    asarSha256: '93dfc645ca5665060421a55ff0c719d63e885a6cfcb1726563155a88bca110b5',
    projects: [
      { id: 'example', file: 'example.project.vns.json', archiveEntry: 'Visual-Novel-Studio-0.8.1/resources/resources/example/project.vns.json', bytes: 26594, sha256: '09d3eebaae3d4604a940380a3458895759d76a6485abe1d6ff0b66839ff1c1b6', inventory: { projectId: 'project_rainy_day', componentPages: [], blueprints: 1, timelinePresets: 0 } },
      { id: 'aihong', file: 'aihong.project.vns.json', archiveEntry: 'Visual-Novel-Studio-0.8.1/resources/resources/templates/aihong/project.vns.json', bytes: 438045, sha256: '01ac56bc980ed661fe7d0847cfef87ec8cd35e9d39849909e726f1d0d0fc23bf', inventory: { projectId: 'project_aihong_ui_template', componentPages: ['chapterTitle', 'choice', 'flowchart', 'gallery', 'history', 'main', 'messageBox', 'musicRoom', 'pause', 'preferences', 'save', 'say', 'voiceCollection'], blueprints: 13, timelinePresets: 0 } },
    ],
  },
];

export const compatibilityIds = {
  project: 'qa_editor_compatibility', scene: 'qa_compat_scene', chapter: 'qa_compat_chapter',
  score: 'qa_compat_score', calls: 'qa_compat_calls', route: 'qa_compat_route',
  start: 'qa_compat_start', opening: 'qa_compat_opening', choice: 'qa_compat_choice',
  shared: 'qa_compat_shared', checkpoint: 'qa_compat_checkpoint', call: 'qa_compat_call_mountain',
  tail: 'qa_compat_tail', end: 'qa_compat_end',
  choiceSlot: 'qa_compat_current_choice', checkpointSlot: 'qa_compat_current_checkpoint',
} as const;

export const compatibilityText = {
  opening: '兼容验收：旅程从这里开始。', mountain: '沿山路前进', river: '沿水路前进',
  checkpoint: '兼容验收：共享段落中的原始锚点。', revised: '兼容验收：同一个锚点的新文字。',
  inserted: '兼容验收：读档后新增的下一句。', tail: '兼容验收：调用已返回，旅程继续。',
} as const;

export const compatibilitySkinPackages = [
  { id: 'neutral', packageId: 'studio.neutral', label: '中性基础界面' },
  { id: 'wayfarer', packageId: 'studio.wayfarer', label: '行旅局部页面' },
  { id: 'wayfarer-full', packageId: 'studio.wayfarer-kit', label: '行旅手札完整界面' },
] as const;

export async function compatibilityDigest(file: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

export async function createEditorCompatibilityRun() {
  if (process.platform !== 'win32') throw new Error('本矩阵只验收 Windows 本机，不推定其他平台。');
  if (process.env.VNS_INSTALLED_EXE) throw new Error('请使用本轮源码构建；旧发行仅从固定哈希 ZIP 解包启动。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录运行。');
  let parent = root;
  for (const name of ['artifacts', 'editor-plugins-scale-2026-11-26', 'compatibility']) {
    parent = path.join(parent, name);
    await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(parent);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), '证据目录必须是普通目录：' + parent);
    assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据目录不能经过链接。');
  }
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  const scratch = await fs.mkdtemp(path.join(root, '.vns-compat-'));
  const cleanScratch = async () => {
    const resolved = await fs.realpath(scratch), info = await fs.lstat(scratch);
    assert.equal(path.relative(scratch, resolved), '');
    assert.equal(path.dirname(resolved), root);
    assert.match(path.basename(resolved), /^\.vns-compat-[a-zA-Z0-9]{6}$/);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    await fs.rm(resolved, { recursive: true, maxRetries: 4, retryDelay: 200 });
    await assert.rejects(fs.lstat(resolved), { code: 'ENOENT' });
    return { removed: [resolved], absent: [], errors: [] };
  };
  return { root, output, scratch, cleanScratch };
}

export function assertCompatibilityReleaseDocument(entry: ReleasedProjectEntry, bytes: Buffer) {
  assert.equal(bytes.length, entry.bytes, '历史工程字节数必须符合固定基线。');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, '历史工程必须来自真实固定发行包。');
  const raw = JSON.parse(bytes.toString('utf8')) as Project;
  assert.equal(raw.id, entry.inventory.projectId);
  return raw;
}

export function authorCompatibilityReleaseFixture(source: Project, releaseVersion: string) {
  const fixture = authorReleasedRuntimeFixture(source, 'derived');
  const excluded = fixture.native.filter(row => row.key !== 'main' && row.key !== 'say' && row.key !== 'save');
  const excludedComponents = new Set(excluded.flatMap(row => row.controls.map(component => component.id)));
  const excludedVariables = new Set(excluded.map(row => row.shows));
  const excludedGraphs = new Set(excluded.map(row => 'release_show_' + row.key));
  const excludedNodes = new Set(fixture.mixed.nodes.filter(node => typeof node.properties.componentId === 'string' && excludedComponents.has(node.properties.componentId)).map(node => node.id));
  fixture.project.variables = fixture.project.variables.filter(variable => !excludedVariables.has(variable.id));
  fixture.project.blueprints = fixture.project.blueprints.filter(graph => !excludedGraphs.has(graph.id));
  fixture.mixed.nodes = fixture.mixed.nodes.filter(node => !excludedNodes.has(node.id));
  fixture.mixed.links = fixture.mixed.links.filter(link => !excludedNodes.has(link.fromNodeId) && !excludedNodes.has(link.toNodeId));
  fixture.project.ui.components = fixture.project.ui.components.filter(component => !excludedComponents.has(component.id));
  fixture.project.ui.pages = structuredClone(source.ui.pages);
  for (const instance of fixture.project.ui.instances ?? []) {
    instance.components = instance.components.filter(component => !excludedComponents.has(component.id));
    if (instance.id === 'release_original') instance.pages = structuredClone(source.ui.pages);
  }
  if (releaseVersion === '0.8.1') for (const graph of fixture.project.blueprints) {
    if (graph !== fixture.mixed && !graph.id.startsWith('release_open_')) continue;
    for (const node of graph.nodes) if (node.type === 'showUiPage' || node.type === 'closeUiPage') {
      const pins = uiPageNodePins(fixture.project, graph, node);
      assert.ok(pins, '派生夹具的页面必须存在：' + node.id);
      node.pins = pins;
    }
  }
  return fixture;
}

export async function extractCompatibilityRelease(root: string, scratch: string, evidence: string, release: CompatibilityRelease, python: string) {
  const archive = containedPath(root, release.archive);
  assert.equal(await compatibilityDigest(archive), release.archiveSha256, '不得用当前构建或未校验压缩包替代旧发行。');
  const destination = containedPath(scratch, 'release-' + release.version);
  await fs.mkdir(destination);
  await fs.mkdir(evidence, { recursive: true });
  const index = path.join(evidence, 'archive-index.json');
  const result = await promisify(execFile)(python, ['-c', [
    'import hashlib, json, pathlib, stat, sys, zipfile',
    'root = pathlib.Path(sys.argv[2]).resolve()',
    'index = []',
    'with zipfile.ZipFile(sys.argv[1]) as archive:',
    '    entries = archive.infolist()',
    '    if len(entries) > 10000 or sum(row.file_size for row in entries) > 5 * 1024 ** 3: raise ValueError("Archive size limit")',
    '    targets = []',
    '    for row in entries:',
    '        name = pathlib.PurePosixPath(row.filename)',
    '        if name.is_absolute() or ".." in name.parts or any(":" in part or chr(92) in part for part in name.parts) or stat.S_ISLNK(row.external_attr >> 16): raise ValueError("Unsafe archive path")',
    '        target = root.joinpath(*name.parts).resolve()',
    '        if not target.is_relative_to(root) or target == root: raise ValueError("Archive path escapes extraction root")',
    '        targets.append((row, target))',
    '    for row, target in targets:',
    '        if row.is_dir(): target.mkdir(parents=True, exist_ok=True); continue',
    '        target.parent.mkdir(parents=True, exist_ok=True)',
    '        digest = hashlib.sha256()',
    '        with archive.open(row) as source, target.open("xb") as output:',
    '            while True:',
    '                chunk = source.read(1024 * 1024)',
    '                if not chunk: break',
    '                digest.update(chunk); output.write(chunk)',
    '        index.append(dict(file=row.filename, bytes=row.file_size, sha256=digest.hexdigest()))',
    'pathlib.Path(sys.argv[3]).write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")',
    'print(json.dumps(dict(files=len(index), bytes=sum(row["bytes"] for row in index))))',
  ].join('\n'), archive, destination, index], { windowsHide: true, timeout: 300000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
  await fs.writeFile(path.join(evidence, 'extraction.log'), result.stdout + result.stderr);
  const releaseRoot = containedPath(destination, release.rootEntry);
  const executablePath = path.join(releaseRoot, 'Visual Novel Studio.exe');
  assert.equal(await compatibilityDigest(executablePath), release.executableSha256);
  assert.equal(await compatibilityDigest(path.join(releaseRoot, 'resources/app.asar')), release.asarSha256);
  return {
    destination, releaseRoot, sdk: path.join(releaseRoot, 'resources/resources/runtime'),
    launch: { executablePath, version: release.version, executableSha256: release.executableSha256, asarSha256: release.asarSha256 },
  };
}

export function compatibilityStoryInventory(project: Project) {
  return {
    id: project.id, entryId: project.entryId,
    chapters: project.chapters.map(row => row.id), scenes: project.scenes.map(row => row.id),
    assets: project.assets.map(row => row.id), characters: project.characters.map(row => row.id),
    variables: project.variables.map(row => ({ id: row.id, type: row.type, initial: row.initial })),
    nodes: project.nodes.map(row => ({ id: row.id, kind: row.kind })),
    lines: project.nodes.flatMap(row => row.kind === 'passage' ? row.lines.map(line => ({ node: row.id, id: line.id, actions: line.actions })) : []),
    graphs: projectGraphs(project).map(graph => ({ id: graph.id, nodes: graph.nodes.map(row => row.id), links: graph.links.map(row => row.id) })),
  };
}

export function assertCompatibilityIdentity(before: Project, after: Project) {
  const first = compatibilityStoryInventory(before), second = compatibilityStoryInventory(after);
  assert.equal(second.id, first.id);
  assert.equal(second.entryId, first.entryId);
  for (const field of ['chapters', 'scenes', 'assets', 'characters'] as const) for (const id of first[field]) assert.ok(second[field].includes(id), field + '丢失原编号：' + id);
  for (const field of ['variables', 'nodes', 'graphs'] as const) for (const row of first[field]) assert.deepEqual(second[field].find(candidate => candidate.id === row.id), row, field + '原数据身份发生变化：' + row.id);
  for (const row of first.lines) assert.deepEqual(second.lines.find(candidate => candidate.id === row.id), row, '原台词编号、所属段落或动作变化：' + row.id);
}

export function createEditorCompatibilityFixture() {
  const project = createProject('Windows 本机跨界面兼容验收');
  const ids = compatibilityIds;
  project.id = ids.project;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { textSpeed: 0, fullscreen: false, windowSize: '1280x720' };
  project.chapters = [{ id: ids.chapter, name: '兼容旅程' }];
  project.scenes = [{ id: ids.scene, chapterId: ids.chapter, name: '稳定故事与调用' }];
  project.characters = [{ id: 'qa_compat_actor', name: '旅人', color: '#ddb87e', expressions: [] }];
  project.variables = [
    { id: ids.score, name: '旅程数值', type: 'number', initial: 0, persistent: false },
    { id: ids.calls, name: '共享段落调用次数', type: 'number', initial: 0, persistent: false },
    { id: ids.route, name: '已选路线', type: 'string', initial: '', persistent: false },
  ];
  const geometry = { sceneId: ids.scene, x: 100, y: 100 };
  project.entryId = ids.start;
  project.nodes = [
    { ...geometry, kind: 'start', id: ids.start, name: '开始', next: ids.opening },
    { ...geometry, kind: 'passage', id: ids.opening, name: '回退锚点', lines: [{ id: 'qa_compat_opening_line', text: compatibilityText.opening, speakerId: 'qa_compat_actor', actions: [] }], next: ids.choice },
    { ...geometry, kind: 'choice', id: ids.choice, name: '选择路线', prompt: '', choices: [
      { id: 'qa_compat_option_mountain', text: compatibilityText.mountain, target: 'qa_compat_score_mountain' },
      { id: 'qa_compat_option_river', text: compatibilityText.river, target: 'qa_compat_score_river' },
    ] },
    ...(['mountain', 'river'] as const).flatMap((route, index) => [
      { ...geometry, kind: 'set' as const, id: 'qa_compat_score_' + route, name: '写入路线数值', variableId: ids.score, operation: 'set' as const, value: index ? 17 : 11, next: 'qa_compat_route_' + route },
      { ...geometry, kind: 'set' as const, id: 'qa_compat_route_' + route, name: '写入路线名称', variableId: ids.route, operation: 'set' as const, value: route, next: 'qa_compat_call_' + route },
      { ...geometry, kind: 'call' as const, id: 'qa_compat_call_' + route, name: '进入共享段落', target: 'qa_compat_increment', next: ids.tail },
    ]),
    { ...geometry, kind: 'set', id: 'qa_compat_increment', name: '记录一次调用', variableId: ids.calls, operation: 'add', value: 1, next: ids.shared },
    { ...geometry, kind: 'passage', id: ids.shared, name: '可保存的共享段落', lines: [{ id: ids.checkpoint, text: compatibilityText.checkpoint, actions: [] }], next: 'qa_compat_return' },
    { ...geometry, kind: 'return', id: 'qa_compat_return', name: '返回调用者' },
    { ...geometry, kind: 'passage', id: ids.tail, name: '调用后续', lines: [{ id: 'qa_compat_tail_line', text: compatibilityText.tail, actions: [] }], next: ids.end },
    { ...geometry, kind: 'end', id: ids.end, name: '回到标题' },
  ];
  return projectSchema.parse(project);
}

export function reviseEditorCompatibilityFixture(source: Project) {
  const project = structuredClone(source);
  project.version = '1.0.1';
  const passage = project.nodes.find(row => row.id === compatibilityIds.shared);
  assert.ok(passage?.kind === 'passage');
  const index = passage.lines.findIndex(line => line.id === compatibilityIds.checkpoint);
  assert.ok(index >= 0);
  passage.lines[index].text = compatibilityText.revised;
  passage.lines.splice(index + 1, 0, { id: 'qa_compat_inserted_after', text: compatibilityText.inserted, actions: [] });
  passage.lines.splice(index, 0, { id: 'qa_compat_inserted_before', text: '兼容验收：新插入的前一句。', actions: [] });
  assertCompatibilityIdentity(source, project);
  return project;
}

export async function applyEditorCompatibilitySkin(project: Project, root: string, packageId: string) {
  const directory = retiredExtensionFixtureDirectory(root, packageId);
  const source = await readExtensionFolder(directory);
  assert.equal(source.manifest.id, packageId);
  assert.deepEqual(source.manifest.files, [], '本组跨 UI 验收只使用不含外部媒体的原创界面包。');
  let candidate = planExtension(project, { kind: 'install', packageId }, source);
  assert.ok(candidate.canApply && candidate.candidate, candidate.problems.join('\n'));
  let result = candidate.candidate;
  for (const page of source.manifest.provides.filter(resource => resource.kind === 'page')) {
    candidate = planExtension(result, { kind: 'adopt', packageId, resourceId: page.id });
    assert.ok(candidate.canApply && candidate.candidate, candidate.problems.join('\n'));
    result = candidate.candidate;
  }
  assertCompatibilityIdentity(project, result);
  return { project: result, source: { packageId, version: source.manifest.version, name: source.manifest.name, projectDigest: source.manifest.project, manifestSha256: await compatibilityDigest(path.join(directory, 'extension.vns.json')) } };
}

export function compatibilityObjectVariant(source: Project) {
  const project = structuredClone(source);
  const convert = (components: UiComponent[]) => {
    const roots = new Map(components.filter(row => !row.objectRoot && !row.objectId).map(row => [row.id, 'qa_compat_object_' + row.id]));
    return components.flatMap((row): UiComponent[] => {
      const rootId = roots.get(row.id);
      if (!rootId) return [row];
      const root: UiComponent = {
        id: rootId, name: row.name ?? row.id, kind: 'panel', objectRoot: true, page: row.page, text: '',
        x: row.x, y: row.y, width: row.width, height: row.height,
        layer: row.layer, layout: row.layout, childLayer: row.childLayer, inheritState: row.inheritState,
        parentId: row.parentId ? roots.get(row.parentId) ?? row.parentId : undefined,
        visibleWhen: row.visibleWhen, saveMode: row.saveMode,
      };
      const member: UiComponent = { ...row, objectId: rootId, x: 0, y: 0, width: 1, height: 1 };
      delete member.parentId;
      delete member.layout;
      delete member.childLayer;
      delete member.inheritState;
      delete member.visibleWhen;
      return [root, member];
    });
  };
  project.ui.components = convert(project.ui.components);
  for (const scheme of project.ui.instances ?? []) scheme.components = convert(scheme.components);
  for (const page of project.ui.customPages) page.components = convert(page.components);
  requireProjectFormat(project, 13);
  assertCompatibilityIdentity(source, project);
  for (const row of source.ui.components) assert.ok(project.ui.components.some(after => after.id === row.id), '对象用例应保留原组件编号。');
  return projectSchema.parse(project);
}

export async function copyCompatibilityProject(file: string, destination: string) {
  const bytes = await fs.readFile(file);
  const raw = JSON.parse(bytes.toString('utf8')) as Project;
  const parsed = parseProject(raw);
  const originalHashes: Record<string, string> = { [path.resolve(file)]: createHash('sha256').update(bytes).digest('hex') };
  await fs.mkdir(destination, { recursive: true });
  await fs.writeFile(path.join(destination, 'project.vns.json'), bytes, { flag: 'wx' });
  for (const relative of new Set(parsed.project.assets.flatMap(assetFiles))) {
    const source = containedPath(path.dirname(file), relative);
    const info = await fs.lstat(source);
    assert.ok(info.isFile() && !info.isSymbolicLink(), '输入素材只能是本机普通文件。');
    assert.equal(path.relative(source, await fs.realpath(source)), '', '输入素材不能经过链接。');
    const target = containedPath(destination, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
    originalHashes[source] = await compatibilityDigest(source);
    assert.equal(await compatibilityDigest(target), originalHashes[source]);
  }
  return { raw, parsed, bytes, originalHashes };
}

export async function assertCompatibilityFilesUnchanged(hashes: Record<string, string>) {
  for (const [file, sha256] of Object.entries(hashes)) assert.equal(await compatibilityDigest(file), sha256, '只读基线发生变化：' + file);
}

export function compatibilityMenuReturn(project: Project, page: UiComponent['page'] = 'save') {
  const component = uiPageControllerProjection(project, 'ui:' + page).components.find(row => row.action === 'return');
  return '    click id ' + JSON.stringify(component ? 'vn_component_' + component.id : 'vn_game_menu_return') + ' pos (0.5, 0.5)';
}

export function compatibilityNativePrelude(output: string, savedir: string) {
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_compat_engine
    qa_compat_engine.safe_mode_checked = True
init python:
    def qa_compat_snapshot(name):
        qa_trace(name, pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string, score=getattr(renpy.store, "vn_var_${compatibilityIds.score}", None), calls=getattr(renpy.store, "vn_var_${compatibilityIds.calls}", None), route=getattr(renpy.store, "vn_var_${compatibilityIds.route}", None), node=vn_current_node, line=vn_current_line, return_stack=list(renpy.get_return_stack()))
    def qa_compat_widget_text(screen, widget):
        target = renpy.get_widget(screen, widget)
        if target is None:
            return None
        if isinstance(target, renpy.text.text.Text):
            return target.get_all_text()
        texts = []
        def collect(child):
            if isinstance(child, renpy.text.text.Text):
                texts.append(child.get_all_text())
        target.visit_all(collect)
        return "".join(texts)
testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
        $ preferences.transitions = 0
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, expected_savedir=${pythonLiteral(savedir)}, engine=renpy.version_string)
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit
`;
}

export function compatibilityCurrentProducer(project: Project, output: string, savedir: string) {
  const ids = compatibilityIds, text = compatibilityText, quote = pythonLiteral;
  const start = uiPageControllerProjection(project, 'ui:main').components.find(row => row.action === 'start');
  return `${compatibilityNativePrelude(output, savedir)}
testcase current_producer_creates_real_choice_and_call_saves:
    pause until screen "main_menu"
    screenshot "title.png"
    run VnUiMenu("preferences")
    pause until screen "preferences"
    run Function(vn_preference_set, "musicVolume", .37)
    run Function(vn_preference_set, "soundVolume", .63)
    assert eval abs(vn_preference_get("musicVolume") - .37) < .001 and abs(vn_preference_get("soundVolume") - .63) < .001
    $ qa_trace("player-profile", music=vn_preference_get("musicVolume"), sound=vn_preference_get("soundVolume"), savedir=config.savedir)
    screenshot "player-preferences.png"
${compatibilityMenuReturn(project, 'preferences')}
    pause until screen "main_menu"
    click id ${quote(start ? 'vn_component_' + start.id : 'vn_main_start')} pos (0.5, 0.5)
    pause until ${quote(text.opening)}
    advance until screen "choice"
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (0, 0, "")
    run FileSave(${quote(ids.choiceSlot)}, confirm=False, slot=True)
    assert eval renpy.can_load(${quote(ids.choiceSlot)})
    screenshot "choice-saved.png"
    click ${quote(text.mountain)}
    pause until ${quote(text.checkpoint)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (11, 1, "mountain")
    assert eval "vn_return_${ids.call}" in renpy.get_return_stack()
    run VnUiMenu("save")
    pause until screen "save"
    screenshot "save-page.png"
    run FileSave(${quote(ids.checkpointSlot)}, confirm=False, slot=True)
    assert eval renpy.can_load(${quote(ids.checkpointSlot)})
${compatibilityMenuReturn(project)}
    pause until ${quote(text.checkpoint)}
    run Function(qa_compat_snapshot, "current-producer")
    screenshot "checkpoint-saved.png"
    run Rollback() until ${quote(text.opening)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (0, 0, "")
    screenshot "rolled-back.png"
`;
}

export function compatibilityCurrentConsumer(project: Project, output: string, savedir: string, variant: string) {
  const ids = compatibilityIds, text = compatibilityText, quote = pythonLiteral;
  const object = uiPageControllerProjection(project, 'ui:say').components.find(row => row.objectId && row.binding === 'dialogue');
  const objectCheck = object ? `    assert eval renpy.get_widget("say", "what") is not None and vn_ui_layout_observe(${quote(object.id)}, "screenWidth") == vn_ui_layout_observe(${quote(object.objectId)}, "screenWidth")\n` : '';
  return `${compatibilityNativePrelude(output, savedir)}
testcase ${variant.replaceAll('-', '_')}_restores_active_call_and_new_dialogue:
    pause until screen "main_menu"
    assert eval abs(vn_preference_get("musicVolume") - .37) < .001 and abs(vn_preference_get("soundVolume") - .63) < .001
    run VnUiMenu("preferences")
    pause until screen "preferences"
    assert eval abs(vn_preference_get("musicVolume") - .37) < .001 and abs(vn_preference_get("soundVolume") - .63) < .001
    $ qa_trace("player-profile", music=vn_preference_get("musicVolume"), sound=vn_preference_get("soundVolume"), savedir=config.savedir)
    screenshot "player-preferences-retained.png"
${compatibilityMenuReturn(project, 'preferences')}
    pause until screen "main_menu"
    run VnUiMenu("load")
    pause until screen "load"
    screenshot "load-page.png"
    assert eval renpy.can_load(${quote(ids.checkpointSlot)})
    run FileLoad(${quote(ids.checkpointSlot)}, confirm=False, slot=True)
    pause until ${quote(text.revised)}
    assert eval vn_current_node == ${quote(ids.shared)} and vn_current_line == ${quote(ids.checkpoint)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (11, 1, "mountain")
    assert eval "vn_return_${ids.call}" in renpy.get_return_stack()
${objectCheck}    run Function(qa_compat_snapshot, ${quote(variant + '-restored')})
    screenshot "checkpoint-loaded.png"
    run FileSave(${quote('qa_compat_resaved_' + variant)}, confirm=False, slot=True)
    run FileLoad(${quote('qa_compat_resaved_' + variant)}, confirm=False, slot=True)
    pause until ${quote(text.revised)}
    assert eval vn_current_node == ${quote(ids.shared)} and vn_current_line == ${quote(ids.checkpoint)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (11, 1, "mountain")
    assert eval "vn_return_${ids.call}" in renpy.get_return_stack()
    advance
    pause until ${quote(text.inserted)}
    assert eval vn_current_line == "qa_compat_inserted_after" and vn_var_${ids.calls} == 1
    advance until ${quote(text.tail)}
    assert eval vn_current_node == ${quote(ids.tail)} and "vn_return_${ids.call}" not in renpy.get_return_stack()
    assert eval vn_var_${ids.calls} == 1
    screenshot "call-returned.png"
    run Rollback() until ${quote(text.opening)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (0, 0, "")
    screenshot "rolled-back.png"

testcase ${variant.replaceAll('-', '_')}_restores_pending_choice_then_takes_other_branch:
    pause until screen "main_menu"
    run FileLoad(${quote(ids.choiceSlot)}, confirm=False, slot=True)
    pause until screen "choice"
    assert eval vn_current_node == ${quote(ids.choice)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (0, 0, "")
    screenshot "choice-loaded.png"
    click ${quote(text.river)}
    advance until ${quote(text.revised)}
    assert eval vn_current_node == ${quote(ids.shared)} and vn_current_line == ${quote(ids.checkpoint)}
    assert eval (vn_var_${ids.score}, vn_var_${ids.calls}, vn_var_${ids.route}) == (17, 1, "river")
    assert eval "vn_return_qa_compat_call_river" in renpy.get_return_stack()
    run Function(qa_compat_snapshot, ${quote(variant + '-alternate')})
    screenshot "alternate-branch.png"
    advance until ${quote(text.tail)}
    assert eval "vn_return_qa_compat_call_river" not in renpy.get_return_stack() and vn_var_${ids.calls} == 1
`;
}
