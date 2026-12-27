import assert from 'node:assert/strict';
import { installDefaultBackgroundSource } from '../../src/core/audio-source-defaults';
import { availableBlueprintName } from '../../src/core/blueprint-names';
import { placePackage, type PackageResource } from '../../src/core/extension-package';
import { samePage, setAdoptedPage, visiblePage, type ManagedPage } from '../../src/core/extension-pages';
import { unknownPackageContent, type InstalledExtension, type ProjectExtensions } from '../../src/core/extension-state';
import { createProject, makeId, type Project, type UiComponent } from '../../src/core/model';
import { latestProjectFormat, projectFormatVersion } from '../../src/core/project-format';
import { projectGraphs } from '../../src/core/project-resources';
import { parseProject } from '../../src/desktop/project-store';
import { migrateBundledUiObjects } from './bundled-ui-objects';
import { configureSampleBackgroundMusic } from './sample-audio-source';
import { updateTemplateRouteDefinitions } from './template-audio-repair';

type WorkSource = Omit<Project, 'ui'> & {
  ui: Omit<Project['ui'], 'menuMusicId' | 'menuMusicFade'> & { menuMusicId?: string; menuMusicFade?: number };
};

function musicGraph(project: Project, assetId: string, fade: number) {
  assert.ok(typeof assetId === 'string' && Number.isFinite(fade) && fade >= 0, '标题音乐或淡入秒数无效。');
  const host = createProject();
  host.assets = project.assets;
  const play = configureSampleBackgroundMusic(host, 'ui:main', assetId, fade);
  const graph = host.blueprints.find(item => item.nodes.includes(play));
  assert.ok(graph && graph.uiPageId === 'ui:main' && graph.uiInstanceId === 'base', '无法创建独立的标题显示事件图。');
  return graph;
}

function installTitleMusic(project: Project, menuMusicId: string, menuMusicFade = .3) {
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '游戏运行时常驻对象', objects: [] };
  const source = installDefaultBackgroundSource(project, makeId);
  const graph = musicGraph(project, menuMusicId, menuMusicFade);
  graph.name = availableBlueprintName(project, graph.name);
  project.blueprints.push(graph);
  return { menuMusicId, menuMusicFade, sourceId: source.id, graphId: graph.id };
}

function convertMusicOffer(project: Project, installation: InstalledExtension) {
  const resource = installation.resources.find(item => item.kind === 'theme' && String(item.slot) === 'menuMusic');
  if (!resource) return;
  assert.ok(resource.kind === 'theme' && !resource.local && !resource.previous && !installation.development,
    '扩展标题音乐已有采用、修改或开发来源，无法自动转换还原记录。');
  const { slot, baseline, ...identity } = resource;
  const offered = installation.manifest.provides.find(item => item.id === resource.id);
  assert.ok(offered?.kind === 'theme' && offered.slot === slot && installation.idMap[resource.id] === resource.projectId,
    '扩展标题音乐与来源清单不匹配。');
  assert.ok(baseline.assetId && Object.keys(baseline).every(key => key === 'assetId' || key === 'value'), '扩展音乐含有未知设置。');
  assert.ok(installation.resources.some(item => item.kind === 'asset' && item.projectId === baseline.assetId && item.baseline.kind === 'audio'),
    '扩展音乐缺少原始音频基准。');
  assert.ok(!projectGraphs(project).some(graph => graph.id === resource.projectId), '扩展标题音乐的编号已被蓝图占用。');

  const fade = baseline.value ?? .3;
  const graph = musicGraph(project, baseline.assetId, fade);
  delete graph.uiPageId;
  delete graph.uiInstanceId;
  graph.kind = 'function';
  graph.id = resource.projectId;
  graph.name = availableBlueprintName(project, resource.name);
  graph.nodes[0].name = '开始';
  for (const node of graph.nodes) {
    const key = `${resource.id}/node/${node.type}`;
    assert.ok(!Object.hasOwn(installation.idMap, key), `扩展已有同名节点记录 ${key}。`);
    installation.idMap[key] = node.id;
  }
  installation.manifest.provides[installation.manifest.provides.indexOf(offered)] = { kind: 'blueprint', id: offered.id, name: offered.name };
  installation.resources[installation.resources.indexOf(resource)] = { ...identity, kind: 'blueprint', baseline: structuredClone(graph) };
  project.blueprints.push(graph);
  return {
    packageId: installation.id, offered, resource, graphId: graph.id, fade,
    notice: `「${installation.name}」的独立标题音乐主题已退役。已转为同编号的「${graph.name}」函数蓝图，需显式调用，原主题的采用和恢复操作无法保留。`,
  };
}

function convertWayfarer(project: Project, installation: InstalledExtension) {
  const pages = installation.resources.filter(item => item.kind === 'page');
  const host = createProject();
  host.ui.pages = {};
  for (const page of pages) {
    const { baseline } = page;
    assert.ok(!page.local && !baseline.logic && !baseline.prefabInstances && !baseline.pageInterface,
      `「${page.name}」含有额外的页面状态，无法按行旅原始布局转换。`);
    host.ui.pages[page.slot] = baseline.settings;
    const prefix = `${page.id}/control/`;
    for (const component of baseline.components) {
      const source = Object.keys(installation.idMap).find(key => key.startsWith(prefix) && installation.idMap[key] === component.id);
      assert.ok(source && !component.parentId && !component.objectId && !component.objectRoot && !component.controller && !component.scriptBehaviors,
        `无法还原行旅页面的独立控件 ${component.id}。`);
      host.ui.components.push({ ...component, id: source.slice(prefix.length) });
    }
  }

  const converted = migrateBundledUiObjects(host);
  const resources: PackageResource[] = pages.map(page => ({
    kind: 'page', id: page.id, name: page.name, slot: page.slot,
    content: { ...page.baseline, components: converted.ui.components.filter(component => component.page === page.slot) },
  }));
  for (const graph of converted.blueprints) {
    graph.name = availableBlueprintName(project, `行旅 · ${graph.name}`);
    resources.push({ kind: 'blueprint', id: graph.id, name: graph.name, graph });
  }
  const placed = placePackage({ project: converted, manifest: installation.manifest }, { resources, bindings: [], gameData: [], problems: [] }, {
    idFor: key => installation.idMap[key] ??= makeId('ext'), variables: new Map(),
  });
  for (const item of placed) {
    if (item.kind === 'page') {
      const page = pages.find(page => page.projectId === item.projectId)!;
      page.baseline = item.baseline;
    } else {
      assert.ok(item.kind === 'blueprint' && item.baseline.componentDefinition?.version === 2);
      installation.resources.push({ ...item, baselineVersion: installation.version });
      project.blueprints.push(structuredClone(item.baseline));
    }
  }
  return {
    packageId: installation.id, pages: pages.map(page => page.id), addedDefinitions: converted.blueprints.map(graph => graph.id),
    notice: installation.manifest.project === unknownPackageContent
      ? `「${installation.name}」旧记录的原包哈希为全零。页面按作品内的安装基准转换，无法核实原发行包。` : undefined,
  };
}

type FirstWayfarer = Omit<InstalledExtension, 'manifest' | 'resources'> & {
  manifest: Omit<InstalledExtension['manifest'], 'formatVersion' | 'project' | 'provides' | 'files'> & {
    formatVersion: 1;
    resources: (Pick<ManagedPage, 'id' | 'name' | 'kind' | 'slot'> & { components: { id: string }[] })[];
  };
  resources: (Omit<ManagedPage, 'name' | 'baseline' | 'local'> & { baseline: UiComponent[] })[];
};
type FirstExampleExtensions = Omit<ProjectExtensions, 'formatVersion' | 'installed'> & { formatVersion: 1; installed: FirstWayfarer[] };

function upgradeExampleExtensions(state: FirstExampleExtensions): ProjectExtensions {
  const [entry] = state.installed;
  assert.ok(state.installed.length === 1 && entry.id === 'studio.wayfarer' && entry.version === '1.0.0'
    && entry.manifest.formatVersion === 1 && entry.resources.length === 2 && state.adoptions.length === 2,
    '只能转译已核对的行旅 1.0.0 双页示例。');
  const { resources: offers, ...manifest } = entry.manifest;
  const provides = offers.map(({ id, name, kind, slot }) => ({ id, name, kind, slot }));
  const resources = entry.resources.map(({ baseline, ...page }): ManagedPage => {
    const offer = offers.find(item => item.id === page.id && item.kind === 'page' && item.slot === page.slot);
    assert.ok(offer && (page.slot === 'say' || page.slot === 'choice'), `行旅页面 ${page.id} 缺少相应的清单条目。`);
    assert.deepEqual(baseline.map(component => component.id), offer.components.map(component => entry.idMap[`${page.id}/control/${component.id}`]),
      `行旅页面 ${page.id} 的控件来源和基准不一致。`);
    return { ...page, name: offer.name, baseline: { components: baseline, settings: { layout: 'custom' } } };
  });
  return { ...state, formatVersion: 2, installed: [{ ...entry, resources,
    manifest: { ...manifest, formatVersion: 2, provides, files: [], project: unknownPackageContent },
  }] };
}

function convertAdoptedWayfarer(project: Project, state: ProjectExtensions) {
  const [entry] = state.installed;
  const pages = entry.resources.filter(resource => resource.kind === 'page');
  for (const page of pages) {
    const adoption = state.adoptions.find(item => item.packageId === entry.id && item.resourceId === page.id
      && item.slot === page.slot && item.schemeId === 'base');
    assert.ok(adoption, `行旅页面 ${page.id} 缺少基础方案采用记录。`);
    assert.deepEqual(adoption.previous, { components: [], positions: [], maskedIds: [] }, `行旅页面 ${page.id} 有额外的还原内容。`);
    assert.ok(samePage(visiblePage(project, adoption.schemeId, page.slot), page.baseline),
      `行旅页面 ${page.id} 已有本地编辑，不能用安装基准覆盖。`);
  }
  const changes = convertWayfarer(project, entry);
  for (const page of pages) setAdoptedPage(project, 'base', page);
  return { ...changes, originalFormat: 1, formatVersion: 2,
    notice: '行旅 1.0.0 的首版记录没有原包哈希。已按安装基准转换两张采用页，使用格式 2 的未知哈希标记。',
  };
}

function convertWorkObjects(work: Project) {
  const title = work.blueprints.find(graph => graph.uiPageId === 'ui:main' && graph.uiInstanceId === 'base');
  assert.ok(title, '未找到作品原有的标题事件图。');
  const links = title.links;
  const constants = links.filter(link => link.toPinId === 'componentId');
  for (const link of constants) {
    const from = title.nodes.find(node => node.id === link.fromNodeId);
    const to = title.nodes.find(node => node.id === link.toNodeId);
    assert.ok(from?.type === 'literal' && link.fromPinId === 'value' && from.properties.value === 'ai_title_animation'
      && from.pins.some(pin => pin.id === 'value' && pin.dataType === 'component')
      && links.filter(other => other.fromNodeId === from.id).length === 1
      && to && (to.type === 'getUiProperty' || to.type === 'setUiProperty') && to.properties.property === 'visible'
      && to.properties.componentId === undefined && to.properties.propertyWrites === undefined,
      `标题图连线 ${link.id} 不是独立的可见性常量，无法无损重接。`);
    to.properties.componentId = from.properties.value;
  }
  title.links = links.filter(link => !constants.includes(link));
  const project = migrateBundledUiObjects(work);
  const migrated = project.blueprints.find(graph => graph.id === title.id)!;
  const rewired = constants.map(link => {
    const from = migrated.nodes.find(node => node.id === link.fromNodeId)!;
    const to = migrated.nodes.find(node => node.id === link.toNodeId)!;
    const owner = project.ui.components.find(component => component.id === from.properties.value)?.objectId;
    assert.ok(owner && to.properties.componentId === owner, `标题动画的可见性未转到对象 ${link.id}。`);
    from.properties.value = owner;
    delete to.properties.componentId;
    return { linkId: link.id, owner };
  });
  assert.deepEqual(migrated.links, title.links, '迁移器修改了标题图的其他连线。');
  migrated.links = links;
  for (const graph of project.blueprints) {
    if (!work.blueprints.some(original => original.id === graph.id)) graph.name = availableBlueprintName(work, graph.name);
  }
  return { project, rewired };
}

function checkComponents(before: UiComponent[], after: UiComponent[]) {
  const retained = new Set(after.map(component => component.id));
  assert.equal(retained.size, after.length, '转换后出现重复的界面标识。');
  for (const component of before) assert.ok(retained.has(component.id), `未保留界面组件 ${component.id}。`);
  for (const component of after) assert.ok(component.objectRoot || component.objectId, `控件 ${component.id} 尚未转换。`);
}

function checkExtensions(before: ProjectExtensions, after: ProjectExtensions) {
  assert.deepEqual(after.adoptions, before.adoptions, '扩展采用状态发生变化。');
  assert.deepEqual(after.credits, before.credits, '扩展署名记录发生变化。');
  assert.deepEqual(after.installed.map(entry => entry.id), before.installed.map(entry => entry.id), '扩展安装记录发生变化。');
  for (const [index, entry] of before.installed.entries()) {
    const next = after.installed[index];
    const { provides, ...manifest } = entry.manifest;
    assert.partialDeepStrictEqual(next.manifest, manifest, `扩展 ${entry.id} 的原包信息发生变化。`);
    assert.partialDeepStrictEqual(next.idMap, entry.idMap, `扩展 ${entry.id} 的原有标识映射发生变化。`);
    assert.deepEqual(next.manifest.provides.map(item => item.id), provides.map(item => item.id), `扩展 ${entry.id} 的清单条目发生变化。`);
    for (const resource of entry.resources) {
      const retained = next.resources.find(item => item.id === resource.id);
      const label = `${entry.id} / ${resource.id}`;
      assert.ok(retained && retained.projectId === resource.projectId && retained.baselineVersion === resource.baselineVersion,
        `扩展资源丢失或身份变化 ${label}。`);
      assert.deepEqual(retained.sources, resource.sources, `扩展资源来源发生变化 ${label}。`);
      assert.deepEqual(retained.attribution, resource.attribution, `扩展资源署名发生变化 ${label}。`);
      if (resource.kind === 'page' && retained.kind === 'page') checkComponents(resource.baseline.components, retained.baseline.components);
      if (resource.kind === 'asset' || resource.kind === 'flowStyle') assert.deepEqual(retained, resource, `扩展素材或样式发生变化 ${label}。`);
    }
  }
}

export function importWorkUi(input: unknown) {
  const original = input as WorkSource;
  projectFormatVersion.parse(original.schemaVersion);
  const { ui, extensions, ...content } = structuredClone(original);
  const { menuMusicId, menuMusicFade = .3, ...layout } = ui;
  assert.ok(menuMusicId, '缺少作品原有的标题音乐。');
  assert.ok(!original.gameRuntime && !original.runtimeExtensions?.length && !layout.instances?.length && !layout.customPages.length,
    '作品已有常驻对象、运行扩展、方案或自定义页，需要单独核对。');
  assert.ok(!extensions || extensions.formatVersion === 2 && !extensions.adoptions.length
    && extensions.installed.every(entry => entry.resources.every(resource => !('previous' in resource))),
    '扩展格式或采用状态已变化，无法安全拆分作品与扩展基准。');

  const routes = updateTemplateRouteDefinitions([content.blueprints, layout]);
  const storedRoutes = updateTemplateRouteDefinitions([extensions?.installed]);
  assert.deepEqual(routes.definitions, storedRoutes.definitions, '作品和扩展的旧组件定义不对应。');
  const { project, rewired } = convertWorkObjects({ ...content, ui: layout });
  const extensionChanges = [];
  if (extensions) {
    for (const entry of extensions.installed) {
      const music = convertMusicOffer(project, entry);
      if (music) extensionChanges.push(music);
      if (entry.id === 'studio.wayfarer') extensionChanges.push(convertWayfarer(project, entry));
    }
    project.extensions = extensions;
  }
  const title = installTitleMusic(project, menuMusicId, menuMusicFade);
  const copy = finishCopy(original, project);
  return { project: copy.project, changes: { ...copy.changes, title: { ...title, rewired }, routes, storedRoutes, extensionChanges } };
}

export function importExampleUi(input: unknown) {
  const { extensions, ...work } = input as Omit<WorkSource, 'extensions'> & { extensions: ProjectExtensions | FirstExampleExtensions };
  projectFormatVersion.parse(work.schemaVersion);
  const firstEdition = extensions.formatVersion === 1;
  const original: WorkSource = { ...work, extensions: firstEdition ? upgradeExampleExtensions(extensions) : extensions };
  const { ui, extensions: state, ...content } = structuredClone(original);
  const { menuMusicId, menuMusicFade, ...layout } = ui;
  assert.ok(state && state.formatVersion === 2, '示例扩展记录格式不匹配。');
  assert.ok(!content.runtimeExtensions?.length && !layout.instances?.length && !layout.customPages.length && !content.gameRuntime,
    '示例已有其他运行时或页面配置，需要核对后再转换。');
  assert.ok(menuMusicId || menuMusicFade === undefined, '示例只配置了淡入秒数，缺少标题音乐。');
  const routes = updateTemplateRouteDefinitions([content.blueprints, layout]);
  const flat = layout.components.filter(component => !component.objectId && !component.objectRoot).length;
  let project: Project = { ...content, ui: layout, extensions: state };
  const extensionChanges = [];
  if (firstEdition) {
    extensionChanges.push(convertAdoptedWayfarer(project, state));
  } else {
    assert.ok(!state.installed.length && !state.adoptions.length, '对照示例已有新增扩展记录，需要核对采用状态。');
    if (flat) project = migrateBundledUiObjects(project);
  }
  const title = menuMusicId ? installTitleMusic(project, menuMusicId, menuMusicFade) : undefined;
  const copy = finishCopy(original, project);
  if (!flat) assert.deepEqual(copy.project.ui.components, layout.components, '已对象化的示例页面在转换中发生变化。');
  return { project: copy.project, changes: { ...copy.changes, flat, title, routes, extensionChanges } };
}

function finishCopy(original: WorkSource, project: Project) {
  project.id = makeId('project');
  project.schemaVersion = latestProjectFormat;

  const candidate = JSON.parse(JSON.stringify(project)) as Project;
  const parsed = parseProject(candidate).project;
  assert.partialDeepStrictEqual(parsed, candidate);
  checkComponents(original.ui.components, parsed.ui.components);
  if (original.extensions) checkExtensions(original.extensions, parsed.extensions!);
  for (const graph of original.blueprints) {
    const converted = parsed.blueprints.find(item => item.id === graph.id);
    assert.ok(converted, `未保留蓝图 ${graph.name}。`);
    assert.deepEqual(converted.links, graph.links, `蓝图「${graph.name}」的原始连线发生变化。`);
    assert.deepEqual(converted.nodes.map(node => node.id), graph.nodes.map(node => node.id), `蓝图「${graph.name}」的节点身份发生变化。`);
  }
  for (const key of ['nodes', 'scriptText', 'characters', 'assets', 'contentBrowser', 'timelinePresets', 'gameFlow', 'chapters', 'scenes'] as const) {
    assert.deepEqual(parsed[key], original[key], `转换改变了 ${key}。`);
  }
  return {
    project: parsed,
    changes: {
      originalId: original.id, originalVersion: original.schemaVersion, projectId: parsed.id, schemaVersion: parsed.schemaVersion,
      components: { before: original.ui.components.length, after: parsed.ui.components.length },
    },
  };
}
