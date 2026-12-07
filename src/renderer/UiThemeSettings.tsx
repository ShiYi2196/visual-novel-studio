import { Paintbrush, Settings2 } from 'lucide-react';
import type { Project } from '../core/model';
import { uiActionAvailable, uiMenuShortcut } from '../core/ui-availability';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { Field } from './components';
import { UiAssetSelect } from './UiAppearance';
import { UiSystemConfirmationSettings } from './UiConfirmationSettings';
import { UiSystemPageDefaults } from './UiSystemPageDefaults';
import { UiPropertyGroup } from './UiPropertyGroup';
import { PlayerDefaultsFields } from './PlayerPreferences';
import { SharedColorInput } from './SharedColorPicker';
import './ui-page-settings.css';
import './compact-parameters.css';

export function UiThemeSettings({ project, commit, assetUrl }: { project: Project; commit: Commit; assetUrl: AssetUrl }) {
  return <div className="ui-global-theme-settings compact-parameters">
    <p className="ui-page-help">背景、音乐和对白继续提示在页面对象的组件中配置；悬停和点击音效在按钮上设置。</p>
    <UiSystemPageDefaults project={project} commit={commit} />
    <UiPropertyGroup title="玩家与菜单默认设置" icon={<Settings2 size={15} />} defaultOpen>
      <PlayerDefaultsFields project={project} commit={commit} />
      <Field label="菜单快捷键打开" hint="游戏中按 Esc 或鼠标右键时打开的页面，再按一次返回剧情。"><select aria-label="菜单快捷键打开" value={uiMenuShortcut(project.ui) ?? ''} onChange={event => commit('菜单快捷键页面', draft => { draft.ui.menuShortcutPage = event.target.value as NonNullable<Project['ui']['menuShortcutPage']>; })}>{!uiMenuShortcut(project.ui) && <option value="">没有可用菜单</option>}{([['preferences', '设置'], ['save', '存档'], ['load', '读档'], ['pause', '暂停菜单']] as const).filter(([action]) => uiActionAvailable(project.ui, action)).map(([action, name]) => <option key={action} value={action}>{name}</option>)}</select></Field>
      <UiSystemConfirmationSettings project={project} commit={commit} />
    </UiPropertyGroup>
    <UiPropertyGroup title="主题默认配色与字体" icon={<Paintbrush size={15} />}>
      <div className="compact-parameter-grid">
        {([['accent', '强调色'], ['background', '背景色'], ['textColor', '文字色']] as const).map(([key, label]) => <Field key={key} label={label} layout="inline">
          <SharedColorInput label={label} value={project.ui[key]} allowAlpha={false} revision={project.id} onChange={value => {
            if (commit(`界面${label}`, draft => { if (draft.id === project.id && draft.ui[key] === project.ui[key]) draft.ui[key] = value; }, { separate: true }) === false) return false;
          }} />
        </Field>)}
        <Field label={`字号 ${project.ui.fontSize}`} layout="inline"><input type="range" min="16" max="64" value={project.ui.fontSize} onChange={event => commit('界面字号', draft => { draft.ui.fontSize = Number(event.target.value); })} /></Field>
      </div>
      <Field label="主题字体"><UiAssetSelect assetUrl={assetUrl} project={project} kind="font" value={project.ui.fontAssetId} onChange={value => commit('主题字体', draft => { draft.ui.fontAssetId = value; })} /></Field>
    </UiPropertyGroup>
  </div>;
}
