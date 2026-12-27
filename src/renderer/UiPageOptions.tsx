import { Ellipsis, GitBranch, Plus, Trash2 } from 'lucide-react';
import { useContext, useMemo, useState } from 'react';
import { editorLayoutEvent, updateEditorLayout } from '../core/editor-layout';
import { inheritanceReaches, makeId, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { createOptionalUiPanel, optionalUiPanels, type OptionalUiPanel } from '../core/ui-optional-panels';
import { builtinUiPages } from '../core/ui-page-catalog';
import { useUiPageRequest } from './UiReferenceSelect';
import { UiFlowAuthoringStatusContext } from './UiFlowEditing';
import { IconButton } from './components';
import type { Commit } from './editor';
import { UiToolbarPopover } from './UiToolbarPopover';
import { unusedBuiltinUiPages } from '../core/ui-page-removal';
import { UiPageCleanupDialog } from './UiPageCleanupDialog';

export function UiPageOptions({ project, page, customPageId, commit, createCustomPage, createConfirmationPage, createDataDialogPage, deleteCustomPage, clearSelection }: {
  project: Project; page: UiComponent['page']; customPageId?: string; commit: Commit;
  createCustomPage: () => void; createConfirmationPage: () => void; createDataDialogPage?: () => void; deleteCustomPage: () => void; clearSelection: () => void;
}) {
  const [cleanup, setCleanup] = useState(false);
  const [problem, setProblem] = useState('');
  const request = useUiPageRequest();
  const { saving } = useContext(UiFlowAuthoringStatusContext);
  const cleanupPages = useMemo(() => unusedBuiltinUiPages(project), [project]);
  const missingPanels = optionalUiPanels.filter(role => !cleanupPages.some(item => item.kind === role));
  const createPanel = (role: OptionalUiPanel) => {
    if (!request) return;
    setProblem('');
    try {
      let pageId = '';
      const result = commit('创建' + builtinUiPages[role].name, draft => { pageId = createOptionalUiPanel(draft, role); }, { separate: true });
      if (result !== false && pageId) request.select(pageId);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const customPages = project.ui.customPages, activeCustomPage = customPages.find(item => item.id === customPageId);
  const instances = project.ui.instances ?? [], activeInstance = instances.find(instance => instance.id === project.ui.activeInstanceId);
  const canCreateInstance = instances.length < 64, derivedInstances = instances.filter(instance => instance.baseUiId === activeInstance?.id && !!activeInstance);
  const pageInUse = !!activeCustomPage && project.minigames.some(game => game.uiPageId === activeCustomPage.id);
  const createInstance = (derived: boolean) => {
    if (!canCreateInstance) return;
    const id = makeId('ui_instance');
    if (commit(derived ? '创建派生界面实例' : '新建界面实例', draft => {
      const items = draft.ui.instances ??= [];
      if (items.length >= 64) return;
      items.push({ id, name: derived && activeInstance ? activeInstance.name.slice(0, 114) + ' 派生' : '界面实例 ' + (items.length + 1), baseUiId: derived ? activeInstance?.id : undefined, components: [] });
      draft.ui.activeInstanceId = id;
    }, { separate: true }) !== false) clearSelection();
  };
  return <><UiToolbarPopover label="页面选项" title="页面选项：新建、删除、界面方案和面板布局" icon={<Ellipsis size={17} />}>
    <div className="ui-page-menu-actions"><button type="button" className="small-button" data-close-ui-popover disabled={customPages.length >= 64} onClick={createCustomPage}><Plus size={14} />新建自定义页面</button>
      <button type="button" className="small-button" data-close-ui-popover disabled={customPages.length >= 64} onClick={createConfirmationPage}><Plus size={14} />确认框（叠加弹窗）</button>
      <button type="button" className="small-button" data-close-ui-popover title="带提示内容、数量输出和三个可编辑选项的叠加弹窗" disabled={customPages.length >= 64 || !createDataDialogPage} onClick={createDataDialogPage}><Plus size={14} />数据弹窗</button>
      {missingPanels.map(role => <button key={role} type="button" className="small-button" disabled={!request || saving} onClick={() => createPanel(role)}
        title={role === 'pause' ? '创建后可在「菜单快捷键打开」中选择「暂停菜单」' : '创建并打开「' + builtinUiPages[role].name + '」'}><Plus size={14} />{builtinUiPages[role].name}</button>)}
      {page === 'custom' && <button type="button" className="small-button" data-close-ui-popover aria-label="删除自定义页面" title={pageInUse ? '先移除此页的小游戏引用' : '删除自定义页面'} disabled={!activeCustomPage || pageInUse} onClick={deleteCustomPage}><Trash2 size={14} />删除页面</button>}
      {cleanupPages.length > 0 && <button type="button" className="small-button" data-close-ui-popover onClick={() => setCleanup(true)}><Trash2 size={14} />清理多余系统页面…</button>}
    </div>
    {problem && <p className="error-text" role="alert">{problem}</p>}
    {page !== 'custom' && <details className="ui-scheme-options"><summary>界面方案 · {activeInstance?.name ?? '基础界面'}</summary>
      <label title="选择要编辑并供游戏使用的界面方案；派生方案可以继承基础方案的控件和主题。"><span>界面方案</span><select aria-label="选择界面实例" value={activeInstance?.id ?? ''} onChange={event => {
        const instanceId = event.target.value || undefined;
        if (commit('切换界面实例', draft => { draft.ui.activeInstanceId = instanceId; }) !== false) clearSelection();
      }}><option value="">基础界面</option>{instances.map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>
      <div className="ui-page-menu-actions">
        <IconButton title={canCreateInstance ? '新建界面实例' : '界面实例已达 64 个'} disabled={!canCreateInstance} onClick={() => createInstance(false)}><Plus size={16} /></IconButton>
        <IconButton title="创建派生界面实例" disabled={!activeInstance || !canCreateInstance} onClick={() => createInstance(true)}><GitBranch size={16} /></IconButton>
        <IconButton title={derivedInstances.length ? `被 ${derivedInstances.length} 个界面实例继承，无法删除` : '删除界面实例'} disabled={!activeInstance || derivedInstances.length > 0} onClick={() => {
          if (!activeInstance || derivedInstances.length) return;
          if (commit('删除界面实例', draft => {
            if (draft.ui.instances?.some(instance => instance.baseUiId === activeInstance.id)) return;
            draft.ui.instances = draft.ui.instances?.filter(instance => instance.id !== activeInstance.id);
            draft.ui.activeInstanceId = activeInstance.baseUiId;
          }) !== false) clearSelection();
        }}><Trash2 size={16} /></IconButton>
      </div>
      {activeInstance && <details className="ui-scheme-options"><summary>方案管理</summary>
        <label><span>名称</span><input aria-label="界面实例名称" maxLength={120} value={activeInstance.name} onChange={event => {
          const name = event.target.value;
          if (name.trim()) commit('界面实例名称', draft => { const instance = draft.ui.instances?.find(item => item.id === activeInstance.id); if (instance) instance.name = name; });
        }} /></label>
        <label><span>继承自</span><select aria-label="基础界面实例" value={activeInstance.baseUiId ?? ''} onChange={event => {
          const baseUiId = event.target.value || undefined;
          if (commit('界面实例继承', draft => {
            const items = draft.ui.instances ?? [];
            if (inheritanceReaches(items, baseUiId, activeInstance.id, item => item.baseUiId)) return;
            const instance = items.find(item => item.id === activeInstance.id);
            if (instance) instance.baseUiId = baseUiId;
          }) !== false) clearSelection();
        }}><option value="">基础界面</option>{instances.filter(instance => !inheritanceReaches(instances, instance.id, activeInstance.id, item => item.baseUiId)).map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>
        <label title="供当前方案的多个页面共用；只修改本页行为请使用右侧页面事件。"><span>方案共用蓝图</span><select aria-label="界面实例蓝图" value={activeInstance.blueprintId ?? ''} onChange={event => commit('界面实例蓝图', draft => { const instance = draft.ui.instances?.find(item => item.id === activeInstance.id); if (instance) instance.blueprintId = event.target.value || undefined; })}><option value="">不绑定</option>{projectGraphs(project).filter(graph => !graph.native || graph.id === activeInstance.blueprintId).map(graph => <option key={graph.id} value={graph.id} disabled={!!graph.native}>{graph.name}{graph.native && '（旧脚本已停用）'}</option>)}</select></label>
      </details>}
    </details>}
    <div className="ui-layout-reset-menu"><button type="button" className="text-button" data-close-ui-popover aria-label="恢复面板布局" title="只恢复编辑器面板的位置与尺寸，不改变页面或控件。" onClick={() => {
      const key = updateEditorLayout(localStorage, { workspace: 'ui', reset: true });
      window.dispatchEvent(new CustomEvent(editorLayoutEvent, { detail: key }));
    }}>恢复面板布局</button></div>
  </UiToolbarPopover>{cleanup && <UiPageCleanupDialog project={project} commit={commit} onClose={() => setCleanup(false)} />}</>;
}
