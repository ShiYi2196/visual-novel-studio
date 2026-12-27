import type { UiComponent } from './model';

/** 原生 vn_choice_items 的逻辑像素口径。数量取当前剧情的可选项，不取工程首个选项节点。 */
export function choiceListMetrics(width: number, height: number, count: number, fontSize: number, list?: UiComponent['list']) {
  const gap = Math.max(0, Math.trunc(list?.gapY ?? 10));
  const itemHeight = Math.max(32, Math.trunc(list?.itemHeight ?? Math.max(fontSize + 24, Math.min(80, (height - gap * Math.max(0, count - 1)) / Math.max(1, count)))));
  const stride = itemHeight + gap, contentHeight = Math.max(0, count * stride - (count ? gap : 0));
  const maxScroll = Math.max(0, contentHeight - height);
  return { gap, itemHeight, stride, contentHeight, maxScroll, itemWidth: Math.max(1, width - (maxScroll > 0 ? 18 : 0)),
    capacity: Math.max(1, Math.floor((height + gap) / stride)) };
}
