import type { MonkeyContext } from '../../src/node/config/context.ts';
import { resolveGrants } from '../../src/node/metadata/grants.ts';
import { renderMetadata as render } from '../../src/node/metadata/index.ts';

export async function renderMetadata(
  context: MonkeyContext,
  detected: ReadonlySet<string>,
  mode: 'build' | 'serve',
) {
  return render(context, resolveGrants(context, mode, detected), mode);
}
