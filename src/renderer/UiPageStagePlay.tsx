import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, GitBranch, Plus, Trash2 } from 'lucide-react';
import type { CustomUiPage, MinigameDefinition, Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { isStagePlayBlueprint, retiredMinigameProblem } from '../core/stage-object-validation';
import { createStagePlayDefinition, removeStagePlayDefinition, stagePlayCreationProblem, stagePlayRemovalProblem } from '../core/stage-play-definitions';
import { resolveUiPageOpening, uiPageOpeningPresets } from '../core/ui-page-opening';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { Field } from './components';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { StageObjectEditor } from './StageObjectEditor';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import { UiPropertyGroup } from './UiPropertyGroup';
import { WorkbenchDialog } from './WorkbenchDialog';

type Props = {
  project: Project; page: CustomUiPage; commit: Commit; assetUrl: AssetUrl;
  openBlueprint?: OpenBlueprintGraph; disabled?: boolean; onCloseSetup: () => void;
};

function definitionLabel(games: MinigameDefinition[], game: MinigameDefinition) {
  const kind = game.mode === 'script' ? '旧脚本已停用' : game.stageObjects === undefined ? '旧版' : '舞台';
  const duplicate = games.some(item => item.uiPageId === game.uiPageId && item.id !== game.id && item.name === game.name);
  return `${kind} · ${game.name}${duplicate ? `（${game.id}）` : ''}`;
}

function DefinitionRemoval({ project, game, commit, disabled, onRemoved }: Pick<Props, 'project' | 'commit' | 'disabled'> & {
  game: MinigameDefinition; onRemoved: () => void;
}) {
  const [pending, setPending] = useState<MinigameDefinition>();
  const [error, setError] = useState('');
  const active = useUiInspectorGroupActive();
  const problem = useMemo(() => active || pending ? stagePlayRemovalProblem(project, pending ?? game) : undefined, [active, project, pending, game]);
  const mounts = pending?.stageObjects ?? [];
  const remove = () => {
    if (!pending || problem || disabled) return;
    try {
      const result = commit('移除玩法定义', draft => removeStagePlayDefinition(draft, pending), { separate: true });
      if (result === false) { setError('移除未完成，请重试。'); return; }
      setPending(undefined);
      onRemoved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <>
    <button type="button" className="small-button danger-text" disabled={!!problem || disabled} title={problem} onClick={() => { setError(''); setPending(game); }}>
      <Trash2 size={13} aria-hidden="true" />移除玩法定义
    </button>
    {problem && <p className="ui-page-help" role="status">{problem}</p>}
    {pending && createPortal(<WorkbenchDialog label="移除玩法定义" isolateEscape onCancel={() => setPending(undefined)}>
      <section className="dialog">
        <h2>移除「{definitionLabel(project.minigames, pending)}」？</h2>
        {!!mounts.length && <p>将同时移除此定义下的 {mounts.length} 个舞台对象挂载、{mounts.filter(mount => mount.hotspot).length} 个热区和 {mounts.reduce((total, mount) => total + mount.components.length, 0)} 个组件实例。</p>}
        <p>保留页面、蓝图、脚本素材和剧情中的舞台对象。移除后可用 Ctrl+Z 撤销。</p>
        {(problem || error) && <p role="alert" className="danger-text">{problem || error}</p>}
        <div className="dialog-actions">
          <button type="button" data-dialog-initial onClick={() => setPending(undefined)}>取消</button>
          <button type="button" className="danger-text" disabled={!!problem || disabled} onClick={remove}>确认移除</button>
        </div>
      </section>
    </WorkbenchDialog>, document.body)}
  </>;
}

function DefinitionFields({ project, game, commit, openBlueprint }: Pick<Props, 'project' | 'commit' | 'openBlueprint'> & { game: MinigameDefinition }) {
  const stage = game.stageObjects !== undefined;
  const retired = game.mode === 'script';
  const scriptAsset = game.script && project.assets.find(asset => asset.id === game.script?.assetId && asset.kind === 'script');
  const graphs = projectGraphs(project).filter(isStagePlayBlueprint);
  const graphId = retired ? undefined : game.blueprintId;
  const change = (label: string, edit: (target: MinigameDefinition) => void) => commit(label, draft => {
    const target = draft.minigames.find(item => item.id === game.id && item.uiPageId === game.uiPageId);
    if (target) edit(target);
  });
  return <>
    <Field label="玩法名称"><input aria-label={stage ? '舞台玩法名称' : '旧小游戏名称'} maxLength={120} value={game.name} onChange={event => {
      const name = event.currentTarget.value;
      if (name.trim()) change('玩法名称', target => { target.name = name; });
    }} /></Field>
    {retired && <p className="ui-page-help" role="alert">{retiredMinigameProblem}</p>}
    {game.script && <details className="ui-page-legacy-args">
      <summary>原脚本信息（只读）</summary>
      <p className="ui-page-help">{scriptAsset ? scriptAsset.name + ' · ' + scriptAsset.path : '素材缺失 · ' + game.script.assetId}</p>
      <p className="ui-page-help">入口　{game.script.entry}</p>
      <code className="path-value">{JSON.stringify(game.script.args)}</code>
    </details>}
    {(!stage || retired) && <Field label={retired ? '改用逻辑蓝图' : '逻辑蓝图'} layout="stacked">
      <select aria-label="小游戏逻辑蓝图" value={graphId ?? ''} disabled={!graphs.length} onChange={event => {
        const id = event.currentTarget.value;
        if (!graphs.some(graph => graph.id === id)) return;
        change('小游戏逻辑蓝图', target => {
          target.mode = 'blueprint';
          target.blueprintId = id;
        });
      }}>
        <option value="" disabled>{graphs.length ? '选择蓝图' : '暂无独立小游戏逻辑蓝图'}</option>
        {graphId && !graphs.some(graph => graph.id === graphId) && <option value={graphId} disabled>原蓝图不可用 · {graphId}</option>}
        {graphs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>}
    {graphId && openBlueprint && <button type="button" className="text-button" onClick={() => openBlueprint(graphId)}><ArrowUpRight size={13} />{stage ? '编辑小游戏逻辑蓝图' : '编辑逻辑蓝图'}</button>}
    {stage && resolveUiPageOpening(project, game.uiPageId).presentation !== 'overlay' && <div role="status" className="stage-object-page-notice">
      <span>独立页面会遮住原舞台。改为叠加后，页面里的全屏图像仍按原样显示。</span>
      <button type="button" className="small-button" onClick={() => commit('将舞台玩法页面改为叠加弹窗', draft => {
        const target = draft.ui.customPages.find(item => item.id === game.uiPageId);
        if (target) { target.opening = { ...target.opening, ...uiPageOpeningPresets.dialog.value }; target.modal = true; }
      }, { separate: true })}>改为叠加弹窗</button>
    </div>}
    {stage && <StageObjectEditor project={project} game={game} commit={commit} />}
  </>;
}

export function UiPageStagePlay({ project, page, commit, openBlueprint, disabled, onCloseSetup }: Props) {
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState('');
  const games = project.minigames.filter(game => game.uiPageId === page.id);
  const selected = games.find(game => game.id === selectedId) ?? games[0];
  const creationProblem = stagePlayCreationProblem(project, page.id);
  const createStage = () => {
    setNotice('');
    try {
      let id = '';
      const result = commit('创建独立舞台玩法', draft => { id = createStagePlayDefinition(draft, page.id); }, { separate: true });
      if (result === false || !id) { setNotice('创建未完成，请重试。'); return; }
      setSelectedId(id);
      onCloseSetup();
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  return <UiPropertyGroup id="page-stage-interaction" title="舞台交互玩法" icon={<GitBranch size={15} />} summary={games.length ? `${games.length} 项` : undefined}
    searchKeywords={['小游戏', '舞台玩法开发', '玩法定义', ...games.map(game => game.name)]} revealOn={selected ? undefined : page.id} defaultOpen={!selected} lazy>
    <fieldset className="ui-page-fieldset ui-page-stage-play" disabled={disabled}>
      <button type="button" className="small-button" title={creationProblem ?? '为此页创建玩法定义和独立逻辑蓝图'} disabled={!!creationProblem} onClick={createStage}><Plus size={13} />创建独立舞台玩法</button>
      {creationProblem && <p className="ui-page-help" role="status">{creationProblem}</p>}
      {notice && <p className="ui-page-help" role="alert">{notice}</p>}
      {selected ? <>
        <Field label="玩法定义" layout="stacked"><select aria-label="选择玩法定义" value={selected.id} onChange={event => { setSelectedId(event.currentTarget.value); setNotice(''); }}>
          {games.map(game => <option key={game.id} value={game.id}>{definitionLabel(games, game)}</option>)}
        </select></Field>
        <DefinitionRemoval key={selected.id} project={project} game={selected} commit={commit} disabled={disabled} onRemoved={() => {
          setSelectedId(games.find(game => game.id !== selected.id)?.id ?? '');
          setNotice('');
          onCloseSetup();
        }} />
        <DefinitionFields key={'fields:' + selected.id} project={project} game={selected} commit={commit} openBlueprint={openBlueprint} />
      </> : <button type="button" className="text-button" onClick={onCloseSetup}>收起开发入口</button>}
    </fieldset>
  </UiPropertyGroup>;
}
