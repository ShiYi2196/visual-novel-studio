import { useMemo, useState } from 'react';
import { LayoutDashboard, X } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import { makeId, type Project } from '../core/model';
import { projectReadSnapshot } from '../core/project-mutation';
import { prepareExplorationScene } from '../core/scene-exploration-authoring';
import { addSceneObject, previewSceneObjects, reparentSceneObject, sceneSpawnProblem, updateSceneObject, type SceneEntity } from '../core/scene-world';
import type { Commit } from './editor';
import { IconButton } from './IconButton';
import { NumericEditContext, useLiveParameterEdit } from './NumericEditContext';
import { SceneWorldCanvas } from './SceneWorldCanvas';
import { sceneEntryBackground } from './scene-world-canvas';
import { sceneHierarchy, SceneWorldHierarchy } from './SceneWorldHierarchy';
import { SceneWorldInspector } from './SceneWorldInspector';
import type { AssetUrl } from './StageEditor';
import { WorkbenchDialog } from './WorkbenchDialog';
import './scene-world.css';

type Props = {
  project: Project;
  sceneId: string;
  initialObjectId?: string;
  initialPrefabId?: string;
  backgroundId?: string;
  assetUrl: AssetUrl;
  commit: Commit;
  busy: boolean;
  close: () => void;
  showComponents?: (entityId: string) => void;
  openBlueprint?: (id: string) => void;
};

export type SceneWorldEdit = (label: string, change: (project: Project) => Project, separate?: boolean) => boolean;

export function SceneWorldDialog({
  project: original, sceneId, backgroundId, initialObjectId, initialPrefabId, assetUrl, commit, busy, close, showComponents, openBlueprint,
}: Props) {
  const [selectedId, setSelectedId] = useState(initialObjectId);
  const [sourceId, setSourceId] = useState(initialPrefabId);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState('');
  const guardedCommit: Commit = (label, edit, options) => {
    try {
      const result = commit(label, edit, options);
      if (result === false) setError('未应用修改，请检查当前工程是否允许编辑。');
      return result;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  };
  const live = useLiveParameterEdit(original, guardedCommit);
  const project = live.project;
  const scene = project.scenes.find(item => item.id === sceneId);
  const { rows, problem, spawnProblem } = useMemo(() => {
    try {
      if (!scene) throw new Error('场景已不存在，请重新选择。');
      const objects = previewSceneObjects(project, scene);
      return { rows: sceneHierarchy(objects), spawnProblem: sceneSpawnProblem(project, objects) };
    } catch (cause) {
      return { rows: [], problem: errorMessage(cause) };
    }
  }, [project, scene]);
  const selected = rows.find(row => row.object.id === selectedId) ?? rows[0];
  const exploration = project.nodes.some(node => node.kind === 'exploration' && node.sceneId === sceneId);
  const needsPlayer = !rows.some(row => !row.object.parentId && row.object.speed > 0);
  const needsTrigger = !rows.some(row => row.object.collision === 'trigger');
  const setupLabel = needsPlayer ? (needsTrigger ? '创建玩家和触发区' : '创建玩家') : '创建触发区';
  const prefabs = project.scenePrefabs ?? [];
  const source = prefabs.find(prefab => prefab.id === sourceId);
  const select = (id: string) => {
    setError('');
    setSourceId(undefined);
    setSelectedId(id);
  };
  const editSource = (id?: string) => { setError(''); setSourceId(id); };
  const apply: SceneWorldEdit = (label, change, separate = true) => {
    if (busy || !live.commit) return false;
    setError('');
    try {
      return live.commit(label, draft => {
        const current = projectReadSnapshot(draft);
        if (current.id !== original.id) throw new Error('工程已切换，请重新打开场景布置。');
        const next = change(current);
        draft.schemaVersion = next.schemaVersion;
        if (next.scenes !== current.scenes) draft.scenes = next.scenes;
        if (next.scenePrefabs !== current.scenePrefabs) draft.scenePrefabs = next.scenePrefabs;
        if (next.variables !== current.variables) draft.variables = next.variables;
        if (next.blueprints !== current.blueprints) draft.blueprints = next.blueprints;
        if (next.parameterSets !== current.parameterSets) draft.parameterSets = next.parameterSets;
      }, { separate }) !== false;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  };
  const add = (input: Partial<Pick<SceneEntity, 'parentId' | 'prefabId' | 'x' | 'y'>>) => {
    const id = makeId('sceneobject');
    const label = input.prefabId ? '实例化场景预制体' : input.parentId ? '添加场景子对象' : '添加场景对象';
    if (apply(label, current => addSceneObject(current, sceneId, { id, ...input }))) select(id);
  };
  const move = (id: string, horizontal: number, vertical: number, separate: boolean) => {
    if (apply('移动场景对象', current => updateSceneObject(current, sceneId, id, { x: horizontal, y: vertical }), separate)) select(id);
  };
  const reparent = (id: string, parentId?: string) => {
    if (apply('调整场景对象层级', current => reparentSceneObject(current, sceneId, id, parentId))) select(id);
  };
  return <WorkbenchDialog label="场景布置" onCancel={close} busy={busy || browsing} isolateEscape projectShortcuts>
    <div className="dialog scene-world-dialog">
      <header className="dialog-header">
        <h2><LayoutDashboard size={18} aria-hidden="true" />场景布置</h2>
        <strong title={scene?.name}>{scene?.name}</strong>
        <small>Ctrl+Z 撤销 · Ctrl+Y 重做 · Ctrl+S 保存</small>
        <IconButton title="关闭场景布置" disabled={busy} onClick={close}><X size={17} /></IconButton>
      </header>
      {(problem || error || spawnProblem) && <p role="alert">{problem || error || spawnProblem}</p>}
      {scene && !problem && exploration && (needsPlayer || needsTrigger) && <div className="scene-world-setup">
        <button type="button" className="small-button" disabled={busy} onClick={() => {
          if (apply(setupLabel, current => prepareExplorationScene(current, sceneId))) editSource();
        }}>{setupLabel}</button>
        <p>{needsTrigger ? '同时新建并绑定故事开关。关闭布置后，可将触发区设为探索出口。' : '自由探索需要一个移动速度大于 0 的根对象。'}</p>
      </div>}
      {scene && !problem && <div className="scene-world-body" inert={busy}>
        <SceneWorldHierarchy rows={rows} objects={scene.objects ?? []} prefabs={prefabs} selected={source ? undefined : selected} source={source}
          select={select} editSource={editSource} add={prefabId => add(prefabId ? { prefabId } : {})} reparent={reparent} />
        <SceneWorldCanvas project={project} rows={rows} selectedId={source ? undefined : selected?.object.id}
          backgroundId={backgroundId ?? sceneEntryBackground(project, sceneId)} assetUrl={assetUrl} select={select} disabled={busy} move={move}
          transform={(id, overrides) => apply('rotation' in overrides ? '旋转场景对象' : '缩放场景对象',
            current => updateSceneObject(current, sceneId, id, { overrides }))}
          place={(horizontal, vertical, prefabId) => add({ x: horizontal, y: vertical, ...(prefabId && { prefabId }) })} />
        <NumericEditContext.Provider value={live.controls}>
          <SceneWorldInspector key={source?.id ?? selected?.object.id ?? 'empty'} project={project} scene={scene} rows={rows}
            selected={selected} source={source} assetUrl={assetUrl} apply={apply} editSource={editSource}
            addChild={parentId => add({ parentId })} reparent={reparent} showComponents={showComponents} openBlueprint={openBlueprint} onBrowse={setBrowsing} />
        </NumericEditContext.Provider>
      </div>}
    </div>
  </WorkbenchDialog>;
}
