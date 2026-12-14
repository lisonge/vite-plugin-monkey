import type { Rolldown } from 'vite';
import { pathToFileURL } from 'node:url';
import type { NormalizedConfig } from '../config/resolved.ts';
import type { BuildState } from './state.ts';
import { renderMetadata } from '../metadata/index.ts';
import { resolveGrants } from '../metadata/grants.ts';
import { collectGrant } from '../permissions/detect.ts';
import type { PreparedBuild } from './prepare.ts';
import { cssModuleId } from '../runtime/css.ts';

export async function emitUserscript(
  plugin: Rolldown.PluginContext,
  config: NormalizedConfig,
  state: Readonly<BuildState>,
  bundle: Rolldown.OutputBundle,
  input: PreparedBuild,
  code: string,
  localScriptPath?: string,
) {
  for (const { key } of input.outputModules.values())
    if (input.firstEntryChunk !== bundle[key]) delete bundle[key];
  const detected = Array.isArray(config.userscript.grant)
    ? undefined
    : collectGrant(
        plugin,
        input.chunks,
        input.virtualModules.get(cssModuleId) ?? '',
        typeof config.userscript.grant === 'function',
      );
  const context = { config, state };
  const grants = resolveGrants(context, 'build', detected);
  const comment = await renderMetadata(context, grants, 'build');
  const source = [comment, code].filter(Boolean).join('\n\n').trimEnd() + '\n';
  if (input.firstEntryChunk) {
    input.firstEntryChunk.fileName = config.scriptFile;
    input.firstEntryChunk.code = source;
  } else
    plugin.emitFile({
      type: 'asset',
      fileName: config.scriptFile,
      source,
    });
  if (config.metaFile)
    plugin.emitFile({
      type: 'asset',
      fileName: config.metaFile,
      source: config.transformMetadata
        ? await renderMetadata(context, grants, 'meta')
        : comment,
    });
  if (localScriptPath) {
    const fileName =
      config.scriptFile.replace(/(?:\.user)?\.js$/, '') + '.local.user.js';
    if (fileName === config.metaFile || Object.hasOwn(bundle, fileName))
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
