import type { Project, UiComponent } from '../core/model';
import { parameterSetFor, parameterSets } from '../core/parameter-sets';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { componentName } from '../core/ui-names';
import { acceptsDialogueIndicatorParameter, dialogueIndicatorAsset } from '../core/ui-page-media';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiReferenceSelect } from './UiReferenceSelect';
import type { EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';

export function UiPageMediaFields({ project, component, peers, pageId, edit, assetUrl, embedded = false }: { project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; edit: EditUiComponent; assetUrl: AssetUrl; embedded?: boolean }) {
  if (component.dialogueIndicator) {
    const indicator = component.dialogueIndicator;
    const projection = resolveUiControllerPage(project, peers, pageId).components;
    const target = projection.find(item => item.id === indicator.targetId);
    const asset = dialogueIndicatorAsset(project, indicator);
    const selectedParameter = project.variables.find(parameter => parameter.id === indicator.parameterId);
    const parameterMissing = !!indicator.parameterId && !selectedParameter;
    const parameterMismatched = !!selectedParameter && !acceptsDialogueIndicatorParameter(selectedParameter);
    const imageParameters = project.variables.filter(acceptsDialogueIndicatorParameter).map(parameter => ({ parameter, groupId: parameterSetFor(project, parameter).id }));
    const body = <>
      {!embedded && <p className="ui-object-help">选择负责台词的文字组件。文字演出完成后，图标跟随句末显示，点击提前显示全文时也会立即出现。留空图片可隐藏提示。</p>}
      <Field label="台词文字组件"><UiReferenceSelect label="继续提示目标文字" value={indicator.targetId} empty="尚未指定" options={peers.filter(item => item.objectId && item.kind === 'text').map(item => ({ id: item.id, name: `${componentName(peers.find(owner => owner.id === item.objectId) ?? item)} / ${componentName(item)}` }))} onChange={id => edit(item => { item.dialogueIndicator!.targetId = id || undefined; })} /></Field>
      {!!indicator.targetId && (!target || target.binding !== 'dialogue') && <p className="ui-object-help" role="status">所选文字尚未接收当前台词，请在对白逻辑组件中指定它；接好后继续提示才会生效。</p>}
      <Field label="图片来源"><select aria-label="对白继续提示图片来源" value={indicator.parameterId ?? ''} onChange={event => {
        const id = event.target.value;
        edit(({ dialogueIndicator: setting }) => {
          if (!setting) return;
          if (id) {
            delete setting.assetId;
            setting.parameterId = id;
          } else delete setting.parameterId;
        });
      }}>
        <option value="">固定图片</option>
        {(parameterMissing || parameterMismatched) && <option value={indicator.parameterId} disabled>{selectedParameter ? `${selectedParameter.name}（类型不匹配）` : '已丢失的图片参数'}</option>}
        {parameterSets(project).map(group => {
          const options = imageParameters.filter(parameter => parameter.groupId === group.id);
          return options.length > 0 && <optgroup key={group.id} label={group.name}>{options.map(({ parameter }) => <option key={parameter.id} value={parameter.id}>{parameter.name}</option>)}</optgroup>;
        })}
      </select></Field>
      {parameterMissing && <p className="ui-object-help" role="status">图片参数已不存在，请重新选择。</p>}
      {parameterMismatched && <p className="ui-object-help" role="status">来源必须是图片参数，请重新选择。</p>}
      {!indicator.parameterId && <Field label="提示图片"><UiAssetSelect project={project} assetUrl={assetUrl} kind="image" label="对白继续提示图片" empty="不显示提示" value={indicator.assetId} onChange={value => edit(item => { item.dialogueIndicator!.assetId = value; })} /></Field>}
      {(indicator.assetId || indicator.parameterId) && <Field label="图片宽度"><NumberInput aria-label="对白继续提示宽度" min={1} value={indicator.width ?? asset?.width ?? 32} onChange={event => edit(item => { item.dialogueIndicator!.width = Math.max(1, Number(event.target.value)); })} /></Field>}
    </>;
    return embedded ? <>{body}</> : <UiPropertyGroup id="dialogue-indicator" title="对白继续提示" defaultOpen searchKeywords="继续 等待 图标 句末 对白 文字 目标 图片来源 图片参数">{body}</UiPropertyGroup>;
  }
  return null;
}
