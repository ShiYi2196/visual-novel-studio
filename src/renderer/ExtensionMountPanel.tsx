import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import type { Project } from '../core/model';
import type { ExtensionMountPreview, ExtensionMountStatus } from '../core/extension-mount';
import type { ExtensionCommand } from '../core/extensions';
import { extensionResourceModified } from '../core/extensions';
import { packageContents } from '../core/extension-package';
import { bindingAccessNames, extensionBindingMatches } from '../core/extension-bindings';
import { parameterKindNames } from '../core/parameter-sets';
import { errorMessage } from '../core/error-message';
import './extension-mount.css';

export function ExtensionMountPanel({ project, packageId, studio, busy, hidden, onPreview }: {
  project: Project; packageId: string; studio: StudioBridge; busy: boolean; hidden: boolean;
  onPreview: (mode: 'choose' | 'refresh' | 'release') => void;
}) {
  const [status, setStatus] = useState<ExtensionMountStatus>(), [error, setError] = useState(''), [checking, setChecking] = useState(false);
  const [revision, setRevision] = useState(0), generation = useRef(0);
  const currentProject = useRef(project);
  currentProject.current = project;
  const installed = project.extensions?.installed.find(item => item.id === packageId);
  useEffect(() => {
    if (hidden || busy || !studio.extensionMountStatus) return;
    const current = ++generation.current;
    setChecking(true); setError('');
    void studio.extensionMountStatus(currentProject.current, packageId).then(next => { if (current === generation.current) setStatus(next); })
      .catch(reason => { if (current === generation.current) setError(errorMessage(reason)); })
      .finally(() => { if (current === generation.current) setChecking(false); });
    return () => { generation.current++; };
  }, [packageId, installed?.development?.fingerprint, studio.extensionMountStatus, hidden, busy, revision]);
  useEffect(() => {
    const refresh = () => { if (!hidden && !busy && installed?.development) setRevision(value => value + 1); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [hidden, busy, installed?.development]);
  if (!studio.previewExtensionMount || !installed) return null;
  return <section className="extension-section extension-mount" aria-label="开发包挂载">
    <h4>开发包{installed.development && <small>使用已确认快照</small>}</h4>
    <p role="status" data-extension-mount-state={status?.state}>{checking ? '正在检查开发源…' : error || status?.message || '选择开发工程，预览后试装到当前作品。'}</p>
    {status?.projectFile && <p className="extension-mount-path" title={status.projectFile}>开发源：{status.projectFile}</p>}
    {installed.development && <p>可返回的发行版本：v{installed.development.release.version} · {installed.development.release.name}</p>}
    <div className="extension-actions">
      <button type="button" className="small-button" disabled={busy || checking} onClick={() => onPreview('choose')}><FolderOpen size={14} />{installed.development ? '重新选择开发工程…' : '选择开发工程…'}</button>
      {installed.development && <><button type="button" className="small-button" disabled={busy || checking} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} />检查修改</button>
        <button type="button" className="small-button" disabled={busy || checking || status?.state === 'missing' || status?.state === 'invalid'} onClick={() => onPreview('refresh')}>预览开发更新</button>
        <button type="button" className="small-button" disabled={busy || checking} onClick={() => onPreview('release')}><RotateCcw size={14} />切回发行版本…</button></>}
    </div>
    <p className="extension-carried">在开发工程的「制作扩展」中点击「保存制作配置」。本机路径仅保存在本机，另存作品会带上已确认快照的实际素材。</p>
  </section>;
}

export function ExtensionMountOptions({ project, preview, command, onChange }: {
  project: Project; preview: ExtensionMountPreview; command: ExtensionCommand; onChange: (command: ExtensionCommand) => void;
}) {
  const offered = useMemo(() => new Set([
    ...preview.source.manifest.provides.map(item => item.id),
    ...packageContents(preview.source).resources.flatMap(item => item.kind === 'animationPreset' || item.kind === 'clickPlan' ? [item.id] : []),
  ]), [preview.source]);
  if (command.kind !== 'install') return null;
  const installed = project.extensions?.installed.find(item => item.id === command.packageId);
  const modified = installed?.resources.filter(item => offered.has(item.id) && extensionResourceModified(project, command.packageId, item.id)) ?? [];
  return <section className="extension-mount-options" aria-label="开发包更新选项">
    <p>{preview.mode === 'development' ? '确认后采用这次预览的固定快照。之后继续编辑开发源，不会自动改写当前作品。' : '确认后返回固定发行版本。本地修改仍会保留，除非明确选择替换。'}</p>
    {preview.relink && <p>源位置已改变，但内容与当前快照一致。确认只更新本机开发源关联，不增加作品历史。</p>}
    {preview.projectFile && <p className="extension-mount-path">开发源：{preview.projectFile}</p>}
    {!!preview.source.manifest.bindings.length && <div className="extension-bindings">{preview.source.manifest.bindings.map(binding => <label key={binding.id}><span>{binding.name} · {parameterKindNames[binding.type]} · {bindingAccessNames[binding.access]}</span>
      <select aria-label={`开发包参数：${binding.name}`} value={command.bindings?.[binding.id] ?? ''} onChange={event => onChange({ ...command, bindings: { ...command.bindings, [binding.id]: event.target.value } })}>
        <option value="">选择作品参数…</option>{project.variables.filter(variable => extensionBindingMatches(binding, variable)).map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}
      </select></label>)}</div>}
    {!!modified.length && <div className="extension-mount-overrides"><strong>以下内容在作品中改过，默认保留</strong>{modified.map(item => <label key={item.id}><input type="checkbox" checked={command.useIncoming?.includes(item.id) ?? false} onChange={event => onChange({ ...command, useIncoming: event.target.checked ? [...(command.useIncoming ?? []), item.id] : command.useIncoming?.filter(id => id !== item.id) })} />用{preview.mode === 'development' ? '开发版' : '发行版'}替换「{item.name}」的本地修改</label>)}</div>}
  </section>;
}
