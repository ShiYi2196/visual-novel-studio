import { uiPageTheme } from '../core/ui-page-settings';
import { nativeConfirmationSlots } from '../core/ui-native-confirmation';
import { uiControllerPageOutput } from '../core/ui-controller-page-ports';
import { uiButtonAccessibleName } from '../core/ui-names';
import { uiGeometryContains, type UiLayoutGeometry } from '../core/ui-layout';
import { uiBackdropContentIds } from '../core/ui-page-backdrop';
import { uiPageComponents } from '../core/ui-logic';
import { uiPointerInPlane, useUiLayoutWheel } from './useUiLayoutWheel';
import { UiPreviewFocusContext, withUiProgrammaticFocus, type UiPreviewFocusRestore } from './UiPreviewFocusContext';
import { UiHistoryPreview } from './UiHistoryPreview';
import { UiMusicCollectionPreview } from './UiMusicCollectionPreview';
import { PlaybackStage, UiStagePreview } from './UiStagePreview';
import { UiStageDisplaySurface } from './UiStageDisplaySurface';
import { UiVoiceCollectionPreview } from './UiVoiceCollectionPreview';
import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { CompositionEditingContext } from './CompositionEditingContext';
import type { Project, UiComponent } from '../core/model';
import { uiPreviewKeyboardKey, type previewUiLogic, type UiPreviewEvent } from '../core/ui-logic-preview';
import { UiParameterControlPreview } from './UiParameterControlPreview';
import { UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import { uiFontFamily } from './UiAppearance';
import { GalleryPreview, UiCollectionPreview } from './UiCollectionPreview';
import { collectionComponentAtSize, collectionSupports } from '../core/ui-collection-layout';
import { ChoicePreview } from './UiChoicePreview';
import { UiGalleryDetailPreview } from './UiGalleryDetailPreview';
import { UiConfirmationPreview } from './UiConfirmationPreview';
import type { AssetUrl } from './StageEditor';
import { uiPageBackgroundOpacity, uiTooltip } from '../core/ui';
import { useUiHoverSound } from './useUiHoverSound';
import { UiRepeatPreview } from './UiRepeatPreview';
import { uiRepeatRow, uiSystemRepeat } from '../core/ui-repeat';
import { uiObjectComponentHasInput } from '../core/ui-object-projection';
import { projectStageObjects } from '../core/stage-object-projection';

export function UiLogicPreviewFrame({ project, previewProject, preview, assetUrl, scale, keys, background, backgroundId, backgroundOpacity, galleryUnlocks, onEvent, playing = false }: {
  project: Project; previewProject: Project; preview: ReturnType<typeof previewUiLogic>; assetUrl: AssetUrl; scale: number; keys: string[];
  background: string; backgroundId?: string; backgroundOpacity: number; galleryUnlocks?: readonly string[]; onEvent: (event: UiPreviewEvent) => void; playing?: boolean;
}) {
  const detail = preview.gallery.detail;
  const detailLayer = detail && preview.layers.find(layer => layer.gallery.detail === detail);
  const framePage = detailLayer?.pageId ?? preview.pageId, frameTheme = uiPageTheme(project, framePage);
  const frame = useRef<HTMLDivElement>(null), focusController = useRef({ depth: 0 });
  const appliedFocusCommand = useRef<string | undefined>(undefined);
  const compositionEditing = useContext(CompositionEditingContext);
  const hasStagePreview = !!preview.stageObjectPreview;
  const stageNames = useMemo(() => new Map((hasStagePreview ? projectStageObjects(project) : []).map(object => [object.id, object.label])), [project, hasStagePreview]);
  useUiLayoutWheel(frame, preview, project.width, onEvent, !!compositionEditing?.isolate || !!detail);
  const hoverSound = useUiHoverSound(previewProject, assetUrl, preview.muted ? 0 : Number(preview.preferences.masterVolume) * Number(preview.preferences.soundVolume), preview.layers.flatMap(layer => layer.components.map(row => row.component)), preview.clickFeedback.at(-1), instance => preview.layers.find(layer => layer.instance === instance));
  useLayoutEffect(() => {
    const command = preview.inputFocusCommand;
    if (!command) { appliedFocusCommand.current = undefined; return; }
    const identity = [command.sequence, command.pageInstance, command.componentId, command.focused].join(':');
    if (appliedFocusCommand.current === identity) return;
    appliedFocusCommand.current = identity;
    // A time jump can cross several virtual refreshes. Apply the net result of
    // these explicit commands, not just the last targeted release, and never
    // reapply it merely because an observed focus value changes later.
    const target = command.active;
    const input = target && frame.current?.querySelector<HTMLInputElement>('[data-preview-instance="' + target.pageInstance + '"] [data-preview-component="' + CSS.escape(target.componentId) + '"] input[data-ui-text-input]');
    withUiProgrammaticFocus(focusController.current, () => {
      if (target) {
        if (input && !input.disabled && !input.readOnly && !input.closest('[inert],[hidden]') && !compositionEditing?.isolate) input.focus({ preventScroll: true });
      } else {
        const current = document.activeElement;
        if (current instanceof HTMLInputElement && current.matches('[data-ui-text-input]') && frame.current?.contains(current)) current.blur();
      }
    });
    if (target && (!input || document.activeElement !== input)) onEvent({ kind: 'focus', componentId: target.componentId, pageInstance: target.pageInstance, focused: false });
  }, [preview.inputFocusCommand, compositionEditing?.isolate, onEvent]);
  const interactions=useRef(new Map<string,{inside:boolean;held:boolean}>());
  const buttonHandlers=(component:UiComponent,disabled:boolean,instance:number,geometry?:UiLayoutGeometry,listItemId?:string)=>{
    if(component.kind!=='button')return {};
    const identity=instance+':'+component.id+':'+(listItemId??'');
    const state=()=>{let s=interactions.current.get(identity);if(!s){s={inside:false,held:false};interactions.current.set(identity,s);}return s;};
    const sendPointer = (trigger: Extract<UiPreviewEvent, { kind: 'button' }>['trigger'], inside?: boolean) => onEvent({ kind: 'button', componentId: component.id, pageInstance: instance, trigger, inside, listItemId });
    const activate = () => onEvent({ kind: 'click', componentId: component.id, pageInstance: instance, listItemId });
    const hover=(inside:boolean)=>{const s=state();if(s.inside===inside)return;s.inside=inside;if(!disabled)sendPointer(inside?'hover':'unhover');};
    const inside=(event:React.PointerEvent<HTMLDivElement>)=>{const point=uiPointerInPlane(event.currentTarget,event.clientX,event.clientY,project.width);if(geometry&&point)return uiGeometryContains(geometry,point);const b=event.currentTarget.getBoundingClientRect();return event.clientX>=b.left&&event.clientX<b.right&&event.clientY>=b.top&&event.clientY<b.bottom;};
    return {
      onPointerEnter:()=>hover(true),onPointerLeave:()=>hover(false),
      onBlur:()=>{if(state().held){state().held=false;sendPointer('cancel');}},
      onPointerDown:(event:React.PointerEvent<HTMLDivElement>)=>{if(disabled||event.button!==0)return;state().held=true;state().inside=true;event.currentTarget.setPointerCapture(event.pointerId);sendPointer('press');},
      onPointerMove:(event:React.PointerEvent<HTMLDivElement>)=>{if(state().held)hover(inside(event));},
      onPointerUp:(event:React.PointerEvent<HTMLDivElement>)=>{if(event.button!==0||!state().held)return;state().held=false;const within=inside(event);state().inside=within;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(!disabled)sendPointer('release',within);},
      onLostPointerCapture:()=>{if(state().held){state().held=false;sendPointer('cancel');}},
      onClick:(event:React.MouseEvent)=>{if(!disabled&&event.detail===0)activate();},
      onKeyDown:(event:React.KeyboardEvent)=>{if(!disabled&&['Enter',' '].includes(event.key)){event.preventDefault();if(!event.repeat)activate();}},
    };
  };
  return <UiPreviewFocusContext.Provider value={focusController.current}><div ref={frame} data-ui-layout-plane aria-label="参数联动预演画面" tabIndex={0} onPointerOverCapture={hoverSound} onKeyDownCapture={event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || (event.target instanceof HTMLElement && (event.target.closest('[data-ui-choice-popup],[data-ui-choice-trigger]') || event.target.closest('input,select,textarea') && event.key !== 'Escape'))) return;
    const key = uiPreviewKeyboardKey(event.key);
    if (key && keys.includes(key)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) onEvent({ kind: 'key', key }); }
  }} onKeyDown={event => event.stopPropagation()} onContextMenu={event => { if (!detail && preview.cancelPageId && !preview.closed) { event.preventDefault(); onEvent({ kind: 'cancelPage', pageId: preview.cancelPageId }); } }} style={{ position: 'relative', isolation: 'isolate', width: project.width * scale, height: project.height * scale, overflow: 'hidden', color: frameTheme.textColor, fontFamily: uiFontFamily(frameTheme.fontAssetId), background: preview.stageOutlet && !compositionEditing?.isolate ? '#000' : preview.layers.every(layer => layer.opening.presentation === 'overlay') ? '#25333b' : background }}>
    {(!preview.stageOutlet || compositionEditing?.isolate) && <UiStagePreview project={project} preview={preview} assetUrl={assetUrl} playing={playing}/>}
    {!compositionEditing?.isolate && preview.stageObjectPreview?.hotspots.map(hotspot => <button key={hotspot.id} type="button" className="ui-stage-object-hotspot" data-stage-hotspot={hotspot.id}
      aria-label={`舞台热区：${stageNames.get(hotspot.id) ?? hotspot.id}`} onClick={() => onEvent({ kind: 'stageClick', objectId: hotspot.id })}
      style={{ left: hotspot.x * scale, top: hotspot.y * scale, width: hotspot.width * scale, height: hotspot.height * scale, zIndex: 0, clipPath: `polygon(${hotspot.polygon.map(point => `${(point.x - hotspot.x) / hotspot.width * 100}% ${(point.y - hotspot.y) / hotspot.height * 100}%`).join(',')})` }}/>) }
    {preview.layers.map((layer, index) => {
      const custom = project.ui.customPages.find(page => page.id === layer.pageId), page = layer.pageId.slice(3) as UiComponent['page'];
      const layerProject = { ...previewProject, ui: layer.pageId === framePage ? frameTheme : uiPageTheme(project, layer.pageId) };
      const settings = custom ?? layerProject.ui.pages?.[page];
      const imageId = settings?.backgroundId ?? (['main', 'say', 'choice'].includes(page) ? layerProject.ui.menuBackgroundId : undefined);
      const nativeIds = new Set(layer.nativeLayout?.components.map(c=>c.id)), bodyIds = new Set(layer.nativeLayout?.bodyIds);
      const transparentStage = layer.systemRole === 'say' || layer.systemRole === 'choice' || layer.pageId === 'ui:say' || layer.pageId === 'ui:choice';
      const attachedTitles = new Map(layer.components.flatMap(({ component: c, visible }) => visible && c.parentId && (c.templatePart === 'title' || c.objectId) && c.kind === 'text' ? [[c.parentId, c.text] as const] : []));
      const componentsById = new Map(layer.components.map(({ component }) => [component.id, component]));
      const authored = layer.repeatComponents ?? [];
      const clickHosts = new Set(layer.components.flatMap(({ component: c }) => c.objectId && c.kind === 'button' ? [c.objectId] : c.templatePart === 'button' && c.parentId ? [c.parentId] : []));
      const hovered = layer.components.find(row => row.visible && (row.state === 'hover' || row.state === 'pressed') && row.component.kind === 'button');
      const cancelBackdrop = (event: React.MouseEvent<HTMLElement>) => {
        if (!layer.backdropCancel || !layer.interactive || layer.closing || layer.closeRequested) return;
        const point = uiPointerInPlane(event.currentTarget, event.clientX, event.clientY, project.width);
        const content = new Set(uiBackdropContentIds(uiPageComponents(layerProject, layer.pageId), project));
        if (layer.confirmationWindowId) content.add(layer.confirmationWindowId);
        if (point && layer.components.some(row => content.has(row.component.id) && row.visible && row.geometry && uiGeometryContains(row.geometry, point))) return;
        onEvent({ kind: 'confirmBackdrop', requestId: layer.instance });
      };
      const isClickDecoration = (c: UiComponent) => !!c.objectRoot || !!c.objectId && !uiObjectComponentHasInput(c) || clickHosts.has(c.id) || !!c.parentId && (c.templatePart === 'icon' || c.templatePart === 'title') && (clickHosts.has(c.parentId) || componentsById.get(c.parentId)?.kind === 'button');
      const buttonTitle = (button: UiComponent) => {
        const ownTitle = attachedTitles.get(button.id);
        if (ownTitle !== undefined || button.templatePart !== 'button' || !button.parentId) return ownTitle;
        const host = componentsById.get(button.parentId);
        return attachedTitles.get(button.parentId) ?? (host?.kind === 'text' ? host.text : undefined);
      };
      return <UiPreviewLayer key={layer.instance} pageId={layer.pageId} theme={layerProject.ui} instance={layer.instance} hidden={layer.hidden || !!compositionEditing?.isolate} interactive={layer.interactive && !compositionEditing?.isolate} focus={!compositionEditing?.isolate && layer.mode !== 'root' && layer.focused && layer.interactive && !detail} zIndex={index+1}>
      {layer.opening.presentation !== 'overlay' && !transparentStage && <div style={{ position: 'absolute', inset: 0, background: settings?.background ?? layerProject.ui.background, opacity: custom ? 1 : uiPageBackgroundOpacity(layerProject.ui, page), pointerEvents: 'none' }} />}
      {imageId && layer.opening.presentation !== 'overlay' && !transparentStage && <img src={assetUrl(imageId)} alt="预演页面背景" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none', opacity: custom ? 1 : uiPageBackgroundOpacity(layerProject.ui, page) }} />}
      {layer.backdropCancel && !layer.nativeConfirm && <div aria-hidden="true" onClick={cancelBackdrop} style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}/>}
      {layer.nativeConfirm && <UiConfirmationPreview project={layerProject} message={layer.message??''} scale={scale} slots={{...nativeConfirmationSlots(layer.components.map(row => row.component), layerProject.ui.pageInterfaces?.[layer.pageId]), ...(layer.canCancel===false ? {no:false} : {})}} motion={{ preset: layer.motionPreset, progress: layer.motionProgress }} onBackdrop={cancelBackdrop} onAnswer={value=>onEvent({kind:'confirm',requestId:layer.instance,value})}/>}
      {[true,false].map(body=>{const children=layer.components.filter(row => row.visible&&(!uiRepeatRow(authored, row.component)||row.component.repeat)&&bodyIds.has(row.component.id)===body).map(({ component, state, geometry }) => {
        if (component.repeat) {
          const row = authored.find(item => item.id === component.id), area = layer.components.find(part => part.component.id === row?.parentId);
          if (!row?.repeat || !geometry || !area?.geometry || area.geometry.clippedOut) return null;
          if (uiSystemRepeat(row.repeat.source)) {
            const view = layer.systemRepeats.get(row.id);
            if (!view) return null;
            const identity = { pageInstance: layer.instance, rowId: row.id, generation: view.generation };
            return <UiRepeatPreview key={row.id + ':' + layer.instance} project={layerProject} components={authored} row={row} geometry={geometry} areaGeometry={area.geometry} records={view.records} values={preview.variables} valueContext={layer.repeatContext} assetUrl={assetUrl} scale={scale} instance={layer.instance} generation={view.generation} saveMode={layer.saveMode} pagination={{ page: view.page, manualPage: view.manualPage, pageCount: view.pageCount, disabled: state === 'disabled', onPage: page => onEvent({ kind: 'repeatPage', ...identity, page }) }} onActivate={(componentId, recordKey) => onEvent({ kind: 'repeatRecord', ...identity, componentId, recordKey })} />;
          }
          return <UiRepeatPreview key={row.id + ':' + layer.instance} project={layerProject} components={authored} row={row} geometry={geometry} areaGeometry={area.geometry} records={preview.repeatPreview[row.repeat.source]} values={preview.variables} valueContext={layer.repeatContext} assetUrl={assetUrl} scale={scale} instance={layer.instance} generation={preview.repeatPreview.choiceGeneration} onActivate={(componentId, recordKey) => onEvent({ kind: 'record', componentId, pageInstance: layer.instance, recordKey, generation: preview.repeatPreview.choiceGeneration })} />;
        }
        if (collectionSupports(component)) component = collectionComponentAtSize(project, component, geometry);
        return <div key={component.id} data-ui-clipped={geometry?.clippedOut || undefined} data-preview-component={component.id} data-preview-native={nativeIds.has(component.id)||undefined} data-ui-click-decoration={isClickDecoration(component) || undefined} className={'ui-component ' + component.kind}
        role={component.kind === 'button' ? 'button' : undefined} aria-label={component.kind === 'button' ? uiButtonAccessibleName(component, buttonTitle(component), component.objectId ? componentsById.get(component.objectId)?.name : undefined) : undefined} aria-disabled={component.kind === 'button' ? state === 'disabled' : undefined} tabIndex={component.kind === 'button' && state !== 'disabled' && !geometry?.clippedOut ? 0 : undefined}
        {...buttonHandlers(component,state==='disabled'||!!geometry?.clippedOut,layer.instance,geometry,layer.managedItems[component.id])}
        style={uiComponentPreviewStyle(layerProject, component, scale, state, component, geometry)}>
        {component.stageDisplay ? preview.stageOutletReady && preview.stageOutlet?.instance === layer.instance && preview.stageOutlet.componentId === component.id && !compositionEditing?.isolate && geometry && !geometry.clippedOut && (component.style?.opacity ?? 1) > 0 && <UiStageDisplaySurface project={project} component={component} width={geometry.width} height={geometry.height}><PlaybackStage project={project} sample={preview.stage.sample} assetUrl={assetUrl} playing={playing} editCurrent mapStage={false} values={preview.variables}/></UiStageDisplaySurface>
          : component.kind==='choiceList' ? <ChoicePreview project={layerProject} component={component} assetUrl={assetUrl} scale={scale} state={state} records={preview.repeatPreview.choices} onSelect={recordKey => onEvent({ kind:'record', componentId:component.id, pageInstance:layer.instance, recordKey, generation:preview.repeatPreview.choiceGeneration })} />
          : component.kind==='pauseMenu' || component.kind==='saveSlots' || component.kind==='chapterList' || component.kind==='flowchart' ? <UiCollectionPreview project={layerProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={scale} state={state} saveMode={layer.saveMode} onPauseAction={action => onEvent({ kind:'pauseAction', componentId:component.id, pageInstance:layer.instance, action })} />
          : component.kind==='historyList' ? <UiHistoryPreview project={layerProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={scale} state={state} native={layer.nativeLayout?.kind==='history'&&bodyIds.has(component.id)} interaction={{entries:preview.history,onAction:action=>onEvent({kind:'history',componentId:component.id,...action})}}/> : component.kind==='musicTrackList' ? <UiMusicCollectionPreview project={layerProject} component={component} assetUrl={assetUrl} scale={scale} state={state} interaction={{view:layer.music[component.id],playingId:preview.music.playback?.assetId,onPage:page=>onEvent({kind:'music',componentId:component.id,action:'page',page}),onPlay:assetId=>onEvent({kind:'music',componentId:component.id,action:'play',assetId})}}/> : component.kind==='voiceCollection' ? <UiVoiceCollectionPreview project={layerProject} component={component} assetUrl={assetUrl} scale={scale} state={state} interaction={{view:layer.voice[component.id],playingId:preview.voice.playback?.entryId??preview.voice.playback?.assetId,onAction:action=>onEvent({kind:'voice',componentId:component.id,...action})}}/> : component.kind === 'galleryGrid' ? <GalleryPreview project={layerProject} component={component} size={geometry} assetUrl={assetUrl} scale={scale} state={state} interaction={{ page: layer.gallery.pages[component.id] ?? 0, unlocks: galleryUnlocks,
          values: preview.variables, onPage: page => onEvent({ kind: 'gallery', componentId: component.id, action: 'page', page }), onOpen: groupId => onEvent({ kind: 'gallery', componentId: component.id, action: 'open', groupId }) }} />
          : ['preference', 'preferenceChoice'].includes(component.kind) && (uiControllerPageOutput(component) || project.variables.some(v => v.id === component.parameterId) || (!component.parameterId && component.preference && (component.preference !== 'characterVolume' || !component.preferenceCharacterId || project.characters.some(c => c.id === component.preferenceCharacterId))))
            ? <UiParameterControlPreview key={`${component.parameterId ?? component.preference}:${component.preferenceCharacterId ?? ''}`} project={layerProject} component={component} assetUrl={assetUrl} scale={scale} state={state} value={preview.controlValues[component.id]} options={preview.controlOptions[component.id]} onFocusChange={focused => onEvent({ kind: 'focus', componentId: component.id, pageInstance: layer.instance, focused })} onChange={(value, selection) => onEvent({ kind: 'control', componentId: component.id, pageInstance: layer.instance, listItemId: layer.managedItems[component.id], value, ...selection })} onCommit={method=>onEvent({kind:'textCommit',componentId:component.id,pageInstance:layer.instance,method})} />
            : component.kind === 'spine' && preview.spineProblems[component.id] ? <span className="spine-preview-error" role="status">{preview.spineProblems[component.id]}</span>
            : <UiComponentContent project={layerProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={scale} state={state} bindings={{ confirmation: layer.message, effectiveStates:layer.effectiveStates, parameterValues: preview.variables, dialogue: preview.storyData.dialogue, speaker: preview.storyData.speaker, tooltip: hovered && uiTooltip(hovered.component) }} spineFeedback={preview.spineRequests[component.id] ? { request: preview.spineRequests[component.id], onReport: report => onEvent({ kind: 'spine', componentId: component.id, ...report }) } : undefined} videoFeedback={preview.videoRequests[component.id] ? { request: preview.videoRequests[component.id], onReport: report => onEvent({ kind: 'video', componentId: component.id, ...report }) } : undefined} imageFeedback={!layer.hidden && preview.imageRequests[component.id] ? { request: preview.imageRequests[component.id], onReport: report => onEvent({ kind: 'image', componentId: component.id, ...report }) } : undefined} />}
      </div>;});return body?children.length>0&&layer.nativeLayout&&layer.nativeLayout.kind!=='shortcut'?<div key="native-body" aria-label={layer.nativeLayout.kind==='music'?'标准音乐滚动区域':layer.nativeLayout.kind==='history'?'标准历史区域':layer.nativeLayout.kind==='voices'?'标准语音收藏区域':'标准设置滚动区域'} tabIndex={0} style={{position:'absolute',left:0,right:0,top:layer.nativeLayout.top*scale,height:layer.nativeLayout.height*scale,overflowY:'auto',overflowX:'hidden',pointerEvents:'auto',background:layer.nativeLayout.kind==='history'?'transparent':'#222a2d'}}><div data-ui-layout-plane style={{position:'relative',width:'100%',height:layer.nativeLayout.contentHeight*scale}}>{children}</div></div>:null:<Fragment key="components">{children}</Fragment>;})}
    </UiPreviewLayer>; })}
    {detail && detailLayer && !compositionEditing?.isolate && <div style={{ position: 'absolute', inset: 0, zIndex: preview.layers.length+1 }}><UiGalleryDetailPreview key={`${detailLayer.instance}:${detail.componentId}:${detail.groupId}:${detailLayer.repeatGalleryGeneration??''}`} detail={detail} assetUrl={assetUrl} scale={scale} onAction={action => {
      const generation = detailLayer.repeatGalleryGeneration;
      if (generation === undefined) onEvent({ kind: 'gallery', componentId: detail.componentId, ...action });
      else if (action.action !== 'page' && action.action !== 'open') onEvent({ kind: 'repeatGalleryDetail', rowId: detail.componentId, pageInstance: detailLayer.instance, generation, action: action.action });
    }} /></div>}
  </div></UiPreviewFocusContext.Provider>;
}

function UiPreviewLayer({ pageId, theme, instance, hidden, interactive, focus, zIndex, children }: { pageId: string; theme: Project['ui']; instance: number; hidden: boolean; interactive: boolean; focus: boolean; zIndex: number; children: React.ReactNode }) {
  const element = useRef<HTMLDivElement>(null), controller = useContext(UiPreviewFocusContext);
  const restore = useRef<UiPreviewFocusRestore>({});
  useLayoutEffect(() => {
    if (!focus) return;
    const node = element.current, frame = node?.closest<HTMLElement>('[data-ui-layout-plane]');
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    // A repeated mount (StrictMode) finds focus already inside; keep the original source.
    if (!active || !node?.contains(active)) {
      // A menu's own navigation replaces its page, and the removed button left focus
      // on the body. Keep the replaced page's source: closing returns to the opener.
      const replaced = !active || active === document.body || active === frame ? [...controller?.restores ?? []].find(([page, record]) => !page.isConnected && record.previous?.isConnected)?.[1] : undefined;
      restore.current = replaced ? { ...replaced } : { previous: active, frame };
    }
    if (node && controller) (controller.restores ??= new Map()).set(node, restore.current);
    withUiProgrammaticFocus(controller, () => node?.focus({ preventScroll: true }));
  // A nested page temporarily covers this layer; do not steal focus on updates.
  }, []);
  // Restore after the whole commit. A layout cleanup runs while the covered layer
  // is still inert, so the restore would be refused and focus would fall to the body.
  useEffect(() => { const node = element.current; return () => {
    // StrictMode replays effects on a page that stays mounted.
    if (node?.isConnected) return;
    if (node) controller?.restores?.delete(node);
    const { previous, frame } = restore.current, active = document.activeElement;
    // Keep focus that the player or another preview update already moved elsewhere.
    if (!previous || (active && active !== document.body && active !== frame)) return;
    // A covered text input lost editing focus. Restore page navigation, not an
    // old editing session or a submission when a program closes the overlay.
    const target = previous.matches('input,textarea') ? previous.closest<HTMLElement>('[data-preview-page]') : previous;
    if (target?.isConnected && !target.closest('[inert],[hidden]')) withUiProgrammaticFocus(controller, () => target.focus({ preventScroll: true }));
  }; }, []);
  return <div ref={element} data-preview-page={pageId} data-preview-instance={instance} hidden={hidden} inert={!interactive} tabIndex={focus ? -1 : undefined} style={{ position: 'absolute', inset: 0, zIndex, pointerEvents: 'none', color: theme.textColor, fontFamily: uiFontFamily(theme.fontAssetId), accentColor: theme.accent, '--ui-page-accent': theme.accent } as React.CSSProperties}>{children}</div>;
}
