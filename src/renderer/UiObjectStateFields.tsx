import type { Project, UiComponent } from '../core/model';
import { setUiAuthorState, type UiAuthorStateProperty } from '../core/ui-author-state';
import { setGameRuntimeUiActive } from '../core/game-runtime-ui';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { Field } from './components';
import { useUiPropertyControlPreview } from './UiPropertyControl';
import type { EditUiComponent } from './editor';
import './ui-object-state.css';

export function UiObjectStateFields({ project, component, disabled, showVisibility, visibilitySource, edit }: {
  project: Project;
  component: UiComponent;
  disabled: boolean;
  showVisibility: boolean;
  visibilitySource?: string;
  edit: EditUiComponent;
}) {
  const preview = useUiPropertyControlPreview(component);
  const change = (property: UiAuthorStateProperty, value: boolean) => edit((target: UiComponent, draft: Project) => {
    if (target.propertyControls?.[property] || property === 'visible' && visibilitySource) return;
    if (property === 'active' && setGameRuntimeUiActive(draft, target.id, value)) return;
    if (setUiAuthorState(target, property, value) && !value) requireProjectFormat(draft, uiConfirmationProjectFormat);
  }, { separate: true });

  return <fieldset className="ui-object-state-fields" aria-label="对象状态" data-ui-object-state={component.id} disabled={disabled}>
    <legend>对象状态与关联</legend>
    <Field label="启用对象" uiProperty="active" hint="关闭后，整个对象、所有组件及子对象停止工作。各自的设置会保留，重新启用不会继续已经取消的旧任务。">
      <input aria-label="启用对象" type="checkbox" checked={preview.active !== false && !project.gameRuntime?.objects.some(object => object.uiObjectId === component.id && object.enabled === false)} onChange={event => change('active', event.currentTarget.checked)} />
    </Field>
    {showVisibility && <Field label="游戏中显示" uiProperty="visible" hint="控制整个对象及子对象的显示。隐藏后不能点击，纯逻辑和页面音乐仍可运行；层级里的眼睛只影响编辑器画布。">
      <input aria-label="游戏中显示" type="checkbox" checked={preview.visible !== false} disabled={!!visibilitySource} onChange={event => change('visible', event.currentTarget.checked)} />
    </Field>}
    {showVisibility && visibilitySource && <p className="ui-object-state-source" role="note">显示由{visibilitySource}控制。</p>}
    <p className="ui-object-state-scope">对象启用也可在左侧层级切换。右键属性可关联参数，作用于整个对象及子对象。</p>
  </fieldset>;
}
