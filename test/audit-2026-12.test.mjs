import { describe, it } from 'node:test';
import assert from 'node:assert';
import * as http from '../index.mjs';

const { curl, har, fetch: fetchConv, string } = http;

describe('curl: multi-line commands', () => {
  it('parses its own pretty output', async () => {
    const command = await curl.fromRequest({ method: 'POST', url: 'https://a.io/u', body: 'x' }, { pretty: true });
    const request = curl.toRequest(command);
    assert.strictEqual(request.url, 'https://a.io/u');
    assert.strictEqual(request.method, 'POST');
    assert.strictEqual(request.body, 'x');
  });

  it('treats CRLF and in-double-quote line continuations as continuations', () => {
    const request = curl.toRequest('curl \\\r\n  -H "a: b\\\nc" \\\r\n  https://a.io');
    assert.strictEqual(request.url, 'https://a.io');
    assert.strictEqual(request.headers.a, 'bc');
  });
});

describe('curl: common flags', () => {
  it('skips the value of -o and other value-taking flags', () => {
    for (const command of [
      'curl -o out.txt https://a.io',
      'curl -sSLo out.txt https://a.io',
      'curl --output out.txt https://a.io',
      'curl -w "%{http_code}" https://a.io',
      'curl --proxy http://localhost:8080 https://a.io',
      'curl -x http://localhost:8080 https://a.io'
    ]) {
      assert.strictEqual(curl.toRequest(command).url, 'https://a.io', command);
    }
  });

  it('reads --json', () => {
    const request = curl.toRequest('curl --json \'{"a":1}\' https://a.io');
    assert.strictEqual(request.url, 'https://a.io');
    assert.strictEqual(request.method, 'POST');
    assert.strictEqual(request.body, '{"a":1}');
    assert.strictEqual(request.headers['content-type'], 'application/json');
    assert.strictEqual(request.headers.accept, 'application/json');
  });

  it('lets -H override the headers --json implies', () => {
    const request = curl.toRequest('curl -H "Content-Type: text/plain" --json 1 --json 2 https://a.io');
    assert.strictEqual(request.headers['content-type'], 'text/plain');
    assert.strictEqual(request.body, '12');
  });

  it('reads ANSI-C $\'...\' strings', () => {
    const request = curl.toRequest("curl $'https://a.io' -H $'x-a: it\\'s' --data-raw $'l1\\nl2\\t\\x21\\u00e9\\\\'");
    assert.strictEqual(request.url, 'https://a.io');
    assert.strictEqual(request.headers['x-a'], "it's");
    assert.strictEqual(request.body, 'l1\nl2\t!\u00e9\\');
  });

  it('reads attached short-flag values and -I', () => {
    assert.strictEqual(curl.toRequest('curl -XPOST https://a.io').method, 'POST');
    assert.strictEqual(curl.toRequest('curl -H"a: b" https://a.io').headers.a, 'b');
    assert.strictEqual(curl.toRequest('curl -I https://a.io').method, 'HEAD');
    assert.strictEqual(curl.toRequest('curl --head https://a.io').method, 'HEAD');
    assert.strictEqual(curl.toRequest('curl --url https://a.io').url, 'https://a.io');
  });

  it('joins repeated data flags with &', () => {
    assert.strictEqual(curl.toRequest('curl https://a.io -d a=1 -d b=2').body, 'a=1&b=2');
    assert.strictEqual(curl.toRequest('curl https://a.io --data-urlencode "a=x y" -d b=2').body, 'a=x%20y&b=2');
  });

  it('moves data into the query string with -G', () => {
    const request = curl.toRequest('curl -G https://a.io/s?z=0#top -d a=1 -d b=2');
    assert.strictEqual(request.method, 'GET');
    assert.strictEqual(request.url, 'https://a.io/s?z=0&a=1&b=2#top');
    assert.strictEqual(request.body, null);
  });

  it('keeps an explicit -X whatever the flag order', () => {
    assert.strictEqual(curl.toRequest('curl -X GET https://a.io -d a=1').method, 'GET');
    assert.strictEqual(curl.toRequest('curl -d a=1 -X PUT https://a.io').method, 'PUT');
  });
});

describe('curl: generated commands', () => {
  it('sends the body literally for every content type', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/json']) {
      const command = await curl.fromRequest({ method: 'POST', url: 'https://a.io', headers: { 'content-type': type }, body: '@name' });
      assert.ok(command.includes('--data-raw @name'), command);
    }
  });

  it('quotes a method that is not a plain word', async () => {
    const command = await curl.fromRequest({ method: 'A B;C', url: 'https://a.io' });
    assert.ok(command.startsWith("curl -X 'A B;C' "), command);
  });

  it('uses -I for HEAD', async () => {
    const command = await curl.fromRequest({ method: 'HEAD', url: 'https://a.io' });
    assert.ok(command.startsWith('curl -I https://a.io'), command);
    assert.strictEqual(curl.toRequest(command).method, 'HEAD');
  });

  it('keeps GET for a GET with a body', async () => {
    const command = await curl.fromRequest({ method: 'GET', url: 'https://a.io', body: 'x' });
    assert.ok(command.includes('-X GET'), command);
    assert.strictEqual(curl.toRequest(command).method, 'GET');
  });
});

describe('har', () => {
  it('reads the body of a native Response and keeps every set-cookie', async () => {
    const response = new Response('hello', {
      headers: [['set-cookie', 'a=1; Path=/'], ['set-cookie', 'b=2'], ['content-type', 'text/plain']]
    });
    const entry = await har.fromResponse(response);
    assert.strictEqual(entry.response.content.text, 'hello');
    assert.strictEqual(entry.response.content.size, 5);
    assert.strictEqual(entry.response.bodySize, 5);
    assert.deepStrictEqual(
      entry.response.headers.filter(h => h.name === 'set-cookie').map(h => h.value),
      ['a=1; Path=/', 'b=2']
    );
    assert.deepStrictEqual(entry.response.cookies.map(c => c.name).filter(n => n !== 'Path'), ['a', 'b']);
    assert.strictEqual(await response.text(), 'hello', 'caller can still read the response');
  });

  it('does not mistake text for base64', async () => {
    const entry = await har.fromResponse({ statusCode: 200, headers: {}, body: 'true' });
    assert.strictEqual(entry.response.content.encoding, undefined);
    assert.strictEqual(har.toResponse(entry).body, 'true');
  });

  it('parses form bodies with a bare % and +', async () => {
    const request = {
      method: 'POST',
      url: 'https://a.io',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'q=a+b&p=100%'
    };
    const entry = await har.fromRequest(request);
    assert.deepStrictEqual(entry.request.postData.params, [{ name: 'q', value: 'a b' }, { name: 'p', value: '100%' }]);
    await http.allFormats(request);
  });

  it('includes the required timings without a request', async () => {
    const entry = await har.fromResponse({ statusCode: 200, headers: {} }, null, { timings: { wait: 5 } });
    assert.deepStrictEqual(entry.timings, { send: 0, wait: 5, receive: 0 });
  });
});

describe('fetch', () => {
  it('createMockResponse handles null-body statuses', () => {
    for (const statusCode of [204, 205, 304]) {
      assert.strictEqual(fetchConv.createMockResponse({ statusCode, headers: {} }).status, statusCode);
    }
  });

  it('fromResponse accepts status as well as statusCode', () => {
    const response = fetchConv.fromResponse({ status: 404, headers: {} });
    assert.strictEqual(response.status, 404);
    assert.strictEqual(response.ok, false);
  });
});

describe('root exports', () => {
  it('exports getStatusPhrase', () => {
    assert.strictEqual(http.getStatusPhrase?.(404), 'Not Found');
  });
});

describe('string parser', () => {
  it('accepts *, hyphenated methods and HTTP/2 status lines', () => {
    assert.strictEqual(string.parse('OPTIONS * HTTP/1.1\r\n\r\n').url, '*');
    assert.strictEqual(string.parse('M-SEARCH /a HTTP/1.1\r\n\r\n').method, 'M-SEARCH');
    assert.strictEqual(http.detectType('OPTIONS * HTTP/1.1'), 'request');
    assert.strictEqual(http.detectType('M-SEARCH /a HTTP/1.1'), 'request');
    const response = string.parse('HTTP/2 200\r\n\r\n');
    assert.strictEqual(response.httpVersion, '2');
    assert.strictEqual(response.statusCode, 200);
  });
});

describe('repeated header names (#13)', () => {
  const lines = 'X-A: b\n'.repeat(60000);
  const timed = (fn) => {
    const start = performance.now();
    const result = fn();
    assert.ok(performance.now() - start < 5000, 'should take linear time');
    return result;
  };

  it('parseRequest is not quadratic', () => {
    const request = timed(() => string.parseRequest(`GET / HTTP/1.1\n${lines}`));
    assert.strictEqual(request.headers['x-a'].length, 60000);
  });

  it('parseResponse is not quadratic', () => {
    const response = timed(() => string.parseResponse(`HTTP/1.1 200 OK\n${lines}`));
    assert.strictEqual(response.headers['x-a'].length, 60000);
  });
});
