import { useContext, useState } from 'react';
import { Boxes, Camera, Film, LayoutDashboard, Monitor, Play, UserRound, X, Zap } from 'lucide-react';
import { addCreatorCharacter, setCreatorCamera } from '../core/creator-stage';
import { errorMessage } from '../core/error-message';
import { enableGameRuntimeCanvas } from '../core/game-runtime-ui';
import type { InteractionLocation } from '../core/interaction-location';
import type { PreviewSelection, PreviewStage } from '../core/line-preview';
import type { Project, StoryLine } from '../core/model';
import { applyStoryAssetDrop } from '../core/story-asset-drop';
import { UiAssetSelect } from './AssetPicker';
import { WorkbenchDialog } from './WorkbenchDialog';
import type { AssetUrl } from './StageEditor';
import type { Commit } from './editor';
import './module-quick-actions.css';
import { ModuleActorActions } from './ModuleActorActions';
import { ModuleActorMotion } from './ModuleActorMotion';
import { ObjectEventFields } from './ObjectEventFields';
import { GameRuntimeNavigation } from './game-runtime-navigation';
import { StoryHudInspector, type StoryHudPanel } from './StoryHudInspector';
import { lazyWorkspace } from './lazy-workspace';

const StoryObjectDialog = lazyWorkspace('在场组件', () => import('./StoryObjectDialog').then(module => module.StoryObjectDialog), 'overlay', props => props.close());
const SceneWorldDialog = lazyWorkspace('场景布置', () => import('./SceneWorldDialog').then(module => module.SceneWorldDialog), 'overlay', props => props.close());

export type ModuleStageOptions = {
  commit: Commit; busy: boolean; play: (nodeId: string) => void;
  revealInteraction?: InteractionLocation & { consumed: () => void };
  selectNode: (nodeId: string, lineId?: string) => void;
  openBlueprint: (id: string, selectedNodeId?: string) => void;
};
type LineTarget = { project: Project; selection: PreviewSelection; assetUrl: AssetUrl; commit: Commit };

function NewCharacter({ project, selection, assetUrl, commit, close }: LineTarget & { close: () => void }) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<string>();
  const [error, setError] = useState('');
  return <WorkbenchDialog label="从立绘创建角色" onCancel={close} isolateEscape>
    <form className="dialog creator-dialog creator-new-character" onSubmit={event => {
      event.preventDefault();
      if (!image) return;
      try {
        if (commit('创建角色并上场', draft => addCreatorCharacter(draft, selection, name, image), { separate: true }) === false) {
          setError('角色未添加，请检查当前项目是否允许修改。'); return;
        }
        close();
      } catch (cause) { setError(errorMessage(cause)); }
    }}>
      <div className="dialog-header"><h2>从立绘创建角色</h2><button type="button" className="icon-button" aria-label="关闭" onClick={close}><X size={17} /></button></div>
      <p>为角色添加第一张立绘，同时让角色说出当前这句台词。</p>
      <label><span>角色名</span><input required data-dialog-initial maxLength={60} value={name} placeholder="例如：阿宁" onChange={event => setName(event.target.value)} /></label>
      {image && <img alt="立绘预览" src={assetUrl(image)} />}
      <UiAssetSelect project={project} assetUrl={assetUrl} kind="image" category="portrait" label="新角色立绘" value={image} allowEmpty={false} buttonOnly buttonLabel={image ? '重新选择立绘' : '选择或导入立绘'} onChange={setImage} />
      {error && <p role="alert">{error}</p>}
      <footer><span className="spacer" /><button type="button" className="small-button" onClick={close}>取消</button><button className="primary" disabled={!name.trim() || !image}>创建并上场</button></footer>
    </form>
  </WorkbenchDialog>;
}

type Props = ModuleStageOptions & LineTarget & {
  line: StoryLine; stage: PreviewStage; stopped: boolean; stop: () => void;
  hud: StoryHudPanel;
};
type Tool = 'actor' | 'motion' | 'camera' | 'event';

export function ModuleStageActions({ project, line, selection, assetUrl, commit, stage, busy, play, stopped, stop, openBlueprint, hud }: Props) {
  const openRuntime = useContext(GameRuntimeNavigation);
  const [tool, setTool] = useState<Tool>();
  const [creating, setCreating] = useState(false);
  const [objectPanel, setObjectPanel] = useState<{ sceneTarget?: { sceneId: string; entityId: string } }>();
  const [editingSceneId, setEditingSceneId] = useState<string>();
  const [error, setError] = useState('');
  const sceneId = project.nodes.find(node => node.id === selection.nodeId)?.sceneId;
  const scene = project.scenes.find(item => item.id === sceneId);
  const apply = (label: string, edit: (draft: Project) => void) => {
    try {
      const applied = commit(label, edit, { separate: true }) !== false;
      setError(applied ? '' : '未应用修改，请检查当前工程。');
      return applied;
    } catch (cause) { setError(errorMessage(cause)); return false; }
  };
  const camera = line.actions.find(action => action.kind === 'camera');
  const actorOpen = tool === 'actor' || tool === 'motion';
  const motions = line.actions.filter(action => action.kind === 'playActorMotion').length;
  const choose = (next?: Tool) => { setError(''); setTool(next); hud.setFilter(); };
  const toggle = (next: 'actor' | 'camera' | 'event') => {
    if (next === 'actor') choose(actorOpen ? undefined : motions ? 'motion' : 'actor');
    else choose(tool === next ? undefined : next);
  };
  const events = line.actions.filter(action => 'afterBlueprintId' in action && action.afterBlueprintId).length;
  return <section className="module-stage-actions" aria-label="本句快捷操作">
    {stopped && <div className="module-action-row">
        <span>本句</span>
        <UiAssetSelect project={project} assetUrl={assetUrl} kind="image" category="scene" label="场景背景" value={stage.backgroundId} buttonOnly buttonLabel="背景" disabled={busy}
          allowEmpty={false} buttonTitle="选择或导入背景，从本句起生效" onChange={id => {
            if (id) apply('设置这句的背景', draft => applyStoryAssetDrop(draft, selection, id, { kind: 'background' }));
          }} />
        <button type="button" className="small-button" aria-expanded={actorOpen} title="角色上场、表情、站位和角色动画" onClick={() => toggle('actor')}><UserRound size={14} />角色</button>
        <button type="button" className="small-button" aria-expanded={tool === 'camera'} onClick={() => toggle('camera')}><Camera size={14} />镜头</button>
        <button type="button" className="small-button" aria-label="对象事件" title="在本句的某条指令后执行一次蓝图" aria-expanded={tool === 'event'} onClick={() => toggle('event')}><Zap size={14} />对象事件{events > 0 && ` · ${events}`}</button>
    </div>}
    <div className="module-action-row module-stage-tools">
      {stopped ? <>
        <button type="button" className="small-button" aria-haspopup="dialog" disabled={busy || !scene}
          title={scene ? `布置「${scene.name}」的对象，对本场景全部台词生效` : '本句所属场景已不存在'}
          onClick={() => setEditingSceneId(sceneId)}><LayoutDashboard size={14} aria-hidden="true" />场景布置</button>
        {openRuntime && <button type="button" className="small-button" aria-expanded={!!hud.filter} title="查看本句常驻控件的显示条件，定位到画布编辑"
          onClick={() => { setTool(undefined); setError(''); hud.setFilter(hud.filter ? undefined : 'all'); }}><Monitor size={14} aria-hidden="true" />常驻画布</button>}
        <button type="button" className="small-button" aria-haspopup="dialog" disabled={busy} title="场景、角色或道具在场期间持续生效，可跨多句" onClick={() => setObjectPanel({})}><Boxes size={14} aria-hidden="true" />在场组件</button>
      </> : <button type="button" className="small-button" onClick={stop}>停止预览并编辑本句</button>}
      <button type="button" className="small-button module-play-passage" disabled={busy} title="使用初始状态直接进入本段，仅本次有效。" onClick={() => play(selection.nodeId)}><Play size={13} />试玩本段</button>
    </div>
    {stopped && hud.filter && openRuntime && <StoryHudInspector {...hud} project={project} busy={busy} openRuntime={openRuntime}
      enableCanvas={() => apply('启用常驻画布', draft => {
        if (draft.id !== project.id || draft.gameRuntime?.pageId) throw new Error('当前作品或常驻画布已变化，请重新打开。');
        enableGameRuntimeCanvas(draft);
      })} />}
    {stopped && actorOpen && <div className="module-action-row module-actor-mode" role="group" aria-label="角色快捷操作">
      <button type="button" className="small-button" aria-pressed={tool === 'actor'} onClick={() => choose('actor')}>立绘与上场</button>
      <button type="button" className="small-button" aria-label="角色动画" aria-pressed={tool === 'motion'} onClick={() => choose('motion')}><Film size={14} aria-hidden="true" />角色动画{motions > 0 && ` · ${motions}`}</button>
    </div>}
    {stopped && tool === 'actor' && <>
      <ModuleActorActions project={project} line={line} selection={selection} assetUrl={assetUrl} busy={busy} apply={apply} create={() => setCreating(true)} />
      {creating && <NewCharacter project={project} selection={selection} assetUrl={assetUrl} commit={commit} close={() => setCreating(false)} />}
    </>}
    {stopped && tool === 'motion' && <ModuleActorMotion key={JSON.stringify([project.id, selection.nodeId, line.id, selection.routeChoices])}
      project={project} selection={selection} busy={busy} commit={commit} />}
    {stopped && tool === 'camera' && <>
      <div className="module-action-row">{([[1, '还原全景'], [1.15, '推近 15%'], [1.3, '推近 30%']] as const).map(([value, label]) => <button type="button" className="small-button" disabled={busy} aria-pressed={camera?.zoom === value} key={value} onClick={() => apply('调整本句镜头', draft => setCreatorCamera(draft, selection, value))}>{label}</button>)}</div>
      <p>{camera ? '只改变缩放，保留现有镜头位置和演出时长。' : '用 0.5 秒切换镜头，后文沿用此景别。'}点「播放预览」看效果。</p>
    </>}
    {stopped && tool === 'event' && <ObjectEventFields key={`${selection.nodeId}/${line.id}`} project={project} nodeId={selection.nodeId} line={line} commit={commit} openBlueprint={openBlueprint} assetUrl={assetUrl} busy={busy} />}
    {stopped && scene && editingSceneId === scene.id && <SceneWorldDialog key={project.id + '/' + scene.id} project={project} sceneId={scene.id}
      openBlueprint={id => { setEditingSceneId(undefined); openBlueprint(id); }}
      backgroundId={stage.backgroundId} assetUrl={assetUrl} commit={commit} busy={busy} close={() => setEditingSceneId(undefined)}
      showComponents={entityId => {
        setEditingSceneId(undefined);
        setObjectPanel({ sceneTarget: { sceneId: scene.id, entityId } });
      }} />}
    {objectPanel && <StoryObjectDialog project={project} commit={commit} nodeId={selection.nodeId} lineId={line.id} routeChoices={selection.routeChoices} stage={stage}
      sceneTarget={objectPanel.sceneTarget} close={() => setObjectPanel(undefined)} openBlueprint={openBlueprint} />}
    {error && <p role="alert">{error}</p>}
  </section>;
}
