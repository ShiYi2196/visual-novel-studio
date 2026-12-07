import { useId, useLayoutEffect } from 'react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { uiImageAsset, uiImageCrop, uiImagePatches } from '../core/ui-image';
import { uiComponentBounds } from '../core/ui';
import type { AssetUrl } from './StageEditor';
import { UiImageFrames, uiHiddenImageLayer, type UiImageFeedback } from './UiImageFrames';
import { uiImageSources, type UiImageFrame } from './ui-image-presentation';

export type { UiImageFeedback } from './UiImageFrames';
export function UiImageView({ project, component, state, assetUrl, feedback }: {
  project: Project; component: UiComponent; state: UiButtonState; assetUrl: AssetUrl; feedback?: UiImageFeedback;
}) {
  const assetId = uiImageAsset(component, state);
  const sources = uiImageSources(assetId, component.assetId, component.parentId && component.inheritState ? component.skin : undefined,
    id => project.assets.some(asset => asset.id === id && asset.kind === 'image') ? assetUrl(id) : undefined);
  if (!assetId && !sources.states) return null;
  return <UiImageFrames key={JSON.stringify([project.id, component.id])} {...sources} {...{ assetId, feedback }}>{(frame, visible, settle) =>
    <UiImageSource {...{ project, component, state, frame, visible, settle }} />}</UiImageFrames>;
}
function UiImageSource({ project, component, state, frame, visible, settle }: {
  project: Project; component: UiComponent; state: UiButtonState; frame: UiImageFrame; visible: boolean; settle: (ready: boolean) => void;
}) {
  const id = 'ui-image-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const b = uiComponentBounds(component, project.width, project.height), effects = component.imageEffects;
  const patches = uiImagePatches(uiImageCrop(frame.width, frame.height, effects), b.width, b.height, component.style?.imageFit ?? 'contain', component.skin?.borders);
  useLayoutEffect(() => { if (!visible && !patches.length) settle(true); }, [visible, patches.length, settle]);
  const tint = effects?.tint ?? '#ffffff', channel = (offset: number) => Number.parseInt(tint.slice(offset, offset + 2), 16) / 255;
  const brightness = Math.round((component.skin?.brightness?.[state] ?? 1) * 255) / 255;
  const alpha = (tint.length === 9 ? channel(7) : 1) * (state === 'disabled' && !component.skin?.disabled ? .45 : 1);
  const matrix = [channel(1) * brightness, 0, 0, 0, 0, 0, channel(3) * brightness, 0, 0, 0, 0, 0, channel(5) * brightness, 0, 0, 0, 0, 0, alpha, 0].join(' ');
  return <>
    {visible && <img aria-hidden="true" alt="" draggable={false} src={frame.url} data-ui-image-probe={frame.assetId} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />}
    <svg aria-hidden="true" className={visible ? 'ui-skin-image ui-image-surface' : 'ui-image-staging'} data-ui-image-source={visible ? frame.assetId : undefined} viewBox={`0 0 ${Math.max(1, b.width)} ${Math.max(1, b.height)}`} preserveAspectRatio="none" style={{ overflow: 'hidden', ...(!visible && uiHiddenImageLayer) }}>
      <defs><filter id={id} x="0" y="0" width={b.width} height={b.height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={matrix} /></filter></defs>
      <g transform={`translate(${effects?.flipX ? b.width : 0} ${effects?.flipY ? b.height : 0}) scale(${effects?.flipX ? -1 : 1} ${effects?.flipY ? -1 : 1})`} filter={`url(#${id})`}>
        {patches.map(({ source, target }, index) => <svg key={index} x={target.x} y={target.y} width={target.width} height={target.height} viewBox={`${source.x} ${source.y} ${source.width} ${source.height}`} preserveAspectRatio="none" overflow="hidden">
          {index === 0 ? <image id={`${id}-pixels`} href={frame.url} x="0" y="0" width={frame.width} height={frame.height} preserveAspectRatio="none" onLoad={() => settle(true)} onError={() => settle(false)} /> : <use href={`#${id}-pixels`} />}
        </svg>)}
      </g>
    </svg>
  </>;
}
