import {
  createContext as fromConfig,
  type MonkeyContext,
} from '../../src/node/config/context.ts';
import {
  createBuildGrants,
  resolveServeGrants,
} from '../../src/node/permissions/grants.ts';
import { renderMetadata as render } from '../../src/node/metadata/index.ts';
import { normalizeConfig } from '../../src/node/config/resolve.ts';
import type { MonkeyOptions } from '../../src/node/config/types.ts';

export async function createContext(input: MonkeyOptions, root: string) {
  return fromConfig(await normalizeConfig(input, root));
}

export async function renderMetadata(
  context: MonkeyContext,
  detected: ReadonlySet<string>,
  mode: 'build' | 'serve',
) {
  const grants =
    mode === 'serve'
      ? resolveServeGrants(context)
      : createBuildGrants(context, detected).resolve();
  return render(context, grants, mode);
}
