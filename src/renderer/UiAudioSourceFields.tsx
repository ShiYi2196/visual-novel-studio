import type { Project, UiComponent } from '../core/model';
import { audioMixerNames } from '../core/audio-source-schema';
import { applyUiDesignProperty, readUiDesignProperty } from '../core/ui-design-properties';
import type { UiProperty } from '../core/ui-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import type { EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';

export function UiAudioSourceFields({ project, component, pageId, edit, assetUrl }: { project: Project; component: UiComponent; pageId: string; edit: EditUiComponent; assetUrl: AssetUrl }) {
  const source = component.audioSource;
  if (!source) return null;
  const otherBackground = project.ui.customPages.flatMap(page => page.components).some(peer => peer.id !== component.id && peer.audioSource?.background);
  const value = (property: UiProperty) => readUiDesignProperty(project, component, property).value;
  const change = (property: UiProperty, next: string | number | boolean) => edit(target => { applyUiDesignProperty(project, target, property, next); });
  return <div className="ui-audio-source-fields">
    <Field label="音频素材" uiProperty="audioAsset"><UiAssetSelect project={project} assetUrl={assetUrl} kind="audio" label="音频播放素材" empty="由播放操作指定" value={String(value('audioAsset')) || undefined} onChange={next => change('audioAsset', next ?? '')} /></Field>
    <Field label="混音分组"><select aria-label="音频混音分组" value={source.mixer} onChange={event => edit(target => { target.audioSource!.mixer = event.target.value as typeof source.mixer; if (event.target.value !== 'music') delete target.audioSource!.background; })}>{Object.entries(audioMixerNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
    <Field label="自动播放"><input type="checkbox" checked={source.autoplay} onChange={event => edit(target => { target.audioSource!.autoplay = event.target.checked; })} /></Field>
    <Field label="循环播放" uiProperty="audioLoop"><input type="checkbox" checked={Boolean(value('audioLoop'))} onChange={event => change('audioLoop', event.target.checked)} /></Field>
    <Field label="音量" uiProperty="audioVolume"><NumberInput aria-label="音源音量" min={0} max={1} step={.01} value={Number(value('audioVolume'))} onChange={event => change('audioVolume', Number(event.target.value))} /></Field>
    <Field label="淡入（秒）" uiProperty="audioFadeIn"><NumberInput aria-label="音频淡入秒数" min={0} step={.1} value={Number(value('audioFadeIn'))} onChange={event => change('audioFadeIn', Number(event.target.value))} /></Field>
    <Field label="淡出（秒）" uiProperty="audioFadeOut"><NumberInput aria-label="音频淡出秒数" min={0} step={.1} value={Number(value('audioFadeOut'))} onChange={event => change('audioFadeOut', Number(event.target.value))} /></Field>
    {pageId === project.gameRuntime?.pageId && source.mixer === 'music' && <Field label="默认背景音乐"><input aria-label="作为默认背景音乐源" type="checkbox" disabled={!source.background && otherBackground} title={otherBackground ? '请先取消另一个音源的默认背景音乐设置。' : undefined} checked={!!source.background} onChange={event => edit(target => { if (event.target.checked) target.audioSource!.background = true; else delete target.audioSource!.background; })} /></Field>}
    <small className="ui-object-help">{pageId === project.gameRuntime?.pageId ? '随游戏常驻；开始新局时重置播放。' : '随对象实例结束；暂时遮挡页面不会停止。'}</small>
  </div>;
}
