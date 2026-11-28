import { useMemo, useState } from 'react';
import { Scan } from 'lucide-react';
import { effectiveUiTheme, type Project, type StageViewport, type UiComponent } from '../core/model';
import { hasStageViewport, setStageViewport, setStageViewportObject, stageController, stageViewport, stageViewportProblems } from '../core/stage-viewport';
import { fullControllerStage } from '../core/ui-controller-project';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { componentName, uiStageDisplayName } from '../core/ui-names';
import type { Commit } from './editor';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';

const regionFields = [ ['x', 'X'], ['y', 'Y'], ['width', '宽度'], ['height', '高度'] ] as const;

export function UiStageViewportSettings({ project, components, commit, canvas }: {
  project: Project; components: UiComponent[]; commit: Commit; canvas?: { editing: boolean; toggle: () => void; locateObject?: (id: string) => void };
}) {
  const [notice, setNotice] = useState('');
  const display = useMemo(() => components.some(component => component.stageDisplay)
    ? resolveUiControllerPage(project, components, 'ui:say').components.find(isUiStageDisplayActive) : undefined, [project, components]);
  const scheme = project.ui.instances?.find(item => item.id === project.ui.activeInstanceId);
  const local = (scheme ?? project.ui).pages?.say?.stageViewport;
  const assignment = stageController(project);
  const parentTheme = scheme ? effectiveUiTheme({ ...project.ui, activeInstanceId: scheme.baseUiId }) : undefined;
  const hasLegacySettings = !!assignment || local !== undefined || parentTheme?.pages?.say?.stageViewport !== undefined;
  const displayTarget = display && <p className="ui-page-help">当前演出画面由“{componentName(display)}”组件显示。{canvas?.locateObject && <button type="button" className="small-button" onClick={() => canvas.locateObject?.(display.id)}>定位演出显示组件</button>}</p>;
  if (!hasLegacySettings) return <UiPropertyGroup title={uiStageDisplayName} icon={<Scan size={15} />} summary={display ? componentName(display) : '在对象上配置'} searchKeywords="演出区域 舞台 立绘 背景 位置 大小 对象 组件">
    {displayTarget ?? <p className="ui-page-help">在空对象上添加“演出显示”组件，再由同页控制器指定该组件为显示目标。画面的位置和大小由对象决定，完整显示或填充裁切在组件中设置。未指定显示目标时，对话页沿用原有演出。</p>}
  </UiPropertyGroup>;
  const custom = !!local, hasRegion = hasStageViewport(project);
  const region = stageViewport(project);
  const objects = components.filter(component => component.page === 'say' && component.objectRoot && component.kind === 'panel' && !component.objectId);
  const object = objects.find(component => component.id === region.objectId);
  const objectChoices = uiComponentTargetLabels(objects);
  const problems = stageViewportProblems(project);
  const parent = project.ui.instances?.find(item => item.id === scheme?.baseUiId)?.name ?? '基础界面';
  const fitLabel = region.fit === 'contain' ? '完整显示' : '填充裁切';
  const summary = assignment ? `控制器 → ${object ? componentName(object) : assignment.targetId}` : scheme && local === undefined ? `跟随${parent}` : region.objectId ? object ? componentName(object) : '目标已失效' : custom ? fitLabel : '整幅画面';
  const setRegion = (value: StageViewport | null | undefined, separate = true) => commit('演出区域', draft => setStageViewport(draft, value), { separate });
  const editNumber = (key: typeof regionFields[number][0], value: number) => {
    const ratio = value / 100;
    if (!local || local.objectId || !Number.isFinite(ratio) || ((key === 'width' || key === 'height') && ratio <= 0) || local[key] === ratio) return;
    setRegion({ ...local, [key]: ratio }, false);
  };
  const selectObject = (id?: string) => {
    setNotice('');
    try { commit(id ? '引用演出区域对象' : '解除演出区域引用', draft => setStageViewportObject(draft, id), { separate: true }); }
    catch (error) { setNotice(error instanceof Error ? error.message : '无法引用此对象，请检查对象布局。'); }
  };
  return <UiPropertyGroup title="演出区域" icon={<Scan size={15} />} summary={`旧设置 · ${summary}`} searchKeywords={[ '舞台', '立绘', '背景', '位置', '尺寸', '空对象', '引用', '完整显示', '填充裁切' ]}>
    <p className="ui-page-help">保留旧演出区域设置，不会自动转换。新界面可在空对象上添加“演出显示”组件，再用同页控制器指定目标。</p>
    {displayTarget}
    {!assignment && <div className="ui-stage-viewport-actions">
      {!custom && hasRegion && <button type="button" className="small-button" onClick={() => setRegion(region)}>自定义演出区域</button>}
      {hasRegion && <button type="button" className="small-button" aria-label="演出区域使用全屏" onClick={() => setRegion(scheme ? null : undefined)}>整幅画面</button>}
      {scheme && local !== undefined && <button type="button" className="small-button" aria-label="恢复继承演出区域" onClick={() => setRegion(undefined)}>恢复继承</button>}
    </div>}
    {assignment ? <p className="ui-page-help">演出区域由“{componentName(assignment.owner)}”指定。{canvas?.locateObject && <button type="button" className="small-button" onClick={() => canvas.locateObject?.(assignment.owner.id)}>定位页面控制器</button>}</p> : hasRegion && <Field label="区域对象"><select aria-label="演出区域引用对象" value={region.objectId ?? ''} onChange={event => selectObject(event.target.value || undefined)}>
      <option value="">不引用对象{region.objectId ? '（保留当前区域）' : ''}</option>
      {region.objectId && !object && <option value={region.objectId}>引用对象已失效</option>}
      {objectChoices.map(({ component, label }) => <option key={component.id} value={component.id}>{label}</option>)}
    </select></Field>}
    {hasRegion && !objects.length && <p className="ui-page-help">旧演出区域也可以沿用对话页中已有空对象的布局。</p>}
    {region.objectId && <>
      <p className="ui-page-help">区域跟随对象及父级的静态布局。请在左侧层级选择“{object ? componentName(object) : region.objectId}”调整位置和尺寸；下方为计算值。暂不支持旋转、斜切、滚动或运行时变形。</p>
      {object && canvas?.locateObject && <button type="button" className="small-button" onClick={() => canvas.locateObject?.(object.id)}>定位区域对象</button>}
      {!assignment && <button type="button" className="small-button" onClick={() => selectObject()}>解除引用并保留当前区域</button>}
    </>}
    {problems.map((problem, index) => <p className="ui-page-help" key={problem.code + String(index)} role={problem.severity === 'error' ? 'alert' : 'status'}>{problem.message}{problem.severity === 'error' && problem.code === 'ui.stageViewport.object' ? '预览暂用已保存的数值区域。' : ''}</p>)}
    {notice && <p className="ui-page-help" role="alert">{notice}</p>}
    {hasRegion && <>
      <div className="ui-stage-viewport-fields">
        {regionFields.map(([key, name]) => <Field key={key} label={name + ' %'}><NumberInput aria-label={'演出区域' + name} data-stage-viewport-field={key} step={1} value={Number((region[key] * 100).toPrecision(12))} readOnly={!custom || !!region.objectId} onChange={event => editNumber(key, event.target.valueAsNumber)} /></Field>)}
      </div>
      <Field label="显示方式"><select aria-label="演出区域显示方式" value={region.fit} disabled={!custom && !assignment} onChange={event => {
        const fit = event.target.value === 'cover' ? 'cover' : 'contain';
        if (assignment) {
          const { objectId: _id, ...fallback } = effectiveUiTheme(project.ui).pages?.say?.stageViewport ?? fullControllerStage;
          setRegion({ ...fallback, fit });
        } else if (local) setRegion({ ...local, fit });
      }}><option value="contain">完整显示</option><option value="cover">填充裁切</option></select></Field>
      {custom && !display && !region.objectId && canvas && <button type="button" className="small-button" aria-pressed={canvas.editing} onClick={canvas.toggle}>{canvas.editing ? '结束演出区域编辑' : '编辑演出区域'}</button>}
    </>}
  </UiPropertyGroup>;
}
