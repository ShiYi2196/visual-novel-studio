import { readProjectFileBytes } from './project-disk-revision';
import { isPageAssetIndex, readPageAssetProject } from './ui-page-asset-store';

async function boundedRoot(file: string) {
  const source = await readProjectFileBytes(file);
  if (!source) throw Object.assign(new Error('工程文件不存在，请重新选择已保存的工程。'), { code: 'ENOENT' });
  return source.bytes;
}

export async function readPublishedProjectSource(file: string, readBytes: (file: string) => Promise<Buffer> = boundedRoot) {
  const bytes = await readBytes(file);
  const root: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const value = await readPageAssetProject(file, root, bytes.length);
  const externalPages = isPageAssetIndex(root);
  const sameRoot = async () => (await readBytes(file)).equals(bytes);
  if (externalPages && !await sameRoot()) throw new Error('读取页面期间工程文件发生变化，请重新核对。');
  return { bytes, value, externalPages, unchanged: async () => {
    if (externalPages) await readPageAssetProject(file, root, bytes.length);
    return sameRoot();
  } };
}
