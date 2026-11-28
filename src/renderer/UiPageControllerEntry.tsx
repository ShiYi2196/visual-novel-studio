import { useMemo, useState } from 'react';
import { ArrowUpRight, Settings2 } from 'lucide-react';
import type { Project } from '../core/model';
import { establishUiPageController, takeOverRemainingUiPageController, uiPageControllerTakeoverPreview } from '../core/ui-page-controller-authoring';
import { uiControllerActionLabel, uiControllerRouteKey, uiControllerChoices } from '../core/ui-controller-routes';
import { bindingNames, componentName, componentNames } from '../core/ui-names';
import { uiPage } from '../core/ui-pages';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { Commit } from './editor';

export function UiPageControllerEntry({ project, pageId, commit, onOpen, disabled }: {
  project: Project; pageId: string; commit: Commit; onOpen?: (id: string) => void; disabled?: boolean;
}) {
  const [review, setReview] = useState(false);
  const [selectedController, setSelectedController] = useState('');
  const [notice, setNotice] = useState('');
  const descriptor = uiPage(project, pageId);
  const opening = useMemo(() => uiPageControllerTakeoverPreview(project, pageId, false), [project, pageId]);
  const existing = opening.existing.length > 0;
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
  return <UiPropertyGroup id="page-controller-entry" title="页面控制器" icon={<Settings2 size={15} />} defaultOpen searchKeywords="页面控制器 联动 系统区域 接管 旧页面">
    {existing ? <>
      <p className="ui-page-help">在控制器中集中设置本页的系统内容、按钮和变量联动。</p>
      <div className="ui-page-event-links">{opening.existing.map((owner, index) => <button type="button" className="ui-page-event-link" key={`${owner.id}/${index}`} onClick={() => onOpen?.(owner.id)} disabled={!onOpen}>
        <span>编辑页面控制器{opening.existing.length > 1 ? ` · ${componentName(owner)}` : ''}</span><small>{owner.controller?.routes.length ?? 0} 项关联{owner.controller?.openSlots?.length ? ` · ${owner.controller.openSlots.length} 项未连接` : ''}</small><ArrowUpRight size={13} aria-hidden="true" />
      </button>)}</div>
      {!review && <button type="button" className="ui-page-event-link" disabled={disabled || !!opening.problem} onClick={beginReview}><span>接管剩余配置</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
      {review && <>
        {editable.length > 0 ? <label className="ui-page-help">接管到<select aria-label="接管到页面控制器" value={canReview ? ownerId : ''} disabled={disabled || editable.length === 1 && canReview} onChange={event => { setSelectedController(event.target.value); setNotice(''); }}>
          {(editable.length > 1 || !canReview) && <option value="">请选择本页控制器</option>}
          {editable.map(({ owner }) => <option key={owner.id} value={owner.id}>{componentName(owner)}</option>)}
        </select></label> : <p className="ui-page-help">本页没有可编辑的控制器，不能接管剩余配置。</p>}
        {opening.controllers.some(item => item.problem) && <details><summary>不可接管到的控制器</summary>
          <ul aria-label="不可接管到的控制器">{opening.controllers.flatMap(({ owner, problem }, index) => problem ? [<li key={`${owner.id}/${index}`}>{componentName(owner)}：{problem}</li>] : [])}</ul>
        </details>}
      </>}
    </> : <p className="ui-page-help">把本页已有的可编辑联动集中管理。不会移动现有控件，也不会关闭系统默认内容。</p>}
    {!existing && !review && <button type="button" className="ui-page-event-link" disabled={disabled || !!preview.problem || !onOpen} onClick={beginReview}><span>从当前页面建立控制器</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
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
    {notice && <p className="ui-page-help" role="status">{notice}</p>}
  </UiPropertyGroup>;
}
