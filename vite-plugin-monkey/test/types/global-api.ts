import { expectTypeOf } from './assert.ts';

// @ts-expect-error Loading global.d.ts alone must not offer imports from '$'.
type _Client = typeof import('$');
// @ts-expect-error Only the public userWindow name is a global.
void sandbox;

expectTypeOf(GM_info).toEqualTypeOf<typeof GM.info>();
expectTypeOf(GM_getValue('key', 42)).toEqualTypeOf<number>();
expectTypeOf(GM.getValue<string>('key')).toEqualTypeOf<Promise<string>>();
expectTypeOf(userWindow.GM).toEqualTypeOf<typeof GM>();
expectTypeOf(userWindow.GM_getValue).toEqualTypeOf<typeof GM_getValue>();
expectTypeOf(unsafeWindow).toEqualTypeOf<typeof window>();
GM_setValue('key', 42);
GM_getValue<number>('key');
GM_audio.setMute({ isMuted: true });
GM.audio.addStateChangeListener(() => {});
GM_download({ url: new Blob(), name: 'data.txt' });
GM.download({ url: new Blob(), name: 'data.txt' });

// @ts-expect-error GM is only available as a bare binding on the page.
void window.GM;
// @ts-expect-error Synchronous APIs are not mounted on the page window.
window.GM_getValue('key');
// @ts-expect-error Only the sandbox exposes GM APIs.
void unsafeWindow.GM_info;
// @ts-expect-error The sandbox binding does not extend Window.
void window.userWindow;
