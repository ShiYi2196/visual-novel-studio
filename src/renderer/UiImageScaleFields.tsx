import { useMemo, useState } from 'react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiImageAsset } from '../core/ui-image';
import { resolveUiLayout } from '../core/ui-layout';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { uiPropertyControlDesignSnapshot } from '../core/ui-property-control-snapshot';
import { setUiImageScale, uiImageScaleProblem, uiImageScale } from '../core/ui-image-scale';
import type { EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import { useUiImageDimensions } from './UiImageFrames';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import './ui-image-scale.css';

export function UiImageScaleFields({ project, component, peers, previewRows, state, edit, assetUrl }: {
  project: Project; component: UiComponent; peers: UiComponent[]; previewRows?: readonly UiHierarchyRow[];
  state: UiButtonState; edit: EditUiComponent; assetUrl: AssetUrl;
}) {
  const [notice, setNotice] = useState('');
  const view = useMemo(() => {
    const row = previewRows?.find(item => item.component.id === component.id);
    if (row?.geometry) return { component: row.component, geometry: row.geometry };
    const projected = projectUiObjectComponents(peers.map(item => uiPropertyControlDesignSnapshot(project, item.id === component.id ? component : item).component));
    return { component: projected.find(item => item.id === component.id) ?? component, geometry: resolveUiLayout(projected, project).get(component.id) };
  }, [project, component, peers, previewRows]);
  const id = uiImageAsset(view.component, state), asset = project.assets.find(item => item.id === id && item.kind === 'image');
  const url = asset ? assetUrl(asset.id) ?? '' : '';
  const decoded = useUiImageDimensions(url);
  const size = decoded?.width && decoded.height ? { width: decoded.width, height: decoded.height } : undefined;
  const scale = size && view.geometry && uiImageScale(view.component, size, view.geometry);
  const problem = !url ? '未设置图片' : !decoded ? '正在读取图片尺寸' : !size ? '无法读取图片尺寸' : !view.geometry ? '无法解析组件区域' : uiImageScaleProblem(component, size, view.geometry, view.component);
  const change = (axis: 'x' | 'y', value: number) => {
    if (!size || !view.geometry || problem) return;
    try { edit(target => setUiImageScale(target, size, view.geometry!, { [axis]: value }, view.component)); setNotice(''); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const hint = problem ?? (view.component.style?.imageFit === 'nineSlice' ? '当前为整体区域倍率；编辑后使用拉伸适应。' : '1 为原像素大小；编辑仅调整图像自身区域，并使用拉伸适应。');
  return <div className="ui-image-scale" data-ui-image-scale={component.id}>
    <div className="ui-image-scale-fields" title={hint}>
      <Field label="缩放 X" numeric={{}}><NumberInput aria-label="图片横向缩放" value={scale ? Number(scale.x.toFixed(6)) : ''} min={0} step={.01} disabled={!!problem || !scale} onChange={event => change('x', event.target.valueAsNumber)} /></Field>
      <Field label="缩放 Y" numeric={{}}><NumberInput aria-label="图片纵向缩放" value={scale ? Number(scale.y.toFixed(6)) : ''} min={0} step={.01} disabled={!!problem || !scale} onChange={event => change('y', event.target.valueAsNumber)} /></Field>
    </div>
    <small title={asset?.name}>{size ? `原图 ${size.width} × ${size.height}` : problem}{scale && view.component.style?.imageFit === 'nineSlice' ? ' · 整体区域' : ''}</small>
    {notice && <small role="alert">{notice}</small>}
  </div>;
}
