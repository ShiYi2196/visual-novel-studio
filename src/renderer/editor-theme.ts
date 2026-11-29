export const editorThemes = {
  codexDark: { name: '深色', description: '黑灰底色与清晰白字，默认外观', background: '#181818', panel: '#202020', raised: '#2a2a2a', toolbar: '#1b1b1b', input: '#171717', text: '#ededed', muted: '#a6a6a6', border: '#3d3d3d', accent: '#ededed', selection: '#343434', node: '#252525', nodeTitle: '#303030', light: false },
  codexLight: { name: '浅色', description: '白色纸面与深灰文字，适合明亮环境', background: '#f5f5f5', panel: '#ffffff', raised: '#ededed', toolbar: '#f8f8f8', input: '#ffffff', text: '#242424', muted: '#666666', border: '#d1d1d1', accent: '#242424', selection: '#e4e4e4', node: '#ffffff', nodeTitle: '#f0f0f0', light: true },
} as const;
export type EditorTheme = keyof typeof editorThemes;
const key = 'vns:editor-theme';
export function editorPalette(theme: EditorTheme) {
  return editorThemes[theme];
}
export function readEditorTheme(): EditorTheme {
  try { if (localStorage.getItem(key) === 'codexLight') return 'codexLight'; } catch { /* Use the default palette. */ }
  return 'codexDark';
}
export function colorContrast(first: string, second: string) {
  const luminance = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
export function readableColor(preferred: string, background: string, minimum = 4.5) {
  return colorContrast(preferred, background) >= minimum ? preferred : colorContrast('#ffffff', background) > colorContrast('#000000', background) ? '#ffffff' : '#000000';
}
function applyEditorTheme(theme: EditorTheme) {
  const palette = editorPalette(theme), root = document.documentElement;
  root.dataset.editorTheme = theme;
  root.dataset.editorLight = String(palette.light);
  root.style.colorScheme = palette.light ? 'light' : 'dark';
  for (const [key, value] of Object.entries(palette)) if (typeof value === 'string' && value.startsWith('#')) root.style.setProperty(`--editor-${key}`, value);
  for (const surface of ['background', 'panel', 'raised', 'toolbar', 'input', 'selection', 'node', 'nodeTitle'] as const) {
    root.style.setProperty(`--editor-${surface}-text`, palette.text);
    root.style.setProperty(`--editor-${surface}-muted`, palette.muted);
  }
  root.style.setProperty('--editor-on-accent', palette.background);
}
export function setEditorTheme(theme: EditorTheme) {
  try { localStorage.setItem(key, theme); } catch { /* Theme still applies to this session. */ }
  applyEditorTheme(theme);
  window.dispatchEvent(new Event('editor-theme-change'));
}
export function initializeEditorTheme() {
  applyEditorTheme(readEditorTheme());
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) { applyEditorTheme(readEditorTheme()); window.dispatchEvent(new Event('editor-theme-change')); } });
}
