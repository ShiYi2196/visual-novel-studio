import { draftExtension, shareableBlueprints, shareableFlowStyles, shareablePages, type ExtensionDraft, type ExtensionMetadata, type ExtensionSelection } from '../../src/core/extension-authoring';
import { extensionThemeSlots } from '../../src/core/extension-theme';
import { createProject, effectiveUiTheme, type Project } from '../../src/core/model';
import { isTimelineResource, projectGraphs } from '../../src/core/project-resources';
import { uiPageMediaComponents } from '../../src/core/ui-page-media';
import { historyTemplateAssets } from '../../src/core/template-history';
import { templateFlowFontId, templateVoiceArtworkAssetIds } from '../../src/core/template-repairs';

export interface AihongExtensionPlan {
  kind: 'interface' | 'performance';
  selection: ExtensionSelection;
  metadata: ExtensionMetadata;
  draft: ExtensionDraft;
}

export interface AihongExtensionMetadata {
  version?: string;
  author?: string;
}

export const aihongCompatibilityAssetIds = [...new Set([templateFlowFontId, ...historyTemplateAssets, ...templateVoiceArtworkAssetIds])];

const localLicense = '仅用于本机制作、使用与验证。原作图片、字体、音乐等素材的权利属于各自权利人；尚未确认再分发授权，不随编辑器发行，不用于公开分发。';

function planInterface(project: Project, metadata: ExtensionMetadata): AihongExtensionPlan {
  const pages = shareablePages(project);
  if (!pages.length) throw new Error('源工程没有可分享的页面，请明确选择包含《哀鸿》界面的普通工程。');
  const theme = effectiveUiTheme(project.ui);
  const migratedMusic = !theme.menuMusicId && pages.some(page => page.slot === 'main') && uiPageMediaComponents(project, 'ui:main').some(component => component.pageAudio);
  const migratedIndicator = !theme.continueIndicatorId && pages.some(page => page.slot === 'say') && uiPageMediaComponents(project, 'ui:say').some(component => component.dialogueIndicator);
  const themes = extensionThemeSlots.filter(slot => (slot !== 'menuMusic' || !migratedMusic) && (slot !== 'continueIndicator' || !migratedIndicator));
  const selection = { pages: pages.map(page => page.slot), blueprints: [], themes, flowStyles: shareableFlowStyles(project).map(style => style.id) };
  return checkedPlan({ kind: 'interface', selection, metadata }, project);
}

function checkedPlan(plan: Omit<AihongExtensionPlan, 'draft'>, project: Project): AihongExtensionPlan {
  const draft = draftExtension(project, plan.selection, plan.metadata);
  if (!draft.contents || !draft.manifest) throw new Error(`${plan.metadata.name}无法制作：\n${draft.problems.join('\n')}`);
  return { ...plan, draft };
}

export function planAihongExtensions(project: Project, options: AihongExtensionMetadata = {}, interfaceOnly = false): AihongExtensionPlan[] {
  const common = { author: options.author ?? '本机制作', license: localLicense };
  const main = planInterface(project, { ...common, version: options.version ?? '1.0.1', id: 'local.aihong-interface', name: '哀鸿·界面', description: '源工程中可分享的页面、页面交互、基础主题和节点外观预设。页面分别采用，示例剧情留在源工程。' });
  if (interfaceOnly) return [main];
  const offered = new Set(shareableBlueprints(project).map(graph => graph.id));
  const performances = projectGraphs(project).filter(graph => offered.has(graph.id) && (graph.kind === 'effect' || isTimelineResource(graph)));
  if (!performances.length) throw new Error('源工程没有可复用的演出蓝图或时间轴，请选择保留章节演出预设的普通工程。');
  return [main, checkedPlan({ kind: 'performance', selection: { pages: [], blueprints: performances.map(graph => graph.id) },
    metadata: { ...common, version: options.version ?? '1.0.0', id: 'local.aihong-performance', name: '哀鸿·章节演出', description: '可复用的演出蓝图与时间轴，以及它们实际使用的素材和子蓝图。独立添加，不接管作品的界面或示例剧情。' } }, project)];
}

export function createAihongCompatibilityProject(source: Project): Project {
  const assets = new Map(source.assets.map(asset => [asset.id, asset]));
  const missing = aihongCompatibilityAssetIds.filter(id => !assets.has(id));
  if (missing.length) throw new Error(`源工程缺少旧工程兼容素材：${missing.join('、')}。请选择保存了这些历史素材的普通工程，或省略 --compatibility。`);
  const project = createProject('哀鸿·旧工程兼容资源');
  Object.assign(project, { id: 'project_aihong_compatibility', version: '1.0.0', width: source.width, height: source.height,
    resourceSettings: { importMode: 'copy', directory: 'assets', syncFolders: false },
    chapters: [{ id: 'compat_aihong_chapter', name: '兼容资源' }], scenes: [{ id: 'compat_aihong_scene', chapterId: 'compat_aihong_chapter', name: '兼容资源' }], entryId: 'compat_aihong_start',
    nodes: [
      { kind: 'start', id: 'compat_aihong_start', sceneId: 'compat_aihong_scene', name: '开始', x: 40, y: 120, next: 'compat_aihong_end' },
      { kind: 'end', id: 'compat_aihong_end', sceneId: 'compat_aihong_scene', name: '结束', x: 300, y: 120 },
    ],
  });
  project.assets = aihongCompatibilityAssetIds.map(id => {
    const original = assets.get(id)!;
    if (original.kind !== 'font' && original.kind !== 'image' || original.spine) throw new Error(`兼容素材“${original.name}”必须是普通字体或图片。`);
    if (original.externalPath || Object.keys(original.externalFiles ?? {}).length) throw new Error(`兼容素材“${original.name}”仍引用工程外的文件，请选择素材已在工程内的来源，或省略 --compatibility。`);
    const { sourcePath: _source, externalPath: _external, externalFiles: _files, ...asset } = original;
    return structuredClone(asset);
  });
  return project;
}
