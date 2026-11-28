import type { Project, UiComponent } from '../core/model';
import { uiAncestors } from '../core/ui-hierarchy';
import { uiInteractionIconLabels, uiInteractionIconSearch } from '../core/ui-inspector-appearance';
import { UiAssetSelect } from './AssetPicker';
import { Field } from './components';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { AssetUrl } from './StageEditor';
import type { UiComponentEdit } from './ui-design-field-editors';

export function UiInteractionIcons({ project, component, peers, assetUrl, edit }: {
  project: Project; component: UiComponent; peers: UiComponent[]; assetUrl: AssetUrl; edit: UiComponentEdit;
}) {
  if (component.kind !== 'image' || !component.parentId) return null;
  const ancestors = uiAncestors(peers, component.id);
  const buttonIndex = ancestors.findIndex(parent => parent.kind === 'button');
  const interrupted = ancestors.slice(0, buttonIndex).some(parent => !parent.inheritState);
  return <UiPropertyGroup id="image-interaction-icons" title="交互图标" summary="悬停、按下、选中、禁用" searchKeywords={uiInteractionIconSearch}>
    {buttonIndex < 0 ? <p className="ui-appearance-note">将图片放到按钮下方，即可跟随该按钮切换图标。</p>
      : interrupted && <p className="ui-appearance-note">请在图片与按钮之间的父对象上开启「跟随父级按钮状态」。</p>}
    {!component.inheritState && <button type="button" className="text-button" onClick={() => edit(target => { target.inheritState = true; }, { separate: true })}>开启图片的状态跟随</button>}
    {(Object.keys(uiInteractionIconLabels) as (keyof typeof uiInteractionIconLabels)[]).map(state => {
      const label = uiInteractionIconLabels[state];
      const fallback = (state === 'pressed' || state === 'selected') && component.skin?.hover ? '沿用悬停图标' : '沿用普通图片';
      return <Field key={state} label={label}><UiAssetSelect project={project} kind="image" category="all" label={label} assetUrl={assetUrl} value={component.skin?.[state]} empty={fallback} onChange={value => edit(target => {
        if (value) (target.skin ??= {})[state] = value;
        else if (target.skin) delete target.skin[state];
      }, { separate: true })} /></Field>;
    })}
  </UiPropertyGroup>;
}
