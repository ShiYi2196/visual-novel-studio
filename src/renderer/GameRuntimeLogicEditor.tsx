import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, AudioLines, Boxes, Code2, ExternalLink, Gamepad2, Monitor, Plus, Trash2, Volume2, Captions } from 'lucide-react';
import { addGameRuntimeBuiltin, addGameRuntimeObject, convertPlayerSettingsToGameRuntime, gameRuntimeBuiltinFields, gameRuntimeBuiltinNames, gameRuntimeComponentGraphProblem, gameRuntimeProblems } from '../core/game-runtime';
import { gameRuntimeGraphExecutionProblem } from '../core/game-runtime-dispatch';
import { gameRuntimeAuthoringBuiltinTypes, gameRuntimeDisplayName, gameRuntimeResourceName, type GameRuntimeBuiltinType, type GameRuntimeComponent, type GameRuntimeObject } from '../core/game-runtime-schema';
import { gameRuntimeDisplayComponents } from '../core/game-runtime-volume-authoring';
import { isGameRuntimeVolume } from '../core/game-runtime-bindings';
import { GameRuntimeVolumeList } from './GameRuntimeVolumeList';
import { makeId, type BlueprintGraph, type Project } from '../core/model';
import { playerPreferences } from '../core/preferences';
import { projectGraphs } from '../core/project-resources';
import { uiRuntimeComponentName } from '../core/ui-object-inventory';
import type { Commit } from './editor';
import { Empty, Field, IconButton } from './components';
import { ComponentInstanceFields } from './ComponentInstanceFields';
import { ParameterNameInput } from './ParameterNameInput';
import type { GameRuntimeTarget } from './game-runtime-navigation';
import { RuntimeBindingField } from './RuntimeBindingField';
import { ensureGameRuntimeUiObject, ensureGameRuntimeUiPage } from '../core/game-runtime-ui';
import { ComponentDefinitionMenu } from './ComponentDefinitionMenu';
import './compact-parameters.css';
import './game-runtime-editor.css';

const builtinIcons = { audioSettings: AudioLines, windowSettings: Monitor, dialogueSettings: Captions, characterVolume: Volume2, characterVolumeList: Volume2 };
const runtimeEvents = { show: '游戏启动', hide: '游戏退出', timer: '定时', message: '收到消息' };
const objectNameProblem = (name: string) => !name.trim() ? '请输入对象名称。' : undefined;

interface GameRuntimeEditorProps {
  project: Project;
  commit: Commit;
  target?: GameRuntimeTarget;
  onOpenDefinition?: (graphId: string) => void;
  onOpenParameters?: (parameterId: string) => void;
  onReturnToCanvas?: () => void;
}

export function GameRuntimeLogicEditor({ project, commit, target, onOpenDefinition, onOpenParameters, onReturnToCanvas }: GameRuntimeEditorProps) {
  const resource = project.gameRuntime;
  const [selectedId, setSelectedId] = useState(target?.objectId);
  const [addChoice, setAddChoice] = useState('');
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const objects = onReturnToCanvas ? resource?.objects.filter(object => !object.uiObjectId) : resource?.objects;
  const selected = objects?.find(object => object.id === selectedId) ?? objects?.[0];
  const index = selected && resource ? resource.objects.indexOf(selected) : -1;
  const problems = useMemo(() => gameRuntimeProblems(project), [project]);
  const graphs = useMemo(() => new Map(projectGraphs(project).map(graph => [graph.id, graph])), [project.blueprints, project.timelinePresets]);
  const definitions = useMemo(() => [...graphs.values()].filter(graph => !gameRuntimeComponentGraphProblem(graph) && !gameRuntimeGraphExecutionProblem(graph, graphs)), [graphs]);

  useLayoutEffect(() => {
    if (target) setSelectedId(target.objectId);
  }, [project.id, target]);
  useLayoutEffect(() => {
    if (!target?.componentId || selected?.id !== target.objectId) return;
    const card = panel.current?.querySelector<HTMLElement>(`[data-runtime-component="${CSS.escape(target.componentId)}"]`);
    card?.scrollIntoView({ block: 'nearest' });
    card?.focus({ preventScroll: true });
  }, [target, selected?.id]);

  const update = (label: string, edit: (draft: Project) => void, separate = true) => {
    try {
      const result = commit(label, draft => {
        if (draft.id !== project.id) throw new Error('当前作品已变化。');
        edit(draft);
      }, { separate });
      if (result !== false) setError('');
      return result !== false;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    }
  };
  const selectObject = (id: string) => { setSelectedId(id); setAddChoice(''); };
  const updateObject = (label: string, edit: (object: GameRuntimeObject, draft: Project) => void, separate = true) => {
    if (!selected) return false;
    return update(label, draft => {
      const object = draft.gameRuntime?.objects.find(object => object.id === selected.id);
      if (!object) throw new Error('常驻对象已不存在。');
      edit(object, draft);
    }, separate);
  };
  const addObject = () => {
    let id = '';
    if (update('添加常驻对象', draft => {
      const names = new Set(draft.gameRuntime?.objects.map(object => object.name));
      let name = '常驻对象';
      for (let suffix = 2; names.has(name); suffix++) name = `常驻对象 ${suffix}`;
      id = addGameRuntimeObject(draft, name).id;
    }) && id) selectObject(id);
  };
  const moveObject = (direction: -1 | 1) => updateObject('调整常驻对象顺序', (object, draft) => {
    const objects = draft.gameRuntime!.objects, from = objects.indexOf(object), to = from + direction;
    if (to >= 0 && to < objects.length) { objects.splice(from, 1); objects.splice(to, 0, object); }
  });
  const removeObject = () => {
    if (updateObject('删除常驻对象', (object, draft) => { draft.gameRuntime!.objects = draft.gameRuntime!.objects.filter(item => item.id !== object.id); })) {
      selectObject(resource?.objects[index + 1]?.id ?? resource?.objects[index - 1]?.id ?? '');
    }
  };
  const addComponent = () => {
    if (!addChoice) return;
    if (updateObject('添加常驻组件', (object, draft) => {
      if (object.components.length >= 32) throw new Error('当前对象的组件数量已达上限。');
      if (gameRuntimeAuthoringBuiltinTypes.some(type => type === addChoice)) { addGameRuntimeBuiltin(draft, object.id, addChoice as GameRuntimeBuiltinType); return; }
      const currentGraphs = new Map(projectGraphs(draft).map(graph => [graph.id, graph]));
      const graph = currentGraphs.get(addChoice.slice('graph:'.length));
      if (!graph) throw new Error('组件定义已不存在。');
      const problem = gameRuntimeComponentGraphProblem(graph) ?? gameRuntimeGraphExecutionProblem(graph, currentGraphs);
      if (problem) throw new Error(problem);
      const id = makeId('gamecomponent');
      const event = graph.componentDefinition?.version === 2 ? graph.componentDefinition.events?.[0]?.event : undefined;
      object.components.push({ id, behavior: { id, graphId: graph.id, event: event ?? 'show', version: 2, definition: true, inputs: {} } });
    })) setAddChoice('');
  };

  return <div className="game-runtime-workspace" aria-label={gameRuntimeResourceName} data-game-runtime-editor>
    <div className="workspace-toolbar"><Gamepad2 size={17} aria-hidden="true" /><strong>{gameRuntimeDisplayName(resource)}</strong>
      {onReturnToCanvas ? <button type="button" className="small-button" onClick={onReturnToCanvas}>返回常驻画布</button> : resource && <button type="button" className="small-button" title="为已有常驻对象建立可编辑的对象根，沿用组件、参数与实例。可整步撤销。" onClick={() => update('启用常驻画布', draft => {
        ensureGameRuntimeUiPage(draft);
        for (const object of draft.gameRuntime!.objects) ensureGameRuntimeUiObject(draft, object.id);
      })}>启用常驻画布</button>}
    </div>
    {error && <p className="game-runtime-problem" role="alert">{error}</p>}
    {problems.filter(problem => !problem.componentId).map(problem => <p key={problem.message} className="game-runtime-problem" role="status">{problem.message}</p>)}
    {!resource ? <Empty title="尚未创建游戏运行时常驻对象"><button type="button" className="primary small-button" title="创建常驻画布和基础设置对象，保留已有玩家设置值。" onClick={() => update('创建游戏运行时常驻对象', draft => {
      const runtime = convertPlayerSettingsToGameRuntime(draft);
      ensureGameRuntimeUiPage(draft);
      for (const object of runtime.objects) ensureGameRuntimeUiObject(draft, object.id);
    })}><Plus size={14} />创建游戏运行时常驻对象</button></Empty> :
      <div className="game-runtime-layout">
        <nav aria-label="常驻对象" className="game-runtime-objects"><header><h2>常驻对象</h2><IconButton title="添加常驻对象" disabled={resource.objects.length >= 128} onClick={addObject}><Plus size={15} /></IconButton></header>
          {objects?.map(object => <button type="button" key={object.id} className="game-runtime-object" data-runtime-object={object.id} aria-pressed={object.id === selected?.id} onClick={() => selectObject(object.id)}>
            <Boxes size={15} aria-hidden="true" /><span>{object.name}</span>{object.enabled === false && <small>停用</small>}
          </button>)}
        </nav>
        <section ref={panel} aria-label="常驻对象组件" className="game-runtime-inspector compact-parameters">
          {!selected ? <Empty title="没有常驻对象"><button type="button" className="small-button" onClick={addObject}><Plus size={14} />添加常驻对象</button></Empty> : <>
            <header className="game-runtime-object-header" key={selected.id}>
              <Field label="对象名称"><ParameterNameInput label="常驻对象名称" value={selected.name} problem={objectNameProblem} onCommit={name => updateObject('重命名常驻对象', object => { object.name = name; })} /></Field>
              <div className="game-runtime-actions"><label><input type="checkbox" checked={selected.enabled !== false} onChange={event => updateObject('切换常驻对象状态', object => { if (event.target.checked) delete object.enabled; else object.enabled = false; })} />启用常驻对象</label>
                <IconButton title="上移常驻对象" disabled={index <= 0} onClick={() => moveObject(-1)}><ArrowUp size={15} /></IconButton>
                <IconButton title="下移常驻对象" disabled={index >= resource.objects.length - 1} onClick={() => moveObject(1)}><ArrowDown size={15} /></IconButton>
                <IconButton title="删除常驻对象" onClick={removeObject}><Trash2 size={15} /></IconButton>
              </div>
            </header>
            <div className="game-runtime-add"><Field label="添加组件"><select aria-label="添加常驻组件" value={addChoice} onChange={event => setAddChoice(event.currentTarget.value)}>
              <option value="">选择组件…</option><optgroup label="内置组件">{gameRuntimeAuthoringBuiltinTypes.filter(type => type !== 'characterVolumeList' || !selected.components.some(isGameRuntimeVolume)).map(type => <option key={type} value={type}>{gameRuntimeBuiltinNames[type]}</option>)}</optgroup>
              {definitions.length > 0 && <optgroup label="自定义组件">{definitions.map(graph => <option key={graph.id} value={`graph:${graph.id}`}>{graph.name}（{graph.script ? '脚本' : '蓝图'}实现）</option>)}</optgroup>}
            </select></Field><IconButton title="挂载常驻组件" disabled={!addChoice || selected.components.length >= 32} onClick={addComponent}><Plus size={15} /></IconButton></div>
            <div className="game-runtime-components">{gameRuntimeDisplayComponents(selected).map((component, componentIndex) => isGameRuntimeVolume(component) ? <article key={component.id} className="game-runtime-component" aria-label="角色音量管理"><h3>角色音量管理</h3><GameRuntimeVolumeList project={project} object={selected} edit={updateObject} onParameter={onOpenParameters} /></article> : <RuntimeComponentCard key={component.id} object={selected} component={component} project={project}
              graph={component.behavior ? graphs.get(component.behavior.graphId) : undefined} problems={problems.filter(problem => problem.componentId === component.id).map(problem => problem.message)}
              onOpenDefinition={onOpenDefinition} onOpenParameters={onOpenParameters}
              edit={(label, edit, separate) => updateObject(label, object => { const mount = object.components.find(item => item.id === component.id); if (mount) edit(mount); }, separate)}
              remove={() => updateObject('移除常驻组件', object => { object.components = object.components.filter(item => item.id !== component.id); })}
              move={direction => updateObject('调整常驻组件顺序', object => {
                const from = object.components.findIndex(item => item.id === component.id), to = from + direction;
                if (from >= 0 && to >= 0 && to < object.components.length) object.components.splice(to, 0, ...object.components.splice(from, 1));
              })} canMoveUp={componentIndex > 0} canMoveDown={componentIndex < selected.components.length - 1} />)}</div>
          </>}
        </section>
      </div>}
  </div>;
}

export function RuntimeComponentCard({ project, object, component, graph, problems, edit, remove, move, canMoveUp, canMoveDown, onOpenDefinition, onOpenParameters, inline }: {
  project: Project; object: GameRuntimeObject; component: GameRuntimeComponent; graph?: BlueprintGraph; problems: string[];
  inline?: boolean;
  edit: (label: string, change: (component: GameRuntimeComponent) => void, separate?: boolean) => void;
  remove: () => void; move: (direction: -1 | 1) => void; canMoveUp: boolean; canMoveDown: boolean;
  onOpenDefinition?: (graphId: string) => void; onOpenParameters?: (parameterId: string) => void;
}) {
  const { builtin, behavior } = component;
  const title = uiRuntimeComponentName(component, graph);
  const Icon = builtin ? builtinIcons[builtin.type] : graph?.script ? Code2 : Boxes;
  return <article className="game-runtime-component" data-runtime-component={component.id} data-runtime-builtin={builtin?.type} tabIndex={-1} aria-label={title}>
    <header>{!inline && <h3><Icon size={16} aria-hidden="true" />{title}</h3>}<div className="game-runtime-actions">
      <label><input type="checkbox" aria-label={`启用${title}`} checked={component.enabled !== false} onChange={event => edit('切换常驻组件状态', mount => { if (event.target.checked) delete mount.enabled; else mount.enabled = false; })} />启用</label>
      {graph && onOpenDefinition && <IconButton title={`打开${title}定义`} onClick={() => onOpenDefinition(graph.id)}><ExternalLink size={14} /></IconButton>}
      {!inline && <ComponentDefinitionMenu project={project} graph={graph} graphId={behavior?.graphId} title={title} />}
      <IconButton title={`上移${title}`} disabled={!canMoveUp} onClick={() => move(-1)}><ArrowUp size={14} /></IconButton>
      <IconButton title={`下移${title}`} disabled={!canMoveDown} onClick={() => move(1)}><ArrowDown size={14} /></IconButton>
      <IconButton title={`移除${title}`} onClick={remove}><Trash2 size={14} /></IconButton>
    </div></header>
    {problems.length > 0 && <ul className="game-runtime-problems" role="status">{[...new Set(problems)].map(message => <li key={message}>{message}</li>)}</ul>}
    {builtin?.type === 'characterVolume' && <Field label="角色"><select aria-label="角色音量的角色" value={builtin.characterId ?? ''} onChange={event => edit('设置音量角色', mount => { if (mount.builtin) mount.builtin.characterId = event.currentTarget.value || undefined; })}>
      <option value="">选择角色…</option>{builtin.characterId && !project.characters.some(character => character.id === builtin.characterId) && <option value={builtin.characterId} disabled>原角色已缺失</option>}
      {project.characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
    </select></Field>}
    {builtin && <div className="game-runtime-fields">{gameRuntimeBuiltinFields[builtin.type].map(field => <RuntimeBindingField key={field} project={project} field={field} binding={builtin.fields[field]} onOpenParameter={onOpenParameters}
      onChange={(binding, separate) => edit(`设置${playerPreferences[field].name}`, mount => { if (mount.builtin) { if (binding) mount.builtin.fields[field] = binding; else delete mount.builtin.fields[field]; } }, separate)} />)}</div>}
    {behavior && graph && <>
      {graph.componentDefinition?.version === 2 && !!graph.componentDefinition.events?.length && <ul className="game-runtime-event-list" aria-label="常驻组件事件">{graph.componentDefinition.events.map(event => <li key={event.id}>{runtimeEvents[event.event as keyof typeof runtimeEvents] ?? event.event}{event.event === 'timer' ? ` · ${event.intervalSeconds ?? 1} 秒` : event.message ? ` · ${event.message}` : ''}</li>)}</ul>}
      <ComponentInstanceFields project={project} graph={graph} instance={behavior} runtimeObjectId={object.id} edit={(_id, label, change) => edit(label, mount => { if (mount.behavior) change(mount.behavior); })} />
    </>}
  </article>;
}

