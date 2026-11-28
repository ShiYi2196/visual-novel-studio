import type { Project, UiComponent } from '../core/model';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { componentName } from '../core/ui-names';
import { uiPageSoundName } from '../core/ui-page-media';
import { uiPageTheme } from '../core/ui-page-settings';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiSoundAssetField } from './UiSoundAssetField';
import type { EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';

export function UiPageMediaFields({ project, component, peers, pageId, edit, assetUrl, embedded = false }: { project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; edit: EditUiComponent; assetUrl: AssetUrl; embedded?: boolean }) {
  if (component.pageSound) {
    const sound = component.pageSound, fallback = uiPageTheme(project, pageId);
    const body = <>
      {!embedded && <p className="ui-object-help">设置本页按钮和列表的默认音效，控件仍可单独覆盖。两项可分别沿用旧页面或作品设置，也可选择不播放。</p>}
      {([['hoverSoundId', '悬停音效'], ['clickSoundId', '点击音效']] as const).map(([field, label]) => <Field key={field} label={label}>
        <UiSoundAssetField project={project} assetUrl={assetUrl} label={'页面' + label} value={sound[field]}
          inherit={{ label: '沿用旧页面或作品设置', assetId: fallback[field] }} onChange={value => edit(target => {
            if (value === undefined) delete target.pageSound![field];
            else target.pageSound![field] = value;
          })} />
      </Field>)}
    </>;
    return embedded ? <>{body}</> : <UiPropertyGroup id="page-sound" title={uiPageSoundName} defaultOpen searchKeywords="按钮 悬停 点击 音效 静音">{body}</UiPropertyGroup>;
  }
  if (component.pageAudio) {
    const audio = component.pageAudio;
    const body = <>
      {!embedded && <p className="ui-object-help">{pageId === 'ui:main' ? '进入标题时播放，浏览标题下的菜单不会重播，开始游戏时停止。' : pageId === 'ui:say' ? '第一次显示对话界面时播放，跨句持续；剧本另设音乐后不会抢回，返回标题时随流程切换。' : '随本页显示播放，关闭时按下方设置处理。'}每个页面一份音乐设置，分享或替换页面时一起携带；留空表示本页静音。</p>}
      <Field label="音乐素材" hint={pageId === 'ui:main' ? '进入标题时播放，开始游戏时停止；留空表示静音。' : pageId === 'ui:say' ? '进入对话界面时播放，剧本另设音乐后不抢回；留空静音。' : '随本页显示播放，留空表示静音。'}><UiAssetSelect project={project} assetUrl={assetUrl} kind="audio" label="页面音乐素材" empty="不播放音乐" value={audio.assetId} onChange={value => edit(target => { target.pageAudio!.assetId = value; })} /></Field>
      {audio.assetId && <audio controls preload="none" aria-label="试听页面音乐" src={assetUrl(audio.assetId)} />}
      <Field label="循环播放"><input type="checkbox" checked={audio.loop} onChange={event => edit(target => { target.pageAudio!.loop = event.target.checked; })} /></Field>
      <Field label="音量 %"><NumberInput aria-label="页面音乐音量" min={0} max={100} value={audio.volume * 100} onChange={event => edit(target => { target.pageAudio!.volume = Math.max(0, Math.min(1, Number(event.target.value) / 100)); })} /></Field>
      <Field label="淡入（秒）"><NumberInput aria-label="页面音乐淡入" min={0} step={.1} value={audio.fadeIn} onChange={event => edit(target => { target.pageAudio!.fadeIn = Math.max(0, Number(event.target.value)); })} /></Field>
      <Field label="淡出（秒）"><NumberInput aria-label="页面音乐淡出" min={0} step={.1} value={audio.fadeOut} onChange={event => edit(target => { target.pageAudio!.fadeOut = Math.max(0, Number(event.target.value)); })} /></Field>
      {pageId !== 'ui:main' && pageId !== 'ui:say' && <Field label="关闭页面后"><select aria-label="页面音乐关闭行为" value={audio.onClose} onChange={event => edit(target => { target.pageAudio!.onClose = event.target.value as typeof audio.onClose; })}><option value="restore">恢复进入页面前的音乐</option><option value="stop">停止本页音乐</option><option value="keep">继续播放</option></select></Field>}
    </>;
    return embedded ? <>{body}</> : <UiPropertyGroup id="page-audio" title="页面音乐" defaultOpen searchKeywords="标题 音乐 背景音乐 循环 淡入 淡出 关闭页面">{body}</UiPropertyGroup>;
  }
  if (component.dialogueIndicator) {
    const indicator = component.dialogueIndicator;
    const projection = resolveUiControllerPage(project, peers, pageId).components;
    const target = projection.find(item => item.id === indicator.targetId);
    const asset = project.assets.find(item => item.id === indicator.assetId);
    const body = <>
      {!embedded && <p className="ui-object-help">选择负责台词的文字组件。文字演出完成后，图标跟随句末显示，点击提前显示全文时也会立即出现。留空图片可隐藏提示。</p>}
      <Field label="台词文字组件"><select aria-label="继续提示目标文字" value={indicator.targetId ?? ''} onChange={event => edit(item => { item.dialogueIndicator!.targetId = event.target.value || undefined; })}><option value="">尚未指定</option>{peers.filter(item => item.objectId && item.kind === 'text').map(item => <option key={item.id} value={item.id}>{componentName(peers.find(owner => owner.id === item.objectId) ?? item)} / {componentName(item)}</option>)}</select></Field>
      {!!indicator.targetId && (!target || target.binding !== 'dialogue') && <p className="ui-object-help" role="status">所选文字尚未接收当前台词，请在对白逻辑组件中指定它；接好后继续提示才会生效。</p>}
      <Field label="提示图片"><UiAssetSelect project={project} assetUrl={assetUrl} kind="image" label="对白继续提示图片" empty="不显示提示" value={indicator.assetId} onChange={value => edit(item => { item.dialogueIndicator!.assetId = value; })} /></Field>
      {indicator.assetId && <Field label="图片宽度"><NumberInput aria-label="对白继续提示宽度" min={1} value={indicator.width ?? asset?.width ?? 32} onChange={event => edit(item => { item.dialogueIndicator!.width = Math.max(1, Number(event.target.value)); })} /></Field>}
    </>;
    return embedded ? <>{body}</> : <UiPropertyGroup id="dialogue-indicator" title="对白继续提示" defaultOpen searchKeywords="继续 等待 图标 句末 对白 文字 目标">{body}</UiPropertyGroup>;
  }
  return null;
}
