import { cloneData } from "../core/project-mutation";
import type { ProjectSession, StudioBridge } from "../core/bridge";
import { version as studioVersion } from "../../package.json";
import { exportSettings } from '../core/export-settings';
import { exportText } from '../core/text-exchange';
import { parseRecoveryProjectData, projectRecoveryOptionsSchema } from '../core/project-draft-schema';
import { sameProjectValue } from '../core/project-history';
import { checkProjectFormatError, UnsupportedProjectFormatError } from '../core/project-format';
import {
  createAuthoringProject as createProject,
  makeId,
  projectSchema,
  type Project,
} from "../core/model";

const key = "visual-novel-studio-browser-project";
const recoveryKey = `${key}:recovery`;
let recoveryLease: { raw: string | null; projectId: string; protected: boolean } | undefined;
let primaryLease: string | null | undefined;
const assetDataKey = "visual-novel-studio-browser-assets";
let assetData: Record<string, string> = {};
try { assetData = JSON.parse(localStorage.getItem(assetDataKey) ?? "{}"); } catch { /* Unreadable browser media can be imported again. */ }
async function chooseFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
function session(input: unknown, recovery = false): ProjectSession {
  const parsed = recovery ? parseRecoveryProjectData(input) : projectSchema.safeParse(input);
  if (!parsed.success) { checkProjectFormatError(parsed.error); throw parsed.error; }
  const project = parsed.data;
  return { project, path: null, recovered: false };
}

function browserRecovery(raw: string): ProjectSession {
  const saved = JSON.parse(raw);
  if (!saved?.project) return session(saved);
  if ('uiDraft' in saved) throw new UnsupportedProjectFormatError('独立界面草稿格式已停用，请手动处理原恢复数据。');
  return { ...session(saved.project, true), recovered: true, recoveredProjectDirty: saved.projectDirty !== false };
}

function browserRecoveryOwner(projectId: string) {
  const raw = localStorage.getItem(recoveryKey);
  if (raw !== null && (!recoveryLease || recoveryLease.raw !== raw || recoveryLease.projectId !== projectId || recoveryLease.protected))
    throw new Error('浏览器恢复副本已变化或未核对，原副本保持不变。');
  return raw;
}

export const browserBridge: StudioBridge = {
  async create(name, template = 'blank') {
    if (template !== 'blank') throw new Error('此模板需在桌面版中创建。');
    const project = createProject(name);
    const existing = localStorage.getItem(key);
    if (existing && (existing !== primaryLease || browserRecovery(existing).compatibilityNotice)) throw new Error('旧浏览器工程尚待核对，请先导出并备份原数据。');
    if (localStorage.getItem(recoveryKey)) throw new Error('浏览器仍有未处理的恢复副本，请先恢复并保存。');
    const raw = JSON.stringify(project);
    localStorage.setItem(key, raw); primaryLease = raw;
    recoveryLease = { raw: null, projectId: project.id, protected: false };
    assetData = {};
    localStorage.removeItem(assetDataKey);
    return session(project);
  },
  async getInitial() {
    const primary = localStorage.getItem(key), raw = localStorage.getItem(recoveryKey);
    primaryLease = primary;
    let base: ProjectSession | undefined, notice: string | undefined;
    if (primary) try { base = browserRecovery(primary); } catch (error) { checkProjectFormatError(error); notice = '浏览器原工程无法读取，原数据保持不变。'; }
    if (raw) try {
      const recovered = browserRecovery(raw);
      if (base && base.project.id !== recovered.project.id) throw new Error('恢复内容属于另一部作品。');
      recoveryLease = { raw, projectId: recovered.project.id, protected: !!recovered.compatibilityNotice };
      if (base && !recovered.recoveryUndo && !sameProjectValue(base.project, recovered.project)) recovered.recoveryUndo = { project: base.project, dirty: !!base.recoveredProjectDirty };
      const detail = [notice, base?.compatibilityNotice, recovered.compatibilityNotice].filter(Boolean).join('\n');
      return { ...recovered, ...(detail ? { compatibilityNotice: detail } : {}) };
    } catch (error) { checkProjectFormatError(error); notice = '浏览器恢复副本无法安全接续，原数据保持不变。'; }
    const opened = base ?? session(createProject());
    recoveryLease = { raw, projectId: opened.project.id, protected: !!raw };
    return notice ? { ...opened, compatibilityNotice: [opened.compatibilityNotice, notice].filter(Boolean).join('\n') } : opened;
  },
  async open() {
    const [file] = await chooseFiles(".json,.vns");
    return file
      ? session(JSON.parse(await file.text()))
      : null;
  },
  async save(project) {
    const saved = session(project);
    project = saved.project;
    const primary = localStorage.getItem(key);
    let retainPrimary = !!primary && primary !== primaryLease;
    if (!retainPrimary && primary) try { retainPrimary = !!browserRecovery(primary).compatibilityNotice; } catch { retainPrimary = true; }
    if (!retainPrimary) { primaryLease = JSON.stringify(project); localStorage.setItem(key, primaryLease); }
    if (recoveryLease?.projectId === project.id && !recoveryLease.protected && localStorage.getItem(recoveryKey) === recoveryLease.raw) {
      if (retainPrimary) {
        const raw = JSON.stringify({ project, projectDirty: false });
        localStorage.setItem(recoveryKey, raw); recoveryLease.raw = raw;
      } else { localStorage.removeItem(recoveryKey); recoveryLease.raw = null; }
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(project, null, 2)], {
        type: "application/json",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${project.name}.vns.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return retainPrimary ? { ...saved, compatibilityNotice: '已导出工程；原浏览器副本含未能合入的数据，已保留。' } : saved;
  },
  async autosave(project, options = {}) {
    const base = session(project, true).project, recovery = projectRecoveryOptionsSchema.parse(options);
    if (recovery.clear && recovery.projectDirty === true) throw new Error('恢复内容仍有未保存的修改，不能同时清除。');
    const working = base;
    browserRecoveryOwner(working.id);
    const primary = localStorage.getItem(key);
    if (recovery.clear && primary && primary === primaryLease) {
      const disk = JSON.parse(primary);
      if (!disk.project && sameProjectValue(working, disk)) {
        localStorage.removeItem(recoveryKey);
        recoveryLease = { raw: null, projectId: working.id, protected: false };
        return { savedAt: 0 };
      }
    }
    const savedAt = recovery.clear ? 0 : Date.now();
    const raw = JSON.stringify({ savedAt, project: working, projectDirty: !recovery.clear && (recovery.projectDirty ?? true) });
    localStorage.setItem(recoveryKey, raw);
    recoveryLease = { raw, projectId: working.id, protected: false };
    return { savedAt };
  },
  async importAssets(project, options) {
    const retired = 'Ren’Py 的 .rpy 脚本导入已停用，请使用蓝图或受限脚本。';
    const extensions = options?.extensions?.filter(extension => !/^\.?rpy$/i.test(extension));
    if (options?.category === 'script' || extensions?.length === 0) throw new Error(retired);
    const files = await chooseFiles(
      extensions?.map(extension => '.' + extension).join(',') ?? ".png,.jpg,.jpeg,.webp,.avif,.ogg,.opus,.wav,.mp3,.flac,.webm,.mp4,.ogv,.ttf,.otf",
      !options?.single,
    );
    if (!files.length) return null;
    if (files.some(file => /\.rpy$/i.test(file.name))) throw new Error(retired);
    const next = cloneData(project);
    for (const file of files) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const kind = /\.(ttf|otf)$/i.test(file.name) ? "font" : /\.(webm|mp4|ogv)$/i.test(file.name) ? "video" : /\.(png|jpe?g|webp|avif)$/i.test(file.name) ? "image" : "audio";
      const id = makeId("asset");
      const extension = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "bin";
      const path = `browser-assets/${id}.${extension}`;
      const asset = {
        id,
        name: file.name.replace(/\.[^.]+$/, ""),
        kind,
        path,
      } as Project["assets"][number];
      if (kind === "image") {
        const img = new window.Image();
        img.src = dataUrl;
        await img.decode();
        asset.width = img.naturalWidth;
        asset.height = img.naturalHeight;
      }
      assetData[path] = dataUrl;
      next.assets.push(asset);
    }
    localStorage.setItem(assetDataKey, JSON.stringify(assetData));
    return session(next);
  },
  async importText() {
    const [file] = await chooseFiles('.docx,.txt,.md');
    if (!file) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Browser editing accepts plain text/Markdown; DOCX is parsed by the native app.
    if (/\.docx$/i.test(file.name)) throw new Error('浏览器编辑模式暂不解析 DOCX，请使用 Windows 桌面版导入。');
    return { name: file.name, text: new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '') };
  },
  async preview() {
    return {
      ok: false,
      diagnostics: [],
      log: "当前是浏览器编辑模式。请在桌面版中使用 Godot 试玩。",
    };
  },
  async exportText(project, mode) {
    const result = exportText(project, mode), name = `${project.name}-${mode}.txt`;
    for (const file of [{ name, content: result.text }, ...(result.mapping ? [{ name: name + '.vns-lines.json', content: JSON.stringify(result.mapping, null, 2) }] : [])]) {
      const url = URL.createObjectURL(new Blob([file.content], { type: 'text/plain;charset=utf-8' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.name; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return name;
  },
  async exportGame() {
    return {
      ok: false,
      diagnostics: [],
      log: "当前是浏览器编辑模式。请在桌面版中使用 Godot 发布 Windows 游戏。",
    };
  },
  async checkExport(project) {
    const message = '游戏导出需要桌面编辑器的运行环境；当前可以编辑和保存导出设置。';
    return { platform: exportSettings(project).platform, ready: false, checks: [{ id: 'desktop', label: '桌面导出环境', status: 'missing', detail: message }], diagnostics: [{ severity: 'error', message }] };
  },
  assetUrl(path) {
    return assetData[path] ?? path;
  },
  async environment() {
    return { appVersion: `${studioVersion}-web` };
  },
  onRuntimeEvent() {
    return () => {};
  },
};
