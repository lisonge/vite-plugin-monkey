# Vue userscript with TypeScript

Run `npm install` and `npm run dev`. Open the local URL printed by Vite and install the development script in your userscript manager.

Visit <https://www.google.com/> to try the script. Edit `src/App.vue` to see changes. To target another site, update `userscript.match` in `vite.config.ts` and reinstall the development script.

Run `npm run build` to check types with `vue-tsc` and generate the installable `.user.js` file in `dist/`.
