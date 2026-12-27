import path from 'node:path';
import type { Asset } from '../core/model';

export function checkMediaHeader(file: string, kind: Asset['kind'], type: string | null, size: number) {
  if (!size) throw new Error('文件为空，请替换素材。');
  const extension = path.extname(file).slice(1).toLowerCase();
  const subtype = { jpg: 'jpeg', mp3: 'mpeg', ogv: 'ogg' }[extension] ?? extension;
  if (type !== kind + '/' + subtype) throw new Error(`文件内容与 .${extension} 格式不符，请检查原文件或替换素材。`);
}

export function mediaFailure(error: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'ENOENT': case 'ENOTDIR': return '找不到素材文件，请按资源库中的路径恢复文件，或换用其他素材。';
    case 'EPERM': case 'EACCES': case 'EBUSY': return '无法访问文件，请检查文件权限或关闭占用它的程序。';
    case 'ENOSPC': return '临时目录所在磁盘空间不足，请清理后重试。';
    case 'EISDIR': return '素材路径指向文件夹，请重新选择文件。';
    default: return error instanceof Error ? error.message : String(error);
  }
}
