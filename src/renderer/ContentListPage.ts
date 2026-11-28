export const contentPageSize = 96;

export function contentListPage(requested: number, packages: number, folders: number, resources: number) {
  const total = packages + folders + resources;
  const pages = Math.max(1, Math.ceil(total / contentPageSize));
  const index = Math.max(0, Math.min(requested, pages - 1));
  const start = index * contentPageSize, end = Math.min(total, start + contentPageSize);
  const segment = (offset: number, length: number): [number, number] => [Math.min(length, Math.max(0, start - offset)), Math.min(length, Math.max(0, end - offset))];
  return { total, pages, index, start, end, packages: segment(0, packages), folders: segment(packages, folders), resources: segment(packages + folders, resources) };
}
