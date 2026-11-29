import { useMemo, useState } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';
import type { Project } from '../core/model';
import { establishUiPageController, takeOverRemainingUiPageController, uiPageControllerTakeoverPreview } from '../core/ui-page-controller-authoring';
import { uiControllerActionLabel, uiControllerRouteKey, uiControllerChoices } from '../core/ui-controller-routes';
import { bindingNames, componentName, componentNames } from '../core/ui-names';
import { uiPage } from '../core/ui-pages';
import type { Commit } from './editor';

export function UiPageControllerEntry({ project, pageId, commit, onOpen, disabled }: {
  project: Project; pageId: string; commit: Commit; onOpen?: (id: string) => void; disabled?: boolean;
}) {
  const [review, setReview] = useState(false);
  const [selectedController, setSelectedController] = useState('');
  const [notice, setNotice] = useState('');
  const descriptor = uiPage(project, pageId);
  const opening = useMemo(() => uiPageControllerTakeoverPreview(project, pageId, false), [project, pageId]);
  const controllerCount = opening.existing.length;
  const existing = controllerCount > 0;
  const multiple = controllerCount > 1;
  const editable = opening.controllers.filter(item => !item.problem);
  const ownerId = selectedController || (editable.length === 1 ? editable[0].owner.id : '');
  const preview = useMemo(() => review && (!existing || ownerId) ? uiPageControllerTakeoverPreview(project, pageId, true, existing ? ownerId : undefined) : opening,
    [project, pageId, review, existing, ownerId, opening]);
  if (!descriptor) return null;
  const labels = review ? new Map(uiControllerChoices(project, descriptor.kind, pageId).map(choice => [choice.key, choice.label])) : undefined;
  const create = (takeover: boolean) => {
    try {
      let createdId: string | undefined;
      const result = commit(takeover ? '接管当前页面配置' : '创建页面控制器', draft => {
        createdId = establishUiPageController(draft, pageId, takeover).id;
      }, { separate: true });
      if (result === false || !createdId) return;
      setReview(false);
      setNotice('已创建页面控制器。');
      onOpen?.(createdId);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const takeOver = () => {
    try {
      let count = 0;
      const result = commit('接管剩余页面配置', draft => {
        count = takeOverRemainingUiPageController(draft, pageId, ownerId, preview.entries.map(entry => entry.route));
      }, { separate: true });
      if (result === false || !count) return;
      setReview(false);
      setNotice(`已接管 ${count} 项配置。`);
      onOpen?.(ownerId);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const beginReview = () => { setNotice(''); setSelectedController(editable.length === 1 ? editable[0].owner.id : ''); setReview(true); };
  const endReview = () => { setNotice(''); setSelectedController(''); setReview(false); };
  const canReview = review && (!existing || editable.some(item => item.owner.id === ownerId));
  const controllerLinks = opening.existing.map((owner, index) => {
    const name = multiple ? componentName(owner) : '页面控制器';
    const label = multiple ? `页面控制器 · ${name}` : name;
    const slots = `${owner.controller?.routes.length ?? 0} 项关联${owner.controller?.openSlots?.length ? ` · ${owner.controller.openSlots.length} 项未连接` : ''}`;
    return <button type="button" className="ui-page-index-row" key={`${owner.id}/${index}`} aria-label={'定位' + label} title={multiple ? `${name} · ${slots}` : slots} onClick={() => onOpen?.(owner.id)} disabled={!onOpen}>
      <span>{name}</span><ArrowUpRight size={13} aria-hidden="true" />
    </button>;
  });
  return <div className="ui-page-controller-index" data-page-feature="controller">
    {multiple ? <details className="ui-page-secondary" data-page-controller-list>
      <summary>页面控制器 · {controllerCount} 个</summary>
      {controllerLinks}
    </details> : existing ? controllerLinks : <button type="button" className="ui-page-index-row" aria-label="添加页面控制器" title={opening.problem ?? '添加页面控制器'} disabled={disabled || !!opening.problem || !onOpen} onClick={() => create(false)}><span>页面控制器</span><Plus size={13} aria-hidden="true" /></button>}
    <details className="ui-page-secondary" onToggle={event => { if (event.target === event.currentTarget && !event.currentTarget.open && review) endReview(); }}>
      <summary>控制器接管</summary>
      {!review && <button type="button" className="ui-page-index-row" disabled={disabled || !!opening.problem} onClick={beginReview}><span>{existing ? '接管剩余配置' : '从当前页面建立控制器'}</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
      {review && existing && <>
        {editable.length > 0 ? <label className="ui-page-help">接管到<select aria-label="接管到页面控制器" value={canReview ? ownerId : ''} disabled={disabled || editable.length === 1 && canReview} onChange={event => { setSelectedController(event.target.value); setNotice(''); }}>
          {(editable.length > 1 || !canReview) && <option value="">请选择本页控制器</option>}
          {editable.map(({ owner }) => <option key={owner.id} value={owner.id}>{componentName(owner)}</option>)}
        </select></label> : <p className="ui-page-help">本页没有可编辑的控制器，不能接管剩余配置。</p>}
        {opening.controllers.some(item => item.problem) && <details><summary>不可接管到的控制器</summary>
          <ul aria-label="不可接管到的控制器">{opening.controllers.flatMap(({ owner, problem }, index) => problem ? [<li key={`${owner.id}/${index}`}>{componentName(owner)}：{problem}</li>] : [])}</ul>
        </details>}
      </>}
    {review && <>
      {canReview && <>
        {preview.entries.length ? <details open><summary>将接管 {preview.entries.length} 项</summary>
          <ul aria-label="将接管的页面联动">{preview.entries.map(({ route, targetName }) => <li key={`${uiControllerRouteKey(route)}/${route.targetId}`}>{targetName} · {labels?.get(uiControllerRouteKey(route)) ?? (route.kind === 'text' ? bindingNames[route.binding] : route.kind === 'action' ? uiControllerActionLabel(project, route) : route.kind === 'view' ? componentNames[route.view] : '页面联动')}</li>)}</ul>
        </details> : <p className="ui-page-help">{existing ? '没有剩余可接管的配置。现有槽位及原配置保持不变。' : '没有可直接接管的配置。可创建空控制器后选择目标组件；未摆放为控件的系统默认内容不自动转换。'}</p>}
        {preview.preserved.length > 0 && <details><summary>继续使用原配置 · {preview.preserved.length} 项</summary><ul aria-label="保留的旧配置">{preview.preserved.map(({ targetId, targetName, reason }) => <li key={JSON.stringify([targetId, targetName, reason])}>{targetName}：{reason}</li>)}</ul></details>}
        <p className="ui-page-help">{existing ? '只把预审中的新项追加到选中控制器的已关联列表；已有槽位、待接项、其他控制器和保留项不变。' : '静态控件、蓝图和无法等价接管的配置保持原样。'}本次修改可以一步撤销。</p>
      </>}
      <div className="ui-stage-viewport-actions">
        {canReview && !!preview.entries.length && <button type="button" className="small-button" disabled={disabled || !!preview.problem} onClick={existing ? takeOver : () => create(true)}>{existing ? '确认接管剩余配置' : '确认接管并编辑'}</button>}
        {!existing && <button type="button" className={preview.entries.length ? 'text-button' : 'small-button'} disabled={disabled || !!preview.problem} onClick={() => create(false)}>创建空控制器</button>}
        <button type="button" className="text-button" onClick={endReview}>取消</button>
      </div>
    </>}
    {preview.problem && <p className="ui-page-help" role="status">{preview.problem}</p>}
    </details>
    {notice && <p className="ui-page-help" role="status">{notice}</p>}
  </div>;
}
