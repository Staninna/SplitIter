# SplitIter server

The JSON API and the website, on Bun. `SPEC.md` in the repo root describes both.

```sh
bun install
bun test
bunx tsc --noEmit
```

## Dependencies and licences

Every dependency is FOSS and compatible with AGPL-3.0. `package.json` can't hold comments, so
the licences are listed here. Add a line when you add a dependency.

```jsonc
"dependencies": {
  "@material/material-color-utilities": "^0.3.0", // Apache-2.0, colour schemes for the theme and accents
  "hono": "^4.13.23",                              // MIT
  "htmx.org": "^2.0.11",                           // 0BSD
  "qrcode": "^1.5.4",                              // MIT
  "web-push": "^4.0.0"                             // MPL-2.0
},
"devDependencies": {
  "@types/bun": "^1.4.5",                          // MIT
  "@types/qrcode": "^1.5.6",                       // MIT
  "@types/web-push": "^3.6.4",                     // MIT
  "typescript": "^7.0.2"                           // Apache-2.0
}
```

`tools/gen-tokens.ts` imports `src/theme.ts`, so run `bun install` here before generating tokens.
