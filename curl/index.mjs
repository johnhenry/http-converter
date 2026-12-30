// cURL command conversion
import { normalizeHeaders } from '../core/utils.mjs';
import { appendHeader } from '../core/append-header.mjs';

/**
 * Convert HTTP request to cURL command
 * @param {Object|Request} request - HTTP request object or native Request
 * @param {Object} options - Conversion options
 * @returns {Promise<string>} cURL command
 * @example
 * await fromRequest({ method: 'POST', url: 'https://api.com', headers: {}, body: '{}' })
 * // Returns: curl -X POST 'https://api.com' -H 'content-type: application/json' --data-raw '{}'
 */
export const fromRequest = async (request, options = {}) => {
  // Handle native Request object
  if (request instanceof Request) {
    return fromRequestAsync(request, options);
  }

  return fromRequestSync(request, options);
};

const fromRequestAsync = async (request, options) => {
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  const body = request.body ? await request.text() : null;

  return fromRequestSync({
    method: request.method,
    url: request.url,
    headers,
    body
  }, options);
};

const fromRequestSync = (request, options = {}) => {
  const {
    pretty = false,
    compressed = true,
    verbose = false,
    followRedirects = false,
    insecure = false,
    maxTime = null,
    proxy = null
  } = options;

  const parts = ['curl'];
  const { method = 'GET', url, headers = {}, body } = request;
  
  // Verbose flag
  if (verbose) {
    parts.push('-v');
  }
  
  // Method. GET is implied only without a body (--data-raw would make it POST),
  // and -X HEAD would leave curl waiting for a body, so use -I for HEAD.
  if (String(method).toUpperCase() === 'HEAD' && !body) {
    parts.push('-I');
  } else if (method !== 'GET' || body) {
    parts.push('-X ' + quoteArg(method));
  }

  // curl reads {a,b} and [1-3] in a URL as a list and sends one request for
  // each entry; -g (--globoff) turns that off.
  if (/[{}[\]]/.test(String(url))) {
    parts.push('-g');
  }

  // URL. One that starts with "-" would be read as an option, and -K, -o and
  // others read or write local files; as the value of --url it is only a URL.
  // A NUL in front counts too: sh and bash drop it when they read the command
  // from a file or standard input.
  parts.push((/^\0*-/.test(String(url)) ? '--url ' : '') + quoteArg(url));

  // Headers
  const normalizedHeaders = normalizeHeaders(headers);
  for (const [name, value] of Object.entries(normalizedHeaders)) {
    // curl reads the headers from a file when the value of -H starts with "@",
    // and has no way to send such a name (which HTTP does not allow either).
    if (/^\0*@/.test(name)) {
      throw new Error(`Cannot write a cURL command: invalid header name ${JSON.stringify(name)}`);
    }
    for (const v of Array.isArray(value) ? value : [value]) {
      // curl reads "name:" with nothing but white space after it as "do not
      // send this header"; "name;" sends it with an empty value.
      parts.push('-H ' + quoteArg(/^[ \t-\r]*$/.test(String(v)) ? `${name};` : `${name}: ${v}`));
    }
  }

  // Body handling. --data-raw sends the text as is; the other data flags read
  // a local file when the value starts with "@".
  if (body) {
    parts.push('--data-raw ' + quoteArg(body));
  }

  // Additional options
  if (compressed && !normalizedHeaders['accept-encoding']) {
    parts.push('--compressed');
  }

  if (followRedirects) {
    parts.push('-L');
  }

  if (insecure) {
    parts.push('-k');
  }

  if (maxTime) {
    parts.push('--max-time ' + quoteArg(maxTime));
  }

  if (proxy) {
    parts.push('--proxy ' + quoteArg(proxy));
  }
  
  // Format output
  if (pretty) {
    return parts.join(' \\\n  ');
  }
  
  return parts.join(' ');
};

/**
 * Parse cURL command to HTTP request
 * @param {string} curlCommand - cURL command string
 * @returns {Object} HTTP request object
 * @throws {Error} If the input isn't a recognizable cURL command, a flag is
 *   missing its required value, or a quoted argument is unterminated.
 * @example
 * toRequest("curl -X POST 'https://api.com' -H 'Content-Type: application/json' -d '{}'")
 * // Returns: { method: 'POST', url: 'https://api.com', headers: {...}, body: '{}' }
 */
export const toRequest = (curlCommand) => {
  if (typeof curlCommand !== 'string' || !/^\s*curl\b/i.test(curlCommand)) {
    throw new Error('Invalid cURL command: input must start with "curl"');
  }

  const args = parseCurlCommand(curlCommand);
  const request = {
    method: 'GET',
    url: '',
    httpVersion: '1.1',
    headers: {},
    body: null
  };

  // Requires the value that follows a flag, throwing a clear error instead
  // of silently producing `undefined` or crashing deeper in the call stack.
  const requireValue = (i, flag) => {
    const value = args[i];
    if (value === undefined) {
      throw new Error(`Invalid cURL command: ${flag} is missing its required value`);
    }
    return value;
  };

  let explicitMethod = null;
  let headOnly = false;
  let dataAsQuery = false;
  let hasForm = false;
  let isJson = false;
  const data = []; // body pieces, each including its separator
  const addData = (value) => data.push(data.length ? `&${value}` : value);

  let i = 0;
  while (i < args.length) {
    const arg = args[i];

    // Split bundled short flags and attached values: -sSLo, -XPOST, -H"a: b"
    if (/^-[^-]./s.test(arg)) {
      const split = [];
      for (let j = 1; j < arg.length; j++) {
        split.push('-' + arg[j]);
        if (SHORT_FLAGS_WITH_VALUE.includes(arg[j])) {
          if (j + 1 < arg.length) split.push(arg.slice(j + 1));
          break;
        }
      }
      args.splice(i, 1, ...split);
      continue;
    }

    switch (arg) {
      case '-X':
      case '--request':
        explicitMethod = requireValue(++i, arg);
        break;

      case '-H':
      case '--header': {
        const header = requireValue(++i, arg);
        const colonIndex = header.indexOf(':');
        if (colonIndex > -1) {
          const name = header.substring(0, colonIndex).trim();
          const value = header.substring(colonIndex + 1).trim();
          // "name:" sends no such header, not an empty one
          if (value) appendHeader(request.headers, name.toLowerCase(), value);
        } else if (/^[^;]+;$/.test(header)) {
          // "name;" sends the header with an empty value
          appendHeader(request.headers, header.slice(0, -1).trim().toLowerCase(), '');
        }
        break;
      }

      case '-d':
      case '--data':
      case '--data-ascii':
      case '--data-raw':
      case '--data-binary':
        addData(requireValue(++i, arg));
        break;

      case '--json':
        // Repeated --json values are concatenated with no separator
        data.push(requireValue(++i, arg));
        isJson = true;
        break;

      case '--data-urlencode': {
        const value = requireValue(++i, arg);
        // Handle name=value format
        const eqIndex = value.indexOf('=');
        addData(eqIndex > -1
          ? `${encodeURIComponent(value.substring(0, eqIndex))}=${encodeURIComponent(value.substring(eqIndex + 1))}`
          : encodeURIComponent(value));
        break;
      }

      case '-G':
      case '--get':
        dataAsQuery = true;
        break;

      case '-I':
      case '--head':
        headOnly = true;
        break;

      case '--url':
        request.url = requireValue(++i, arg);
        break;

      case '-F':
      case '--form':
        // Form field - would need multipart handling
        // For now, just note it in headers
        requireValue(++i, arg); // Validate presence; value itself isn't used yet
        request.headers['content-type'] = 'multipart/form-data';
        hasForm = true;
        break;

      case '-u':
      case '--user': {
        // Basic auth
        const auth = requireValue(++i, arg);
        const authHeader = 'Basic ' + btoa(auth);
        request.headers.authorization = authHeader;
        break;
      }

      case '-A':
      case '--user-agent':
        request.headers['user-agent'] = requireValue(++i, arg);
        break;

      case '-e':
      case '--referer':
        request.headers.referer = requireValue(++i, arg);
        break;

      case '-b':
      case '--cookie':
        request.headers.cookie = requireValue(++i, arg);
        break;

      case '-L':
      case '--location':
      case '-v':
      case '--verbose':
      case '-s':
      case '--silent':
      case '-k':
      case '--insecure':
      case '--compressed':
      case '-g':
      case '--globoff':
        // These are flags, no value to consume
        break;

      default:
        if (IGNORED_FLAGS_WITH_VALUE.has(arg)) {
          requireValue(++i, arg); // Has no equivalent in an HTTP request
        } else if (!arg.startsWith('-') && !request.url) {
          // If it doesn't start with -, it's likely the URL
          request.url = arg;
        }
        break;
    }

    i++;
  }

  const hasBody = data.length > 0 || hasForm;
  request.method = explicitMethod
    ?? (headOnly ? 'HEAD' : hasBody && !dataAsQuery ? 'POST' : 'GET');
  if (data.length > 0 && !dataAsQuery) {
    request.body = data.join('');
  }
  if (isJson) {
    // --json implies these unless -H gave them
    request.headers['content-type'] ||= 'application/json';
    request.headers.accept ||= 'application/json';
  }

  if (!request.url) {
    throw new Error('Invalid cURL command: no URL found');
  }

  // Ensure URL has protocol
  if (!request.url.match(/^https?:\/\//)) {
    request.url = 'https://' + request.url;
  }

  // -G sends the data in the query string instead of the body
  if (dataAsQuery && data.length > 0) {
    const [base, ...fragment] = request.url.split('#');
    const separator = base.includes('?') ? '&' : '?';
    request.url = [base + separator + data.join(''), ...fragment].join('#');
  }

  return request;
};

// Short flags that take a value, for splitting bundles such as -sSLo
const SHORT_FLAGS_WITH_VALUE = 'XHdFuAebmowxcDEKTrCyYzQPU';

// Flags whose value has to be consumed so that it is not read as the URL
const IGNORED_FLAGS_WITH_VALUE = new Set([
  '-m', '--max-time', '--connect-timeout', '-o', '--output', '-w', '--write-out',
  '-x', '--proxy', '-U', '--proxy-user', '-c', '--cookie-jar', '-D', '--dump-header',
  '-E', '--cert', '--key', '--cacert', '--capath', '-K', '--config', '-T', '--upload-file',
  '-r', '--range', '-C', '--continue-at', '-y', '--speed-time', '-Y', '--speed-limit',
  '-z', '--time-cond', '-Q', '--quote', '-P', '--ftp-port', '--limit-rate', '--retry',
  '--retry-delay', '--retry-max-time', '--resolve', '--connect-to', '--max-redirs'
]);

const ANSI_C_SIMPLE = {
  a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t',
  v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?'
};

const ANSI_C_ESCAPE = /\\(?:([abeEfnrtv\\'"?])|([0-7]{1,3})|x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|c([^'])|[\s\S])/y;

// Length of a backslash-newline pair starting at `i`, or 0 if there is none
const lineContinuationLength = (command, i) => {
  if (command[i] !== '\\') return 0;
  if (command[i + 1] === '\n') return 2;
  return command[i + 1] === '\r' && command[i + 2] === '\n' ? 3 : 0;
};

/**
 * Parse cURL command into arguments, following POSIX-shell-like quoting
 * rules: single quotes are fully literal, double quotes allow \\, \", \$
 * and \` escapes, $'...' takes ANSI-C escapes, a backslash outside quotes
 * escapes the next character, and a backslash before a newline (outside
 * quotes or inside double quotes) continues the line. Adjacent quoted/unquoted runs (e.g. `-H"foo"` or the common
 * `'it'\''s'` escaped-apostrophe pattern) are concatenated into one
 * argument, matching real shell word-splitting.
 * @param {string} command - cURL command string
 * @returns {Array<string>} Parsed arguments (with the leading `curl` removed)
 * @throws {Error} If a quoted string is never closed
 */
const parseCurlCommand = (command) => {
  const args = [];
  let current = '';
  let hasCurrent = false;
  let i = 0;
  const len = command.length;

  while (i < len) {
    const ch = command[i];

    if (/\s/.test(ch)) {
      if (hasCurrent) {
        args.push(current);
        current = '';
        hasCurrent = false;
      }
      i++;
      continue;
    }

    if (ch === "'") {
      hasCurrent = true;
      const start = i;
      i++;
      while (i < len && command[i] !== "'") {
        current += command[i];
        i++;
      }
      if (i >= len) {
        throw new Error(`Invalid cURL command: unterminated single-quoted string starting at index ${start}`);
      }
      i++; // consume closing quote
      continue;
    }

    if (ch === '"') {
      hasCurrent = true;
      const start = i;
      i++;
      let closed = false;
      while (i < len) {
        if (command[i] === '"') {
          closed = true;
          i++;
          break;
        }
        const continuation = lineContinuationLength(command, i);
        if (continuation) {
          i += continuation;
        } else if (command[i] === '\\' && i + 1 < len && '"\\$`'.includes(command[i + 1])) {
          current += command[i + 1];
          i += 2;
        } else {
          current += command[i];
          i++;
        }
      }
      if (!closed) {
        throw new Error(`Invalid cURL command: unterminated double-quoted string starting at index ${start}`);
      }
      continue;
    }

    if (ch === '$' && command[i + 1] === "'") {
      hasCurrent = true;
      const start = i;
      i += 2;
      while (i < len && command[i] !== "'") {
        if (command[i] === '\\' && i + 1 < len) {
          ANSI_C_ESCAPE.lastIndex = i;
          const [match, simple, octal, hex, u4, u8, control] = ANSI_C_ESCAPE.exec(command);
          const code = octal ? parseInt(octal, 8) : parseInt(hex ?? u4 ?? u8, 16);
          if (simple) current += ANSI_C_SIMPLE[simple];
          else if (control) current += String.fromCharCode(control.charCodeAt(0) & 0x1f);
          else if (code <= 0x10ffff) current += String.fromCodePoint(code);
          else current += match; // unknown escape: kept as written
          i += match.length;
        } else {
          current += command[i];
          i++;
        }
      }
      if (i >= len) {
        throw new Error(`Invalid cURL command: unterminated $'...' string starting at index ${start}`);
      }
      i++; // consume closing quote
      continue;
    }

    const continuation = lineContinuationLength(command, i);
    if (continuation) {
      i += continuation;
      continue;
    }

    if (ch === '\\' && i + 1 < len) {
      current += command[i + 1];
      hasCurrent = true;
      i += 2;
      continue;
    }

    current += ch;
    hasCurrent = true;
    i++;
  }

  if (hasCurrent) {
    args.push(current);
  }

  // Skip 'curl' command itself
  if (args[0] === 'curl') {
    args.shift();
  }

  return args;
};

/**
 * Quote argument for shell if needed
 * @param {string} arg - Argument to quote
 * @returns {string} Quoted argument
 */
const quoteArg = (arg) => {
  const text = String(arg);
  // Only text that no shell gives a meaning stays bare. An empty argument
  // needs quotes too, or the next one takes its place.
  if (/^[\w./:@%+,-]+$/.test(text)) {
    return text;
  }
  // A terminal acts on control characters when the command is pasted: Ctrl-U
  // clears the line, opening quote included, and a tab completes a file name
  // and closes the quote. They are written as escapes, and so are quotes and
  // backslashes then: a shell without $'...' (dash) sends the wrong text, but
  // runs nothing. A line break does no harm inside quotes.
  /* eslint-disable no-control-regex */
  if (/[\x01-\x09\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
    return "$'" + text.replace(/[\x01-\x09\x0b\x0c\x0e-\x1f\x7f'\\]/g,
      (c) => '\\' + c.charCodeAt(0).toString(8).padStart(3, '0')) + "'";
  }
  /* eslint-enable no-control-regex */
  // Escape single quotes and wrap in single quotes
  return "'" + text.replace(/'/g, "'\\''") + "'";
};

/**
 * Convert cURL command to fetch() call code
 * @param {string} curlCommand - cURL command
 * @returns {string} JavaScript fetch() code
 * @example
 * toFetchCode("curl -X POST 'https://api.com' -d '{}'")
 * // Returns: fetch('https://api.com', { method: 'POST', body: '{}' })
 */
export const toFetchCode = (curlCommand) => {
  const request = toRequest(curlCommand);
  const { url, method, headers, body } = request;
  
  const options = {};
  
  if (method !== 'GET') {
    options.method = method;
  }
  
  if (Object.keys(headers).length > 0) {
    options.headers = headers;
  }
  
  if (body) {
    options.body = body;
  }
  
  const optionsStr = Object.keys(options).length > 0
    ? ',\n  ' + JSON.stringify(options, null, 2).replace(/\n/g, '\n  ')
    : '';

  return `fetch(${JSON.stringify(url)}${optionsStr})`;
};
