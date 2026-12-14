// https://github.com/vitejs/vite/blob/main/packages/vite/src/node/constants.ts
export const styleExts = [
  '.css',
  '.less',
  '.sass',
  '.scss',
  '.styl',
  '.stylus',
  '.pcss',
  '.postcss',
  '.sss',
];

export function requestQuery(id: string) {
  const index = id.indexOf('?');
  return new URLSearchParams(
    index < 0 ? '' : id.slice(index + 1).split('#', 1)[0],
  );
}

export function isStyleRequest(id: string) {
  const file = id.split('?', 1)[0];
  return (
    styleExts.some((ext) => file.endsWith(ext)) ||
    /[?&]type=style(?:&|$)/.test(id)
  );
}
