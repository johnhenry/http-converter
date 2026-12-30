# @johnhenry/http-converter

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Fhttp-converter.svg)](https://www.npmjs.com/package/@johnhenry/http-converter)
[![CI](https://github.com/johnhenry/http-converter/actions/workflows/ci.yml/badge.svg)](https://github.com/johnhenry/http-converter/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Fhttp-converter.svg)](LICENSE)

Full documentation: [opensource.johnhenry.me/http-converter](https://opensource.johnhenry.me/http-converter/)

> **Provenance.** Adopted into the `@johnhenry` npm scope -- the unscoped
> `http-converter` name is held by an unrelated, empty package from another
> author, so this was never published under that name. Version restarts at
> `0.0.0`: a new scope is a new era, not a reflection of this library's
> actual maturity (it has a real bug-fix history -- see CHANGELOG.md).

A modern, browser-compatible HTTP format converter library. Transform between HTTP strings, HAR (HTTP Archive), cURL commands, and Fetch API calls.

## Contents

- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [API Reference](#api-reference)
- [Browser Support](#browser-support)
- [TypeScript](#typescript)
- [Examples](#examples)
- [Honest limitations](#honest-limitations)
- [Family](#family)
- [License](#license)

## Features

- 🌐 **Browser-first**: No Node.js dependencies, works in any modern browser
- 📦 **Tree-shakeable**: Import only what you need
- 🔄 **Bidirectional conversions**: Convert between any supported format
- 🎯 **TypeScript support**: Full type definitions included
- 🚀 **Modern JavaScript**: ES modules with async/await support
- 🔍 **Auto-detection**: Automatically identifies format types
- 📝 **Native API support**: Works with Request/Response objects
- 🎨 **Any HTTP method**: Supports standard and custom HTTP methods

## Installation

```bash
npm install @johnhenry/http-converter
```

## Usage

### Basic Examples

```javascript
import * as http from '@johnhenry/http-converter';

// Parse HTTP string
const request = http.string.parse(`GET /api HTTP/1.1
Host: example.com

`);

// Convert to cURL (fromRequest is async)
const curl = await http.curl.fromRequest(request);
console.log(curl);
// curl /api -H 'host: example.com' --compressed

// Convert to HAR (fromRequest is async)
const harEntry = await http.har.fromRequest(request);

// Convert to Fetch (fromRequest is async)
const { url, options } = await http.fetch.fromRequest(request);
const response = await fetch(url, options);
```

### String Module

Parse and stringify HTTP messages:

```javascript
import * as string from '@johnhenry/http-converter/string';

// Parse request
const req = string.parseRequest(`POST /users HTTP/1.1
Host: api.example.com
Content-Type: application/json

{"name": "John Doe"}`);

// Parse response
const res = string.parseResponse(`HTTP/1.1 201 Created
Content-Type: application/json
Location: /users/123

{"id": 123, "name": "John Doe"}`);

// Stringify with absolute URL (default for absolute URLs)
// stringifyRequest/stringifyResponse/stringify always return a Promise
const httpString1 = await string.stringifyRequest({
  method: 'GET',
  url: 'https://www.example.com/path'
});
// GET https://www.example.com/path HTTP/1.1
// host: www.example.com

// Stringify with path only
const httpString2 = await string.stringifyRequest({
  method: 'GET',
  url: 'https://www.example.com/path'
}, { absoluteUrl: false });
// GET /path HTTP/1.1
// host: www.example.com
```

### HAR Module

Convert to/from HAR (HTTP Archive) format:

```javascript
import * as har from '@johnhenry/http-converter/har';

// Convert request to HAR entry (fromRequest is async)
const harEntry = await har.fromRequest({
  method: 'GET',
  url: '/api/users',
  headers: { 'accept': 'application/json' }
});

// Convert response to HAR (can merge with request); fromResponse is async
const completeEntry = await har.fromResponse(response, request);

// Convert back to HTTP objects
const httpRequest = har.toRequest(harEntry);
const httpResponse = har.toResponse(harEntry);
```

### cURL Module

Convert between cURL commands and HTTP requests:

```javascript
import * as curl from '@johnhenry/http-converter/curl';

// Generate cURL command (fromRequest is async)
const command = await curl.fromRequest({
  method: 'POST',
  url: 'https://api.example.com/users',
  headers: { 'content-type': 'application/json' },
  body: '{"name": "Jane"}'
}, { pretty: true });

// Parse cURL command
const request = curl.toRequest(`curl -X POST 'https://api.example.com/users' \
  -H 'Content-Type: application/json' \
  -d '{"name": "Jane"}'`);

// Generate fetch() code
const fetchCode = curl.toFetchCode(command);
```

### Fetch Module

Convert between Fetch API parameters and HTTP objects:

> **Note:** `fetch.toRequest(url, options)` takes already-evaluated `url` and
> `options` values. To read pasted `fetch(...)` *source text* (e.g. "Copy as
> fetch" from devtools) use `fetch.parse(sourceText)`, which reads literals
> only and never evaluates the text (see [Honest limitations](#honest-limitations)).

```javascript
// Not named `fetch`, which would shadow the global fetch()
import * as fetchConv from '@johnhenry/http-converter/fetch';

// Convert to Fetch parameters (fromRequest is async)
const { url, options } = await fetchConv.fromRequest({
  method: 'POST',
  url: '/api/users',
  headers: { 'content-type': 'application/json' },
  body: '{"name": "Alice"}'
});

// Use with fetch()
const response = await fetch(url, options);

// Convert Response to HTTP object
const httpResponse = await fetchConv.toResponse(response, true);

// Generate fetch() code (toCode is async)
const code = await fetchConv.toCode(request, { pretty: true, async: true });
```

### Utility Functions

```javascript
import { detectType, normalizeHeaders } from '@johnhenry/http-converter';

// Auto-detect format type
detectType('GET / HTTP/1.1'); // 'request'
detectType('HTTP/1.1 200 OK'); // 'response'
detectType('curl -X GET'); // 'curl'
detectType({ log: {}, entries: [] }); // 'har'

// Normalize headers from various formats
normalizeHeaders({ 'Content-Type': 'text/html' });
normalizeHeaders([{ name: 'Content-Type', value: 'text/html' }]); // HAR format
normalizeHeaders(new Headers({ 'Content-Type': 'text/html' })); // Fetch Headers
```

## API Reference

### Core Types

- `HttpRequest` - Standard HTTP request object
- `HttpResponse` - Standard HTTP response object

### String Module

Note: `stringify`, `stringifyRequest`, and `stringifyResponse` are always `async` (they return a `Promise<string>`), since they must support native `Request`/`Response` inputs that require awaiting `.text()`.

- `parse(httpString)` - Auto-detect and parse HTTP string
- `parseRequest(requestString)` - Parse HTTP request string
- `parseResponse(responseString)` - Parse HTTP response string
- `stringify(httpObject)` - Auto-detect and stringify HTTP object (async)
- `stringifyRequest(request)` - Stringify HTTP request (async)
- `stringifyResponse(response)` - Stringify HTTP response (async)

### HAR Module

Note: `fromRequest` and `fromResponse` are always `async` (they return a `Promise<HarEntry>`).

- `fromRequest(request, options)` - Convert request to HAR entry (async)
- `fromResponse(response, request, options)` - Convert response to HAR entry (async)
- `toRequest(harEntry)` - Convert HAR entry to request
- `toResponse(harEntry)` - Convert HAR entry to response

### cURL Module

Note: `fromRequest` is always `async` (it returns a `Promise<string>`).

- `fromRequest(request, options)` - Convert request to cURL command (async)
- `toRequest(curlCommand)` - Parse cURL command to request
- `toFetchCode(curlCommand)` - Generate fetch() code from cURL

### Fetch Module

Note: `fromRequest` and `toCode` are always `async`.

- `fromRequest(request)` - Convert request to Fetch parameters (async)
- `toRequest(url, options)` - Convert Fetch parameters to request
- `fromResponse(response, body)` - Convert response to Fetch-like object
- `toResponse(fetchResponse, includeBody)` - Convert Fetch Response to HTTP object (async)
- `toCode(request, options)` - Generate fetch() code (async)
- `createMockResponse(httpResponse)` - Create mock Response object

### Utilities

These are available both as the root package export (`import { parseQueryString } from '@johnhenry/http-converter'`) and via the `@johnhenry/http-converter/core/utils` subpath.

- `detectType(input)` - Detect format type
- `normalizeHeaders(headers)` - Normalize headers to plain object
- `parseQueryString(url)` - Parse URL query parameters
- `buildUrl(baseUrl, queryParams)` - Build URL with query parameters
- `getByteSize(str)` - Calculate byte size of string
- `getStatusPhrase(statusCode)` - Standard reason phrase, or `''` for unregistered codes
- `formatHeaders(headers)` - Format headers object as an HTTP header block

### Body Module

Parse request/response bodies with automatic format detection:

```js
import { parseBody } from '@johnhenry/http-converter/body';

const parsed = parseBody('{"hello":"world"}', 'application/json');
// { type: 'json', formatted: '{\n  "hello": "world"\n}', raw: '...' }
```

#### `parseBody(text, contentType?)`

Parses request/response bodies. Detects JSON, XML, HTML, form-encoded, or plain text. Returns `{ type, formatted, raw }`.

### All Formats

Generate all format representations in one call:

```js
import { allFormats } from '@johnhenry/http-converter';
const formats = await allFormats(request);
// { httpString, curl, fetchCode, har }
```

#### `allFormats(request, options?)`

Generates all format representations (HTTP string, cURL, fetch code, HAR) for a request in one call.

### Random Module

Generate random HTTP requests for testing, demos, and development:

```js
import { randomRequest, randomMethod, randomPath, randomHeaders, randomBody } from '@johnhenry/http-converter/random';

// Generate a random request
const req = randomRequest();
// { method: 'POST', url: '/api/users/4217', headers: {...}, body: '{"name":"Alice",...}', httpVersion: '1.1' }

// Deterministic output with seed
const seeded = randomRequest({ seed: 42 });

// Generate multiple requests
const batch = randomRequest({ count: 10 });

// Constrain methods
const getOnly = randomRequest({ methods: ['GET'] });

// Custom options
const custom = randomRequest({
  methods: ['POST', 'PUT'],
  baseUrl: 'https://api.example.com',
  headers: { 'authorization': 'Bearer my-token' },
  body: { custom: 'payload' },
});
```

#### `randomRequest(options?)`

Returns an `HttpRequest` object (or array when `count` is set).

Options:
- `seed` (number) — deterministic PRNG seed
- `methods` (string[]) — allowed HTTP methods (default: weighted pool favoring GET/POST)
- `paths` (string[] | function) — path templates with `:id` interpolation, or generator `(rng) => string`
- `headers` (boolean | object) — `true`=generate, `false`=empty, object=use as-is
- `body` (boolean | string | object | function) — `true`=auto (method-aware), `false`=none, string/object=use directly, function=`(rng, method) => string`
- `baseUrl` (string) — URL prefix
- `count` (number) — return array of N requests

#### `randomMethod(options?)`, `randomPath(options?)`, `randomHeaders(options?)`, `randomBody(options?)`

Individual generators for each request component. Accept the same relevant options as `randomRequest`.

### Exports

| Export | Description |
|--------|-------------|
| `@johnhenry/http-converter` | Core: `detectType`, `normalizeHeaders`, `allFormats`, `parseQueryString`, `buildUrl`, `getByteSize`, `getStatusPhrase`, `formatHeaders` |
| `@johnhenry/http-converter/string` | HTTP string parsing and stringification |
| `@johnhenry/http-converter/har` | HAR format conversion |
| `@johnhenry/http-converter/curl` | cURL command conversion |
| `@johnhenry/http-converter/fetch` | Fetch API conversion |
| `@johnhenry/http-converter/body` | Body parsing and formatting |
| `@johnhenry/http-converter/random` | Random HTTP request generation |

## Browser Support

This library uses modern JavaScript features:
- ES Modules
- TextEncoder API
- URL API
- Headers API (for Fetch conversions)
- Request/Response APIs (optional)

Supported in all modern browsers (Chrome 61+, Firefox 60+, Safari 10.1+, Edge 79+).

## TypeScript

This library includes TypeScript definitions. See [TYPESCRIPT.md](./TYPESCRIPT.md) for usage examples.

## Examples

Two runnable, self-verifying scripts live under [`examples/`](./examples) —
see [`examples/README.md`](./examples/README.md) for what each one proves.
Run them all with `npm run examples`, or one with `npm run example:01`.

## Honest limitations

- **`curl.fromRequest()` writes for bash, zsh and ksh.** A value with a tab or
  another control character is written as `$'...'`, because a terminal would
  act on the character itself when you paste the command. `dash` (`sh` on
  Debian and Ubuntu) doesn't know `$'...'` and sends the wrong text. Run such
  a command with `bash -c`. NUL characters can't be passed to curl at all.
- **`curl.toRequest()` does not expand URL lists.** curl sends one request for
  each entry of `{a,b}` or `[1-3]` unless the command has `-g`; `toRequest()`
  returns one request, with the URL as written.
- **Paste a command made from someone else's request only in a UTF-8 locale.**
  In the `C` locale, bash 3.2 (macOS) reads letters such as `ü` as editing
  keys, which can end the quoted text, so what follows can run as a command.
  Running the command from a file or a program is not affected.
- **cURL parsing covers the common flag set, not curl's full option
  surface.** `curl.toRequest()` reads method (`-X`, `-I`), header, data
  (`-d`, `--data-ascii`, `--data-raw`, `--data-binary`, `--data-urlencode`,
  `--json`, `-G`), auth, user-agent, referer, cookie and `--url` flags,
  including bundled short flags (`-sSL`, `-XPOST`) and `$'...'` strings.
  `-F` only sets the `content-type`; the form fields are not kept. An
  `@file` value is never read: it stays in the body as written. Flags with no
  HTTP equivalent (`-o`, `-w`, `--proxy`, timeouts and so on) are skipped,
  and so is any unrecognized flag — a command using one parses without error
  but drops that flag's effect, and an unrecognized flag's value may be
  mistaken for the URL.
- **The `fetch()` source parser accepts literals only.**
  `fetch.parse(sourceText)` reads the shape browsers emit for "Copy as
  fetch" (string/number/boolean/null literals, objects, arrays, comments,
  trailing commas) without evaluating anything. A call that uses variables,
  function calls, template substitutions (`${...}`), `new Headers(...)`,
  `FormData`, or a non-string `body` is rejected with an error rather than
  guessed at. `detectType()` returns `'fetch'` for text that starts with a
  `fetch(` call (optionally prefixed by `const x =` / `await`).
- **Format conversions are lossy in one direction: HAR's richer metadata
  doesn't survive a round trip through the plain `HttpRequest`/
  `HttpResponse` shape.** `har.toRequest()`/`har.toResponse()` extract only
  the fields those two objects define (method, url, headers, body,
  httpVersion) — HAR-specific fields like `cookies[]`, `queryString[]`,
  `headersSize`, and timing data are read on the way *in* to build a HAR
  entry (`fromRequest`/`fromResponse`) but have no equivalent to round-trip
  back out through `toRequest`/`toResponse`.

## Family

| HTTP concern | Library | Status |
|---|---|---|
| Format conversion (HTTP string / HAR / cURL / fetch) | `@johnhenry/http-converter` (this package) | — |
| Structured Field Values (RFC 8941 & RFC 9651) | [`@johnhenry/http-fields`](https://github.com/johnhenry/http-fields) | published — sibling HTTP-spec library from the same author; no runtime dependency between them |

**`@johnhenry/prism`** (private repository), a live HTTP
request inspector/proxy, uses `allFormats`, `./curl`, `./har`, and `./body`
to render every captured request/response in multiple formats in its
dashboard.

## License

MIT
