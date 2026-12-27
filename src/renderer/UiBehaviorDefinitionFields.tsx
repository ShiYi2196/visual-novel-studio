import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { BlueprintGraph, Project } from '../core/model';
import { setUiBehaviorDefinition, uiBehaviorDefinitionProblem, uiBehaviorTargetKinds } from '../core/ui-behavior-definition';
import { projectGraphs } from '../core/project-resources';
import { storyObjectLabel } from '../core/story-objects';
import { requireProjectFormat, uiPolishProjectFormat } from '../core/project-format';
import { needsUiBehaviorRouteProjection, syncUiBehaviorGraphFromRoutes } from '../core/ui-behavior-graph';
import { uiControllerRouteKey } from '../core/ui-controller-routes';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { Field, IconButton } from './components';
import { UiControllerSourceSelect, uiControllerSourceLabel } from './UiControllerSourceSelect';
import { BlueprintMemberName, blueprintMemberNameProblem } from './BlueprintMembers';
import { behaviorImplementation, behaviorTargetName, setUiBehaviorPinRoute, uiBehaviorRouteChoices, type UiBehaviorKind } from './ui-behavior-authoring';
import { ComponentDefinitionEditor } from './ComponentDefinitionEditor';
import { UiActionModuleFields } from './UiActionModuleFields';
import type { Commit } from './editor';

export function UiBehaviorDefinitionFields({ project, graph, commit }: { project: Project; graph: BlueprintGraph; commit: Commit }) {
  const [notice, setNotice] = useState(''), [chosenPage, setChosenPage] = useState('');
  const definition = graph.componentDefinition;
  const initialPage = Object.values(definition?.routes ?? {}).find(source => 'pageId' in source);
  const pageId = chosenPage || (initialPage && 'pageId' in initialPage ? initialPage.pageId : 'ui:say');
  const pages = useMemo(() => definition ? uiPages(project) : [], [project, definition]);
  const choices = useMemo(() => definition && graph.exposedInputs.some(pin => pin.dataType === 'component') ? uiBehaviorRouteChoices(project, pageId) : [], [project, pageId, graph.exposedInputs, definition]);
  const storyOwners = useMemo(() => {
    if (!definition) return [];
    return project.storyObjects?.filter(object => object.components.some(component => component.graphId === graph.id)) ?? [];
  }, [project.storyObjects, graph.id, definition]);
  const firstStoryOwner = useMemo(() => storyOwners.length ? storyObjectLabel(project, storyOwners[0].target) : undefined, [project, storyOwners]);
  if (graph.kind !== 'function' || graph.native || graph.uiPageId || graph.uiInstanceId || graph.timeline || graph.timelineComponent || graph.performanceKind || graph.visualComposition || graph.compositionContainer) return null;
  if (graph.actionModule) return <UiActionModuleFields project={project} graph={graph} commit={commit} />;
  const enabled = !!definition, pins = graph.exposedInputs.filter(pin => pin.dataType === 'component');
  const owners = definition && project.gameRuntime?.objects.filter(object => object.components.some(mount => mount.behavior?.graphId === graph.id));
  const ownerType = firstStoryOwner ? owners?.length ? '常驻与在场组件' : '在场组件' : owners?.length ? '常驻组件' : undefined;
  const issue = uiBehaviorDefinitionProblem(graph), oldFields = [...new Set([...Object.keys(definition?.targets ?? {}), ...Object.keys(definition?.routes ?? {})])].filter(id => !pins.some(pin => pin.id === id));
  const changeDefinition = (label: string, edit: (draft: Project, current: BlueprintGraph) => void) => {
    try {
      let issue = '';
      const changed = commit(label, draft => {
        try {
          if (draft.id !== project.id) throw new Error('工程已切换，请重新选择定义。');
          const current = projectGraphs(draft).find(item => item.id === graph.id);
          if (!current || current.kind !== 'function' || current.native) throw new Error('此函数已删除或不再可编辑。');
          edit(draft, current);
        } catch (error) { issue = error instanceof Error ? error.message : String(error); throw error; }
      });
      setNotice(changed === false ? issue || '没有保存本次修改。' : '');
      return changed !== false;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const syncCanvas = (draft: Project, current: BlueprintGraph) => {
    syncUiBehaviorGraphFromRoutes(current);
    if (current.nodes.some(node => node.type === 'uiComponentRoute')) requireProjectFormat(draft, uiPolishProjectFormat);
  };
  return <section className="ui-component-definition" aria-label={`${ownerType ?? '界面组件'}定义`} data-ui-behavior-definition={graph.id}>
    {ownerType ? <div className="field-hint" title={owners?.map(object => object.name).join('、')}>
      <strong>{ownerType}</strong> · 已挂载到
      {!!owners?.length && <>「{owners[0].name}」{owners.length > 1 && `等 ${owners.length} 个常驻对象`}</>}
      {!!owners?.length && firstStoryOwner && '和'}
      {firstStoryOwner && <>「{firstStoryOwner}」{storyOwners.length > 1 && `等 ${storyOwners.length} 个在场对象`}</>}。修改蓝图会影响所有使用它的实例。
    </div> : <Field label="作为界面组件"><input type="checkbox" aria-label="作为界面组件" checked={enabled} onChange={event => {
      const next = event.currentTarget.checked;
      changeDefinition(next ? '发布界面组件定义' : '取消界面组件定义', draft => { setUiBehaviorDefinition(draft, graph.id, next); });
    }} /></Field>}
    {enabled && <>{!ownerType && <p className="field-hint">{behaviorImplementation(graph)} · {graph.exposedInputs.length} 个实例字段</p>}
      {definition?.version === 2 && <ComponentDefinitionEditor project={project} graph={graph} commit={commit} />}
      {needsUiBehaviorRouteProjection(graph) && <><p className="field-hint">画布正在预览已有的页面功能；仅查看不会更改工程格式。</p><button type="button" className="small-button" onClick={() => changeDefinition('同步生成画布节点', syncCanvas)}>同步生成画布节点</button></>}
      {graph.script && graph.exposedInputs.length > 0 && <details><summary>实例字段名称</summary>{graph.exposedInputs.map(pin => <Field key={pin.id} label={pin.id}><BlueprintMemberName value={pin.name} label={`${pin.id}的显示名称`} problem={value => blueprintMemberNameProblem(value, graph.exposedInputs, pin.id)} onCommit={value => changeDefinition('修改脚本字段显示名称', (_draft, current) => {
        const field = current.exposedInputs.find(item => item.id === pin.id && item.dataType === pin.dataType), problem = blueprintMemberNameProblem(value, current.exposedInputs, pin.id);
        if (!field || !current.componentDefinition || problem) throw new Error(problem ?? '字段已变化，请重新选择。');
        field.name = value;
      })} /></Field>)}</details>}
      {pins.length > 0 && <Field label="浏览页面功能" hint="仅筛选可选功能，不更改实例所在页面或已经配置的字段。"><select aria-label="浏览页面功能" value={pageId} onChange={event => setChosenPage(event.currentTarget.value)}>
        {!pages.some(page => page.id === pageId) && <option value={pageId} disabled>原页面已不存在 · {pageId}</option>}
        {pages.map(page => <option key={page.id} value={page.id}>{page.name}{page.disabled ? '（已停用）' : ''}</option>)}
      </select></Field>}
      {pins.map(pin => { const route = definition?.routes?.[pin.id]; return <fieldset className="ui-definition-pin" key={pin.id}><legend>{pin.name}</legend>
        <Field label="页面功能"><UiControllerSourceSelect label={`${pin.name}的页面功能`} value={route ? uiControllerRouteKey(route) : ''} choices={choices} empty="不接页面功能 · 由脚本或蓝图控制" unavailable={route ? `${uiControllerSourceLabel(project, route)}（不在所选页面的功能清单内）` : undefined} onChange={key => changeDefinition('修改组件字段页面功能', (draft, current) => { setUiBehaviorPinRoute(draft, current, pin.id, pageId, key); syncCanvas(draft, current); })} /></Field>
        <Field label="目标类型"><select aria-label={`${pin.name}的目标类型`} value={definition?.targets?.[pin.id] ?? ''} onChange={event => {
        const kind = event.currentTarget.value as UiBehaviorKind | '';
        changeDefinition('修改组件字段目标类型', (_draft, current) => {
          if (!current.componentDefinition || !current.exposedInputs.some(item => item.id === pin.id && item.dataType === 'component')) throw new Error('组件定义或该字段已变化。');
          if (kind) (current.componentDefinition.targets ??= {})[pin.id] = kind;
          else if (current.componentDefinition.targets) { delete current.componentDefinition.targets[pin.id]; if (!Object.keys(current.componentDefinition.targets).length) delete current.componentDefinition.targets; }
        });
      }}><option value="">{route ? '匹配所选页面功能' : '不限类型'}</option>{uiBehaviorTargetKinds.map(kind => <option key={kind} value={kind}>{behaviorTargetName(kind)}</option>)}</select></Field>
      </fieldset>; })}
      {!!oldFields.length && <div className="ui-behavior-preserved"><strong>已删除或已改类型的字段</strong><dl>{oldFields.map(id => { const kind = definition?.targets?.[id], route = definition?.routes?.[id]; return <div key={id}><dt>{id}</dt><dd>{[kind && behaviorTargetName(kind), route && uiControllerSourceLabel(project, route)].filter(Boolean).join(' · ')}</dd><IconButton title={`清除失效的字段配置：${id}`} onClick={() => changeDefinition('清除失效字段配置', (draft, current) => {
        if (!current.componentDefinition || current.exposedInputs.some(pin => pin.id === id && pin.dataType === 'component')) throw new Error('字段已恢复，请重新检查。');
        for (const key of ['targets', 'routes'] as const) {
          const values = current.componentDefinition[key];
          if (values) { delete values[id]; if (!Object.keys(values).length) delete current.componentDefinition[key]; }
        }
        syncCanvas(draft, current);
      })}><Trash2 size={13} /></IconButton></div>; })}</dl></div>}
    </>}
    {(notice || issue) && <p role="alert" className="field-hint">{notice || issue}</p>}
  </section>;
}
