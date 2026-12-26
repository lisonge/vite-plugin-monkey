import { serializeMetadata } from './schema.ts';
import type {
  Grant,
  GrantValue,
  MetadataContext,
  MetadataEntry,
} from '../config/types.ts';
import type { MonkeyContext } from '../config/context.ts';
import type { IArray, LocaleType } from './types.ts';
import type { GreasemonkeyUserScript, GreaseRunAt } from './greasemonkey.ts';
import type { TampermonkeyUserScript, TamperRunAt } from './tampermonkey.ts';
import type { ViolentmonkeyUserScript, ViolentRunAt } from './violentmonkey.ts';

export type {
  GreasemonkeyUserScript,
  TampermonkeyUserScript,
  ViolentmonkeyUserScript,
};

/**
 * @see https://greasyfork.org/help/meta-keys
 */
interface GreasyforkUserScript {
  /**
   * @see https://greasyfork.org/help/meta-keys
   * @default package.json.license
   */
  license?: string;

  /**
   * @see https://greasyfork.org/help/meta-keys
   */
  installURL?: string;

  contributionURL?: string;

  /**
   * @see https://greasyfork.org/help/meta-keys
   */
  contributionAmount?: string;

  /**
   * @see https://greasyfork.org/help/meta-keys
   */
  compatible?: IArray<string>;

  /**
   * @see https://greasyfork.org/help/meta-keys
   */
  incompatible?: IArray<string>;
}

interface MergemonkeyUserScript {
  /**
   * Omit for automatic detection in builds and all supported grants in development.
   * The synchronous callback runs in Node.js whenever the dev install header is
   * generated, or once per build (including watch rebuilds) for all output headers.
   * It receives the default grants and returns the final list or 'none'.
   * @example grant: (grants) => [...grants, 'GM_notification']
   */
  grant?: GrantValue | ((grants: Grant[]) => GrantValue);
  /**
   * @default package.json.name??'user'
   * @default {...{'':package.json.name??'user'},...name} // if name is object
   */
  name?: string | LocaleType<string>;

  namespace?: string;

  /**
   * @default package.json.version
   */
  version?: string;

  /**
   * @default package.json.description
   * @default {...{'':package.json.description},...description} // if description is object
   */
  description?: string | LocaleType<string>;

  /**
   * @default package.json.author
   */
  author?: string;

  /**
   * @default package.json.homepage
   */
  homepage?: string;

  /**
   * @default package.json.homepage
   */
  homepageURL?: string;

  /**
   * @default package.json.repository
   */
  source?: string;

  /**
   * @default package.json.bugs
   */
  supportURL?: string;

  /**
   * @see https://wiki.greasespot.net/Metadata_Block#.40run-at
   *
   * @see https://www.tampermonkey.net/documentation.php#meta:run_at
   *
   * @see https://violentmonkey.github.io/api/metadata-block/#run-at
   *
   */
  'run-at'?: GreaseRunAt | TamperRunAt | ViolentRunAt;

  /**
   * custom extra meta
   * @example
   * [['antifeature', ['miner', 'hello233']]]
   * // -->
   * // \@antifeature  miner     hello233
   */
  $extra?: [string, IArray<string>][] | Record<string, IArray<string>>;
}

/**
 * UserScript, merge metadata from Greasemonkey, Tampermonkey, Violentmonkey, Greasyfork
 */
export type MonkeyUserScript = GreasemonkeyUserScript &
  TampermonkeyUserScript &
  ViolentmonkeyUserScript &
  GreasyforkUserScript &
  MergemonkeyUserScript;

export async function renderMetadata(
  context: MonkeyContext,
  grants: readonly string[],
  target: MetadataContext['target'],
  additional: MetadataEntry[] = [],
): Promise<string> {
  const entries = serializeMetadata(
    context,
    grants,
    target === 'serve' ? 'serve' : 'build',
  );
  entries.push(...additional);
  const { transformMetadata } = context.config;
  if (!transformMetadata) return formatMetadata(entries);

  const result = await transformMetadata({ target, entries });
  if (typeof result === 'string') return result;
  if (
    !Array.isArray(result) ||
    result.some(
      (entry) =>
        !Array.isArray(entry) ||
        !entry.length ||
        entry.some((part) => typeof part !== 'string'),
    )
  ) {
    throw new Error(
      `[plugin-monkey] transformMetadata must return MetadataEntry[] or a string for ${target}`,
    );
  }
  return formatMetadata(result);
}

function formatMetadata(entries: MetadataEntry[]): string {
  const isAntifeature = (key: string) =>
    key === 'antifeature' || key.startsWith('antifeature:');
  let keyWidth = 0;
  let resourceWidth = 0;
  let antifeatureWidth = 0;
  for (const [key, value] of entries) {
    keyWidth = Math.max(keyWidth, key.length);
    if (key === 'resource')
      resourceWidth = Math.max(resourceWidth, value?.length ?? 0);
    if (isAntifeature(key))
      antifeatureWidth = Math.max(antifeatureWidth, value?.length ?? 0);
  }

  return [
    '// ==UserScript==',
    ...entries.map(([key, ...values]) => {
      if (values.length && key === 'resource')
        values[0] = values[0].padEnd(resourceWidth + 2);
      if (values.length && isAntifeature(key))
        values[0] = values[0].padEnd(antifeatureWidth + 2);
      const text = values
        .map((value) => (value.endsWith(' ') ? value : value + ' '))
        .join('');
      return ('// @' + key.padEnd(keyWidth + 2) + text).trimEnd();
    }),
    '// ==/UserScript==',
  ].join('\n');
}
