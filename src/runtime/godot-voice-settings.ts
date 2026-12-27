import type { Project, UiComponent } from '../core/model';
import { initialManagedListView, managedListIndex, managedListPage, managedListPresentation } from '../core/ui-managed-list';
import type { GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

type VoiceControl = 'voiceSample' | 'voiceSampleStop' | 'previousPage' | 'nextPage';
type VoicePart = { owner: string; pages: number; page?: number; pageLabel?: boolean; assetId?: string; speakerId?: string };

export function godotVoiceLists(project: Project, components: readonly UiComponent[]) {
  const index = managedListIndex(project, components);
  const controls = new Map<string, VoiceControl>();
  const hidden = new Set<string>();
  const parts = new Map<string, VoicePart>();
  const labels = new Map<string, string>();
  const audio = new Set(project.assets.filter(asset => asset.kind === 'audio').map(asset => asset.id));
  for (const [id, part] of index.parts) {
    const spec = index.specs.get(part.owner);
    if (!spec || spec.list.kind !== 'voice') continue;
    const { list, owner } = spec;
    const { size, pages } = managedListPage(list, initialManagedListView());
    const position = part.item ? spec.positions.get(part.item) : undefined;
    const page = list.mode === 'pages' && position !== undefined ? Math.floor(position / size) : undefined;
    const display = managedListPresentation(spec, part, { page: page ?? 0 });
    if (!display.visible || part.role === 'slider' && !display.enabled) {
      hidden.add(id);
      continue;
    }
    const data: VoicePart = { owner, pages, page };
    if (part.role === 'activate') {
      controls.set(id, 'voiceSample');
      const item = display.item;
      if (display.enabled && item?.sampleAssetId && audio.has(item.sampleAssetId) && (item.narrator || item.characterId)) {
        data.assetId = item.sampleAssetId;
        data.speakerId = item.narrator ? '' : item.characterId;
      }
    } else if (list.chrome.stop === id) controls.set(id, 'voiceSampleStop');
    else if (list.chrome.previousPage === id) controls.set(id, 'previousPage');
    else if (list.chrome.nextPage === id) controls.set(id, 'nextPage');
    else if (list.chrome.pageLabel === id) data.pageLabel = true;
    else if (part.role === 'label' && display.text) labels.set(id, display.text);
    if (page !== undefined || data.pageLabel || controls.has(id)) parts.set(id, data);
  }

  function compile(layers: GodotUiLayer[], requireMedia: GodotMediaRequest) {
    const voiceParts: Record<string, VoicePart> = Object.create(null);
    for (const layer of layers) {
      const label = labels.get(layer.id);
      if (label) layer.text = label;
      const owner = index.parts.get(layer.id)?.owner;
      if (layer.inset && owner && index.specs.get(owner)?.list.kind === 'voice') layer.fitCaption = true;
      const part = parts.get(layer.id);
      if (!part) continue;
      voiceParts[layer.id] = part;
      if (layer.button?.action === 'voiceSample') {
        if (!part.assetId) layer.button.disabled = true;
        else if (!layer.button.disabled) requireMedia(part.assetId, 'audio');
      }
    }
    return Object.keys(voiceParts).length ? { voiceParts } : {};
  }
  return { controls, hidden, compile };
}
