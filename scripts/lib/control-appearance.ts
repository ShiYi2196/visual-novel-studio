import type { Locator } from '@playwright/test';

export async function controlAppearance(target: Locator) {
  return target.evaluate(element => {
    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!context) throw new Error('无法读取控件颜色');
    const rgb = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      if (pixel[3] !== 255) throw new Error(`对比度检查需要不透明颜色：${color}`);
      return Array.from(pixel).slice(0, 3);
    };
    const luminance = (channels: number[]) => channels.map(channel => channel / 255)
      .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
    const foreground = rgb(style.color), background = rgb(style.backgroundColor);
    const text = luminance(foreground), surface = luminance(background);
    return { color: style.color, background: style.backgroundColor, foregroundRgb: foreground, backgroundRgb: background,
      opacity: style.opacity, outline: style.outlineStyle, outlineWidth: style.outlineWidth,
      contrast: (Math.max(text, surface) + .05) / (Math.min(text, surface) + .05) };
  });
}
