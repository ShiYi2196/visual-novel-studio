// Builds the packages that ship with the editor. Each starts as a small project
// and goes through the same steps as a package an author makes from their work,
// so the bundled ones are also a check that those steps hold.
//
//   corepack pnpm exec tsx scripts/create-bundled-extensions.ts
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extensionCoverPath } from '../src/core/extension-cover';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionManifestSchema } from '../src/core/extension-state';
import type { Project } from '../src/core/model';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { atomicWrite, PROJECT_FILENAME } from '../src/desktop/project-store';
import { investigationSceneAuthor, sceneInvestigationAssets, sceneInvestigationPackage, sceneInvestigationPresetIds } from './lib/investigation-scene-sample';
import { investigationEditorAuthor, investigationEditorPackage, investigationEditorPageId } from './lib/extension-editor-page-sample';
import { catalogAuthor, catalogPackage, catalogSelection } from './lib/card-catalog';
import { catalogArt, catalogCover } from './lib/card-catalog-art';
import { growthArt, growthAuthor, growthCover, growthPackage, growthSelection } from './lib/growth';
import { inventoryArt, inventoryAuthor, inventoryCover, inventoryPackage, inventorySelection } from './lib/inventory';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'extensions');

interface Bundled {
  folder: string; source: () => Project; selection: ExtensionSelection; metadata: ExtensionMetadata;
  cover?: true | string | (() => Buffer);
  assets?: Record<string, () => Buffer>;
}
const bundled: Bundled[] = [
  { folder: catalogPackage.id + '-' + catalogPackage.version, source: catalogAuthor, selection: catalogSelection, metadata: catalogPackage, cover: catalogCover, assets: catalogArt },
  { folder: growthPackage.id + '-' + growthPackage.version, source: growthAuthor, selection: growthSelection, metadata: growthPackage, cover: growthCover, assets: growthArt },
  { folder: inventoryPackage.id + '-' + inventoryPackage.version, source: inventoryAuthor, selection: inventorySelection, metadata: inventoryPackage, cover: inventoryCover, assets: inventoryArt },
  { folder: `${investigationEditorPackage.id}-${investigationEditorPackage.version}`, source: investigationEditorAuthor, selection: { pages: [], blueprints: [], editorPages: [investigationEditorPageId], gamePresets: sceneInvestigationPresetIds }, metadata: investigationEditorPackage, cover: sceneInvestigationAssets['assets/investigation-room.png'], assets: sceneInvestigationAssets },
  { folder: `${sceneInvestigationPackage.id}-${sceneInvestigationPackage.version}`, source: investigationSceneAuthor, selection: { pages: [], blueprints: [], gamePresets: sceneInvestigationPresetIds }, metadata: sceneInvestigationPackage, cover: sceneInvestigationAssets['assets/investigation-room.png'], assets: sceneInvestigationAssets },
];

const argumentsList = process.argv.slice(2);
const only = argumentsList.length === 2 && argumentsList[0] === '--only' ? argumentsList[1]
  : argumentsList.length === 1 && argumentsList[0].startsWith('--only=') ? argumentsList[0].slice('--only='.length) : undefined;
if (only === 'studio.neutral') throw new Error('中性界面扩展和中性入门模板已撤下，不再生成。新建作品请选择空白项目或玩法模板。');
if (argumentsList.length && (!only || !bundled.some(item => item.folder === only))) {
  throw new Error(`请使用 --only <内容编号>，可选：${bundled.map(item => item.folder).join('、')}。`);
}

for (const item of bundled.filter(item => !only || item.folder === only)) {
  const assets = new Map(Object.entries(item.assets ?? {}).map(([source, create]) => [source, create()]));
  const hashes = Object.fromEntries([...assets].map(([source, bytes]) => [source, createHash('sha256').update(bytes).digest('hex')]));
  const built = buildExtension(item.source(), item.selection, item.metadata, hashes, { assetPath: (_asset, source) => source });
  if (!built.manifest || !built.project) throw new Error(`${item.folder}：${built.problems.join('；')}`);
  const projectText = JSON.stringify(built.project, null, 2) + '\n';
  const directory = path.join(root, item.folder);
  for (const file of built.files ?? []) {
    const bytes = assets.get(file.source);
    if (!bytes) throw new Error(`${item.folder}：没有声明素材来源 ${file.source}。`);
    await mkdir(path.dirname(path.join(directory, file.path)), { recursive: true });
    await writeFile(path.join(directory, file.path), bytes);
  }
  if (typeof item.cover === 'string') {
    await mkdir(path.dirname(path.join(directory, extensionCoverPath)), { recursive: true });
    await copyFile(path.join(root, item.cover, extensionCoverPath), path.join(directory, extensionCoverPath));
  } else if (typeof item.cover === 'function') {
    await mkdir(path.dirname(path.join(directory, extensionCoverPath)), { recursive: true });
    await writeFile(path.join(directory, extensionCoverPath), item.cover());
  }
  const files = item.cover ? [...built.manifest.files, { path: extensionCoverPath, sha256: createHash('sha256').update(await readFile(path.join(directory, extensionCoverPath))).digest('hex') }] : built.manifest.files;
  const manifest = extensionManifestSchema.parse({ ...built.manifest, files, project: createHash('sha256').update(projectText).digest('hex') });
  await atomicWrite(path.join(directory, PROJECT_FILENAME), projectText);
  await atomicWrite(path.join(directory, extensionManifestFile), JSON.stringify(manifest, null, 2) + '\n');
  // Read it back the way the editor will.
  const problems = packageContents(await readExtensionFolder(directory)).problems;
  if (problems.length) throw new Error(`${item.folder}：${problems.join('；')}`);
  console.log(`${item.folder}  v${manifest.version}  ${manifest.provides.map(offered => offered.name).join('、')}`);
}
