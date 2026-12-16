import fs from 'node:fs/promises';
import path from 'node:path';

export function isOutside(relative: string) {
  return (
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  );
}

export const existFile = async (path: string) => {
  try {
    return (await fs.stat(path)).isFile();
  } catch {
    return false;
  }
};

export async function* walk(dirPath: string): AsyncGenerator<string> {
  for (const item of await fs.readdir(dirPath, { withFileTypes: true })) {
    const filename = path.join(dirPath, item.name);
    if (item.isFile()) yield filename;
    else if (item.isDirectory()) yield* walk(filename);
  }
}
