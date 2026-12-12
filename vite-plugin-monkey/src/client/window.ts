import {
  sandboxKey,
  bridgeVersion,
  bridgeProject,
} from 'virtual:monkey-config';
import type { UserWindow } from './types/_context.ts';
import type { SandboxDocument } from '../shared/sandbox.ts';
const sandbox: UserWindow = (() => {
  const bridge = (document as SandboxDocument)[sandboxKey];
  const reinstall =
    'Reinstall the development userscript from the running Vite server, then reload this page.';
  if (bridge == null)
    throw new Error(
      '[monkey] Userscript sandbox bridge not found. ' + reinstall,
    );
  if (bridge.version !== bridgeVersion)
    throw new Error(
      '[monkey] Userscript sandbox bridge version mismatch. ' + reinstall,
    );
  if (bridge.project !== bridgeProject)
    throw new Error(
      '[monkey] Userscript sandbox bridge project mismatch. ' + reinstall,
    );
  if (!bridge.sandbox)
    throw new Error(
      '[monkey] Userscript sandbox bridge has no sandbox. ' + reinstall,
    );
  return bridge.sandbox;
})();
export { sandbox as userWindow };
