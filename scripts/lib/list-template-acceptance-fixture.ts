import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createExtensionDevelopmentProject } from '../../src/core/extension-development';
import { assetFiles, makeId, projectSchema } from '../../src/core/model';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { containedPath } from '../../src/desktop/project-store';
import { plainDirectory, readPlain, sha256 } from './game-template-files';

export type TemplateAcceptanceKind = 'aihong' | 'hungry';
export const listTemplateEvidence = 'artifacts/list-components-and-templates-2026-12-02';
export const listTemplateDirectories = { aihong: 'aihong-cleanup-final', hungry: 'hungry-lamb-reviewed' };
export const listTemplateControls = {
  aihong: { titleSettings: 'ai_title_settings', fullscreen: 'ai_settings_isnotfullscreen_fullscreen', window: 'ai_settings_isnotfullscreen_window', resolution: 'ai_settings_resolution', voice: 'ai_settings_characters_button', close: 'ai_voice_close_button', titleGallery: 'ai_title_gallery', gallery: 'ai_gallery_items', galleryMusic: 'ai_gallery_soundroom', music: 'ai_musicroom_items' },
  hungry: { titleSettings: 'hl_title_preferences', fullscreen: 'hl_settings_fullscreen', window: 'hl_settings_window', resolution: 'hl_settings_resolution', voice: 'hl_settings_characters', close: 'hl_voice_close_button', titleGallery: 'hl_title_gallery', gallery: 'hl_gallery_items', galleryMusic: 'hl_gallery_music', music: 'hl_music_items' },
};

export async function listTemplateFixture(root: string, dest: string, kind: TemplateAcceptanceKind, name: string, appdata: string) {
  const candidateDir = path.join(root, listTemplateEvidence, listTemplateDirectories[kind]);
  await plainDirectory(candidateDir);
  const report = JSON.parse((await readPlain(candidateDir, 'changes.json')).toString('utf8'));
  await fs.mkdir(dest, { recursive: true });
  await plainDirectory(dest);
  const write = async (relative: string, bytes: Buffer) => {
    const file = containedPath(dest, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes, { flag: 'wx' });
  };
  if (kind === 'hungry') {
    const packageDir = path.join(candidateDir, 'local.hungry-lamb-interface-1.1.3');
    await plainDirectory(packageDir);
    const archive = await readExtensionFolder(packageDir);
    assert.equal(archive.manifest.project, report.candidateProjectSha256);
    const { project, files } = createExtensionDevelopmentProject(archive, makeId('project'));
    const referenced = new Set(project.assets.flatMap(asset => assetFiles(asset)));
    for (const file of archive.manifest.files) {
      const relative = files.get(file.path);
      if (!relative || !referenced.delete(relative)) continue;
      const bytes = await readPlain(packageDir, file.path);
      assert.equal(sha256(bytes), file.sha256);
      await write(relative, bytes);
    }
    assert.deepEqual([...referenced], [], '测试副本必须包含工程实际引用的所有素材。');
    return { ...project, name };
  }
  const sourceDir = path.join(appdata, 'visual-novel-studio', 'templates', 'aihong');
  assert.equal(sha256(await readPlain(sourceDir, 'project.vns.json')), report.sourceSha256);
  const bytes = await readPlain(candidateDir, 'candidate.vns.json');
  assert.equal(sha256(bytes), report.candidateSha256);
  const project = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
  for (const relative of new Set(project.assets.flatMap(asset => {
    assert.ok(!asset.externalPath && !asset.externalFiles && asset.kind !== 'script');
    return assetFiles(asset);
  }))) await write(relative.replaceAll('\\', '/'), await readPlain(sourceDir, relative));
  return { ...project, name, id: makeId('project') };
}
