import { Boxes, Volume2 } from 'lucide-react';
import { addGameRuntimeBuiltin, addGameRuntimeObject, gameRuntimeBuiltinNames, gameRuntimeComponentGraphProblem, gameRuntimeProblems } from '../core/game-runtime';
import { gameRuntimeGraphExecutionProblem } from '../core/game-runtime-dispatch';
import { gameRuntimeAuthoringBuiltinTypes, type GameRuntimeObject } from '../core/game-runtime-schema';
import { gameRuntimeDisplayComponents, gameRuntimeVolumeRows } from '../core/game-runtime-volume-authoring';
import { isGameRuntimeVolume } from '../core/game-runtime-bindings';
import { GameRuntimeVolumeList } from './GameRuntimeVolumeList';
import { makeId, type BlueprintGraph, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiRuntimeComponentName } from '../core/ui-object-inventory';
import { RuntimeComponentCard } from './GameRuntimeLogicEditor';
import type { UiInspectorCard } from './UiComponentCardList';
import type { UiBuiltinMenuItem } from './UiComponentMenu';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { Commit } from './editor';
import { ComponentDefinitionMenu } from './ComponentDefinitionMenu';

const builtinDescriptions = { audioSettings: '控制总音量、音乐、音效、环境音和语音。', windowSettings: '关联全屏状态与窗口尺寸。', dialogueSettings: '关联文字速度、自动播放、跳过与对白透明度。', characterVolumeList: '用列表设置各角色的音量或关联参数。' };

export function gameRuntimeObjectCards(project: Project, pageId: string, root: UiComponent, commit: Commit, onParameter?: (id: string) => void, onDefinition?: (id: string) => void) {
  if (pageId !== project.gameRuntime?.pageId || !root.objectRoot || root.parentId) return;
  const owner = project.gameRuntime.objects.find(object => object.uiObjectId === root.id);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const definitions = [...graphs.values()].filter(graph => !gameRuntimeComponentGraphProblem(graph) && !gameRuntimeGraphExecutionProblem(graph, graphs));
  const edit = (label: string, change: (object: GameRuntimeObject, draft: Project) => void, separate = true): false | undefined => commit(label, draft => {
    if (!draft.gameRuntime || draft.gameRuntime.pageId !== pageId) throw new Error('常驻画布已变化。');
    const target = draft.ui.customPages.find(page => page.id === pageId)?.components.find(component => component.id === root.id);
    if (!target?.objectRoot || target.parentId || target.editor?.locked) throw new Error('当前对象无法挂载常驻组件。');
    const existing = draft.gameRuntime.objects.find(object => object.uiObjectId === root.id);
    const object = existing ?? addGameRuntimeObject(draft, target.name?.trim() || '常驻对象');
    if (!existing) object.uiObjectId = target.id;
    change(object, draft);
  }, { separate }) === false ? false : undefined;
  const full = (owner?.components.length ?? 0) >= 32 || !owner && project.gameRuntime.objects.length >= 128;
  const builtins: UiBuiltinMenuItem[] = gameRuntimeAuthoringBuiltinTypes.filter(type => type !== 'characterVolumeList' || !owner?.components.some(isGameRuntimeVolume)).map(type => ({
    id: `runtime:${type}`, name: gameRuntimeBuiltinNames[type], ariaLabel: `添加${gameRuntimeBuiltinNames[type]}组件`, keywords: '常驻 游戏 设置', description: builtinDescriptions[type],
    problem: full ? '常驻对象或组件数量已达上限。' : undefined,
    select: () => edit('添加' + gameRuntimeBuiltinNames[type], (object, draft) => { addGameRuntimeBuiltin(draft, object.id, type); }),
  }));
  const attach = (graph: BlueprintGraph) => {
    if (full) return '常驻对象或组件数量已达上限。';
    return edit('添加常驻组件', (object, draft) => {
      const current = new Map(projectGraphs(draft).map(graph => [graph.id, graph])), graphNow = current.get(graph.id);
      if (!graphNow) throw new Error('组件定义已不存在。');
      const problem = gameRuntimeComponentGraphProblem(graphNow) ?? gameRuntimeGraphExecutionProblem(graphNow, current);
      if (problem) throw new Error(problem);
      const id = makeId('gamecomponent');
      const event = graphNow.componentDefinition?.version === 2 ? graphNow.componentDefinition.events?.[0]?.event : undefined;
      object.components.push({ id, behavior: { id, graphId: graphNow.id, version: 2, definition: true, event: event ?? 'show', inputs: {} } });
    });
  };
  const problems = owner?.components.length ? gameRuntimeProblems(project).filter(problem => problem.objectId === owner.id) : [];
  const cards: UiInspectorCard[] = owner && gameRuntimeDisplayComponents(owner).map((component, index) => {
    if (isGameRuntimeVolume(component)) return { id: 'runtime:volumes', title: '角色音量管理', render: handle => <div data-runtime-mount={component.id}>
      <UiPropertyGroup id="runtime-volumes" title="角色音量管理" summary={`${gameRuntimeVolumeRows(owner).length}个角色`} icon={handle ?? <Volume2 size={14} />} searchKeywords={['角色 音量 常驻', ...project.characters.map(character => character.name)]} lazy={false} defaultOpen>
        <GameRuntimeVolumeList project={project} object={owner} edit={edit} onParameter={onParameter} />
      </UiPropertyGroup></div> };
    const graph = component.behavior && graphs.get(component.behavior.graphId);
    const title = uiRuntimeComponentName(component, graph);
    return { id: 'runtime:' + component.id, title, render: handle => <div className="ui-card-shell" data-runtime-mount={component.id}>
      <UiPropertyGroup id={'runtime-' + component.id} title={title} icon={handle ?? <Boxes size={14} />} searchKeywords={['常驻', ...Object.keys(component.builtin?.fields ?? {})]} lazy={false}>
        <RuntimeComponentCard project={project} object={owner} component={component} graph={graph || undefined}
          problems={problems.filter(problem => problem.componentId === component.id).map(problem => problem.message)} inline
          onOpenParameters={onParameter} onOpenDefinition={onDefinition} canMoveUp={index > 0} canMoveDown={index + 1 < owner.components.length}
          edit={(label, change, separate) => edit(label, object => { const mount = object.components.find(item => item.id === component.id); if (mount) change(mount); }, separate)}
          remove={() => edit('移除常驻组件', object => { object.components = object.components.filter(item => item.id !== component.id); })}
          move={direction => edit('调整常驻组件顺序', object => {
            const from = object.components.findIndex(item => item.id === component.id), to = from + direction;
            if (from >= 0 && to >= 0 && to < object.components.length) object.components.splice(to, 0, ...object.components.splice(from, 1));
          })} />
      </UiPropertyGroup><div className="ui-card-header-menu"><ComponentDefinitionMenu project={project} graph={graph || undefined} graphId={component.behavior?.graphId} title={title} /></div></div> };
  }) || [];
  return { builtins, definitions, attach, cards };
}
