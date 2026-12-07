import { useRef, useState, type PointerEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { uiImageCropFields, type UiImageRect } from '../core/ui-image';
import { applyUiDesignProperty, readUiDesignProperty, resetUiDesignProperty } from '../core/ui-design-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiDesignColorField } from './UiDesignColorField';
import type { UiComponentEdit } from './ui-design-field-editors';
import './ui-image-crop.css';

const cropFields = { imageCropX: 'x', imageCropY: 'y', imageCropWidth: 'width', imageCropHeight: 'height' } as const;
const cropProperties = Object.keys(uiImageCropFields) as (keyof typeof uiImageCropFields)[];

export function UiImageEffectsFields({ project, component, edit, imageUrl }: { project: Project; component: UiComponent; edit: UiComponentEdit; imageUrl?: string }) {
  const tint = readUiDesignProperty(project, component, 'imageTint');
  const [opened, setOpened] = useState(false);
  const [aspect, setAspect] = useState(1);
  const [draft, setDraft] = useState<UiImageRect>();
  const gesture = useRef<{ start: { x: number; y: number }; pointer: number; rect: UiImageRect } | undefined>(undefined);
  const crop = { x: Number(readUiDesignProperty(project, component, 'imageCropX').value), y: Number(readUiDesignProperty(project, component, 'imageCropY').value), width: Number(readUiDesignProperty(project, component, 'imageCropWidth').value), height: Number(readUiDesignProperty(project, component, 'imageCropHeight').value) };
  const bound = cropProperties.some(property => component.propertyControls?.[property]);
  const changed = crop.x !== 0 || crop.y !== 0 || crop.width !== 1 || crop.height !== 1;
  const cropping = opened || changed || bound;
  const shown = draft ?? crop;
  const cancel = () => { gesture.current = undefined; setDraft(undefined); };
  const position = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  };
  const reset = () => edit(target => { for (const property of cropProperties) if (!target.propertyControls?.[property]) resetUiDesignProperty(target, property); }, { separate: true });
  return <div className="ui-image-effects">
    <UiDesignColorField property="imageTint" label="乘色" value={String(tint.value)} canReset={tint.canReset}
      onReset={() => edit(target => { if (!target.propertyControls?.imageTint) resetUiDesignProperty(target, 'imageTint'); }, { separate: true })}
      onChange={value => edit(target => {
        const current = readUiDesignProperty(project, target, 'imageTint');
        if (!target.propertyControls?.imageTint && current.localValue === tint.localValue && current.value === tint.value) applyUiDesignProperty(project, target, 'imageTint', value);
      }, { separate: true })} />
    <div className="ui-image-flips">{(['imageFlipX', 'imageFlipY'] as const).map((property, index) => <Field key={property} label={index ? '上下翻转' : '左右翻转'} uiProperty={property}>
      <input type="checkbox" aria-label={index ? '上下翻转' : '左右翻转'} checked={Boolean(readUiDesignProperty(project, component, property).value)} onChange={event => edit(target => { applyUiDesignProperty(project, target, property, event.target.checked); })} />
    </Field>)}</div>
    <div className="ui-image-crop-heading"><Field label="取图"><select aria-label="取图范围" value={cropping ? 'crop' : 'full'} disabled={bound} onChange={event => {
      const enabled = event.currentTarget.value === 'crop'; setOpened(enabled); cancel(); if (!enabled) reset();
    }}><option value="full">原图</option><option value="crop">裁剪</option></select></Field>
      {cropping && <button type="button" className="ui-design-reset" title="恢复整张图片" aria-label="恢复整张图片" disabled={!changed || bound} onClick={reset}><RotateCcw size={13} /></button>}
    </div>
    {cropping && <>
      {imageUrl && <svg className="ui-image-crop-preview" role="img" aria-label="图片裁剪范围" aria-description="拖动框选，Esc 取消" tabIndex={bound ? undefined : 0} viewBox="0 0 100 100" preserveAspectRatio="none" style={{ aspectRatio: aspect, maxWidth: Math.min(10000, 240 * aspect), alignSelf: 'center', cursor: bound ? 'default' : 'crosshair' }}
        onKeyDown={event => { if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); cancel(); } }}
        onPointerDown={event => {
          if (bound || event.button !== 0) return;
          event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
          const start = position(event), rect = { ...start, width: 0, height: 0 };
          gesture.current = { start, pointer: event.pointerId, rect }; setDraft(rect);
        }}
        onPointerMove={event => {
          const current = gesture.current; if (!current || event.pointerId !== current.pointer) return;
          const next = position(event);
          current.rect = { x: Math.min(next.x, current.start.x), y: Math.min(next.y, current.start.y), width: Math.abs(next.x - current.start.x), height: Math.abs(next.y - current.start.y) }; setDraft(current.rect);
        }}
        onPointerUp={event => {
          const current = gesture.current; if (!current || event.pointerId !== current.pointer) return;
          if (current.rect.width > .005 && current.rect.height > .005) edit(target => {
            for (const property of cropProperties) if (!target.propertyControls?.[property]) applyUiDesignProperty(project, target, property, Number(current.rect[cropFields[property]].toFixed(4)));
          }, { separate: true });
          cancel(); event.currentTarget.releasePointerCapture(event.pointerId);
        }} onPointerCancel={cancel} onLostPointerCapture={cancel}>
        <image href={imageUrl} width="100" height="100" preserveAspectRatio="none" />
        <path d={`M0 0H100V100H0Z M${shown.x * 100} ${shown.y * 100}v${Math.min(shown.height, 1 - shown.y) * 100}h${Math.min(shown.width, 1 - shown.x) * 100}v${-Math.min(shown.height, 1 - shown.y) * 100}Z`} fill="#00000099" fillRule="evenodd" />
        <rect x={shown.x * 100} y={shown.y * 100} width={Math.max(0, Math.min(shown.width, 1 - shown.x)) * 100} height={Math.max(0, Math.min(shown.height, 1 - shown.y)) * 100} fill="none" stroke="white" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>}
      {imageUrl && <img className="ui-image-crop-measure" src={imageUrl} alt="" onLoad={event => { const image = event.currentTarget; if (image.naturalWidth && image.naturalHeight) setAspect(image.naturalWidth / image.naturalHeight); }} />}
      <div className="ui-image-crop-grid">{cropProperties.map(property => {
        const label = { imageCropX: '左 %', imageCropY: '上 %', imageCropWidth: '宽 %', imageCropHeight: '高 %' }[property];
        return <Field key={property} label={label} uiProperty={property}><NumberInput aria-label={`裁剪${label}`} min={0} max={100} step={1} value={Number((Number(readUiDesignProperty(project, component, property).value) * 100).toFixed(2))}
          onChange={event => edit(target => { applyUiDesignProperty(project, target, property, Number(event.target.value) / 100); })} /></Field>;
      })}</div>
    </>}
  </div>;
}
