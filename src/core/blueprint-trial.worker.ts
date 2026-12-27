import { tryBlueprintTrial } from './blueprint-trial';
import type { BlueprintTrialRequest } from './blueprint-trial-contract';

self.onmessage = (event: MessageEvent<BlueprintTrialRequest>) => {
  self.postMessage(tryBlueprintTrial(event.data));
};
