import { blueprintPin } from '../../src/core/blueprint';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { addProjectGraphs, projectGraphs } from '../../src/core/project-resources';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { sameProjectValue } from '../../src/core/project-history';
import { compareExtensionVersions } from '../../src/core/extensions';
import { maxBlueprintInputs, type BlueprintGraph, type Project, type UiComponent } from '../../src/core/model';
import { uiActionInfo } from '../../src/core/ui-action-authoring';
import { uiBehaviorDefinitionProblem, type UiBehaviorTargetKind } from '../../src/core/ui-behavior-definition';
import { materializeUiBehaviorRouteNodesInPlace } from '../../src/core/ui-behavior-graph';
import { resolveUiControllerPage, uiControllerActionLabel } from '../../src/core/ui-controller-routes';
import { uiControllerSlotSource, type UiControllerSlotSource } from '../../src/core/ui-controller-schema';
import { componentName, uiPageNames } from '../../src/core/ui-names';
import { migrateBundledUiObjects } from './bundled-ui-objects';
import { bundledDialoguePresentationId } from './bundled-ui-routes';
import { hungryLambLocal, hungryLambPages, hungryLambVisualRouteVersion } from './hungry-lamb-interface';
import { refreshUnifiedImageContent } from './unified-image-content';

type LambPage = typeof hungryLambPages[number];
export const hungryLambLogicId = (page: LambPage) => `hl_logic_${page.toLowerCase()}`;
const mediaIds = { main: 'hl_title_music', say: 'hl_say_continue_indicator' } as const;

function migratePageLogic(project: Project, page: LambPage) {
  const parts = project.ui.components.filter(part => part.page === page);
  const byId = new Map(parts.map(part => [part.id, part]));
  const graphId = hungryLambLogicId(page), existing = projectGraphs(project).find(graph => graph.id === graphId);
  const owners = parts.filter(part => part.controller);
  const projection = resolveUiControllerPage(project, parts, `ui:${page}`);
  if (projection.problems.length) throw new Error(`${uiPageNames[page]}页的原始接线无效：${projection.problems.map(problem => problem.message).join('；')}`);
  if (existing && !owners.length && parts.some(part => part.scriptBehaviors?.some(behavior => behavior.definition && behavior.graphId === graphId))) return;
  if (existing || owners.length !== 1 || owners[0].controller?.openSlots?.length) throw new Error(`${uiPageNames[page]}页没有唯一完整的原版控制器，不能自动迁移。`);
  const owner = owners[0];
  const routes = owner.controller!.routes;
  if (!routes.length || routes.length > maxBlueprintInputs) throw new Error(`${uiPageNames[page]}页的接线项数量不能转换为组件。`);
  const name = `饿殍 · ${uiPageNames[page]}页逻辑`;
  const inputs: UiScriptBehavior['inputs'] = {};
  const definitions: Record<string, UiControllerSlotSource> = {}, targets: Record<string, UiBehaviorTargetKind> = {};
  const exposedInputs = routes.map((route, index) => {
    const target = byId.get(route.targetId)!;
    const key = `part_${index + 1}`;
    const label = componentName(target.objectId ? byId.get(target.objectId) ?? target : target);
    definitions[key] = uiControllerSlotSource(route);
    if (route.kind === 'stageDisplay') targets[key] = 'stageDisplay';
    else if (!target.objectRoot) targets[key] = target.kind;
    inputs[key] = { source: 'component', componentId: route.targetId };
    const purpose = route.kind === 'action' ? `${uiControllerActionLabel(project, route)}：${uiActionInfo[route.action].description}` : undefined;
    return { ...blueprintPin(key, label, 'input', 'component'), ...(purpose ? { description: purpose } : {}) };
  });
  const graph: BlueprintGraph = { id: graphId, kind: 'function', name, nodes: [], links: [], exposedInputs, exposedOutputs: [],
    description: `${uiPageNames[page]}页实际使用的按钮操作、系统显示和数据接线。在蓝图的组件字段中编辑各项功能，在界面设计的同名对象上重新连接目标。`,
    componentDefinition: { version: 1, routes: definitions, targets } };
  const problem = uiBehaviorDefinitionProblem(graph);
  if (problem) throw new Error(`${name}：${problem}`);
  delete owner.controller;
  owner.name = name;
  (owner.scriptBehaviors ??= []).push({ id: `${graphId}_mount`, graphId, definition: true, event: 'show', inputs });
  addProjectGraphs(project, graph);
  const next = resolveUiControllerPage(project, project.ui.components.filter(part => part.page === page), `ui:${page}`);
  const after = new Map(next.components.map(part => [part.id, part]));
  const changed = projection.components.filter(part => part.id !== owner.id)
    .find(part => !sameProjectValue(part, after.get(part.id)));
  if (next.problems.length || changed || next.stageObjectId !== projection.stageObjectId) {
    throw new Error(`${name}迁移后的功能与原版不同：${next.problems[0]?.message ?? changed?.id ?? '演出区域'}`);
  }
}

function migratePageMedia(project: Project) {
  const { ui } = project;
  const attach = (page: 'main' | 'say', name: string, media: Pick<UiComponent, 'pageAudio' | 'dialogueIndicator'>) => {
    const owner = ui.components.find(part => part.page === page && part.objectRoot && part.scriptBehaviors?.some(item => item.graphId === hungryLambLogicId(page)));
    const id = mediaIds[page];
    if (!owner || ui.components.some(part => part.id === id)) throw new Error(`没有可安全挂载“${name}”的${uiPageNames[page]}页逻辑对象。`);
    ui.components.push({ id, name, page, kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, objectId: owner.id, ...media });
  };
  if (!ui.components.some(part => part.page === 'main' && part.pageAudio)) {
    if (!project.assets.some(asset => asset.id === ui.menuMusicId && asset.kind === 'audio')) throw new Error('饿殍来源工程缺少有效的标题音乐。');
    attach('main', '标题音乐', { pageAudio: { version: 1, assetId: ui.menuMusicId, loop: true, volume: 1, fadeIn: ui.menuMusicFade ?? .3, fadeOut: 0, onClose: 'keep' } });
  }
  if (!ui.components.some(part => part.page === 'say' && part.dialogueIndicator)) {
    const target = resolveUiControllerPage(project, ui.components.filter(part => part.page === 'say'), 'ui:say').components.find(part => part.kind === 'text' && part.binding === 'dialogue');
    if (!target?.objectId || !project.assets.some(asset => asset.id === ui.continueIndicatorId && asset.kind === 'image')) throw new Error('饿殍来源工程缺少有效的对白正文或继续提示图标。');
    attach('say', '对白继续提示', { dialogueIndicator: { version: 1, targetId: target.id, assetId: ui.continueIndicatorId, width: ui.continueIndicatorWidth } });
  }
  delete ui.menuMusicId; delete ui.menuMusicFade; delete ui.continueIndicatorId; delete ui.continueIndicatorWidth;
}

export function migrateHungryLambPackage(source: Project, version = hungryLambLocal.version): Project {
  if (source.extensions?.installed.length || source.extensions?.adoptions.length || source.ui.activeInstanceId || source.ui.instances?.length) {
    throw new Error('只迁移无安装记录和其他界面方案的饿殍原版素材包或样品，不改写作者作品。');
  }
  const project = migrateBundledUiObjects(source);
  refreshUnifiedImageContent(project);
  for (const page of hungryLambPages) migratePageLogic(project, page);
  migratePageMedia(project);
  if (compareExtensionVersions(version, hungryLambVisualRouteVersion) >= 0) {
    const pageLogicIds = new Set([bundledDialoguePresentationId, ...hungryLambPages.map(hungryLambLogicId)]);
    for (const graph of project.blueprints) if (pageLogicIds.has(graph.id) && !graph.script && Object.keys(graph.componentDefinition?.routes ?? {}).length) {
      materializeUiBehaviorRouteNodesInPlace(graph);
    }
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}
