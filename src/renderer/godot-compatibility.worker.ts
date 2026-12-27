import type { Project } from '../core/model';
import { checkGodotCompatibility } from './godot-compatibility';

self.onmessage = (event: MessageEvent<Project>) => self.postMessage(checkGodotCompatibility(event.data));
