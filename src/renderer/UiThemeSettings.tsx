import { Layers, MessageSquare, Paintbrush, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { effectiveUiTheme, type Project } from '../core/model';
import { pageSoundSetting, uiPageMediaComponents, uiPageSoundName } from '../core/ui-page-media';
import { adoptLegacyUiPageMedia } from '../core/ui-page-media-authoring';
import { uiPageAppearance } from '../core/ui-page-settings';
import { chapterEffectNames } from '../core/chapter';
import { uiActionAvailable, uiMenuShortcut } from '../core/ui-availability';
import { uiPages } from '../core/ui-pages';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { Field } from './components';
import { UiAssetSelect } from './UiAppearance';
import { UiSystemConfirmationSettings } from './UiConfirmationSettings';
import { UiPropertyGroup } from './UiPropertyGroup';
import { PlayerDefaultsFields } from './PlayerPreferences';
import { ChapterCompositionFields } from './ChapterFields';
import './ui-page-settings.css';
import './compact-parameters.css';

const legacyMediaNames = { audio: '标题音乐', indicator: '对白继续提示', sound: uiPageSoundName, background: '标题背景' } as const;

export function UiThemeSettings({ project, commit, assetUrl }: { project: Project; commit: Commit; assetUrl: AssetUrl }) {
  const [notice, setNotice] = useState('');
  const [soundPage, setSoundPage] = useState('ui:main');
  const theme = effectiveUiTheme(project.ui), title = uiPageMediaComponents(project, 'ui:main');
  const migrationRows = [
    { type: 'background', assetId: theme.menuBackgroundId },
    { type: 'audio', assetId: title.some(component => component.pageAudio) ? undefined : theme.menuMusicId },
    { type: 'indicator', assetId: uiPageMediaComponents(project, 'ui:say').some(component => component.dialogueIndicator) ? undefined : theme.continueIndicatorId },
  ] as const;
  const soundPages = uiPages(project).filter(page => {
    if (page.disabled || uiPageMediaComponents(project, page.id).some(component => component.pageSound)) return false;
    const appearance = uiPageAppearance(project, page.id);
    return appearance.hoverSoundId !== undefined || appearance.clickSoundId !== undefined || !!(theme.hoverSoundId || theme.clickSoundId);
  });
  const selectedPage = soundPages.find(page => page.id === soundPage) ?? soundPages[0];
  const sounds = selectedPage && pageSoundSetting(project, selectedPage.id, []);
  const assetName = (id?: string) => id ? project.assets.find(asset => asset.id === id)?.name ?? '素材已缺失' : '不播放';
  const transfer = (type: keyof typeof legacyMediaNames) => {
    try {
      const result = commit('将旧配置转为页面组件', draft => { adoptLegacyUiPageMedia(draft, type, selectedPage?.id); }, { separate: true });
      if (result !== false) setNotice(`已转入${type === 'sound' ? `「${selectedPage?.name}」` : type === 'indicator' ? '「对话」' : '「标题」'}页，可在对象组件中编辑${legacyMediaNames[type]}。`);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  return <div className="ui-global-theme-settings compact-parameters">
    <p className="ui-page-help">页面背景、音乐、交互音效和对白继续提示可在对应页面的对象组件中配置，随页面一起分享和替换。</p>
    {notice && <p className="ui-page-help" role="status">{notice}</p>}
    <UiPropertyGroup title="玩家与菜单默认设置" icon={<Settings2 size={15} />} defaultOpen>
      <PlayerDefaultsFields project={project} commit={commit} />
      <Field label="菜单快捷键打开" hint="游戏中按 Esc 或鼠标右键时打开的页面，再按一次返回剧情。"><select aria-label="菜单快捷键打开" value={uiMenuShortcut(project.ui) ?? ''} onChange={event => commit('菜单快捷键页面', draft => { draft.ui.menuShortcutPage = event.target.value as NonNullable<Project['ui']['menuShortcutPage']>; })}>{!uiMenuShortcut(project.ui) && <option value="">没有可用菜单</option>}{([['preferences', '设置'], ['save', '存档'], ['load', '读档'], ['pause', '暂停菜单']] as const).filter(([action]) => uiActionAvailable(project.ui, action)).map(([action, name]) => <option key={action} value={action}>{name}</option>)}</select></Field>
      <UiSystemConfirmationSettings project={project} commit={commit} />
    </UiPropertyGroup>
    <UiPropertyGroup title="主题默认配色与字体" icon={<Paintbrush size={15} />}>
      <div className="compact-parameter-grid">
        {([['accent', '强调色'], ['background', '背景色'], ['textColor', '文字色']] as const).map(([key, label]) => <Field key={key} label={label} layout="inline">
          <input type="color" value={project.ui[key]} onChange={event => commit(`界面${label}`, draft => { draft.ui[key] = event.target.value; })} />
        </Field>)}
        <Field label={`字号 ${project.ui.fontSize}`} layout="inline"><input type="range" min="16" max="64" value={project.ui.fontSize} onChange={event => commit('界面字号', draft => { draft.ui.fontSize = Number(event.target.value); })} /></Field>
      </div>
      <Field label="主题字体"><UiAssetSelect assetUrl={assetUrl} project={project} kind="font" value={project.ui.fontAssetId} onChange={value => commit('主题字体', draft => { draft.ui.fontAssetId = value; })} /></Field>
    </UiPropertyGroup>
    {(selectedPage || migrationRows.some(row => row.assetId)) && <UiPropertyGroup title="旧作品的页面配置" icon={<Layers size={15} />}>
      <p className="ui-page-help">转入后由页面组件接管。按钮音效按页转入，其他尚未转入的页面仍沿用旧值；若会改变派生方案的效果，操作会停止。</p>
      {migrationRows.map(({ type, assetId }) => assetId && <Field key={type} label={legacyMediaNames[type]}><span>{assetName(assetId)}</span><button type="button" onClick={() => transfer(type)}>转到页面组件</button></Field>)}
      {selectedPage && sounds && <>
        <div className="compact-parameter-grid">
          <Field label="音效转入页面"><select aria-label="音效转入页面" value={selectedPage.id} onChange={event => setSoundPage(event.target.value)}>{soundPages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select></Field>
          <Field label="按钮悬停音效"><span>{assetName(sounds.hoverSoundId)}</span></Field>
          <Field label="按钮点击音效"><span>{assetName(sounds.clickSoundId)}</span></Field>
        </div>
        <button type="button" onClick={() => transfer('sound')}>将按钮音效转到页面组件</button>
      </>}
    </UiPropertyGroup>}
    <UiPropertyGroup title="旧版默认对白框兼容" icon={<MessageSquare size={15} />}>
      <p className="ui-page-help">仅用于仍显示系统默认对白框的旧作品，不改变自定义对象化对白页。</p>
      <div className="compact-parameter-grid">
        <Field label={`对话框高度 ${Math.round(project.ui.dialogueHeight * 100)}%`} layout="inline"><input type="range" min="15" max="60" value={project.ui.dialogueHeight * 100} onChange={event => commit('对话框高度', draft => { draft.ui.dialogueHeight = Number(event.target.value) / 100; })} /></Field>
        <Field label={`对话框不透明度 ${Math.round(project.ui.dialogueOpacity * 100)}%`} layout="inline"><input type="range" min="0" max="100" value={project.ui.dialogueOpacity * 100} onChange={event => commit('对话框不透明度', draft => { draft.ui.dialogueOpacity = Number(event.target.value) / 100; })} /></Field>
      </div>
    </UiPropertyGroup>
    <UiPropertyGroup title="旧版章节默认配置" icon={<Layers size={15} />}>
      <p className="ui-page-help">用于旧章节与生成默认章节演出。已生成的章节请在时间轴中编辑，这里的修改不会同步过去。</p>
      <Field label="默认章节效果"><select aria-label="主题章节效果" value={project.ui.chapterTransition?.effect ?? 'fade'} onChange={event => commit('章节效果', draft => { draft.ui.chapterTransition = { ...draft.ui.chapterTransition, effect: event.target.value as 'none' | 'fade' | 'ink' }; })}>{Object.entries(chapterEffectNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <ChapterCompositionFields project={project} commit={commit} assetUrl={assetUrl} />
    </UiPropertyGroup>
  </div>;
}
