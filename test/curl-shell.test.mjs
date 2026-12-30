// What curl.fromRequest writes, run by real shells and a real curl.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as curl from '../curl/index.mjs';
import * as fetch from '../fetch/index.mjs';
import * as har from '../har/index.mjs';

const has = (command, ...args) => process.platform !== 'win32' && spawnSync(command, args).status === 0;
const shells = ['sh', 'dash', 'bash', 'zsh'].filter((s) => has(s, '-c', 'exit 0'));
const run = (shell, command) => new Promise((resolve) => {
  execFile(shell, ['-c', command], { timeout: 20000, encoding: 'buffer' }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout }));
});
// The same with the command on standard input, where sh, dash and bash drop NUL characters.
const pipe = (shell, command) => new Promise((resolve) => {
  const child = execFile(shell, [], { timeout: 20000, encoding: 'buffer' }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout }));
  child.stdin.end(command + '\n');
});
// dash has no $'...', which fromRequest needs for control characters.
const hasEscapes = (shell) => spawnSync(shell, ['-c', "printf %s $'\\101'"]).stdout.toString() === 'A';
// Pastes each command into its own interactive shell in a pseudo-terminal.
const PASTE = `
import json, os, pty, select, signal, sys, time
argv, cwd, commands = json.load(sys.stdin)
env = {'PATH': os.environ['PATH'], 'HOME': cwd, 'TERM': 'xterm', 'LC_ALL': sys.argv[1], 'PS1': 'READY> ', 'HISTFILE': '/dev/null'}
def drain(sessions, seconds, done=lambda: False):
    end = time.time() + seconds
    while time.time() < end and not done():
        for fd in select.select(list(sessions), [], [], 0.05)[0]:
            try: sessions[fd] += os.read(fd, 65536)
            except OSError: sessions.pop(fd)
for n in range(0, len(commands), 20):
    batch, pids, sessions = commands[n:n + 20], [], {}
    for _ in batch:
        pid, fd = pty.fork()
        if pid == 0:
            os.chdir(cwd)
            os.execvpe(argv[0], argv, env)
        pids.append(pid); sessions[fd] = b''
    fds = list(sessions)
    drain(sessions, 15, lambda: all(b'READY> ' in out for out in sessions.values()))
    for fd in fds: os.write(fd, b"echo 'before'\\r")
    drain(sessions, 0.3)
    texts = [command.replace('\\n', '\\r').encode() + b'\\r' for command in batch]
    for i in range(0, max(map(len, texts)), 200):
        for fd, text in zip(fds, texts):
            if text[i:]: os.write(fd, text[i:i + 200])
        drain(sessions, 0.1)
    drain(sessions, 0.7)
    for pid, fd in zip(pids, fds): os.kill(pid, signal.SIGKILL); os.close(fd); os.waitpid(pid, 0)
`;
const paste = (shell, cwd, commands) => new Promise((resolve, reject) => {
  const flags = { bash: ['--norc', '--noprofile'], zsh: ['-f'] }[shell] ?? [];
  const locale = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const child = execFile('python3', ['-c', PASTE, locale], { timeout: 120000 }, (error) => error ? reject(error) : resolve());
  child.stdin.end(JSON.stringify([[shell, ...flags, '-i'], cwd, commands]));
});
// The arguments the shell gives to curl.
const argv = async (shell, command) => {
  const { stdout } = await run(shell, command.replace(/^curl/, `printf '%s\\0'`));
  return stdout.toString().split('\0').slice(0, -1);
};

const NASTY = [
  '-K/tmp/x', '-o/tmp/x', '--config=/tmp/x', '-', '', '=ls', 'a=b', '^a', '~root', '$HOME', '$(id)', '`id`', "a'b", "'; id; '", '"', '\\', 'a\\',
  '!!', '*', '?', '[a-z]*', '{a,b}', '#x', 'a;b', 'a&b', 'a|b', '<x', '>x', '%1', '@/etc/passwd', 'a b', 'a\nb', 'a\tb', 'é', '\u00a0', '%PATH%',
];

const CONTROL = Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).slice(1).concat('\x7f');

for (const shell of shells) {
  describe(`curl.fromRequest in ${shell}`, () => {
    test('control characters arrive as written, or at least run nothing in a shell without escapes', async () => {
      for (const c of CONTROL) {
        for (const text of [`a${c}b`, `${c}1'; echo x; '\\${c}`]) {
          const args = await argv(shell, await curl.fromRequest({ url: 'https://a.io', body: text, method: 'POST' }, { compressed: false }));
          assert.equal(args.length, 5);
          if (hasEscapes(shell)) assert.equal(args[4], text);
        }
      }
    });

    test('a pasted command runs nothing but curl', { skip: !has('python3', '-c', 'import pty') }, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'http-converter-'));
      try {
        writeFileSync(join(dir, 'only-one'), '');
        const commands = [];
        for (const c of [...CONTROL, '\0', '\r\n', '!!', '\n!!']) {
          for (const text of [`./only-one${c}touch marker\n`, `./only-one${c}; touch marker\n`]) {
            commands.push(await curl.fromRequest({ url: text, headers: { a: text }, body: text, method: 'POST' }));
          }
        }
        await paste(shell, dir, commands.map((command) => command.replace(/^curl/, 'true')));
        assert.equal(existsSync(join(dir, 'marker')), false);
        await paste(shell, dir, ['touch marker']); // control: pasting does run a command
        assert.equal(existsSync(join(dir, 'marker')), true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test('a URL, method, header value, body and proxy arrive as written, whatever they contain', async () => {
      for (const text of NASTY) {
        if (text.includes('\t') && !hasEscapes(shell)) continue;
        const command = await curl.fromRequest(
          { method: text, url: text, headers: { a: text }, body: text },
          { compressed: false, proxy: text }
        );
        const expected = ['-X', text, ...(/[{}[\]]/.test(text) ? ['-g'] : []), ...(text.startsWith('-') ? ['--url'] : []), text];
        expected.push('-H', text ? `a: ${text}` : 'a;');
        if (text) expected.push('--data-raw', text, '--proxy', text);
        assert.deepEqual(await argv(shell, command), expected, command);
      }
    });
  });

  test(`maxTime cannot add a command in ${shell}`, async () => {
    const command = await curl.fromRequest({ url: 'https://a.io' }, { compressed: false, maxTime: '1; echo x' });
    assert.deepEqual(await argv(shell, command), ['https://a.io', '--max-time', '1; echo x']);
  });

  describe(`curl.fromRequest in ${shell} with a real curl`, { skip: !has('curl', '--version') }, () => {
    let server, origin, dir, config;
    const seen = [];
    before(async () => {
      server = createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        seen.push({ method: request.method, url: request.url, headers: request.headers, body });
        response.end('ok');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${server.address().port}`;
      dir = mkdtempSync(join(tmpdir(), 'http-converter-'));
      config = join(dir, 'config');
      writeFileSync(config, `url = "${origin}/from-config"\n`);
    });
    after(() => {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const send = async (request) => {
      seen.length = 0;
      await run(shell, await curl.fromRequest(request, { maxTime: 5 }));
      return seen.splice(0);
    };

    test('the config file really makes curl send a request (control)', async () => {
      await run(shell, `curl -s -K${config}`);
      assert.deepEqual(seen.splice(0).map((r) => r.url), ['/from-config']);
    });

    test('a URL that starts with "-" is no option, also when it comes from a HAR file or fetch() text', async () => {
      const url = `-K${config}`;
      const requests = [
        { url },
        har.toRequest({ request: { method: 'GET', url, headers: [] } }),
        fetch.parse(`fetch(${JSON.stringify(url)})`),
      ];
      for (const request of requests) {
        assert.equal(request.url, url);
        assert.deepEqual(await send(request), []);
      }
    });

    test('NUL characters before the "-" of a URL do not make it an option, with the command on standard input', async () => {
      for (const nul of ['\0', '\0\0']) {
        const { request } = JSON.parse(JSON.stringify({ request: { method: 'GET', url: `${nul}-K${config}`, headers: [] } }));
        seen.length = 0;
        await pipe(shell, await curl.fromRequest(har.toRequest({ request }), { maxTime: 5 }));
        assert.deepEqual(seen.splice(0), []);
      }
    });

    test('NUL characters before the "@" of a header name do not make curl read a file, with the command on standard input', async () => {
      writeFileSync(join(dir, 'headers: x'), 'x-from-file: 1\n');
      for (const nul of ['\0', '\0\0']) {
        seen.length = 0;
        const command = await curl.fromRequest({ url: `${origin}/a`, headers: { [`${nul}@${dir}/headers`]: 'x' } }, { maxTime: 5 }).catch(() => null);
        if (command) await pipe(shell, command);
        assert.deepEqual(seen.splice(0).filter((r) => r.headers['x-from-file']), []);
        assert.equal(command, null);
      }
    });

    test('a command on standard input sends the request (control)', async () => {
      seen.length = 0;
      await pipe(shell, await curl.fromRequest({ url: `${origin}/a` }, { maxTime: 5 }));
      assert.deepEqual(seen.splice(0).map((r) => r.url), ['/a']);
    });

    test('a body that starts with "@" is sent as text', async () => {
      const [request] = await send({ method: 'POST', url: `${origin}/a`, body: `@${config}` });
      assert.equal(request.body, `@${config}`);
    });

    test('a method cannot add a command', async () => {
      const marker = join(dir, 'marker');
      await send({ method: `GET; touch ${marker};`, url: `${origin}/a` });
      assert.equal(has('test', '-e', marker), false);
    });

    test('brackets and braces in a URL send one request, to that URL', async () => {
      for (const path of ['/{a,b}', '/[1-3]', '/a?x[]=1&y={z}', '/[', '/}', '/a{b']) {
        assert.deepEqual((await send({ url: origin + path })).map((r) => r.url), [path]);
      }
      await run(shell, `curl -s '${origin}/{a,b}'`); // control: without -g curl sends two
      assert.deepEqual(seen.splice(0).map((r) => r.url), ['/a', '/b']);
    });

    test('a header with an empty value is sent', async () => {
      for (const value of ['', ' ', '  ']) {
        const [request] = await send({
          method: 'POST', url: `${origin}/a`, body: 'x',
          headers: { 'x-a': value, accept: value, 'user-agent': value, 'content-type': value, 'x-b': 'c' },
        });
        const { 'x-a': a, accept, 'user-agent': agent, 'content-type': type, 'x-b': b } = request.headers;
        assert.deepEqual([a, accept, agent, type, b, request.body], ['', '', '', '', 'c', 'x']);
      }
      const [{ headers }] = await send({ url: `${origin}/a`, headers: { 'x-a': ['', 'b', ''] } });
      assert.equal(headers['x-a'], ', b, ');
    });

    test('an ordinary request arrives', async () => {
      const [request] = await send({ method: 'PUT', url: `${origin}/a?b=c&d=%20`, headers: { 'x-a': "it's = $HOME" }, body: '{"a":"b\'c"}' });
      assert.deepEqual([request.method, request.url, request.headers['x-a'], request.body], ['PUT', '/a?b=c&d=%20', "it's = $HOME", '{"a":"b\'c"}']);
    });
  });
}

test('a control character is written as an escape, also in a header name, and read back', async () => {
  const request = { method: 'POST', url: 'https://a.io/\x15', headers: { 'a\x03': "it's\t\\" }, body: 'a\tb\nc\x7f' };
  const command = await curl.fromRequest(request, { compressed: false });
  assert.equal(command, "curl -X POST $'https://a.io/\\025' -H $'a\\003: it\\047s\\011\\134' --data-raw $'a\\011b\nc\\177'");
  assert.deepEqual(curl.toRequest(command), { ...request, httpVersion: '1.1' });
});

test('a header name that starts with "@" throws: curl would read the headers from a file', async () => {
  await assert.rejects(curl.fromRequest({ url: 'https://a.io', headers: { '@/etc/hosts': 'x' } }), /invalid header name "@\/etc\/hosts"/);
});

test('-g is written only for a URL with brackets or braces', async () => {
  assert.equal(await curl.fromRequest({ url: 'https://a.io/{a,b}' }, { compressed: false }), "curl -g 'https://a.io/{a,b}'");
  assert.equal(await curl.fromRequest({ url: 'https://a.io/a', headers: { a: '{b}' } }, { compressed: false }), "curl https://a.io/a -H 'a: {b}'");
});

test('a URL with brackets and an empty header are read back as they were', async () => {
  const request = { method: 'GET', url: 'https://a.io/[1-3]', headers: { 'x-a': '', 'x-b': 'c' }, body: null };
  const command = await curl.fromRequest(request);
  assert.equal(command, "curl -g 'https://a.io/[1-3]' -H 'x-a;' -H 'x-b: c' --compressed");
  assert.deepEqual(curl.toRequest(command), { ...request, httpVersion: '1.1' });
});

test('curl.toRequest reads "name:" as no header and "name;" as an empty one, as curl does', () => {
  assert.deepEqual(curl.toRequest("curl a.io -H 'Accept:' -H 'X-A: ' -H 'X-B;' -H 'x-c; d'").headers, { 'x-b': '' });
});
