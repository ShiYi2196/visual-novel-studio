import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createBlueprintGraph } from '../../src/core/blueprint';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { packageContents, type ExtensionSource } from '../../src/core/extension-package';
import type { ExtensionOrigin } from '../../src/core/extension-state';
import { createProject, type Project, type StageViewport, type UiPageInterface } from '../../src/core/model';

export const provenanceMetadata = {
  original: { id: 'verification.provenance-original', name: '来源甲：原始页面和主题', version: '1.2.3', author: '原始作者甲', license: '甲许可：可保留署名再分享', description: '本机生成的空白页面与纯数值主题。' },
  reshared: { id: 'verification.provenance-reshared', name: '来源乙：采用后再次制作', version: '2.3.4', author: '再制作作者乙', license: '乙许可：保留上游作者与许可', description: '安装采用甲包后直接制作，无须先解除关联。' },
  detached: { id: 'verification.provenance-detached', name: '来源丁：解除关联后再制作', version: '3.4.5', author: '解除关联作者丁', license: '丁许可：继续保留完整来源', description: '解除管理后，页面和零值主题仍保留来源。' },
  unrelated: { id: 'verification.provenance-unrelated', name: '无关包：未采用的数值主题', version: '9.8.7', author: '无关作者戊', license: '无关许可：不应混入其他内容的来源', description: '安装到接收方，但不采用也不分享。' },
} satisfies Record<string, ExtensionMetadata>;

export const provenancePages = ['say', 'save'] as const;
export const provenanceThemes = ['dialogueHeight', 'dialogueOpacity'] as const;
export const provenanceGraphName = '可再分享的普通蓝图';
export const provenanceStyleName = '可再分享的节点外观';
export const provenanceViewport = { x: .125, y: .125, width: .375, height: .625, fit: 'contain' } satisfies StageViewport;
export const provenanceSaveInputName = '保存页收到的来源说明';
export const provenanceSaveInputValue = '这份原生保存页来自甲包。';
export const provenanceSaveInterface = {
  version: 1,
  inputs: [{ id: 'source_note', direction: 'input', name: provenanceSaveInputName, dataType: 'string', required: false, defaultValue: provenanceSaveInputValue }],
  outputs: [],
} satisfies UiPageInterface;
export const provenancePrivateText = '甲作者的私人剧情不进入任何分享包。';
export const provenanceStories = {
  middle: ['乙的故事仍由乙自己书写。', '这一页翻过之后，乙继续自己的旅程。'],
  recipient: ['丙在渡口等待自己的船。', '丙收好船票，继续自己的故事。'],
  final: ['最终接收方打开自己的信。', '最终接收方继续自己的故事。'],
} as const;
export const provenanceSceneColors = [[34, 96, 192], [87, 150, 43], [168, 61, 112], [194, 105, 39]] as const;

export function createProvenanceAuthor(): Project {
  const project = createProject('来源甲的隔离制作工程');
  project.id = 'qa_provenance_author';
  project.schemaVersion = 5;
  project.width = 1280; project.height = 720;
  project.ui.dialogueHeight = .45; project.ui.dialogueOpacity = 0;
  project.ui.pages = { say: { layout: 'native', showQuickMenu: false, stageViewport: structuredClone(provenanceViewport) }, save: { layout: 'native' } };
  project.ui.pageInterfaces = { 'ui:save': structuredClone(provenanceSaveInterface) };
  project.ui.flowStyles = [{ id: 'provenance_style', name: provenanceStyleName, style: { fontSize: 29, textColor: '#f5f5f5', background: '#23735c', align: 'right' } },
    { id: 'private_style', name: '甲未分享的外观', style: { fontSize: 18, background: '#d52444' } }];
  const graph = createBlueprintGraph('function', provenanceGraphName);
  graph.id = 'provenance_graph';
  project.blueprints.push(graph, createBlueprintGraph('function', '甲未分享的蓝图'));
  project.variables.push({ id: 'author_private', name: '甲的私人剧情变量', type: 'number', initial: 29, persistent: true });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage'); passage.lines[0].text = provenancePrivateText;
  return project;
}

export function createProvenanceRecipient(role: keyof typeof provenanceStories): Project {
  const project = createProject({ middle: '乙的独立工程', recipient: '丙的独立工程', final: '最终接收方的独立工程' }[role]);
  project.id = 'qa_provenance_' + role;
  project.width = 1280; project.height = 720;
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', dialogueOpacity: 1 };
  project.ui.background = '#000000'; project.ui.dialogueHeight = .25; project.ui.dialogueOpacity = .8;
  project.ui.pages = { say: { layout: 'native', showQuickMenu: false }, save: { layout: 'native' } };
  project.variables.push({ id: 'provenance_progress', name: '本作自己的剧情进度', type: 'number', initial: 7, persistent: false });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = provenanceStories[role].map((text, index) => ({ id: index === 0 ? 'provenance_first' : 'provenance_second', text, actions: [] }));
  return project;
}

export function provenanceSelection(project: Project): ExtensionSelection {
  const graph = project.blueprints.find(item => item.name === provenanceGraphName);
  const style = project.ui.flowStyles?.find(item => item.name === provenanceStyleName);
  assert.ok(graph && style, '普通蓝图与外观必须保留为可选择的资源。');
  return { pages: [...provenancePages], blueprints: [graph.id], themes: [...provenanceThemes], flowStyles: [style.id] };
}

export function provenanceNarrative(project: Project) {
  return { nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, entryId: project.entryId, characters: project.characters, variables: project.variables };
}

export function originFields(origin: ExtensionOrigin): ExtensionOrigin {
  return { id: origin.id, name: origin.name, version: origin.version, author: origin.author, license: origin.license };
}

export function assertProvenanceSources(resource: { sources?: ExtensionOrigin[] }, expected: readonly ExtensionOrigin[]) {
  const sorted = (sources: readonly ExtensionOrigin[]) => sources.map(originFields).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(sorted(resource.sources ?? []), sorted(expected), '来源编号、名称、版本、作者、许可必须完整且不能夹带无关包。');
  assert.equal(new Set((resource.sources ?? []).map(origin => JSON.stringify(originFields(origin)))).size, resource.sources?.length ?? 0, '同一来源不能重复。');
}

export function assertProvenancePackage(source: ExtensionSource, expected: readonly ExtensionOrigin[]) {
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.equal(contents.resources.length, 6);
  assert.deepEqual(source.manifest.provides.map(item => item.kind).sort(), ['blueprint', 'flowStyle', 'page', 'page', 'theme', 'theme']);
  for (const resource of contents.resources) assertProvenanceSources(resource, [...expected, source.manifest]);
  assert.equal(source.project.schemaVersion, 9);
  assert.deepEqual(source.project.assets, []); assert.deepEqual(source.manifest.files, []); assert.deepEqual(source.manifest.bindings, []);
  assert.deepEqual(source.project.variables, []); assert.deepEqual(source.project.characters, []); assert.deepEqual(source.project.ui.components, []);
  assert.deepEqual(source.project.ui.pages?.say?.stageViewport, provenanceViewport);
  assert.equal(source.project.ui.dialogueHeight, .45); assert.equal(source.project.ui.dialogueOpacity, 0);
  assert.equal(source.project.ui.pageInterfaces?.['ui:save']?.inputs[0]?.defaultValue, provenanceSaveInputValue);
  assert.deepEqual(source.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => line.text) : []), ['']);
  assert.ok(!JSON.stringify(source.project).includes(provenancePrivateText));
  assert.ok(!JSON.stringify(source.project).includes('甲未分享的'));
  return contents;
}

export function assertProvenanceAdopted(project: Project) {
  assert.deepEqual(project.ui.components, []);
  assert.deepEqual(project.ui.pages?.say?.stageViewport, provenanceViewport);
  assert.equal(project.ui.dialogueHeight, .45); assert.equal(project.ui.dialogueOpacity, 0);
  const input = project.ui.pageInterfaces?.['ui:save']?.inputs.find(item => item.name === provenanceSaveInputName);
  assert.ok(input); assert.equal(input.dataType, 'string'); assert.equal(input.defaultValue, provenanceSaveInputValue);
  assert.ok(project.blueprints.some(item => item.name === provenanceGraphName));
  assert.ok(project.ui.flowStyles?.some(item => item.name === provenanceStyleName));
}

export async function writeProvenanceScene(project: Project, directory: string) {
  const image = new PNG({ width: project.width, height: project.height });
  for (let row = 0; row < image.height; row++) for (let column = 0; column < image.width; column++) {
    const offset = (row * image.width + column) * 4;
    image.data.set(provenanceSceneColors[Math.floor(column * 4 / image.width)], offset); image.data[offset + 3] = 255;
  }
  const relative = 'assets/provenance-scene.png';
  await fs.mkdir(path.dirname(path.join(directory, relative)), { recursive: true });
  await fs.writeFile(path.join(directory, relative), PNG.sync.write(image));
  project.assets.push({ id: 'provenance_scene', name: '接收方自己生成的舞台背景', kind: 'image', category: 'scene', path: relative, width: project.width, height: project.height });
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ kind: 'background', assetId: 'provenance_scene', transition: 'none' });
}

export const provenanceDigest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');

export async function createProvenanceRun(root: string, surface: 'editor' | 'runtime') {
  const parent = path.resolve(root, 'artifacts/extension-provenance-2026-11-25', surface);
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  assert.equal((await fs.realpath(output)).toLowerCase(), path.resolve(output).toLowerCase(), '本轮验收目录不能经过链接。');
  return { output, scratch: path.join(output, 'scratch') };
}

export async function cleanProvenanceScratch(root: string, output: string, scratch: string) {
  const result: { removed: string[]; absent: string[]; errors: { path: string; error: string }[] } = { removed: [], absent: [], errors: [] };
  const resolvedRun = await fs.realpath(path.resolve(output));
  const relative = path.relative(path.resolve(root, 'artifacts/extension-provenance-2026-11-25'), resolvedRun);
  assert.match(relative, /^(?:editor|runtime)[\\/]run-[^\\/]+$/);
  const target = path.resolve(scratch);
  assert.equal(target.toLowerCase(), path.join(resolvedRun, 'scratch').toLowerCase(), '只能清理本轮新建 run 下明确的 scratch 绝对路径。');
  try {
    const actual = await fs.realpath(target);
    assert.equal(actual.toLowerCase(), target.toLowerCase(), 'scratch 不能经过链接离开本轮目录。');
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 });
    result.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') result.absent.push(target);
    else result.errors.push({ path: target, error: String(error) });
  }
  await fs.writeFile(path.join(resolvedRun, 'cleanup.json'), JSON.stringify(result, null, 2));
  return result;
}
