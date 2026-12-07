import { useMemo } from 'react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { uiChoicePreviewRecords, type UiRepeatPreviewRecord } from '../core/ui-repeat-preview';
import { UiSkinImage } from './UiAppearance';
import { collectionPartProps, useCollectionEditing } from './UiCollectionEditing';
import type { AssetUrl } from './StageEditor';

export function ChoicePreview({ project, component, assetUrl, scale = 1, state = 'idle', records, onSelect }: {
  project: Project; component?: UiComponent; assetUrl?: AssetUrl; scale?: number; state?: UiButtonState;
  records?: readonly UiRepeatPreviewRecord[]; onSelect?: (key: string) => void;
}) {
  const editing = useCollectionEditing();
  const items = useMemo(() => {
    if (!records && !project.nodes.some(node => node.kind === 'choice')) return ['一起继续前行', '留在这里'].map((text, index) => ({ key: `sample-${index}`, text, enabled: false }));
    const sample = records ?? uiChoicePreviewRecords(project, Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial])));
    return sample.map(record => ({ key: record.key, text: String(record.values.choiceText ?? ''), enabled: record.enabled }));
  }, [project.nodes, project.variables, records]);
  if (!component || !assetUrl) return <div className="ui-choice-preview">{items.map(item => <div key={item.key}>{item.text}</div>)}</div>;
  const gap = component.list?.gapY ?? 10;
  const font = component.style?.fontSize ?? project.ui.fontSize;
  const height = Math.max(32, component.list?.itemHeight ?? Math.max(font + 24, Math.min(80, Math.floor((component.height * project.height - gap * Math.max(0, items.length - 1)) / Math.max(1, items.length)))));
  const rect = component.list?.caption;
  const align = component.style?.align ?? 'left';
  const Tag = onSelect ? 'button' : 'div';
  return <div className="ui-choice-preview" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: gap * scale, width: '100%', height: '100%', overflowY: 'auto', padding: 0, pointerEvents: onSelect ? 'auto' : undefined }}>
    {items.map((item, index) => <Tag data-choice-index={index} {...collectionPartProps(editing, component.id, 'item')} key={item.key} type={onSelect ? 'button' : undefined} disabled={onSelect ? state === 'disabled' || !item.enabled : undefined}
      onClick={onSelect ? () => onSelect(item.key) : undefined} style={{ flex: 'none', position: 'relative', minHeight: 0, height: height * scale, margin: 0, padding: 0, background: component.skin?.idle ? 'transparent' : component.style?.background, fontSize: Math.min(font, height - 12) * scale }}>
      <UiSkinImage skin={component.skin} state={state} assetUrl={assetUrl} scale={scale} /><span data-choice-caption {...collectionPartProps(editing, component.id, 'caption')} style={{ position: 'absolute', left: rect ? `${rect.x * 100}%` : 12 * scale, top: rect ? `${rect.y * 100}%` : 6 * scale, width: rect ? `max(${scale}px, min(${rect.width * 100}%, ${(1 - rect.x) * 100}%))` : `calc(100% - ${24 * scale}px)`, height: rect ? `max(${scale}px, min(${rect.height * 100}%, ${(1 - rect.y) * 100}%))` : `calc(100% - ${12 * scale}px)`, display: 'flex', alignItems: 'center', justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start', textAlign: align }}><span>{item.text}</span></span>
    </Tag>)}
  </div>;
}
