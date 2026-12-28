import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Boxes, Copy, ExternalLink, Plus, Timer, ToggleRight, Trash2, Workflow, X } from 'lucide-react';
import { actorKey } from '../core/actor-instance';
import type { UiScriptBehavior } from '../core/behavior-script-schema';
import { errorMessage } from '../core/error-message';
import { linePreviewSnapshot, type PreviewSelection, type PreviewStage } from '../core/line-preview';
import type { BlueprintGraph, Project } from '../core/model';
import { attachStoryObjectBlueprint, copyStoryObjectComponent, createStoryObjectBlueprint, createStoryObjectParameter,
  removeStoryObjectComponent, retargetStoryObject, writableStoryParameters } from '../core/story-object-authoring';
import { createStoryObjectLink, type StoryObjectLinkRequest } from '../core/story-object-link';
import { maxStoryComponents, maxStoryObjects, storyObjectKey, type StoryObjectTarget } from '../core/story-object-schema';
import { storyObjectDefinitions, storyObjectOptions, storyObjectProblems } from '../core/story-objects';
import { ComponentInstanceFields } from './ComponentInstanceFields';
import { storyEventNames } from './component-event-labels';
import type { Commit } from './editor';
import { GraphResourceOptions } from './GraphResourceOptions';
import { IconButton } from './IconButton';
import { ParameterNavigation } from './ParameterNavigation';
import { StoryObjectLinkFields } from './StoryObjectLinkFields';
import { StoryObjectTrace } from './StoryObjectTrace';
import { WorkbenchDialog } from './WorkbenchDialog';
import './game-runtime-editor.css';
import './story-object-dialog.css';

export interface StoryObjectDialogProps {
  project: Project;
  commit: Commit;
  openBlueprint: (id: string, selectedNodeId?: string) => void;
  close: () => void;
  nodeId?: string;
  lineId?: string;
  routeChoices?: PreviewSelection['routeChoices'];
  objectId?: string;
  componentId?: string;
  sceneTarget?: { sceneId: string; entityId: string };
  stage?: PreviewStage;
}

const groups = ['本句在场', '目标缺失', '已挂载', '场景', '角色', '道具'] as const;
const targetKinds = { scene: '场景', actor: '角色', visual: '道具' } as const;
const searchText = (text: string) => text.toLowerCase().replaceAll(/[\s·/]/gu, '');

function present(target: StoryObjectTarget, sceneId?: string, stage?: PreviewStage) {
  if (target.kind === 'scene') return target.sceneId === sceneId;
  if (!stage) return false;
  if (target.kind === 'visual') {
    const visual = stage.visuals.get(target.instanceId);
    return !!visual && !visual.blend?.exiting;
  }
  const key = actorKey(target);
  return stage.actors.get(key)?.characterId === target.characterId && !stage.pendingActorExits?.has(key);
}

function objectDirectory(project: Project, nodeId?: string, lineId?: string, stage?: PreviewStage, routeChoices?: PreviewSelection['routeChoices']) {
  const node = nodeId ? project.nodes.find(item => item.id === nodeId) : undefined;
  const position = node?.kind === 'passage' && lineId && node.lines.some(line => line.id === lineId) ? { nodeId: node.id, lineId, routeChoices } : undefined;
  const preview = stage ?? (position ? linePreviewSnapshot(project, position).after : undefined);
  const owners = new Map(project.storyObjects?.map(object => [storyObjectKey(object.target), object] as const));
  const hostLabels = new Map<string, string>();
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const problems = new Map<string, Set<string>>();
  for (const { objectId, graphId, message } of storyObjectProblems(project)) {
    const graph = graphId && graphs.get(graphId);
    const messages = problems.get(objectId) ?? new Set<string>();
    messages.add(graph ? `${graph.name} · ${message}` : message);
    problems.set(objectId, messages);
  }
  const options = storyObjectOptions(project).map(option => {
    const key = storyObjectKey(option.target);
    const object = owners.get(key);
    if (object) hostLabels.set(object.id, option.label);
    const group = option.missing ? '目标缺失' : present(option.target, node?.sceneId, preview) ? '本句在场'
      : object ? '已挂载' : targetKinds[option.target.kind];
    const messages = object ? [...problems.get(object.id) ?? []] : [];
    const names = object?.components.map(component => graphs.get(component.graphId)?.name) ?? [];
    const keywords = searchText([option.label, ...names].join(' '));
    const full = object ? object.components.length >= maxStoryComponents : owners.size >= maxStoryObjects;
    return { ...option, key, object, group, keywords, messages, full };
  });
  return { options, graphs, definitions: storyObjectDefinitions(project), position, hostLabels };
}

type DirectoryRow = ReturnType<typeof objectDirectory>['options'][number];

function CopyComponentFields({ component, graph, options, onCopy }: {
  component: UiScriptBehavior; graph: BlueprintGraph; options: DirectoryRow[];
  onCopy: (target: DirectoryRow, bindings: 'independent' | 'shared') => void;
}) {
  const [key, setKey] = useState('');
  const [shared, setShared] = useState(false);
  const target = options.find(option => option.key === key);
  const count = writableStoryParameters(component).size;
  const channels = graph.componentDefinition?.capabilities;
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { panel.current?.scrollIntoView({ block: 'nearest' }); }, [target]);
  if (!options.some(option => !option.full)) return <p role="status">请先添加其他对象，或为目标腾出组件位置。</p>;
  return <div className="story-component-copy" ref={panel}>
    <div className="story-link-row">
      <label className="story-link-wide">复制目标
        <select value={target?.key ?? ''} onChange={event => setKey(event.currentTarget.value)}>
          <option value="">选择其他对象…</option>
          {groups.map(group => {
            const rows = options.filter(option => option.group === group);
            return rows.length > 0 && <optgroup key={group} label={group}>{rows.map(row =>
              <option key={row.key} value={row.key} disabled={row.full}>{row.label}{row.full && '（已达上限）'}</option>)}</optgroup>;
          })}
        </select>
      </label>
      {count > 0 && <label>可写参数
        <select value={shared ? 'shared' : 'independent'} onChange={event => setShared(event.currentTarget.value === 'shared')}>
          <option value="independent">新建副本（{count}）</option>
          <option value="shared">共用原参数</option>
        </select>
      </label>}
      <button type="button" className="primary" disabled={!target || target.full}
        onClick={() => target && onCopy(target, shared ? 'shared' : 'independent')}>确认复制</button>
    </div>
    <p>共用组件定义，字段可单独修改。{(!!channels?.emits?.length || !!channels?.receives?.length) && '新实例沿用原有收发消息。'}
      {target?.object?.components.some(item => item.graphId === graph.id) && '目标已使用此定义，将再添加一个实例。'}</p>
  </div>;
}

export function StoryObjectDialog(props: StoryObjectDialogProps) {
  const { project, objectId, componentId, nodeId, lineId } = props;
  return <StoryObjectEditor key={JSON.stringify([project.id, objectId, componentId, nodeId, lineId, props.sceneTarget])} {...props} />;
}

function StoryObjectEditor({ project, commit, openBlueprint, close, nodeId, lineId, routeChoices, objectId, componentId, stage, sceneTarget }: StoryObjectDialogProps) {
  const { options, graphs, definitions, position, hostLabels } = useMemo(() => objectDirectory(project, nodeId, lineId, stage, routeChoices), [project, nodeId, lineId, stage, routeChoices]);
  const [selection, setSelection] = useState(() => {
    const initial = objectId ? options.find(option => option.object?.id === objectId)
      : componentId ? options.find(option => option.object?.components.some(component => component.id === componentId))
      : sceneTarget ? options.find(option => option.key === storyObjectKey({ kind: 'scene', ...sceneTarget }))
      : options.find(option => option.group === '本句在场') ?? options[0];
    return { key: initial?.key, objectId: initial?.object?.id };
  });
  const [focusId, setFocusId] = useState(componentId);
  const [copyId, setCopyId] = useState<string>();
  const [query, setQuery] = useState('');
  const [graphId, setGraphId] = useState('');
  const [replacementKey, setReplacementKey] = useState('');
  const [error, setError] = useState('');
  const activeRow = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const navigateParameter = useContext(ParameterNavigation);
  const tracked = selection.objectId && options.find(option => option.object?.id === selection.objectId);
  const selected = tracked || options.find(option => option.key === selection.key);
  const selectedKey = selected?.key;
  const object = selected?.object;
  const replacements = selected?.missing ? options.filter(option => !option.missing && !option.object) : [];
  const replacement = replacements.find(option => option.key === replacementKey);
  const focused = object?.components.find(component => component.id === focusId)?.id;
  const choice = definitions.find(graph => graph.id === graphId);
  const search = searchText(query);
  const matches = options.filter(option => option.keywords.includes(search));
  const full = !!selected?.full;

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey, selected?.group]);

  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [selectedKey]);

  useLayoutEffect(() => {
    if (!focused) return;
    const card = panel.current?.querySelector<HTMLElement>(`[data-story-component="${CSS.escape(focused)}"]`);
    card?.scrollIntoView({ block: 'nearest' });
    card?.focus({ preventScroll: true });
  }, [focused]);

  const select = (key: string, ownerId?: string, mountId?: string) => {
    setSelection({ key, objectId: ownerId });
    setFocusId(mountId);
    setCopyId(undefined);
    setGraphId('');
    setReplacementKey('');
    setError('');
  };
  const showBlueprint = (id: string, selectedNodeId?: string) => {
    close();
    openBlueprint(id, selectedNodeId);
  };
  const update = (label: string, edit: (draft: Project) => void, separate = true) => {
    try {
      const result = commit(label, draft => {
        if (draft.id !== project.id) throw new Error('工程已切换，请重新选择对象。');
        edit(draft);
      }, { separate });
      setError(result === false ? '未能应用修改，请检查当前工程。' : '');
      return result !== false;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  };
  const retarget = () => {
    if (!object || !replacement) return;
    if (update('重新指定在场对象', draft => retargetStoryObject(draft, object.id, replacement.target))) {
      setQuery('');
      select(replacement.key, object.id);
    }
  };
  const linkObjects = (request: StoryObjectLinkRequest) => {
    let created: { mountId: string; variableId: string } | undefined;
    if (update('创建对象联动', draft => {
      const link = createStoryObjectLink(draft, request);
      created = { mountId: link.sender.behavior.id, variableId: link.variableId };
    })) {
      setFocusId(undefined);
      return created;
    }
  };
  const add = (kind: 'blueprint' | 'timer' | 'presence' | 'reuse') => {
    if (!selected || selected.missing || full || kind === 'reuse' && !choice) return;
    const labels = { blueprint: '新建在场蓝图', timer: '新建在场计时器', presence: '新建在场开关', reuse: '复用在场蓝图' };
    let addedId = '';
    if (update(labels[kind], draft => {
      const added = kind === 'reuse' ? attachStoryObjectBlueprint(draft, selected.target, graphId)
        : createStoryObjectBlueprint(draft, selected.target, kind);
      addedId = added.behavior.id;
    })) {
      setGraphId('');
      setFocusId(addedId);
    }
  };
  const editComponent = (component: UiScriptBehavior, label: string, edit: (current: UiScriptBehavior) => void, separate = true) => {
    if (!object) return;
    update(label, draft => {
      const owner = draft.storyObjects?.find(item => item.id === object.id);
      const current = owner?.components.find(item => item.id === component.id);
      if (!current || current.graphId !== component.graphId) throw new Error('在场组件已变化，请重新选择。');
      edit(current);
    }, separate);
  };
  const copyComponent = (component: UiScriptBehavior, target: DirectoryRow, bindings: 'independent' | 'shared') => {
    if (!object || target.full) return;
    const source = { objectId: object.id, componentId: component.id, graphId: component.graphId };
    let ownerId = '', mountId = '';
    if (update('复制在场组件', draft => {
      const added = copyStoryObjectComponent(draft, source, target.target, bindings);
      ownerId = added.object.id;
      mountId = added.behavior.id;
    })) {
      setQuery('');
      select(target.key, ownerId, mountId);
    }
  };

  return <WorkbenchDialog label="在场组件" onCancel={close} isolateEscape projectShortcuts>
    <div className="dialog story-object-dialog">
      <header className="dialog-header">
        <h2><Boxes size={18} aria-hidden="true" />在场组件</h2>
        <small>Ctrl+Z 撤销 · Ctrl+S 保存</small>
        <IconButton title="关闭在场组件" onClick={close}><X size={17} /></IconButton>
      </header>
      <p>对象事件跟随本句指令执行一次。在场组件随对象进入而启动，离开时停止，可以跨多句生效。</p>
      {error && <p role="alert">{error}</p>}
      <div className="story-object-layout">
        <nav aria-label="在场对象" className="story-object-directory">
          <input type="search" data-dialog-initial aria-label="搜索在场对象" placeholder="搜索场景、角色、道具或组件" value={query} onChange={event => setQuery(event.currentTarget.value)} />
          <div className="story-object-list">
            {groups.map(group => {
              const rows = matches.filter(option => option.group === group);
              if (!rows.length) return null;
              return <section key={group} aria-label={group}><h3>{group}</h3>
                {rows.map(row => <button key={row.key} type="button" ref={row === selected ? activeRow : undefined} data-story-target={row.key}
                  aria-label={row.label} aria-pressed={row === selected} onClick={() => select(row.key, row.object?.id)}>
                  <span>{row.label}</span>
                  {!!row.messages.length && <AlertTriangle size={14} aria-label="需要检查" />}
                  {row.object && <small title={`已添加 ${row.object.components.length} 个组件`}>{row.object.components.length}</small>}
                </button>)}
              </section>;
            })}
            {!matches.length && <p role="status">没有匹配的对象</p>}
          </div>
        </nav>
        <section className="story-object-inspector compact-parameters" aria-label="在场组件设置" ref={panel} data-story-object={object?.id}>
          {!selected ? <p role="status">请选择场景、角色或道具。</p> : <>
            <h3>{selected.label}</h3>
            {!!selected.messages.length && <ul className="game-runtime-problems" role="status">{selected.messages.map(message => <li key={message}>{message}</li>)}</ul>}
            {selected.missing && object && (replacements.length ? <>
              <p>重新指定会一起移动这 {object.components.length} 个组件，保留原来的参数关联。</p>
              <div className="story-object-reuse">
                <select aria-label="重新指定目标" value={replacement?.key ?? ''} onChange={event => setReplacementKey(event.currentTarget.value)}>
                  <option value="">选择尚未挂载组件的目标…</option>
                  {replacements.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
                </select>
                <button type="button" className="small-button" disabled={!replacement} onClick={retarget}>确认重新指定</button>
              </div>
            </> : <p>没有可重新指定的空闲目标。</p>)}
            {object && position && <StoryObjectTrace project={project} selected={position} object={object} graphs={graphs} hostLabels={hostLabels} openBlueprint={showBlueprint} />}
            <StoryObjectLinkFields project={project} sender={selected} options={options} graphs={graphs} full={full}
              create={linkObjects} openBlueprint={showBlueprint} onSelect={(key, ownerId, mountId) => {
                setQuery('');
                select(key, ownerId, options.find(option => option.key === key)?.missing ? undefined : mountId);
              }} />
            {!selected.missing && <>
              <div className="story-object-create">
                <button type="button" className="small-button" disabled={full} onClick={() => add('blueprint')}><Workflow size={14} />新建在场蓝图</button>
                <button type="button" className="small-button" disabled={full} onClick={() => add('timer')}><Timer size={14} />新建在场计时器</button>
                <button type="button" className="small-button" disabled={full} onClick={() => add('presence')}><ToggleRight size={14} />新建在场开关</button>
              </div>
              <p>{full ? '已达数量上限，请先移除组件。' : '计时器每秒记录累计在场秒数。开关自动关联「是否在场」参数，进入时为真，离开时为假。'}</p>
              {!!definitions.length && <div className="story-object-reuse">
                <select aria-label="复用已有蓝图" value={choice?.id ?? ''} disabled={full} onChange={event => setGraphId(event.currentTarget.value)}>
                  <option value="">复用已有蓝图…</option>
                  <GraphResourceOptions project={project} graphs={definitions} paths />
                </select>
                <button type="button" className="small-button" disabled={!choice || full} onClick={() => add('reuse')}><Plus size={14} />添加组件</button>
              </div>}
            </>}
            <ParameterNavigation.Provider value={navigateParameter && (id => { close(); navigateParameter(id); })}>
              {object?.components.map(component => {
                const graph = graphs.get(component.graphId);
                const title = graph?.name ?? '蓝图已缺失';
                const events = graph?.componentDefinition?.events ?? [];
                return <article key={component.id} className="game-runtime-component" aria-label={title} tabIndex={-1} data-story-component={component.id}>
                  <header>
                    <h4>{title}</h4>
                    <div className="game-runtime-actions">
                      <label><input type="checkbox" aria-label={`启用${title}`} data-project-history="true" checked={component.enabled !== false} onChange={event => {
                        const enabled = event.currentTarget.checked;
                        editComponent(component, '切换在场组件状态', current => { if (enabled) delete current.enabled; else current.enabled = false; });
                      }} />启用</label>
                      {graph && !graph.script && <button type="button" className="small-button" title="修改蓝图会影响所有使用它的对象" onClick={() => showBlueprint(graph.id)}><ExternalLink size={13} />打开蓝图</button>}
                      {graph && !selected.missing && <button type="button" className="small-button" aria-expanded={copyId === component.id}
                        onClick={() => setCopyId(copyId === component.id ? undefined : component.id)}><Copy size={13} />复制到…</button>}
                      <IconButton title={`移除${title}`} onClick={() => update('移除在场组件', draft => removeStoryObjectComponent(draft, object.id, component.id))}><Trash2 size={14} /></IconButton>
                    </div>
                  </header>
                  {graph && !selected.missing && copyId === component.id && <CopyComponentFields component={component} graph={graph}
                    options={options.filter(option => !option.missing && option.key !== selected.key)}
                    onCopy={(target, bindings) => copyComponent(component, target, bindings)} />}
                  {graph && graph.componentDefinition?.version === 2 && <>
                    {!!events.length && <ul className="game-runtime-event-list" aria-label="在场组件事件">{events.map(event => <li key={event.id}>
                      {storyEventNames[event.event] ?? '不支持的事件'}{event.event === 'timer' ? ` · 每 ${event.intervalSeconds ?? 1} 秒` : event.message ? ` · ${event.message}` : ''}
                    </li>)}</ul>}
                    <ComponentInstanceFields project={project} graph={graph} instance={component} runtimeObjectId={object.id}
                      onCreateParameter={fieldId => update('新建并关联在场组件参数', draft => createStoryObjectParameter(draft, object.id, component.id, graph.id, fieldId))}
                      edit={(_id, label, change) => editComponent(component, label, change, false)} />
                  </>}
                </article>;
              })}
            </ParameterNavigation.Provider>
          </>}
        </section>
      </div>
    </div>
  </WorkbenchDialog>;
}
