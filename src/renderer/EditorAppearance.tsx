import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { editorThemes, readEditorTheme, setEditorTheme, type EditorTheme } from './editor-theme';

export function EditorAppearance() {
  const [theme, setTheme] = useState(readEditorTheme);
  useEffect(() => { const update = () => setTheme(readEditorTheme()); window.addEventListener('editor-theme-change', update); return () => window.removeEventListener('editor-theme-change', update); }, []);
  return <><h3>编辑器外观</h3><p className="muted">配色立即生效，保存在本机。工程和游戏中的界面使用各自的设计。</p>
    <div className="editor-theme-picker" role="group" aria-label="编辑器配色">{Object.entries(editorThemes).map(([id, palette]) => <button type="button" key={id} className="editor-theme-card" aria-pressed={theme === id} onClick={() => { setEditorTheme(id as EditorTheme); setTheme(id as EditorTheme); }}>
      <div className="editor-theme-sample" style={{ background: palette.background, borderColor: palette.border }}><span style={{ background: palette.toolbar }} /><i style={{ background: palette.panel }} /><div style={{ background: palette.node, borderColor: palette.accent }}><b style={{ background: palette.nodeTitle }} /><small style={{ background: palette.accent }} /></div></div>
      <strong>{palette.name}{theme === id && <Check size={15} />}</strong><small>{palette.description}</small>
    </button>)}</div>
  </>;
}
