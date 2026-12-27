import type { ExportCheck } from '../core/bridge';
import { isExtensionMediaPath } from '../core/extension-package';
import { assetFiles, type Asset, type Diagnostic, type Project } from '../core/model';
import type { compileGodotStory } from '../runtime/godot-story';
import { assetResponse } from './asset-response';
import { checkMediaHeader, mediaFailure } from './godot-media';
import { maxWebPackBytes, webPackTooLarge } from './godot-release-pack';
import { maxTitleSpineBytes } from './godot-title-spine';
import { externalAssetFile, networkShare } from './network-asset-access';
import { localProjectAssetBatch, serveProjectAsset } from './project-asset-response';

type Story = ReturnType<typeof compileGodotStory>;
type Source = Pick<Diagnostic, 'nodeId' | 'lineId' | 'gameFlow'>;
type Candidate = { asset: Asset; location: Source; galleryOnly?: boolean };

function releaseAssets(project: Project, story: Story) {
  const candidates: Candidate[] = Array.from(story.media.values());
  const animations = new Set(story.book.title?.items.filter(item => item.kind === 'spine').map(item => item.assetId));
  for (const source of story.book.pageSpines ?? []) animations.add(source.assetId);
  if (animations.size) for (const asset of project.assets) {
    if (asset.kind === 'spine' && animations.has(asset.id)) candidates.push({ asset, location: {} });
  }
  return candidates;
}

function failure(candidate: Candidate, error: unknown): Diagnostic {
  const { asset, location, galleryOnly } = candidate;
  const reason = mediaFailure(error);
  if (galleryOnly) return { assetId: asset.id, severity: 'warning', code: 'release.godot.gallery',
    message: '收藏图片「' + asset.name + '」无法读取，导出时将跳过该图片。' + reason };
  if (asset.kind === 'spine') return { assetId: asset.id, severity: 'warning', code: 'release.godot.title.spine',
    message: '界面骨骼「' + asset.name + '」的素材不可用，动画可能无法播放。' + reason };
  return { ...location, assetId: asset.id, severity: 'error', code: 'release.godot.media',
    message: '无法读取「' + asset.name + '」。' + reason };
}

export async function checkReleaseMedia(project: Project, directory: string, story: Story) {
  const candidates = releaseAssets(project, story);
  if (!candidates.length) return;
  const local = localProjectAssetBatch(directory);
  let requiredBytes = 0;
  const request = new Request('studio-asset://godot/release', { method: 'HEAD' });
  async function inspect({ asset, galleryOnly }: Candidate) {
    let deferred = false;
    for (const relative of asset.kind === 'spine' ? assetFiles(asset) : [asset.path]) {
      const external = externalAssetFile(asset, relative);
      if (external && networkShare(external)) { deferred = true; continue; }
      const response = external || asset.kind === 'spine' || isExtensionMediaPath(relative)
        ? await serveProjectAsset(project, directory, asset, relative, request)
        : await assetResponse(await local(asset, request.signal), request);
      if (!response.ok) throw new Error('文件不可用，请重新关联或替换素材。');
      const size = Number(response.headers.get('content-length'));
      if (asset.kind === 'spine') {
        if (!size || size > maxTitleSpineBytes) throw new Error('骨骼文件为空或超过 64 MB。');
        if (!asset.spine?.pages.some(page => page.path === relative)) continue;
      }
      checkMediaHeader(relative, asset.kind === 'spine' ? 'image' : asset.kind, response.headers.get('content-type'), size);
      if (!galleryOnly && asset.kind !== 'video' && asset.kind !== 'spine') requiredBytes += size;
    }
    return deferred;
  }
  const failures: Diagnostic[] = [];
  let deferred = 0;
  for (let start = 0; start < candidates.length; start += 4) {
    const batch = candidates.slice(start, start + 4);
    const completed = await Promise.allSettled(batch.map(inspect));
    for (const [index, outcome] of completed.entries()) {
      if (outcome.status === 'rejected') failures.push(failure(batch[index], outcome.reason));
      else if (outcome.value) deferred++;
    }
  }
  if (project.exportSettings?.platform === 'web' && requiredBytes > maxWebPackBytes) {
    failures.push({ severity: 'error', code: 'release.godot.web.size', message: webPackTooLarge });
    return { check: { id: 'godotMedia', label: '素材文件', status: 'missing' as const, detail: webPackTooLarge }, diagnostics: failures };
  }
  const errors = failures.filter(issue => issue.severity === 'error');
  const warnings = failures.filter(issue => issue.severity === 'warning');
  const passed = candidates.length - failures.length - deferred;
  const detail = [passed && '已检查 ' + passed + ' 个本地素材', errors.length && errors.length + ' 个必需素材不可用',
    warnings.length && warnings.length + ' 个可选素材需检查', deferred && deferred + ' 个网络素材将在导出时确认并读取'];
  const check: ExportCheck['checks'][number] = { id: 'godotMedia', label: '素材文件',
    status: errors.length ? 'missing' : warnings.length || deferred ? 'info' : 'ready', detail: detail.filter(Boolean).join('，') };
  return { check, diagnostics: [...errors, ...warnings] };
}
