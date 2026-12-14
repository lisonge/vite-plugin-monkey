import { gmApiNames } from './permissions/names.ts';

export interface GmAutoImportPreset {
  from: '$';
  imports: string[];
}

export function gmAutoImportPreset(): GmAutoImportPreset {
  return {
    from: '$',
    imports: [...gmApiNames],
  };
}
