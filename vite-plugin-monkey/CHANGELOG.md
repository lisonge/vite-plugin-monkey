# What's Changed

## v9.0.1

- Development and watch-mode installers now set `@downloadURL` and `@updateURL` to `none` by default so automatic updates won’t replace your local script with a published release. The main script and `.meta.js` keep their configured URLs. Thanks to @andywang425 for [#296](https://github.com/lisonge/vite-plugin-monkey/pull/296).

Reinstall existing development or `.local.user.js` scripts to apply this fix. Use `transformMetadata` to customize the update URLs.
