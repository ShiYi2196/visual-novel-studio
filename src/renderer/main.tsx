import React from "react";
import { createRoot } from "react-dom/client";
import { EditorSelectSearch } from './EditorSelectSearch';
import { lazyWorkspace } from './lazy-workspace';
import shellStyles from './workbench-shell.css?url';
import { initializeEditorTheme } from './editor-theme';

initializeEditorTheme();

// Keep shared overrides after every feature stylesheet, including ones Vite adds to <head> later.
const stylesheet = document.createElement('link');
stylesheet.rel = 'stylesheet'; stylesheet.href = shellStyles;
document.body.prepend(stylesheet);

const routes = {
  '#ai-assistant': { body: 'ai-window-body', view: lazyWorkspace('AI 助手', () => import('./AiWindow').then(module => module.AiWindow), 'window', () => window.close()) },
  '#ui-preview': { body: 'ui-preview-window-body', view: lazyWorkspace('界面预览', () => import('./UiPreviewWindow').then(module => module.UiPreviewWindow), 'window', () => window.close()) },
  '#extensions': { body: 'extension-window-body', view: lazyWorkspace('扩展', () => import('./ExtensionWindow').then(module => module.ExtensionWindow), 'window', () => window.close()) },
  '#content-browser': { body: 'content-window-body', view: lazyWorkspace('资源管理器', () => import('./ContentWindow').then(module => module.ContentWindow), 'window', () => window.close()) },
};
const route = routes[location.hash as keyof typeof routes];
const WindowView = route?.view ?? lazyWorkspace('项目窗口', () => import('./EditorStartup').then(module => module.EditorStartup), 'window', () => window.close());
if (route) document.body.classList.add(route.body);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <EditorSelectSearch />
    <WindowView />
  </React.StrictMode>,
);
