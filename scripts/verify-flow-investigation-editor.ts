import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { playerFlowAuthoringAcceptance } from './lib/player-flow-authoring-acceptance';
import { scrollbarAuthoringAcceptance } from './lib/scrollbar-authoring-acceptance';
import { investigationSceneAcceptance } from './lib/investigation-scene-acceptance';

await runDesktopAcceptance({
  label: '剧情图与调查玩法', artifactFolder: 'flow-and-investigation-2026-12-03', fingerprintTemplates: true,
  modules: { 'player-flow': playerFlowAuthoringAcceptance, scrollbar: scrollbarAuthoringAcceptance, investigation: investigationSceneAcceptance },
});
