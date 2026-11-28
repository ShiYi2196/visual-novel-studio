import React from "react";
import { createRoot } from "react-dom/client";
import { EditorStartup } from './EditorStartup';
import { AiWindow } from './AiWindow';
import { UiPreviewWindow } from './UiPreviewWindow';
import { ExtensionWindow } from './ExtensionWindow';
import { ContentWindow } from './ContentWindow';
import { EditorSelectSearch } from './EditorSelectSearch';
import "./styles.css";
import "./workbench-theme.css";
import "./workbench.css";
import "./play-workspace.css";
import './story-workspace.css';
import './editor-themes.css';
import './ui-preview-window.css';
import './editor-controls.css';
import './blueprint-toolbar.css';
import './blueprint-nodes.css';
import './workbench-authoring.css';
import { initializeEditorTheme } from './editor-theme';

initializeEditorTheme();

const assistantWindow = location.hash === '#ai-assistant';
const uiPreviewWindow = location.hash === '#ui-preview';
const extensionWindow = location.hash === '#extensions';
const contentWindow = location.hash === '#content-browser';
if (assistantWindow) document.body.classList.add('ai-window-body');
if (uiPreviewWindow) document.body.classList.add('ui-preview-window-body');
if (extensionWindow) document.body.classList.add('extension-window-body');
if (contentWindow) document.body.classList.add('content-window-body');

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <EditorSelectSearch />
    {assistantWindow ? <AiWindow /> : uiPreviewWindow ? <UiPreviewWindow /> : extensionWindow ? <ExtensionWindow /> : contentWindow ? <ContentWindow /> : <EditorStartup />}
  </React.StrictMode>,
);
