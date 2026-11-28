import { effectiveUiComponents, effectiveUiTheme, type Project } from '../core/model';
import { uiPageInteractionTheme } from '../core/ui-page-settings';
import { pageSoundDefinition } from '../core/ui-page-media';
import { pythonLiteral } from './literals';

/** Native menus and authored controls share the same page defaults. */
export function createUiPageStyles(project: Project): string {
  const theme = effectiveUiTheme(project.ui);
  const appearances = new Set(Object.entries(theme.pages ?? {}).filter(([, settings]) => Object.keys(settings.appearance ?? {}).length).map(([page]) => page));
  const pages = new Set(appearances);
  for (const component of effectiveUiComponents(project.ui)) if (component.pageSound && !theme.disabledPages?.includes(component.page)) pages.add(component.page);
  const titles: Record<string, number> = {};
  const soundOwners: Record<string, string> = {};
  const fallbackStyles: string[] = [];
  const styles = [...pages].map(page => {
    const theme = uiPageInteractionTheme(project, 'ui:' + page), prefix = 'vn_page_' + page;
    const font = project.assets.find(asset => asset.kind === 'font' && asset.id === theme.fontAssetId)?.path.replaceAll('\\', '/') ?? 'fonts/SourceHanSansLite.ttf';
    const sounds = pageSoundDefinition(project, 'ui:' + page);
    const owner = sounds.componentId && effectiveUiComponents(project.ui).find(component => component.id === sounds.componentId);
    const soundValue = (field: 'hoverSoundId' | 'clickSoundId', mode: 'enabled' | 'fallback') => {
      const sound = project.assets.find(asset => asset.kind === 'audio' && asset.id === sounds[mode][field])?.path.replaceAll('\\', '/');
      return mode === 'enabled' && sound && owner && owner.pageSound?.[field] !== undefined ? `vn_ui_feedback_file(${pythonLiteral(sound)}, ${pythonLiteral(owner.id)})` : pythonLiteral(sound);
    };
    const properties = (mode: 'enabled' | 'fallback') => `    hover_sound ${soundValue('hoverSoundId', mode)}\n    activate_sound ${soundValue('clickSoundId', mode)}`;
    const feedback = properties('enabled');
    if (owner) {
      soundOwners[page] = owner.id;
      const names = ['button', 'small_button', 'text', 'button_text', 'small_button_text', ...(appearances.has(page) ? ['label_text', 'input', 'bar', 'slider', 'scrollbar', 'vscrollbar'] : [])];
      for (const name of names) fallbackStyles.push(`style ${prefix}_off_${name} is ${prefix}_${name}` + (name === 'button' || name === 'small_button' ? `\nstyle ${prefix}_off_${name}:\n${properties('fallback')}` : ''));
    }
    if (!appearances.has(page)) return `style ${prefix}_button is button
style ${prefix}_button:
${feedback}
style ${prefix}_small_button is vn_small_button
style ${prefix}_small_button:
${feedback}
style ${prefix}_text is default
style ${prefix}_button_text is button_text
style ${prefix}_small_button_text is vn_small_button_text
`;
    titles[page] = Math.min(32, theme.fontSize + 4);
    const text = (name: string, parent: string, size: number, color = theme.textColor) => `style ${prefix}_${name} is ${parent}
style ${prefix}_${name}:
    font ${pythonLiteral(font)}
    size ${size}
    color ${pythonLiteral(color)}
`;
    return `${text('text', 'default', theme.fontSize)}
${text('button_text', 'button_text', Math.min(24, theme.fontSize))}
${text('label_text', 'label_text', Math.min(24, theme.fontSize), theme.accent)}
${text('input', 'input', theme.fontSize)}
style ${prefix}_button is button
style ${prefix}_button:
    hover_background Solid(${pythonLiteral(theme.accent)})
    selected_background Solid(${pythonLiteral(theme.accent)})
${feedback}

style ${prefix}_small_button is ${prefix}_button
style ${prefix}_small_button:
    padding (6, 6)
${text('small_button_text', prefix + '_button_text', Math.min(18, theme.fontSize))}
style ${prefix}_bar is bar
style ${prefix}_bar:
    left_bar Solid(${pythonLiteral(theme.accent)})
style ${prefix}_slider is slider
style ${prefix}_slider:
    left_bar Solid(${pythonLiteral(theme.accent)})
style ${prefix}_scrollbar is scrollbar
style ${prefix}_scrollbar:
    thumb Solid(${pythonLiteral(theme.accent)})
style ${prefix}_vscrollbar is vscrollbar
style ${prefix}_vscrollbar:
    thumb Solid(${pythonLiteral(theme.accent)})
`;
  }).join('\n');
  return `init python:
    vn_ui_native_page_titles = ${pythonLiteral(titles)}
    vn_ui_native_styled_pages = ${pythonLiteral([...pages])}
    vn_ui_native_sound_owners = ${pythonLiteral(soundOwners)}

    def vn_ui_native_style_prefix(page):
        owner = vn_ui_native_sound_owners.get(page)
        return "vn_page_" + page + ("_off" if owner and not vn_ui_component_active(owner) else "")

    def vn_ui_native_prefix(page, fallback=None):
        # None keeps Ren'Py's default styles. An empty prefix would make it look up
        # "_window", "_text" and so on, which do not exist and crash the menu.
        if page not in vn_ui_native_styled_pages:
            return fallback
        return vn_ui_native_style_prefix(page) + ("_small" if fallback == "vn_small" else "")

    def vn_ui_native_style(page, name):
        if page not in vn_ui_native_page_titles and (name not in ("button", "vn_small_button") or page not in vn_ui_native_styled_pages):
            return name
        return vn_ui_native_style_prefix(page) + "_" + ("small_button" if name == "vn_small_button" else name)

    def vn_ui_native_title_size(page, fallback):
        return vn_ui_native_page_titles.get(page, fallback)

${styles}
${fallbackStyles.join('\n')}`;
}
