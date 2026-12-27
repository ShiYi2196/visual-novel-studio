import { memo, useMemo } from 'react';
import type { Project } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiOverlayReferenceScene, type ReferencePage } from '../core/ui-overlay-reference-scene';
import { collectionSupports } from '../core/ui-collection-layout';
import { renderUiComponentRows, UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import { UiCollectionPreview } from './UiCollectionPreview';
import { UiCollectionEditProvider, type CollectionEditing } from './UiCollectionEditing';
import { ChoicePreview } from './UiChoicePreview';
import { AuthoredPreferencePreview } from './PlayerPreferences';
import { UiRepeatPreview } from './UiRepeatPreview';
import { UiStageDisplaySurface } from './UiStageDisplaySurface';
import { PlaybackStage } from './UiStagePreview';
import type { AssetUrl } from './StageEditor';
import './ui-overlay-reference.css';

export type UiOverlayReferencePage = ReferencePage | 'transparent';
export const uiOverlayReferencePages = { say: '对话页', main: '标题页', save: '存读档页', transparent: '透明棋盘格' } as const;
export const uiConfirmationSamples = {
  short: { name: '短确认句', text: '确定要继续吗？' },
  long: { name: '多行长确认句', text: '即将离开当前页面，尚未保存的进度可能无法恢复。\n\n请确认已保存需要保留的内容，再继续执行这个操作。如果还需要检查，可以选择取消并返回。\n\n这段较长的示例文字用于检查确认框的自动缩字、换行和滚动。它只用于画布预览，不会写入游戏的提示语。' },
} as const;

const ignore = () => undefined;
const readOnlyCollection: CollectionEditing = { request: 0, select: ignore, clear: ignore, previewState: 'idle', savePreviewMode: 'load' };
const firstPage = { page: 0, onPage: ignore }, disabledPage = { ...firstPage, disabled: true };

export const UiOverlayReference = memo(function UiOverlayReference({ project, page, assetUrl, scale }: { project: Project; page: UiOverlayReferencePage; assetUrl: AssetUrl; scale: number }) {
  const scene = useMemo(() => page === 'transparent' ? undefined : uiOverlayReferenceScene(project, page), [project, page]);
  if (!scene) return null;
  const { pageProject, background, stage, stageTarget } = scene, theme = pageProject.ui;
  const renderRows = (rows: readonly UiHierarchyRow[]) => renderUiComponentRows(rows, { project: pageProject, assetUrl, scale }, ({ component, state, geometry }, deferBadge) => {
    const repeat = scene.repeats.get(component.id);
    if (repeat) {
      const area = repeat.row.parentId ? scene.rowsById.get(repeat.row.parentId) : undefined;
      if (!geometry || !area?.geometry || !area.visible || area.geometry.clippedOut) return null;
      return <div key={component.id} className="ui-overlay-reference-repeat" style={{ opacity: area.component.style?.opacity ?? 1 }}><UiRepeatPreview project={pageProject} components={repeat.components} row={repeat.row} geometry={geometry} areaGeometry={area.geometry} records={repeat.records} values={scene.values} assetUrl={assetUrl} scale={scale} instance={0} generation={0} saveMode="load" pagination={repeat.row.repeat?.source === 'saveSlots' ? state === 'disabled' ? disabledPage : firstPage : undefined} onActivate={ignore} /></div>;
    }
    const shared = { project: pageProject, component, assetUrl, scale, state };
    const values = scene.snapshots.get(component.id)?.values;
    return <div key={component.id} data-reference-component={component.id} className={`ui-component ${component.kind}`} style={uiComponentPreviewStyle(pageProject, component, scale, state, component, geometry, theme)}>
      {stage && component.id === stageTarget && geometry ? <UiStageDisplaySurface project={pageProject} component={component} width={geometry.width} height={geometry.height}><PlaybackStage project={pageProject} sample={stage} assetUrl={assetUrl} mapStage={false} /></UiStageDisplaySurface>
        : component.kind === 'choiceList' ? <ChoicePreview {...shared} />
          : collectionSupports(component) || component.kind === 'flowchart' || component.kind === 'pauseMenu' ? <UiCollectionPreview {...shared} geometry={geometry} filled saveMode="load" />
            : component.kind === 'preference' || component.kind === 'preferenceChoice' ? <AuthoredPreferencePreview {...shared} value={values?.numberValue ?? values?.booleanValue ?? values?.stringValue} />
              : <UiComponentContent {...shared} theme={theme} deferBadge={deferBadge} bindings={{ ...scene.story, effectiveStates: scene.states }} />}
    </div>;
  });
  return <UiCollectionEditProvider value={readOnlyCollection}><div className="ui-overlay-reference" data-reference-page={page} aria-hidden inert>
    <div className="ui-overlay-reference-layer" data-reference-layer="color" style={{ backgroundColor: background.color, opacity: background.opacity }} />
    {background.imageId && <img className="ui-overlay-reference-layer" data-reference-layer="image" src={assetUrl(background.imageId)} alt="" draggable={false} style={{ opacity: background.opacity }} />}
    {scene.backgroundRows.length > 0 && <div className="ui-overlay-reference-layer" data-reference-layer="title-background">{renderRows(scene.backgroundRows)}</div>}
    {background.shade && <div className="ui-overlay-reference-layer" data-reference-layer="title-shade" />}
    {stage && !stageTarget && <div className="ui-overlay-reference-layer" data-reference-layer="stage"><PlaybackStage project={pageProject} sample={stage} assetUrl={assetUrl} /></div>}
    {scene.nativeRows.length > 0 && <div className="ui-overlay-reference-layer" data-reference-layer="native">{renderRows(scene.nativeRows)}</div>}
    {scene.rows.length > 0 && <div className="ui-overlay-reference-layer" data-reference-layer="objects">{renderRows(scene.rows)}</div>}
    {scene.topRows.length > 0 && <div className="ui-overlay-reference-layer" data-reference-layer="quick-menu">{renderRows(scene.topRows)}</div>}
  </div></UiCollectionEditProvider>;
});
