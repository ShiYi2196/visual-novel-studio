import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extensionCreditSchema, extensionManifestSchema, extensionOriginSchema, projectExtensionsSchema,
  type ExtensionCredit, type ExtensionOrigin, type ManagedExtensionResource,
} from '../src/core/extension-state';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import {
  checkProjectFormatError, extensionProvenanceVersionMessage, latestProjectFormat, pageAndBindingFormat, projectFormatVersion, UnsupportedProjectFormatError,
} from '../src/core/project-format';
import { parseProject } from '../src/desktop/project-store';

const origins: ExtensionOrigin[] = [
  { id: 'original.art', name: '原始素材', version: '1.0.0', author: '原作者', license: '保留原署名与许可' },
  { id: 'derived.page', name: '改编页面', version: '2.0.0', author: '改编作者', license: '保留改编署名与许可' },
];
const attribution = { name: '已采用版本', author: '直接作者', license: '直接来源许可' };

function managedProject(): Project {
  const project = createProject('来源记录测试');
  project.schemaVersion = 8;
  project.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  const media: Project['assets'][number] = { id: 'managed_media', name: '图片', kind: 'image', path: 'assets/media.png', width: 2, height: 2 };
  const graph: Project['blueprints'][number] = { id: 'managed_graph', name: '模块', kind: 'function', nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
  const style = { id: 'managed_style', name: '节点外观' };
  const common = { baselineVersion: '1.0.0', attribution: structuredClone(attribution) };
  const resources: ManagedExtensionResource[] = [
    { ...common, id: 'native', name: '原生页面', projectId: 'managed_page', kind: 'page', slot: 'say', baseline: { components: [], settings: { layout: 'native' } } },
    { ...common, id: 'graph', name: graph.name, projectId: graph.id, kind: 'blueprint', baseline: graph },
    { ...common, id: 'media', name: media.name, projectId: media.id, kind: 'asset', baseline: media },
    { ...common, id: 'height', name: '对白高度', projectId: 'managed_height', kind: 'theme', slot: 'dialogueHeight', baseline: { value: .4 } },
    { ...common, id: 'style', name: style.name, projectId: style.id, kind: 'flowStyle', baseline: style },
  ];
  const manifest = extensionManifestSchema.parse({ format: 'vns-extension', formatVersion: 2, id: 'current.package', name: '当前包', version: '2.0.0',
    author: '当前作者', license: '当前包许可', description: '', dependencies: [], bindings: [], project: 'a'.repeat(64), files: [],
    provides: [{ kind: 'page', id: 'native', name: '原生页面', slot: 'say' }, { kind: 'blueprint', id: 'graph', name: graph.name },
      { kind: 'theme', id: 'height', name: '对白高度', slot: 'dialogueHeight' }, { kind: 'flowStyle', id: 'style', name: style.name }] });
  project.assets = [media]; project.blueprints = [graph]; project.ui.flowStyles = [style];
  project.extensions = { formatVersion: 2, installed: [{ id: manifest.id, name: manifest.name, version: manifest.version, manifest, bindings: {},
    idMap: Object.fromEntries(resources.map(resource => [resource.id, resource.projectId])), resources }], adoptions: [] };
  return project;
}

function expectVersionRefusal(project: Project) {
  assert.equal(pageAndBindingFormat(project), 9);
  const result = projectSchema.safeParse(project);
  assert.equal(result.success, false);
  assert.ok(!result.success);
  assert.ok(result.error.issues.some(issue => issue.path.join('.') === 'schemaVersion' && issue.message === extensionProvenanceVersionMessage));
  assert.throws(() => parseProject(project), error => error instanceof UnsupportedProjectFormatError && error.message === extensionProvenanceVersionMessage);
}

test('来源快照保留完整作者与许可，严格拒绝未知字段和不合法元数据', () => {
  assert.deepEqual(extensionOriginSchema.parse(origins[0]), origins[0]);
  const { author: _author, ...withoutAuthor } = origins[0];
  for (const value of [withoutAuthor, { ...origins[0], future: true }, { ...origins[0], id: '__proto__' }, { ...origins[0], id: 'Invalid.Package' },
    { ...origins[0], version: '01.0.0' }, { ...origins[0], name: '' }, { ...origins[0], author: '' }, { ...origins[0], license: '' }]) {
    assert.equal(extensionOriginSchema.safeParse(value).success, false, JSON.stringify(value));
  }
});

test('署名始终要求资源列表，页面地址与主题严格校验且页面最多 128 项', () => {
  const credit: ExtensionCredit = { ...origins[0], resourceIds: [], pages: [{ schemeId: 'base', slot: 'say' }], themes: ['dialogueHeight'] };
  assert.deepEqual(extensionCreditSchema.parse(credit), credit);
  const { resourceIds: _resourceIds, ...withoutResources } = credit;
  for (const value of [withoutResources, { ...credit, future: true }, { ...credit, pages: [{ schemeId: 'base', slot: 'say', future: true }] },
    { ...credit, pages: [{ schemeId: 'constructor', slot: 'say' }] }, { ...credit, pages: [{ schemeId: 'base', slot: 'unknown_page' }] },
    { ...credit, themes: ['unknown_theme'] }]) {
    assert.equal(extensionCreditSchema.safeParse(value).success, false, JSON.stringify(value));
  }
  const pages = Array.from({ length: 128 }, () => ({ schemeId: 'base', slot: 'say' }));
  assert.equal(extensionCreditSchema.safeParse({ ...credit, pages }).success, true);
  assert.equal(extensionCreditSchema.safeParse({ ...credit, pages: [...pages, pages[0]] }).success, false);
});

test('每种托管资源都接受最多 512 条祖先快照并拒绝未知快照字段', () => {
  const state = managedProject().extensions!;
  for (const [index, held] of state.installed[0].resources.entries()) {
    const withSources = (sources: unknown) => ({ ...state, installed: [{ ...state.installed[0],
      resources: state.installed[0].resources.map((resource, resourceIndex) => resourceIndex === index ? { ...resource, sources } : resource) }] });
    const sources = Array.from({ length: 512 }, () => structuredClone(origins[0]));
    assert.equal(projectExtensionsSchema.safeParse(withSources(sources)).success, true, held.kind);
    assert.equal(projectExtensionsSchema.safeParse(withSources([...sources, origins[0]])).success, false, held.kind);
    assert.equal(projectExtensionsSchema.safeParse(withSources([{ ...origins[0], future: true }])).success, false, held.kind);
  }
});

test('任意资源出现来源字段即要求格式 9，空来源列表也拒绝降级', () => {
  for (const [index, held] of managedProject().extensions!.installed[0].resources.entries()) {
    const project = managedProject();
    project.extensions!.installed[0].resources[index].sources = [];
    expectVersionRefusal(project);
    project.schemaVersion = 9;
    assert.equal(projectSchema.safeParse(project).success, true, held.kind);
  }
});

test('页面和纯数值主题的明确署名要求格式 9，空地址列表也不能降级', () => {
  const addresses: Pick<ExtensionCredit, 'pages' | 'themes'>[] = [
    { pages: [] }, { themes: [] }, { pages: [{ schemeId: 'base', slot: 'say' }], themes: ['dialogueHeight'] },
  ];
  for (const address of addresses) {
    const project = createProject(); project.schemaVersion = 8;
    project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...origins[0], resourceIds: [], ...address }] };
    expectVersionRefusal(project);
    project.schemaVersion = 9;
    assert.equal(projectSchema.safeParse(project).success, true);
  }
});

test('界面恢复草稿沿用来源格式保护，拒绝以较低版本保存空来源或地址列表', () => {
  const drafts = [managedProject(), managedProject(), managedProject()];
  drafts[0].extensions!.installed[0].resources[0].sources = [];
  drafts[1].extensions!.credits = [{ ...origins[0], resourceIds: [], pages: [] }];
  drafts[2].extensions!.credits = [{ ...origins[0], resourceIds: [], themes: [] }];
  for (const uiDraft of drafts) {
    const result = projectRecoveryOptionsSchema.safeParse({ uiDraft });
    assert.equal(result.success, false);
    assert.ok(!result.success);
    assert.ok(result.error.issues.some(issue => issue.path.join('.') === 'uiDraft.schemaVersion' && issue.message === extensionProvenanceVersionMessage));
    assert.throws(() => checkProjectFormatError(result.error), error => error instanceof UnsupportedProjectFormatError && error.message === extensionProvenanceVersionMessage);
    uiDraft.schemaVersion = 9;
    assert.equal(projectRecoveryOptionsSchema.safeParse({ uiDraft }).success, true);
  }
});

test('工程 JSON 往返保留祖先来源、直接作者版本、无控件页面与纯数值主题署名', () => {
  const source = managedProject(); source.schemaVersion = 9;
  const state = source.extensions!;
  for (const resource of state.installed[0].resources) resource.sources = structuredClone(origins);
  state.credits = [{ ...origins[0], resourceIds: [], pages: [{ schemeId: 'base', slot: 'say' }, { schemeId: 'night', slot: 'save' }],
    themes: ['dialogueHeight', 'dialogueOpacity'] }, { ...origins[1], resourceIds: ['managed_media', 'managed_graph', 'managed_style'] }];
  const opened = parseProject(JSON.parse(JSON.stringify(source))).project;
  assert.equal(opened.schemaVersion, 9); assert.equal(opened.extensions!.formatVersion, 2);
  assert.deepEqual(opened.extensions!.credits, state.credits);
  for (const resource of opened.extensions!.installed[0].resources) {
    assert.deepEqual(resource.sources, origins, resource.kind);
    assert.deepEqual(resource.attribution, attribution, resource.kind);
    assert.equal(resource.baselineVersion, '1.0.0', resource.kind);
  }
  assert.equal(opened.extensions!.installed[0].manifest.author, '当前作者');
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(opened))).project.extensions, opened.extensions);
});

test('未使用新来源字段的普通工程、旧署名和原有扩展仍维持旧格式', () => {
  const plain = createProject();
  assert.equal(plain.schemaVersion, 1); assert.equal(pageAndBindingFormat(plain), 1);
  assert.equal(projectSchema.safeParse(plain).success, true);
  plain.schemaVersion = 4;
  plain.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ ...origins[0], resourceIds: [] }] };
  assert.equal(pageAndBindingFormat(plain), 4); assert.equal(projectSchema.safeParse(plain).success, true);
  const managed = managedProject();
  assert.equal(pageAndBindingFormat(managed), 8); assert.equal(projectSchema.safeParse(managed).success, true);
  for (let schemaVersion = 1; schemaVersion <= latestProjectFormat; schemaVersion++) assert.equal(projectFormatVersion.safeParse(schemaVersion).success, true);
  assert.equal(projectFormatVersion.safeParse(latestProjectFormat + 1).success, false);
});
