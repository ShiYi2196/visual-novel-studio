import { useState, type ReactNode } from 'react';
import { Ellipsis, Plus, GitBranch, Trash2 } from 'lucide-react';
import { inheritanceReaches, makeId, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { IconButton } from './components';
import { ParameterEditor } from './ParameterEditor';
import { UiToolbarPopover } from './UiToolbarPopover';
import { editorLayoutEvent, updateEditorLayout } from '../core/editor-layout';
import { UiAssetSelect } from './AssetPicker';
import { StageObjectEditor } from './StageObjectEditor';
import { addProjectGraphs } from '../core/project-resources';
import { createBlueprintGraph } from '../core/blueprint';
import { availableBlueprintName } from '../core/blueprint-names';

export function UiPageOptions({ project, page, customPageId, commit, assetUrl, openBlueprint, createCustomPage, createConfirmationPage, deleteCustomPage, clearSelection, connectionActions }: {
  project: Project; page: UiComponent['page']; customPageId?: string; commit: Commit; assetUrl: AssetUrl;
  openBlueprint?: OpenBlueprintGraph; createCustomPage: () => void; createConfirmationPage: () => void; deleteCustomPage: () => void; clearSelection: () => void; connectionActions: ReactNode;
}) {
  const customPages = project.ui.customPages, activeCustomPage = customPages.find(p => p.id === customPageId);
  const instances = project.ui.instances ?? [], activeInstance = instances.find(instance => instance.id === project.ui.activeInstanceId);
  const canCreateInstance = instances.length < 64, derivedInstances = instances.filter(instance => instance.baseUiId === activeInstance?.id && !!activeInstance);
  const [legacyMinigameId, setLegacyMinigameId] = useState('');
  const [stageMinigameId, setStageMinigameId] = useState('');
  const pageMinigames = (project.minigames ?? []).filter(item => item.uiPageId === activeCustomPage?.id);
  const legacyMinigames = pageMinigames.filter(item => item.stageObjects === undefined);
  const stageMinigames = pageMinigames.filter(item => item.stageObjects !== undefined);
  const activeLegacyMinigame = legacyMinigames.find(item => item.id === legacyMinigameId) ?? legacyMinigames[0];
  const activeStageMinigame = stageMinigames.find(item => item.id === stageMinigameId) ?? stageMinigames[0];
  const select = (_id?: string) => clearSelection();
  const createInstance = (derived: boolean) => {
    if (!canCreateInstance) return;
    const id = makeId('ui_instance');
    commit(derived ? '创建派生界面实例' : '新建界面实例', draft => {
      const items = draft.ui.instances ??= [];
      if (items.length >= 64) return;
      items.push({ id, name: derived && activeInstance ? activeInstance.name.slice(0, 114) + ' 派生' : '界面实例 ' + (items.length + 1), baseUiId: derived ? activeInstance?.id : undefined, components: [] });
      draft.ui.activeInstanceId = id;
    }, { separate: true });
    clearSelection();
  };
  const createStageMinigame = () => {
    if (!activeCustomPage || (project.minigames?.length ?? 0) >= 128) return;
    const graph = createBlueprintGraph('minigame', availableBlueprintName(project, '舞台互动逻辑'));
    const id = makeId('minigame');
    const existingNames = new Set((project.minigames ?? []).map(item => item.name));
    let name = '舞台交互试点';
    for (let suffix = 2; existingNames.has(name); suffix++) name = `舞台交互试点 ${suffix}`;
    commit('创建独立舞台交互试点', draft => {
      addProjectGraphs(draft, graph);
      (draft.minigames ??= []).push({ id, name, mode: 'blueprint', blueprintId: graph.id, uiPageId: activeCustomPage.id, stageObjects: [] });
    }, { separate: true });
    setStageMinigameId(id);
  };
  return <UiToolbarPopover label="页面选项" title="页面选项：新建、重命名、使用位置与界面方案" icon={<Ellipsis size={17} />}>
    <div className="ui-page-menu-actions"><button type="button" className="small-button" data-close-ui-popover disabled={customPages.length >= 64} onClick={createCustomPage}><Plus size={14} />新建自定义页面</button>
      <button type="button" className="small-button" data-close-ui-popover disabled={customPages.length >= 64} onClick={createConfirmationPage}><Plus size={14} />确认框（叠加弹窗）</button>
      {page === 'custom' && <button type="button" className="small-button" data-close-ui-popover aria-label="删除自定义页面" title={pageMinigames.length ? '先删除使用此页面的旧交互定义' : '删除自定义页面'} disabled={!activeCustomPage || pageMinigames.length > 0} onClick={deleteCustomPage}><Trash2 size={14} />删除页面</button>}
    </div>
    {page === 'custom' && activeCustomPage && <label><span>页面名称</span><input aria-label="自定义页面名称" maxLength={120} value={activeCustomPage.name} onChange={event => { if (event.target.value.trim()) commit('自定义页面名称', draft => { const target = draft.ui.customPages.find(item => item.id === activeCustomPage.id); if (target) target.name = event.target.value; }); }} /></label>}
    {connectionActions}
    {page !== 'custom' && <details className="ui-scheme-options"><summary>界面方案 · {activeInstance?.name ?? '基础界面'}</summary>
      <label title="选择要编辑并供游戏使用的界面方案；派生方案可以继承基础方案的控件和主题。"><span>界面方案</span><select aria-label="选择界面实例" value={activeInstance?.id ?? ''} onChange={event => {
        const instanceId = event.target.value || undefined;
        commit('切换界面实例', draft => { draft.ui.activeInstanceId = instanceId; });
        select(undefined);
      }}><option value="">主题默认</option>{instances.map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>
      <div className="ui-page-menu-actions">
        <IconButton title={canCreateInstance ? '新建界面实例' : '界面实例已达 64 个'} disabled={!canCreateInstance} onClick={() => createInstance(false)}><Plus size={16} /></IconButton>
        <IconButton title="创建派生界面实例" disabled={!activeInstance || !canCreateInstance} onClick={() => createInstance(true)}><GitBranch size={16} /></IconButton>
        <IconButton title={derivedInstances.length ? `被 ${derivedInstances.length} 个界面实例继承，无法删除` : '删除界面实例'} disabled={!activeInstance || derivedInstances.length > 0} onClick={() => {
          if (!activeInstance || derivedInstances.length) return;
          commit('删除界面实例', draft => {
            if (draft.ui.instances?.some(instance => instance.baseUiId === activeInstance.id)) return;
            draft.ui.instances = draft.ui.instances?.filter(instance => instance.id !== activeInstance.id);
            draft.ui.activeInstanceId = activeInstance.baseUiId;
          });
          select(undefined);
        }}><Trash2 size={16} /></IconButton>
      </div>
      {activeInstance && <>
        <label><span>名称</span><input aria-label="界面实例名称" maxLength={120} value={activeInstance.name} onChange={event => {
          const name = event.target.value;
          if (!name.trim()) return;
          commit('界面实例名称', draft => { const instance = draft.ui.instances?.find(item => item.id === activeInstance.id); if (instance) instance.name = name; });
        }} /></label>
        <label><span>继承自</span><select aria-label="基础界面实例" value={activeInstance.baseUiId ?? ''} onChange={event => {
          const baseUiId = event.target.value || undefined;
          commit('界面实例继承', draft => {
            const items = draft.ui.instances ?? [];
            if (inheritanceReaches(items, baseUiId, activeInstance.id, item => item.baseUiId)) return;
            const instance = items.find(item => item.id === activeInstance.id);
            if (instance) instance.baseUiId = baseUiId;
          });
          select(undefined);
        }}><option value="">主题默认</option>{instances.filter(instance => !inheritanceReaches(instances, instance.id, activeInstance.id, item => item.baseUiId)).map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>
        <label title="供当前方案的多个页面共用；只修改本页行为请使用右侧页面事件。"><span>方案共用蓝图</span><select aria-label="界面实例蓝图" value={activeInstance.blueprintId ?? ''} onChange={event => commit('界面实例蓝图', draft => { const instance = draft.ui.instances?.find(item => item.id === activeInstance.id); if (instance) instance.blueprintId = event.target.value || undefined; })}><option value="">不绑定</option>{(projectGraphs(project) ?? []).map(graph => <option key={graph.id} value={graph.id}>{graph.name}</option>)}</select></label>
      </>}
    </details>}
    {page === 'custom' && activeCustomPage && <details className="ui-stage-interaction-options"><summary>舞台交互试点</summary>
      <p className="muted">在此页面里独立运行小游戏舞台逻辑与角色/视觉对象点击热区；不改变普通台词、页面事件或旧时间轴。创建后，在剧情蓝图添加「小游戏」节点并选择此定义即可调用。</p>
      <button type="button" className="small-button" disabled={(project.minigames?.length ?? 0) >= 128} onClick={createStageMinigame}><Plus size={14} />创建独立舞台玩法</button>
      {stageMinigames.length > 0 && <>
        <label><span>舞台玩法</span><select aria-label="选择舞台交互试点" value={activeStageMinigame?.id ?? ''} onChange={event => setStageMinigameId(event.target.value)}>{stageMinigames.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {activeStageMinigame && <>
          <label><span>玩法名称</span><input aria-label="舞台玩法名称" maxLength={120} value={activeStageMinigame.name} onChange={event => { if (event.target.value.trim()) commit('舞台玩法名称', draft => { const target = draft.minigames?.find(item => item.id === activeStageMinigame.id); if (target) target.name = event.target.value; }); }} /></label>
          {activeStageMinigame.blueprintId && openBlueprint && <button type="button" className="text-button" data-close-ui-popover onClick={() => openBlueprint(activeStageMinigame.blueprintId!)}><GitBranch size={13} />编辑小游戏逻辑蓝图</button>}
          {activeCustomPage.opening?.presentation !== 'overlay' && <div role="status" className="stage-object-page-notice"><span>此页的全屏背景会遮住舞台。需要看到原舞台时，可改成叠加弹窗；原背景设置会保留。</span><button type="button" className="small-button" onClick={() => commit('将舞台玩法页面改为叠加弹窗', draft => {
            const target = draft.ui.customPages.find(item => item.id === activeCustomPage.id);
            if (target) target.opening = { ...target.opening, presentation: 'overlay', wait: true, input: 'block', lifetime: 'owner', closeOnEscape: true };
          }, { separate: true })}>改为叠加弹窗</button></div>}
          <StageObjectEditor project={project} game={activeStageMinigame} commit={commit} />
          <small>在剧情蓝图放置「小游戏」节点，模板选“自定义”，再选“{activeStageMinigame.name}”；玩法结束后把成功、失败或取消出口接到后续剧情。</small>
        </>}
      </>}
    </details>}
    {page === 'custom' && legacyMinigames.length > 0 && <details><summary>旧工程交互定义</summary>
      <p className="muted">旧工程兼容区：已有定义继续按原有剧情调用，不会自动转换。独立舞台对象试点请在上方单独创建。</p>
      <label><span>旧交互定义</span><select aria-label="选择旧小游戏定义" value={activeLegacyMinigame?.id ?? ''} onChange={event => setLegacyMinigameId(event.target.value)}><option value="">选择小游戏</option>{legacyMinigames.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="ui-page-menu-actions"><IconButton title={activeLegacyMinigame && project.nodes.some(node => node.kind === 'minigame' && node.minigameId === activeLegacyMinigame.id) ? '剧情节点正在使用此小游戏' : '删除小游戏定义'} disabled={!activeLegacyMinigame || project.nodes.some(node => node.kind === 'minigame' && node.minigameId === activeLegacyMinigame.id)} onClick={() => {
        if (!activeLegacyMinigame) return;
        const nextId = legacyMinigames.find(item => item.id !== activeLegacyMinigame.id)?.id ?? '';
        commit('删除小游戏定义', draft => { draft.minigames = (draft.minigames ?? []).filter(item => item.id !== activeLegacyMinigame.id); });
        setLegacyMinigameId(nextId);
      }}><Trash2 size={16} /></IconButton></div>
      {activeLegacyMinigame && <><label><span>名称</span><input aria-label="旧小游戏名称" maxLength={120} value={activeLegacyMinigame.name} onChange={event => { if (event.target.value.trim()) commit('小游戏名称', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (target) target.name = event.target.value; }); }} /></label>
        <label><span>逻辑来源</span><select aria-label="小游戏逻辑来源" value={activeLegacyMinigame.mode} onChange={event => commit('小游戏逻辑来源', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (!target) return; target.mode = event.target.value as 'blueprint' | 'script'; if (target.mode === 'blueprint') target.blueprintId ??= projectGraphs(draft)?.find(item => item.kind === 'minigame')?.id; else { const scriptAsset = draft.assets.find(item => item.kind === 'script'); if (!scriptAsset) return; target.script ??= { assetId: scriptAsset.id, entry: 'minigame_main', args: {} }; target.script.assetId ||= scriptAsset.id; } })}><option value="blueprint">蓝图</option><option value="script" disabled={!project.assets.some(item => item.kind === 'script')}>Ren'Py 脚本</option></select></label>
        {activeLegacyMinigame.mode === 'blueprint' ? <label><span>逻辑蓝图</span><select aria-label="小游戏逻辑蓝图" value={activeLegacyMinigame.blueprintId ?? ''} onChange={event => commit('小游戏逻辑蓝图', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (target) target.blueprintId = event.target.value || undefined; })}><option value="">选择蓝图</option>{(projectGraphs(project) ?? []).filter(item => item.kind === 'minigame').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <><label><span>脚本素材</span><UiAssetSelect project={project} assetUrl={assetUrl} kind="script" category="all" label="小游戏脚本素材" value={activeLegacyMinigame.script?.assetId} empty="选择 .rpy 脚本" onChange={assetId => commit('小游戏脚本素材', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (target) target.script = { assetId: assetId ?? '', entry: target.script?.entry ?? 'minigame_main', args: target.script?.args ?? {} }; })} /></label><label><span>入口 Label</span><input aria-label="小游戏脚本入口" value={activeLegacyMinigame.script?.entry ?? ''} onChange={event => { if (/^[a-z][a-z0-9_]{0,63}$/.test(event.target.value)) commit('小游戏脚本入口', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (target) target.script = { assetId: target.script?.assetId ?? '', entry: event.target.value, args: target.script?.args ?? {} }; }); }} /></label><div className="minigame-script-args"><span>入口参数</span><ParameterEditor value={activeLegacyMinigame.script?.args ?? {}} onChange={args => commit('小游戏脚本参数', draft => { const target = draft.minigames?.find(item => item.id === activeLegacyMinigame.id); if (target?.script) target.script.args = args; })} /></div></>}
      </>}
      {activeLegacyMinigame?.mode === 'blueprint' && activeLegacyMinigame.blueprintId && openBlueprint && <button className="text-button" onClick={() => openBlueprint(activeLegacyMinigame.blueprintId!)}><GitBranch size={13} />编辑逻辑蓝图</button>}
    </details>}
    <div className="ui-layout-reset-menu"><button type="button" className="text-button" data-close-ui-popover aria-label="恢复面板布局" title="只恢复编辑器面板的位置与尺寸，不改变页面或控件。" onClick={() => {
      const key = updateEditorLayout(localStorage, { workspace: 'ui', reset: true });
      window.dispatchEvent(new CustomEvent(editorLayoutEvent, { detail: key }));
    }}>恢复面板布局</button></div>
  </UiToolbarPopover>;
}
