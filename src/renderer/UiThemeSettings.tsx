import { Paintbrush, Settings2 } from 'lucide-react';
import type { Project } from '../core/model';
import { uiMenuShortcut, uiMenuShortcutOptions } from '../core/ui-availability';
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
  const shortcut = project.ui.menuShortcutPage && uiMenuShortcut(project.ui);
  return <div className="ui-global-theme-settings compact-parameters">
    <p className="ui-page-help">背景、音乐和对白继续提示在页面对象的组件中配置；悬停和点击音效在按钮上设置。</p>
    <UiSystemPageDefaults project={project} commit={commit} />
    <UiPropertyGroup title="玩家与菜单默认设置" icon={<Settings2 size={15} />} defaultOpen>
      <PlayerDefaultsFields project={project} commit={commit} />
      <Field label="菜单快捷键打开" hint="对白或选项中按 Esc 或右键打开指定页面，子页面逐层返回。试玩时可按 Shift+Esc 返回编辑。">
        <select aria-label="菜单快捷键打开" value={shortcut ?? ''} onChange={event => {
          const action = event.currentTarget.value as Project['ui']['menuShortcutPage'] | '';
          commit('菜单快捷键页面', draft => {
            if (action) draft.ui.menuShortcutPage = action;
            else delete draft.ui.menuShortcutPage;
          });
        }}>
          <option value="">默认（试玩返回编辑，成品打开存读档）</option>
          {uiMenuShortcutOptions(project.ui).map(([action, name]) => <option key={action} value={action}>{name}</option>)}
        </select>
      </Field>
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
