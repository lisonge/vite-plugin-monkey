/** Only the media type changes. Preserve data URL parameters, encoding and payload. */
export const resourceUrlExpression = `(name, mime) =>
  GM_getResourceURL(name, false).replace(/^data:[^;,]*/i, 'data:' + mime)`;
