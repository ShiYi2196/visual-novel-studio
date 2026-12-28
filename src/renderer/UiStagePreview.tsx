import { renderActorLayers } from './ActorLayers';
import { previewActorLook } from '../core/character-appearance';
import { effectiveCharacter, type Project, type VariableValue } from '../core/model';
import type { PreviewStage } from '../core/line-preview';
import type { previewUiLogic } from '../core/ui-logic-preview';
import { actorKey } from '../core/actor-instance';
import { VisualEditingSurface, VisualObjectPreview } from './VisualObjectPreview';
import { ChapterStageLayer } from './ChapterPreview';
import type { AssetUrl } from './StageEditor';
import { useContext, useMemo } from 'react';
import { uiStagePlan, uiStageStorySample } from '../core/ui-stage-preview';
import { CompositionEditingContext } from './CompositionEditingContext';
import { StageViewportPreview } from './StageViewportPreview';
import { CharacterActorImage } from './CharacterActorImage';

/** 仅在需要本地预览的演出显示区挂载并采样。 */
export function UiDesignStageSample({ project, position, assetUrl }: {
  project: Project; position?: { nodeId: string; lineId: string }; assetUrl: AssetUrl;
}) {
  const sample = useMemo(() => uiStagePlan([], 0, uiStageStorySample(project, position)).sample,
    [project, position?.nodeId, position?.lineId]);
  return <PlaybackStage project={project} sample={sample} assetUrl={assetUrl} mapStage={false}/>;
}

export function UiStagePreview({project,preview,assetUrl,playing=false}:{project:Project;preview:ReturnType<typeof previewUiLogic>;assetUrl:AssetUrl;playing?:boolean}){
 return <PlaybackStage project={project} sample={preview.stage.sample} assetUrl={assetUrl} playing={playing} editCurrent mapStage={preview.host === 'story'} values={preview.variables} />;
}
export function PlaybackStage({project,sample,assetUrl,playing=false,editCurrent=false,mapStage=true,interactionOnly=false,values}:{project:Project;sample:ReturnType<typeof import('../core/line-preview').sampleLinePlayback>;assetUrl:AssetUrl;playing?:boolean;editCurrent?:boolean;mapStage?:boolean;interactionOnly?:boolean;values?:Record<string,VariableValue>}){
 const context=useContext(CompositionEditingContext),readOnly=context&&{...context,canSelect:()=>false,selected:()=>false,transform:undefined};
 const ghost=sample.transition;
 const chapter=sample.chapter ?? sample.state.chapter;
 const world=(state:PreviewStage,chapter?:typeof sample.chapter,active=false,editing:typeof context=readOnly,shake={x:0,y:0})=><div className="text-stage-world" style={{transform:'translate('+state.camera.x*100+'%, '+state.camera.y*100+'%) scale('+state.camera.zoom+') rotate('+state.camera.rotation+'deg)'}}><div className="text-stage-shake" style={{transform:'translate('+shake.x/project.width*100+'%, '+shake.y/project.height*100+'%)'}}>
  {state.backgroundId&&context?.backgroundVisible!==false&&<img className="text-stage-background" src={assetUrl(state.backgroundId)} alt="演出背景"/>}
  {[...state.visuals.values()].map(({object,elapsed})=><VisualObjectPreview key={object.instanceId} object={object} elapsed={elapsed} project={project} assetUrl={assetUrl} playing={active} editing={editing} interactionOnly={interactionOnly}/>)}
  {chapter&&!context?.isolate&&<ChapterStageLayer project={project} chapter={chapter} assetUrl={assetUrl} playing={active} values={values}/>}
  {!interactionOnly&&renderActorLayers([...(state.actorGhosts ?? []), ...state.actors.values()].filter(actor=>context?.actorVisible?.(actor.characterId,actor.instanceId)!==false), actor =>{const look=previewActorLook(actor,state.lineActorAppearance),character=effectiveCharacter(project,actor.characterId),expression=character?.expressions.find(item=>item.id===look.expressionId),asset=project.assets.find(item=>item.id===expression?.assetId);return expression&&<div key={actorKey(actor)} data-stage-character={actor.characterId} className="text-stage-actor" style={{left:actor.x*100+'%',top:actor.y*100+'%',height:(asset?.height??project.height*.88)/project.height*100+'%',width:asset?.width?asset.width/project.width*100+'%':undefined,transform:'translate(-50%, -100%) scale('+actor.scale+') rotate('+actor.rotation+'deg)',opacity:look.opacity,zIndex:actor.layer}}><CharacterActorImage src={assetUrl(expression.assetId)} alt={character?.name ?? ''} tint={look.tint}/></div>;})}
 </div></div>;
 return <div aria-label="事件演出画面" style={{position:'absolute',inset:0,pointerEvents:'none',isolation:'isolate',zIndex:0}}>
  <StageViewportPreview project={project} enabled={mapStage}>
  <VisualEditingSurface>
  <div className="text-stage-shake" style={{opacity:ghost?ghost.type==='fade'?ghost.progress<.5?0:1:ghost.progress:1,mixBlendMode:ghost?.type==='dissolve'?'plus-lighter':undefined}}>{world(sample.state,chapter?.action.wait === false ? undefined : chapter,playing,editCurrent&&!playing?context:readOnly,sample.shake)}</div>
  {ghost&&<div className="preview-transition-ghost" style={{opacity:ghost.type==='fade'?ghost.progress<.5?1:0:1-ghost.progress,mixBlendMode:ghost.type==='dissolve'?'plus-lighter':undefined}}>{world(ghost.before)}</div>}
  {ghost?.type==='fade'&&<div className="preview-transition-black" style={{opacity:1-Math.abs(ghost.progress*2-1)}}/>}
  {chapter?.action.wait === false && !context?.isolate && <ChapterStageLayer project={project} chapter={chapter} assetUrl={assetUrl} playing={playing} values={values}/>}
  </VisualEditingSurface>
  </StageViewportPreview>
 </div>;
}
