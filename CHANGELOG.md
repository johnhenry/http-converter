# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 0.2.1 — URLs with brackets, headers without a value (2026-12-30)

**`curl.toRequest` now reads `-H 'x:'` as no header.** Before, it returned the
header `x` with an empty value. See "Upgrading".

### Fixed

- **`curl.fromRequest`: a URL with `{}` or `[]` could send other requests than the one given**: curl expands `{a,b}` and `[1-3]`. The command now has `-g` for such a URL (#20).
- **`curl.fromRequest`: a header with an empty value was not sent**: curl reads `-H 'x-a: '` as "leave this header out". It is now written as `-H 'x-a;'` (#20).
- **`curl.toRequest` read those two header forms the wrong way round**: `-H 'x-a;'` was ignored, and `-H 'x-a:'` gave an empty header although curl sends none (#20). Now `-H 'x-a;'` gives the header with an empty value, and `-H 'x-a:'` gives no header.

### Upgrading

- `curl.toRequest`: a header written as `-H 'x:'` (nothing after the colon, or
  only spaces) is no longer in `headers`. If you need the header with an empty
  value, write `-H 'x;'`, as for curl itself.
- `curl.fromRequest` writes other text than before for a URL with `{}` or `[]`
  (`-g`) and for a header with an empty value (`-H 'x;'`). Update tests that
  compare it.

## 0.2.0 — safer curl commands, HAR fixes (2026-12-30)

### Changed

- **Development only:** ESLint upgraded from 8 to 10 with a flat config (`eslint.config.js`), so `npm run lint` checks the `.mjs` sources instead of failing with "No files matching the pattern". Removed an unused variable and catch binding it reported. No behaviour change (#16).

### Fixed

- **`curl.fromRequest` wrote unsafe commands**: the body is now always sent with `--data-raw` (the other data flags read a local file when the value starts with `@`), and the method is shell-quoted. A URL that starts with `-` was read as a curl option, such as `-K<file>`; it is now the value of `--url`. A header name that starts with `@`, which made curl read a file, throws. The same goes for a NUL character before the `-` or `@`, which sh and bash can drop. `maxTime` is shell-quoted. Control characters, tabs included, are written as `$'\011'` escapes: pasted into a terminal, some of them could end the quoted text, and what followed ran as a command. An empty method is written as `''`, so it no longer swallows the URL, and everything but plain characters is quoted (`=` and `^` have a meaning in zsh).
- **`curl.fromRequest` changed the meaning of some requests**: `HEAD` without a body is written as `-I`, and a `GET` with a body keeps `-X GET`.
- **`curl.toRequest` mis-read common commands**: backslash line continuations (including this library's own `pretty` output), `$'...'` strings, bundled and attached short flags (`-XPOST`, `-sSLo file`), `-I`, `-G`, `--json`, `--url`, repeated `-d` (now joined with `&`), and the values of `-o`, `-w`, `-x`/`--proxy` and similar flags. An explicit `-X` now wins whatever the flag order.
- **`har.fromResponse` with a native `Response`** stored the body stream instead of its text, and kept only the last `set-cookie` header.
- **`har.fromResponse` marked ordinary text such as `true` as base64**, so `toResponse` corrupted it. It no longer sets `content.encoding`.
- **`har.fromResponse` without a request** returned `timings` without the required `send`, `wait` and `receive`.
- **`har.fromRequest` and `allFormats` threw `URIError`** on a form body with a bare `%`, and left `+` undecoded in `postData.params`.
- **`fetch.createMockResponse` threw** for status 204, 205 and 304; **`fetch.fromResponse`** ignored `status`.
- **`getStatusPhrase`** was typed on the package root but not exported.
- **`string.parse` / `detectType`** rejected `*` targets and hyphenated methods; `parseResponse` rejected `HTTP/2` status lines.
- **Parsing many repeated headers took quadratic time** (#13).

### Upgrading

- `^0.1.x` doesn't reach `0.2.0`; change the range.
- If you run the commands that `curl.fromRequest` writes, upgrade.
- `curl.fromRequest` writes other text than before for the same request
  (`--data-raw`, a quoted method, `-I`, more quotes). Update tests that compare it.
- A command with a tab or another control character in a value needs bash, zsh
  or ksh. In `dash` (`sh` on Debian and Ubuntu) it sends the wrong text.
- `har.fromResponse` no longer sets `content.encoding`. If a body is base64,
  set it yourself.
- `curl.toRequest`: several `-d` values are joined with `&`, and an explicit
  `-X` always wins.

## 0.1.0 — Viaframe import fixes (2026-10-20)

### Added

- **`fetch.parse(source)`**: parses `fetch(url, init)` source text (e.g. devtools "Copy as fetch") into a request object with a small literal-only reader, never `eval`. Rejects anything that is not a plain literal. Closes #10.
- **`detectType` returns `'fetch'`** for `fetch(...)` source text.
- **`har.toRequest(entryOrHar, { preserveHeaderCase, includeCookies, entryIndex })`**: keep header-name case, skip the synthesized `cookie` header, and pick an entry when given a whole HAR file. Defaults are unchanged. Closes #11.

### Fixed

- **`detectType` did not recognize a real HAR file** (`{ log: { entries } }`, as an object or as JSON text); it returned `'unknown'`. Closes #11.
- **`detectType` / `string.parse` rejected absolute-URL request lines** such as `GET https://example.com/x HTTP/1.1`. Closes #11.
- **`har.toRequest` dropped `postData.params`** when `postData.text` was absent (the body came back `null`); it now builds a urlencoded body from the params. Closes #11.

## 0.0.2 — status line fixes (2026-10-09)

### Fixed

- **`stringifyResponse` rendered a native `Response` with an empty `statusText` as `HTTP/1.1 404 ` (no reason phrase)**: `new Response(body, { status: 404 })` has `statusText === ''` by platform default, and that empty string was passed straight through, so the default-phrase lookup never ran. An empty or missing `statusText` now falls back to the standard phrase for the code; any provided `statusText` is preserved. Reported in #8.
- **`stringifyResponse({ status: 404 })` rendered `HTTP/1.1 200 Not Found`**: the destructuring defaulted `statusCode = 200` before `status`, so the `statusCode` default beat the supplied `status` while the phrase was derived from `status`. `statusCode` and `status` are now both honoured (`statusCode` wins if both are given, 200 if neither). Reported in #8.
- **Unregistered codes (e.g. `599`) no longer get a wrong or made-up phrase** when stringifying; the phrase is left empty. The phrase table moved to `core/utils` (`getStatusPhrase`) and now covers the full IANA registry instead of 17 codes.
- **HAR `fromResponse` labelled every response without a `statusText` as `OK`** (e.g. a 404 became `404 OK`); it now uses the standard phrase for the code, via the same shared lookup.

### Added

- `test/status-line.test.mjs`: regression tests for both reported cases plus the edge cases above.

## 0.0.1 — subpath types (2026-09-26)

### Fixed

- **Subpath exports (`./string`, `./har`, `./curl`, `./fetch`, `./body`, `./random`, `./core/utils`) had no `types` condition in `package.json`'s `exports` map**, so e.g. `import { parseRequest } from '@johnhenry/http-converter/string'` was untyped (TS7016) despite `types.d.ts` describing those namespaces. Fixing this required real authoring, not just an `exports`-map edit: `types.d.ts` only declared each module's functions as members of a root-level namespace (e.g. `string.parseRequest`), not as the flat top-level exports each subpath actually has at runtime (`string/index.mjs` exports `parseRequest` directly, not nested under a `string` object) — TypeScript can't derive one shape from the other. Added a colocated `index.d.mts` next to each module's `index.mjs` (and `core/utils.d.mts`) with the real flat signatures, pointed each subpath's new `types` condition at it, and had the root `types.d.ts` re-export them as namespaces so `import * as http from '@johnhenry/http-converter'; http.string.parseRequest(...)` keeps working too. Also added `ParsedBody` and the `random` module's option interfaces to `types.d.ts`, which were missing entirely (the `body` and `random` namespaces weren't declared anywhere, not even at the root). Reported in #4.
- **`allFormats` was exported from `index.mjs` but absent from `types.d.ts`**, so it couldn't be called from TypeScript without a cast (TS2305). Added `allFormats(request, options?)` plus `AllFormatsOptions`/`AllFormatsResult` to `types.d.ts`. Reported in #4.
- **README overstated fetch() support**: the Fetch Module section and "Auto-detection" feature bullet read as if pasted `fetch()` *source code* could be parsed back into a request. In reality `fetch.toRequest(url, options)` takes real, already-evaluated `url`/`options` values — there is no source-text parser for fetch calls (unlike cURL commands or HTTP strings, which do have one), and `detectType()` never returns `'fetch'`. Documented this in the Fetch Module section and added an entry to [Honest limitations](README.md#honest-limitations). Reported in #4.
- **`test/types.test.mjs` (added for the fix above) failed on `windows-latest` CI**: it invoked `tsc` via `spawnSync(path.join(repoRoot, 'node_modules', '.bin', 'tsc'), ...)`. That extensionless path is a POSIX shebang script — on Windows the actual npm-installed shim is `tsc.cmd` (plus a `.ps1` variant), and pointing `spawnSync` at the wrong, non-executable file without `shell: true` makes the child process fail to launch at all, surfacing as `result.status === null` with `result.stdout`/`result.stderr` both `undefined` rather than an actual compiler failure. Fixed by resolving `tsc.cmd` on `process.platform === 'win32'` and the plain `tsc` elsewhere, instead of adding `shell: true` (which would reintroduce Windows batch-file argument-quoting/injection concerns for `.cmd`/`.bat` targets) — Node's `child_process` already wraps `.cmd`/`.bat` targets with `cmd.exe` internally on win32, so the resolved path runs correctly without a shell.

### Added

- `test/types.test.mjs`: a regression test that runs a real `tsc --noEmit` against `test/types/check-types.ts`, which imports from every subpath and calls `allFormats()`. Catches both gaps above if they regress.

## 0.0.0 — npm scope migration (2026-09-21)

### Changed (breaking)

- **Renamed the package from unscoped `http-converter` to `@johnhenry/http-converter`, adopting it into the `@johnhenry` npm scope.** The unscoped name was never actually published under -- it's held by an unrelated, empty package from another author -- so this is this library's first real npm release, not a re-publish. Version restarts at `0.0.0` per the family's scope-adoption convention (a new address is a new era), independent of the real functionality/bug-fix history already recorded above. Added CI (`ci.yml`, Node 26 floor) and a release-triggered `publish.yml`, matching the rest of the `@johnhenry/*` family.

### Fixed

- **cURL parser silently corrupted data**: `curl.toRequest()`'s tokenizer used a single regex that mangled the escaped-apostrophe pattern Chrome/Firefox's "Copy as cURL" produces for embedded quotes (`'it'\''s'`), turning `{"a":"it's"}` into garbage instead of round-tripping correctly. Rewrote as a proper character-level tokenizer with correct single/double-quote and backslash-escape handling. Also fixed: flags expecting a value (`-H`, `-X`, `--data-urlencode`, etc.) with no value crashed with a cryptic `Cannot read properties of undefined` instead of a clear error; unterminated quotes silently vanished instead of erroring. Fixed in `740456a`.
- `curl.toRequest('not a curl command')` didn't throw on non-cURL input — it now throws if the input doesn't start with `curl` or no URL is found. Fixed in `740456a`.
- **`fetch.toCode()` and `curl.toFetchCode()` generated syntactically invalid JavaScript** whenever a URL or header value contained a single quote (e.g. `?q=O'Brien`) — the entire point of these functions is generating runnable code. Fixed by using `JSON.stringify()` for every interpolated string instead of manual single-quote wrapping. Fixed in `740fc99`.
- **`har.toRequest`/`har.toResponse` crashed on spec-legal HAR entries missing optional fields**: `headers` and `httpVersion` are optional per the HAR spec, but the code called array/string methods on them unconditionally. Defaulted appropriately. Fixed in `cd1c9d8`.
- **`har.toResponse` never decoded base64-encoded HAR content**: `content.encoding === "base64"` is a spec-documented marker for binary/non-UTF8 response bodies, but it was ignored — the still-base64-encoded blob was returned as-is as `body`. Added proper decoding. Fixed in `cd1c9d8`.
- **`string.parseRequest`/`parseResponse` mangled CRLF sequences inside the body**: the body was reassembled by joining split lines with `\n`, silently stripping every internal `\r` from any CRLF-containing body and breaking round-trip fidelity (`parseRequest(stringifyRequest(x)) !== x`). Rewrote to slice the body verbatim from the original string instead of line-splitting and rejoining it. Fixed in `b6ce4df`.
- **`har.fromResponse(response, request)` silently discarded response data when `request` was supplied**: it called the now-async `fromRequest(request, options)` without awaiting it, then mutated the resulting (unresolved) Promise object instead of the actual HAR entry — so the returned entry's `.response` field was a zeroed-out placeholder, not the real response. `fromResponse` is now properly `async`. Fixed in `ed8a4e0`.
- Example scripts (`examples.mjs`, `examples/url-formats.mjs`) were broken by a prior refactor that made several functions (`curl.fromRequest`, `fetch.fromRequest`, `har.fromRequest`, `string.stringify*`, `fetch.toCode`) unconditionally `async` without updating the call sites — one example printed a literal `Promise { ... }` instead of a string, another crashed outright. Fixed in `04ca1da`.
- `README.md`, `TYPESCRIPT.md`, and `types.d.ts` all still documented/declared sync usage and return types for functions that are now always `async`/`Promise`-returning. Corrected throughout. Fixed in `7439823`.

### Added

- `parseQueryString`, `buildUrl`, `getByteSize`, `formatHeaders` are now re-exported from the package root (`index.mjs`) — previously only reachable via the `http-converter/core/utils` subpath despite `types.d.ts` already declaring them as root-level exports. `374e718`.
- Regression tests for every fix above, plus determinism/round-trip verification for `random.randomRequest()` (seeded PRNG output is byte-identical across repeated calls with the same seed, and round-trips cleanly through `string`/`curl` conversion). `3bff29c`.
