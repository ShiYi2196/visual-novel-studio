import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutDashboard, MapPin, Trash2 } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import { setStoryTransition } from '../core/flow-transitions';
import { linePreviewSnapshot } from '../core/line-preview';
import type { ExplorationNode, Project } from '../core/model';
import { setExplorationTrigger } from '../core/scene-exploration-authoring';
import { explorationExitLimit } from '../core/model';
import { previewSceneObjects, sceneSpawnProblem } from '../core/scene-world';
import { setStoryConnectionTarget, storyConnectionTargets } from '../core/story-connection-edit';
import { Field, IconButton } from './components';
import type { Commit } from './editor';
import { EditorPageTextInput } from './EditorPageTextInput';
import { SceneWorldDialog } from './SceneWorldDialog';
import { sceneHierarchy } from './SceneWorldHierarchy';
import type { AssetUrl } from './StageEditor';
import './exploration-fields.css';

type Props = {
  project: Project;
  node: ExplorationNode;
  commit: Commit;
  assetUrl: AssetUrl;
  busy: boolean;
  openBlueprint?: (id: string) => void;
};

export function ExplorationFields({ project, node, commit, assetUrl, busy, openBlueprint }: Props) {
  const [world, setWorld] = useState<{ objectId?: string; backgroundId?: string }>();
  const [selectedId, setSelectedId] = useState<string>();
  const [error, setError] = useState('');
  const scene = project.scenes.find(item => item.id === node.sceneId);
  const { triggers, movers, problem } = useMemo(() => {
    try {
      if (!scene) throw new Error('请先选择所属小章节。');
      const objects = previewSceneObjects(project, scene);
      const triggers = sceneHierarchy(objects).filter(row => row.object.collision === 'trigger');
      const movers = objects.filter(object => !object.parentId && object.speed > 0);
      return { triggers, movers, problem: sceneSpawnProblem(project, objects) };
    } catch (cause) {
      return { triggers: [], movers: [], problem: errorMessage(cause) };
    }
  }, [project, scene]);
  const exit = node.exits.find(item => item.id === selectedId) ?? node.exits[0];
  const used = new Set(node.exits.map(item => item.objectId));
  const available = triggers.filter(row => !used.has(row.object.id));
  const full = node.exits.length >= explorationExitLimit;
  const trigger = triggers.find(row => row.object.id === exit?.objectId);
  const options = useMemo(() => node.exits.length ? storyConnectionTargets(project) : [], [project, node.exits.length]);
  const target = options.find(option => option.id === exit?.target);
  const openScene = (objectId?: string) => {
    const backgroundId = linePreviewSnapshot(project, { nodeId: node.id }).after.backgroundId;
    setWorld({ objectId, backgroundId });
  };
  const edit = (label: string, change: (draft: Project, current: ExplorationNode) => void) => {
    try {
      const result = commit(label, draft => {
        const current = draft.nodes.find(item => item.id === node.id);
        if (draft.id !== project.id || current?.kind !== 'exploration' || current.sceneId !== node.sceneId) {
          throw new Error('自由探索节点已改变，请重新选择。');
        }
        change(draft, current);
      }, { separate: true });
      setError(result === false ? '修改未应用，请检查工程是否允许编辑。' : '');
      return result !== false;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  };
  const addExit = (objectId: string) => {
    if (!objectId) return;
    let added: string | undefined;
    const accepted = edit('添加探索出口', (draft, current) => { added = setExplorationTrigger(draft, current, objectId); });
    if (accepted) setSelectedId(added);
  };
  return <section className="exploration-fields" aria-label="自由探索设置" data-exploration-node={node.id}>
    <div className="exploration-scene">
      <button type="button" className="small-button" aria-haspopup="dialog" disabled={busy || !scene} onClick={() => openScene(movers[0]?.id)}>
        <LayoutDashboard size={14} aria-hidden="true" />场景布置
      </button>
      <span>{movers.length} 个可移动对象 · {triggers.length} 个触发区</span>
    </div>
    {problem ? <p role="alert">{problem}</p> : movers.length
      ? <p>本场景在普通对白期间暂停移动，进入自由探索后恢复。</p>
      : <p role="alert">请在「场景布置」中创建玩家，或将根对象的移动速度设为大于 0。</p>}
    <div className="exploration-add">
      <strong>探索出口 · {node.exits.length} / {explorationExitLimit}</strong>
      <select aria-label="添加出口" value="" disabled={busy || full || !available.length} onChange={event => addExit(event.currentTarget.value)}>
        <option value="" disabled>{full ? '出口已满' : !triggers.length ? '请先布置触发区' : !available.length ? '触发区已全部使用' : '＋ 选择触发区添加出口…'}</option>
        {available.map(row => <option key={row.object.id} value={row.object.id}>{row.label}</option>)}
      </select>
    </div>
    {!exit && <p>不设出口时可持续探索。按 Esc 或点摇杆旁的菜单按钮打开游戏菜单。</p>}
    {node.exits.length > 1 && <Field label="当前出口" layout="stacked">
      <select aria-label="当前出口" value={exit.id} onChange={event => { setSelectedId(event.currentTarget.value); setError(''); }}>
        {node.exits.map((item, index) => <option key={item.id} value={item.id}>
          {index + 1} · {item.name} → {project.nodes.find(candidate => candidate.id === item.target)?.name ?? '待连接'}
        </option>)}
      </select>
    </Field>}
    {exit && <div key={exit.id} className="exploration-exit" data-exploration-exit={exit.id}>
      <div className="exploration-row">
        <Field label="出口名称" layout="stacked">
          <EditorPageTextInput label="出口名称" value={exit.name} onChange={name => edit('重命名探索出口', (_draft, current) => {
            const item = current.exits.find(candidate => candidate.id === exit.id);
            if (item) item.name = name;
          })} />
        </Field>
        <IconButton title="删除出口" disabled={busy} onClick={() => edit('删除探索出口', (draft, current) => {
          setStoryTransition(draft, current.id, exit.id, undefined);
          current.exits = current.exits.filter(item => item.id !== exit.id);
        })}><Trash2 size={15} /></IconButton>
      </div>
      <div className="exploration-row">
        <Field label="触发区" layout="stacked">
          <select aria-label="出口触发区" value={exit.objectId} disabled={busy} aria-invalid={!trigger} onChange={event => {
            const objectId = event.currentTarget.value;
            edit('更换出口触发区', (draft, current) => setExplorationTrigger(draft, current, objectId, exit.id));
          }}>
            {!trigger && <option value={exit.objectId} disabled>请重新选择本场景的触发区</option>}
            {triggers.map(row => <option key={row.object.id} value={row.object.id} disabled={row.object.id !== exit.objectId && used.has(row.object.id)}>{row.label}</option>)}
          </select>
        </Field>
        <IconButton title="在场景布置中定位触发区" disabled={busy || !trigger} onClick={() => openScene(exit.objectId)}><MapPin size={15} /></IconButton>
      </div>
      <Field label="后续剧情" layout="stacked">
        <select aria-label="后续剧情" title={target?.label} disabled={busy} value={exit.target ?? ''} aria-invalid={!target} onChange={event => {
          const targetId = event.currentTarget.value || undefined;
          edit('修改探索出口后续剧情', draft => setStoryConnectionTarget(draft, node.id, exit.id, targetId));
        }}>
          <option value="">未连接</option>
          {exit.target && !target && <option value={exit.target} disabled>目标已不存在或不可用</option>}
          {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </Field>
      {!trigger && <p role="alert">此出口需要绑定本场景的触发区。</p>}
      {!target && <p role="alert">请选择后续剧情，或在流程图中连接此出口。</p>}
      <p>进入触发区时先执行进入蓝图，再前往后续剧情。出生在区域内时，需要离开后再进入。</p>
    </div>}
    {error && <p role="alert">{error}</p>}
    {world && scene && createPortal(<SceneWorldDialog project={project} sceneId={scene.id} initialObjectId={world.objectId}
      backgroundId={world.backgroundId} commit={commit} assetUrl={assetUrl} busy={busy} close={() => setWorld(undefined)}
      openBlueprint={openBlueprint && (id => { setWorld(undefined); openBlueprint(id); })} />, document.body)}
  </section>;
}
