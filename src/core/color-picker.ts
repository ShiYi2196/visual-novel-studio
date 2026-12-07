export type Rgba = { red: number; green: number; blue: number; alpha: number };
export type Hsva = { hue: number; saturation: number; brightness: number; alpha: number };

export const clampColorNumber = (value: number, maximum: number) => Math.max(0, Math.min(maximum, value));

export function normalizePickerColor(value: string, allowAlpha = true): string | undefined {
  const text = value.trim();
  if (!/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(text) || !allowAlpha && text.length !== 7) return undefined;
  return text.toLowerCase();
}

export function readPickerColor(color: string): Rgba {
  return {
    red: Number.parseInt(color.slice(1, 3), 16), green: Number.parseInt(color.slice(3, 5), 16),
    blue: Number.parseInt(color.slice(5, 7), 16), alpha: color.length === 9 ? Number.parseInt(color.slice(7, 9), 16) : 255,
  };
}

export function writePickerColor({ red, green, blue, alpha }: Rgba, explicitAlpha = false): string {
  const channels = alpha === 255 && !explicitAlpha ? [red, green, blue] : [red, green, blue, alpha];
  return '#' + channels.map(channel => Math.round(clampColorNumber(channel, 255)).toString(16).padStart(2, '0')).join('');
}

export function pickerRgbToHsv({ red, green, blue, alpha }: Rgba, priorHue = 0): Hsva {
  const high = Math.max(red, green, blue), low = Math.min(red, green, blue), chroma = high - low;
  const sector = !chroma ? priorHue / 60 : high === red ? (green - blue) / chroma : high === green ? 2 + (blue - red) / chroma : 4 + (red - green) / chroma;
  return { hue: (sector * 60 + 360) % 360, saturation: high ? chroma / high : 0, brightness: high / 255, alpha };
}

export function pickerHsvToRgb({ hue, saturation, brightness, alpha }: Hsva): Rgba {
  const sector = (hue % 360) / 60, chroma = brightness * saturation;
  const midway = chroma * (1 - Math.abs(sector % 2 - 1));
  const [red, green, blue] = [[chroma, midway, 0], [midway, chroma, 0], [0, chroma, midway], [0, midway, chroma], [midway, 0, chroma], [chroma, 0, midway]][Math.floor(sector)];
  const offset = brightness - chroma;
  return { red: Math.round((red + offset) * 255), green: Math.round((green + offset) * 255), blue: Math.round((blue + offset) * 255), alpha };
}

export function pickerSnapshotMatches(opened: { value: string; revision?: string }, current: { value: string; revision?: string }) {
  return opened.value === current.value && opened.revision === current.revision;
}
