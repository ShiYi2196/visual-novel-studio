import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { AndroidSigningGrant, AndroidToolDirectories } from '../core/bridge';
import { exportSettings } from '../core/export-settings';
import type { Project } from '../core/model';
import { androidPasswordProblem, prepareAndroidSigning, type AndroidSigningKey } from './android-signing';
import type { GameExportHost } from './game-export-service';
import { androidApplication } from './godot-release-android-project';
import { resolveAndroidTools } from './godot-release-android-tools';
import { parseProject } from './project-store';

const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('release'), id: z.string().uuid() }),
  z.strictObject({ action: z.enum(['open', 'create']), passphrase: z.string().max(256) }),
]);
const lifetime = 10 * 60 * 1000;

type Authorization = { grant: AndroidSigningGrant; key: AndroidSigningKey; projectId: string; directory: string };

export function createSigningGrants() {
  let current: Authorization | undefined;
  let timer: NodeJS.Timeout | undefined;

  function release(id?: string) {
    if (id !== undefined && current?.grant.id !== id) return;
    clearTimeout(timer);
    current = undefined;
  }

  function issue(project: Project, directory: string, file: string, key: AndroidSigningKey): AndroidSigningGrant {
    const grant = { id: randomUUID(), fileName: path.basename(file), fingerprint: key.fingerprint,
      packageName: androidApplication(project).packageName, expiresAt: Date.now() + lifetime };
    release();
    current = { grant, key, projectId: project.id, directory };
    timer = setTimeout(release, lifetime).unref();
    return grant;
  }

  function resolve(id: unknown, project: Project, directory?: string) {
    if (!current || id !== current.grant.id || current.grant.expiresAt <= Date.now()
      || current.projectId !== project.id || current.directory !== directory) return;
    const { platform, android } = exportSettings(project);
    if (platform === 'android' && android.signing === 'fixed' && android.certificateSha256 === current.grant.fingerprint
      && androidApplication(project).packageName === current.grant.packageName) return current.key;
  }

  return {
    issue, release,
    certificate: (id: unknown, project: Project, directory?: string) => resolve(id, project, directory)?.fingerprint,
    take(id: unknown, project: Project, directory: string) {
      const key = resolve(id, project, directory);
      if (key) release();
      return key;
    },
  };
}

export function createAndroidSigningSession(host: GameExportHost, readTools: () => Promise<AndroidToolDirectories>,
  choose: (action: 'open' | 'create', packageName: string) => Promise<string | null>) {
  const grants = createSigningGrants();
  let busy = false;
  async function request(raw: unknown, input: unknown) {
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) throw new Error('无效的签名请求，请重新选择文件。');
    const data = parsed.data;
    if (data.action === 'release') return grants.release(data.id);
    if (busy) throw new Error('已有签名操作正在进行。');
    busy = true;
    try {
      const problem = androidPasswordProblem(data);
      if (problem) throw new Error(problem);
      const project = parseProject(input).project;
      const settings = exportSettings(project);
      if (settings.platform !== 'android' || settings.android.signing !== 'fixed') throw new Error('请先选择固定签名 APK。');
      const workspace = host.captureWorkingProject(project);
      await workspace.assertAvailable(false);
      const app = androidApplication(project);
      const tools = await resolveAndroidTools(host.resources, await readTools());
      const file = await choose(data.action, app.packageName);
      if (!file) return null;
      await workspace.assertAvailable(false);
      const key = await prepareAndroidSigning({ ...data, file, tools, projectDir: workspace.directory,
        expectedFingerprint: settings.android.certificateSha256 });
      await workspace.assertAvailable(false);
      return grants.issue(project, workspace.directory, file, key);
    } finally {
      busy = false;
    }
  }
  return { request, grants };
}
