import type { Rolldown } from 'vite';
import { pathToFileURL } from 'node:url';
import type { MonkeyContext } from '../config/context.ts';
import { renderMetadata } from '../metadata/index.ts';
import { resolveGrants } from '../permissions/grants.ts';
import type { PreparedBuild } from './prepare.ts';

export async function emitUserscript(
  plugin: Rolldown.PluginContext,
  context: MonkeyContext,
  bundle: Rolldown.OutputBundle,
  input: PreparedBuild,
  code: string,
  localScriptPath?: string,
) {
  const { config } = context;
  if (input.polyfill) delete bundle[input.polyfill.fileName];
  const grants = resolveGrants(
    context,
    'build',
    input.detected,
    input.selectedGrants,
  );
  const missing = [...input.detected].filter((name) => !grants.includes(name));
  if (missing.length)
    plugin.warn(
      `[plugin-monkey] userscript.grant omits detected APIs: ${missing.join(', ')}. These APIs may be unavailable at runtime.`,
    );
  const comment = await renderMetadata(context, grants, 'build');
  const source = [comment, code].filter(Boolean).join('\n\n').trimEnd() + '\n';
  input.entry.fileName = config.scriptFile;
  input.entry.code = source;
  if (config.metaFile)
    plugin.emitFile({
      type: 'asset',
      fileName: config.metaFile,
      source: config.transformMetadata
        ? await renderMetadata(context, grants, 'meta')
        : comment,
    });
  if (localScriptPath && config.localFile) {
    const fileName = config.localFile;
    if (Object.hasOwn(bundle, fileName))
      throw new Error(
        `[plugin-monkey] Local installer filename conflicts with ${fileName}`,
      );
    plugin.emitFile({
      type: 'asset',
      fileName,
      source:
        (await renderMetadata(context, grants, 'local', [
          ['require', pathToFileURL(localScriptPath).href],
        ])) + '\n',
    });
  }
}
