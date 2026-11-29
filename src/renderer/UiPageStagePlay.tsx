import { useState } from 'react';
import { ArrowUpRight, GitBranch, Plus, Trash2 } from 'lucide-react';
import { createBlueprintGraph } from '../core/blueprint';
import { availableBlueprintName } from '../core/blueprint-names';
import { makeId, type CustomUiPage, type MinigameDefinition, type Project } from '../core/model';
import { addProjectGraphs, projectGraphs } from '../core/project-resources';
import { resolveUiPageOpening, uiPageOpeningPresets } from '../core/ui-page-opening';
import { UiAssetSelect } from './AssetPicker';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { Field, IconButton } from './components';
import type { Commit } from './editor';
import { ParameterEditor } from './ParameterEditor';
import type { AssetUrl } from './StageEditor';
import { StageObjectEditor } from './StageObjectEditor';
import { UiPropertyGroup } from './UiPropertyGroup';

type Props = { project: Project; page: CustomUiPage; commit: Commit; assetUrl: AssetUrl; openBlueprint?: OpenBlueprintGraph; disabled?: boolean };

function minigameChange(commit: Commit, id: string, label: string, change: (game: MinigameDefinition, draft: Project) => void) {
  return commit(label, draft => {
    const game = draft.minigames.find(item => item.id === id);
    if (game) change(game, draft);
  });
}

export function UiPageStagePlay({ project, page, commit, assetUrl, openBlueprint, disabled }: Props) {
  const [stageId, setStageId] = useState(''), [legacyId, setLegacyId] = useState('');
  const [notice, setNotice] = useState('');
  const games = project.minigames.filter(game => game.uiPageId === page.id);
  const stageGames = games.filter(game => game.stageObjects !== undefined);
  const legacyGames = games.filter(game => game.stageObjects === undefined);
  const stage = stageGames.find(game => game.id === stageId) ?? stageGames[0];
  const legacy = legacyGames.find(game => game.id === legacyId) ?? legacyGames[0];
  const graphs = projectGraphs(project);
  const stageLimit = project.minigames.length >= 128 || graphs.length >= 256;
  const legacyUsed = !!legacy && project.nodes.some(node => node.kind === 'minigame' && node.minigameId === legacy.id);
  const createStage = () => {
    setNotice('');
    const id = makeId('minigame');
    try {
      const result = commit('创建独立舞台交互试点', draft => {
        if (!draft.ui.customPages.some(item => item.id === page.id)) throw new Error('此页面已不存在。');
        if (draft.minigames.length >= 128 || projectGraphs(draft).length >= 256) throw new Error('小游戏或蓝图数量已达到上限。');
        const graph = createBlueprintGraph('minigame', availableBlueprintName(draft, '舞台互动逻辑'));
        const names = new Set(draft.minigames.map(item => item.name));
        let name = '舞台交互试点';
        for (let suffix = 2; names.has(name); suffix++) name = `舞台交互试点 ${suffix}`;
        addProjectGraphs(draft, graph);
        draft.minigames.push({ id, name, mode: 'blueprint', blueprintId: graph.id, uiPageId: page.id, stageObjects: [] });
      }, { separate: true });
      if (result !== false) setStageId(id);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const stageGraphId = stage?.blueprintId, legacyGraphId = legacy?.blueprintId;
  return <UiPropertyGroup id="page-stage-interaction" title="舞台交互玩法" icon={<GitBranch size={15} />} summary={games.length ? `${games.length} 项` : undefined} lazy>
    <fieldset className="ui-page-fieldset ui-page-stage-play" disabled={disabled}>
      <button type="button" className="small-button" title={stageLimit ? '小游戏或蓝图数量已达上限' : '为此页创建独立小游戏，不改动普通剧情或时间轴'} disabled={stageLimit} onClick={createStage}><Plus size={13} />创建独立舞台玩法</button>
      {stage && <>
        {stageGames.length > 1 && <Field label="舞台玩法"><select aria-label="选择舞台交互试点" value={stage.id} onChange={event => setStageId(event.currentTarget.value)}>{stageGames.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}
        <Field label="玩法名称"><input aria-label="舞台玩法名称" maxLength={120} value={stage.name} onChange={event => { if (event.target.value.trim()) minigameChange(commit, stage.id, '舞台玩法名称', game => { game.name = event.target.value; }); }} /></Field>
        {stageGraphId && openBlueprint && <button type="button" className="text-button" onClick={() => openBlueprint(stageGraphId)}><ArrowUpRight size={13} />编辑小游戏逻辑蓝图</button>}
        {resolveUiPageOpening(project, page.id).presentation !== 'overlay' && <div role="status" className="stage-object-page-notice"><span>独立页面会遮住原舞台。改为叠加后，页面里的全屏图像仍按原样显示。</span><button type="button" className="small-button" onClick={() => commit('将舞台玩法页面改为叠加弹窗', draft => {
          const target = draft.ui.customPages.find(item => item.id === page.id);
          if (target) { target.opening = { ...target.opening, ...uiPageOpeningPresets.dialog.value }; target.modal = true; }
        }, { separate: true })}>改为叠加弹窗</button></div>}
        <StageObjectEditor key={stage.id} project={project} game={stage} commit={commit} />
      </>}
      {legacy && <details className="ui-page-secondary" data-page-legacy-minigames>
        <summary title="保留已有剧情调用，不自动转为独立舞台玩法">旧工程交互定义</summary>
        <Field label="旧交互定义"><select aria-label="选择旧小游戏定义" value={legacy.id} onChange={event => setLegacyId(event.target.value)}>{legacyGames.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <div className="ui-page-legacy-name"><Field label="名称"><input aria-label="旧小游戏名称" maxLength={120} value={legacy.name} onChange={event => { if (event.target.value.trim()) minigameChange(commit, legacy.id, '小游戏名称', game => { game.name = event.target.value; }); }} /></Field><IconButton title={legacyUsed ? '剧情节点正在使用此小游戏' : '删除小游戏定义'} disabled={legacyUsed} onClick={() => {
          commit('删除小游戏定义', draft => {
            if (!draft.nodes.some(node => node.kind === 'minigame' && node.minigameId === legacy.id)) draft.minigames = draft.minigames.filter(item => item.id !== legacy.id);
          }, { separate: true });
          setLegacyId(legacyGames.find(item => item.id !== legacy.id)?.id ?? '');
        }}><Trash2 size={13} /></IconButton></div>
        <Field label="逻辑来源"><select aria-label="小游戏逻辑来源" value={legacy.mode} onChange={event => minigameChange(commit, legacy.id, '小游戏逻辑来源', (game, draft) => {
          if (event.target.value === 'blueprint') {
            game.mode = 'blueprint';
            game.blueprintId ??= projectGraphs(draft).find(item => item.kind === 'minigame')?.id;
          } else {
            const script = draft.assets.find(item => item.kind === 'script');
            if (!script) return;
            game.mode = 'script'; game.script ??= { assetId: script.id, entry: 'minigame_main', args: {} }; game.script.assetId ||= script.id;
          }
        })}><option value="blueprint">蓝图</option><option value="script" disabled={!project.assets.some(item => item.kind === 'script')}>Ren'Py 脚本</option></select></Field>
        {legacy.mode === 'blueprint' ? <>
          <Field label="逻辑蓝图"><select aria-label="小游戏逻辑蓝图" value={legacyGraphId ?? ''} onChange={event => minigameChange(commit, legacy.id, '小游戏逻辑蓝图', game => { game.blueprintId = event.target.value || undefined; })}><option value="">选择蓝图</option>{graphs.filter(item => item.kind === 'minigame').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
          {legacyGraphId && openBlueprint && <button type="button" className="text-button" onClick={() => openBlueprint(legacyGraphId)}><ArrowUpRight size={13} />编辑逻辑蓝图</button>}
        </> : <>
          <Field label="脚本素材"><UiAssetSelect project={project} assetUrl={assetUrl} kind="script" category="all" label="小游戏脚本素材" value={legacy.script?.assetId} empty="选择 .rpy 脚本" onChange={assetId => minigameChange(commit, legacy.id, '小游戏脚本素材', game => { game.script = { assetId: assetId ?? '', entry: game.script?.entry ?? 'minigame_main', args: game.script?.args ?? {} }; })} /></Field>
          <Field label="入口 Label"><input aria-label="小游戏脚本入口" value={legacy.script?.entry ?? ''} onChange={event => { if (/^[a-z][a-z0-9_]{0,63}$/.test(event.target.value)) minigameChange(commit, legacy.id, '小游戏脚本入口', game => { game.script = { assetId: game.script?.assetId ?? '', entry: event.target.value, args: game.script?.args ?? {} }; }); }} /></Field>
          <div className="ui-page-legacy-args"><small>入口参数</small><ParameterEditor value={legacy.script?.args ?? {}} onChange={args => minigameChange(commit, legacy.id, '小游戏脚本参数', game => { if (game.script) game.script.args = args; })} /></div>
        </>}
      </details>}
      {notice && <p className="ui-page-help" role="alert">{notice}</p>}
    </fieldset>
  </UiPropertyGroup>;
}
