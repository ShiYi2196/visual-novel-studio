import { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, BookOpen, Copy, FilePlus2, Pencil, X } from 'lucide-react';
import type { ProjectSession, StudioBridge } from '../core/bridge';
import type { ProjectTemplate, ProjectTemplateInfo, ProjectTemplateUpgrade } from '../core/project-templates';
import { WorkbenchDialog } from './WorkbenchDialog';

export function TemplateManager({ templates, bridge, onOpen, run, busy, error }: {
  templates: ProjectTemplateInfo[]; bridge: StudioBridge; onOpen: (session: ProjectSession) => void;
  run: (label: string, action: () => Promise<void>) => Promise<void>; busy: string; error: string;
}) {
  const [creating, setCreating] = useState<{ source: ProjectTemplate; name: string }>();
  const [upgrade, setUpgrade] = useState<ProjectTemplateUpgrade>();
  return <div className="template-manager">
    <div className="template-manager-toolbar"><p>模板保存在本机。打开编辑后可修改剧情、界面、参数和素材，保存后用于新建项目。</p><button className="primary" disabled={!!busy} onClick={() => setCreating({ source: 'blank', name: '我的模板' })}><FilePlus2 size={17} />新建模板</button></div>
    <div className="template-library-grid">{templates.map(item => <article className="template-library-card" key={item.id} aria-label={`模板 ${item.name}`}>
      <div className="template-library-heading"><BookOpen size={28} /><span>{item.builtin ? item.customized ? '内置模板 · 已在本机修改' : '内置模板' : '我的模板'}</span></div>
      <h2>{item.name}</h2><p>{item.description}</p>
      <small>{item.builtin && !item.customized ? '首次编辑会建立本机副本。' : item.updatedAt ? `保存于 ${new Date(item.updatedAt).toLocaleString('zh-CN')}` : '尚无可用的保存记录'}</small>
      {!!item.legacyUiCount && <div className="template-legacy-notice"><strong>旧版控件 {item.legacyUiCount} 个</strong><span>{item.customized ? '这是以前保存的本机副本，不会随编辑器自动替换。' : '此模板仍使用旧界面结构，打开并保存后可升级。'}</span>
        {item.customized && bridge.previewTemplateUpgrade && bridge.upgradeTemplate && <button type="button" className="small-button" disabled={!!busy} onClick={() => void run('检查模板升级', async () => setUpgrade(await bridge.previewTemplateUpgrade!(item.id)))}><ArrowUpCircle size={15} />升级界面结构…</button>}
      </div>}
      <div className="template-library-actions"><button className="small-button" disabled={!!busy} onClick={() => void run('打开模板', async () => onOpen(await bridge.editTemplate!(item.id)))}><Pencil size={15} />打开编辑</button><button className="small-button" disabled={!!busy || !item.available} onClick={() => setCreating({ source: item.id, name: `${item.name} 副本`.slice(0, 200) })}><Copy size={15} />复制模板</button></div>
    </article>)}</div>
    <p>在编辑器的“作品设置”中可以修改模板名称。每次新建项目都会复制模板内容与素材，已有项目保持独立。</p>
    {creating && <TemplateNameDialog initial={creating.name} copying={creating.source !== 'blank'} busy={!!busy} error={error} close={() => setCreating(undefined)} submit={name => void run('保存新模板', async () => { const session = await bridge.createTemplate!(name, creating.source); setCreating(undefined); onOpen(session); })} />}
    {upgrade && <WorkbenchDialog label="升级模板界面" busy={!!busy} onCancel={() => setUpgrade(undefined)}><section className="dialog template-upgrade-dialog">
      <div className="dialog-header"><h2>升级模板界面</h2><button type="button" className="icon-button" aria-label="关闭模板升级" disabled={!!busy} onClick={() => setUpgrade(undefined)}><X size={18} /></button></div>
      <p><strong>{upgrade.project.name}</strong></p><p>将旧版控件拆成对象＋组件，保留这份模板的剧情、素材和本机修改。升级后，新建项目会使用新的界面结构。</p>
      <p role="status">旧版控件 {upgrade.summary.legacyCount} 个，涉及 {upgrade.summary.pages.length} 个页面；拆分图文按钮 {upgrade.summary.buttonSplitCount} 个，转换其他控件 {upgrade.summary.controlCount} 个。</p>
      {!!upgrade.summary.legacyMediaItems.length && <p>同时整理：{upgrade.summary.legacyMediaItems.map(item => item.label).join('、')}。</p>}
      {!!upgrade.summary.skipped.length && <div role="alert"><p>以下内容需要在界面编辑器中处理，本次不会写入升级：</p><ul>{upgrade.summary.skipped.map(item => <li key={item.pageId + ':' + item.componentId}>{item.name}：{item.reason}</li>)}</ul></div>}
      <p>先在模板文件旁保留完整的原始备份，再保存升级。已有作品不跟随模板变化。</p>
      {error && <p role="alert" className="project-browser-error">{error}</p>}
      <div className="dialog-actions"><button type="button" className="small-button" data-dialog-initial disabled={!!busy} onClick={() => setUpgrade(undefined)}>取消</button><button type="button" className="primary" disabled={!!busy || !upgrade.summary.canApply || !!upgrade.summary.skipped.length} onClick={() => void run('升级模板', async () => {
        const session = await bridge.upgradeTemplate!(upgrade.id, upgrade.revision); setUpgrade(undefined); onOpen(session);
      })}>{busy ? '正在升级…' : '备份并升级'}</button></div>
    </section></WorkbenchDialog>}
  </div>;
}

function TemplateNameDialog({ initial, copying, busy, error, close, submit }: { initial: string; copying: boolean; busy: boolean; error: string; close: () => void; submit: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="dialog template-name-dialog" aria-label={copying ? '复制模板' : '新建模板'} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); if (name.trim() && !busy) submit(name.trim()); }}>
      <div className="dialog-header"><h2>{copying ? '复制模板' : '新建模板'}</h2><button type="button" className="icon-button" aria-label="关闭模板命名" disabled={busy} onClick={close}><X size={18} /></button></div>
      <label>模板名称<input autoFocus aria-label="模板名称" value={name} maxLength={200} onChange={event => setName(event.target.value)} /></label>
      <p>{copying ? '复制已保存的内容和素材，原模板保持独立。' : '从空白内容开始，在编辑器中制作自己的模板。'}</p>
      {error && <p role="alert" className="project-browser-error">{error}</p>}<div className="dialog-actions"><button type="button" className="small-button" disabled={busy} onClick={close}>取消</button><button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? '正在创建…' : '创建并编辑模板'}</button></div>
    </form>
  </dialog>;
}
