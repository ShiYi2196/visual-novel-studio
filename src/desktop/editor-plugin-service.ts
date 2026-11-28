import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Project } from '../core/model';
import type { ExtensionWindowContext } from '../core/extension-window';
import { sameProjectValue } from '../core/project-history';
import { editorPluginProjectSnapshot, planEditorPluginEdits } from '../core/editor-plugin-edits';
import { editorPluginCommandValues, editorPluginManifestSchema, editorPluginResultSchema, type EditorPluginManifest, type EditorPluginPreview, type EditorPluginValues } from '../core/editor-plugin-schema';

export const editorPluginContextIdentitySchema = z.object({ sessionKey: z.string().min(1), revision: z.number().int().nonnegative() }).strict();
type ContextIdentity = z.infer<typeof editorPluginContextIdentitySchema>;
type PluginRun = { cancelled: boolean; context: ExtensionWindowContext };
type PendingPreview = { preview: EditorPluginPreview; context: ExtensionWindowContext; manifest: EditorPluginManifest; project: Project; expires: number };

export class EditorPluginService<Verified> {
  private active?: PluginRun;
  private pending?: PendingPreview;

  constructor(private options: {
    context: () => ExtensionWindowContext | undefined;
    load: (manifest: EditorPluginManifest, fingerprint: string) => Promise<Verified>;
    execute: (source: Verified, input: { commandId: string; values: EditorPluginValues; project: Project }) => Promise<unknown>;
    cancel: () => Promise<void>;
    now?: () => number;
  }) {}

  private current(identity: ContextIdentity) {
    const context = this.options.context();
    if (!context || context.sessionKey !== identity.sessionKey || context.revision !== identity.revision) throw new Error('作品已变化，请重新运行编辑器工具。');
    if (context.blockedReason) throw new Error(context.blockedReason);
    if (context.canSave) throw new Error('请先保存作品与界面草稿，再运行编辑器工具。');
    return context;
  }

  contextChanged(context?: ExtensionWindowContext) {
    const previous = this.active?.context ?? this.pending?.context;
    if (previous && (!context || context.sessionKey !== previous.sessionKey || context.revision !== previous.revision)) void this.cancel();
  }

  async cancel() {
    this.pending = undefined;
    if (this.active) this.active.cancelled = true;
    await this.options.cancel();
  }

  async run(rawManifest: unknown, fingerprint: string, commandId: string, rawValues: unknown, rawIdentity: unknown): Promise<EditorPluginPreview> {
    if (this.active) throw new Error('另一个编辑器工具仍在运行，请先完成或取消。');
    const manifest = editorPluginManifestSchema.parse(rawManifest);
    const values = editorPluginCommandValues(manifest, commandId, rawValues);
    const context = this.current(editorPluginContextIdentitySchema.parse(rawIdentity));
    const operation: PluginRun = { cancelled: false, context };
    this.active = operation;
    this.pending = undefined;
    const assertCurrent = () => {
      if (operation.cancelled) throw new Error('工具运行已取消，未应用本次修改提案。');
      const current = this.current(context);
      if (!sameProjectValue(current.project, context.project)) throw new Error('作品内容已变化，请重新运行编辑器工具。');
    };
    try {
      const source = await this.options.load(manifest, fingerprint);
      assertCurrent();
      const project = editorPluginProjectSnapshot(context.project);
      const result = editorPluginResultSchema.parse(await this.options.execute(source, { commandId, values, project }));
      assertCurrent();
      if (result.changes.length && !manifest.permissions.includes('project.propose')) throw new Error('此工具未声明提出作品修改的权限，结果未应用。');
      await this.options.load(manifest, fingerprint);
      assertCurrent();
      const plan = planEditorPluginEdits(context.project, result);
      const preview: EditorPluginPreview = { token: randomUUID(), pluginId: manifest.id, pluginName: manifest.name, commandId, fingerprint, result, impacts: plan.impacts, changed: plan.changed };
      if (plan.changed) this.pending = { preview, context, manifest, project: plan.project, expires: (this.options.now?.() ?? Date.now()) + 10 * 60_000 };
      return preview;
    } finally {
      if (this.active === operation) this.active = undefined;
    }
  }

  async take(token: string, rawIdentity: unknown) {
    const context = this.current(editorPluginContextIdentitySchema.parse(rawIdentity));
    const pending = this.pending;
    if (!pending || pending.preview.token !== token || pending.expires <= (this.options.now?.() ?? Date.now())) throw new Error('修改预览已过期，请重新运行工具。');
    if (pending.context.sessionKey !== context.sessionKey || pending.context.revision !== context.revision || !sameProjectValue(pending.context.project, context.project)) throw new Error('作品已变化，请重新运行工具并核对修改。');
    await this.options.load(pending.manifest, pending.preview.fingerprint);
    const current = this.current(context);
    if (pending.expires <= (this.options.now?.() ?? Date.now())) throw new Error('修改预览已过期，请重新运行工具。');
    if (this.pending !== pending || !sameProjectValue(current.project, pending.context.project)) throw new Error('修改预览已失效，请重新运行工具。');
    this.pending = undefined;
    return { project: pending.project, message: `${pending.manifest.name}的修改已应用，可在主编辑器撤销。保存作品后继续。` };
  }
}
