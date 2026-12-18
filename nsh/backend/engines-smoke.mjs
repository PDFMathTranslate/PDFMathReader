// Drives the Fast and Precise kernels through the backend's own routes,
// headless, the way the NSH app does: installs uv and the kernels when asked
// (`--install`), lists `/api/engines`, then translates one page of `--pdf`
// with each available kernel (`/api/math-page`, `/api/math-layout/:key`) and
// writes the translated pages next to `--out`.
//   node backend/engines-smoke.mjs --data-dir /tmp/pmr --install --pdf a.pdf --page 1
// `--service` is the `translationService` JSON (`{"id":"openai","values":{…}}`);
// `--stub` starts an OpenAI-compatible service on 127.0.0.1 that answers every
// request with the text it got, wrapped in `[zh]`, and uses it.
// `--stub-port 5288` runs that service on that port until killed, for GUI runs
// whose app points its OpenAI-compatible service at it; with `--data-dir` it
// also starts a backend and answers `GET /pmr-backend` with its
// `{ origin, token }`, which `tests/engines-harness.tsx` connects to.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startServer } from '../../server/index.mjs';

const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string' },
    'engines-dir': { type: 'string' },
    install: { type: 'boolean', default: false },
    engine: { type: 'string', multiple: true },
    pdf: { type: 'string' },
    page: { type: 'string', default: '1' },
    language: { type: 'string', default: 'zh' },
    service: { type: 'string' },
    stub: { type: 'boolean', default: false },
    'stub-port': { type: 'string' },
    out: { type: 'string' },
  },
});

const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

/** An OpenAI-compatible chat completions endpoint that echoes the user's
 * last message as `[zh] …`, so the pipeline runs without a real service. */
async function startStub(port = 0, published = null) {
  let calls = 0;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/pmr-backend') {
      res.writeHead(published ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(published ?? { error: 'No backend' }));
      return;
    }
    calls++;
    const request = body ? JSON.parse(body) : {};
    if (!req.url.endsWith('/chat/completions')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'stub' }] }));
      return;
    }
    const text = String(request.messages?.at(-1)?.content ?? '');
    // pdf2zh-next ends its prompt with the first marker, pdf2zh 1.9 wraps the text
    // in "Source Text: … Translated Text:".
    const marker = 'Now translate the following text:';
    const source = text.includes(marker)
      ? text.slice(text.lastIndexOf(marker) + marker.length)
      : text.includes('Source Text:')
        ? text.slice(text.lastIndexOf('Source Text:') + 12).replace(/\s*Translated Text:\s*$/, '')
        : text;
    const content = `[zh] ${source.trim()}`;
    const message = { role: 'assistant', content };
    if (request.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: message }] })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'stub',
        object: 'chat.completion',
        model: request.model ?? 'stub',
        choices: [{ index: 0, message, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, calls: () => calls, server };
}

const token = randomBytes(24).toString('hex');
const backend =
  values['data-dir'] &&
  (await startServer({
    port: 0,
    development: false,
    token,
    cacheDir: join(values['data-dir'], 'translations'),
    enginesRoot: values['engines-dir'] || join(values['data-dir'], 'engines'),
    appVersion: 'nsh-pilot',
  }));
if (values['stub-port']) {
  const stub = await startStub(
    Number(values['stub-port']),
    backend ? { origin: backend.origin, token } : null,
  );
  log('stub service at', stub.url, backend ? `backend at ${backend.origin}` : '');
  setInterval(() => log('stub calls', stub.calls()), 60_000);
  await new Promise(() => {});
}
if (!backend) throw Error('--data-dir is required');
const api = async (path, init = {}) => {
  const response = await fetch(backend.origin + path, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers, 'x-preview-token': token },
  });
  return response;
};
const json = async (path, init) => {
  const response = await api(path, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Error(`${path}: ${response.status} ${JSON.stringify(body)}`);
  return body;
};

let exitCode = 0;
const stub = values.stub ? await startStub() : null;
try {
  let state = await json('/api/engines');
  log('uv', JSON.stringify(state.uv));
  if (values.install) {
    if (!state.uv.available) {
      log('installing uv');
      log('uv', JSON.stringify(await json('/api/runtime/uv/install', { method: 'POST' })));
    }
    for (const id of values.engine ?? ['pdf_math_precise', 'pdf_math_fast']) {
      log('installing', id);
      const started = Date.now();
      try {
        const result = await json(`/api/engines/${id}/install`, { method: 'POST', body: '{}' });
        log(id, JSON.stringify(result), `${Math.round((Date.now() - started) / 1000)} s`);
      } catch (error) {
        exitCode = 1;
        log(id, 'install failed:', error.message);
      }
    }
    state = await json('/api/engines');
  }
  for (const engine of state.engines) log('engine', JSON.stringify(engine));
  const catalogs = {};
  for (const engine of state.engines) {
    if (engine.id === 'pdf_inspector' || !engine.available) continue;
    catalogs[engine.id] = await json(`/api/engines/${engine.id}/services`).catch((error) => {
      log(engine.id, 'services failed:', error.message);
      return { services: [] };
    });
    const openai = catalogs[engine.id].services?.find((service) => service.id === 'openai');
    log(engine.id, 'openai fields', JSON.stringify(openai?.fields ?? null));
  }
  /** The stub's settings under the kernel's own field ids. */
  const stubSelection = (engine) => {
    const fields = catalogs[engine]?.services?.find((service) => service.id === 'openai')?.fields;
    const values = {};
    for (const field of fields ?? []) {
      if (/api_key|^key$/i.test(field.id)) values[field.id] = 'stub';
      else if (/base_url|url/i.test(field.id)) values[field.id] = stub.url;
      else if (/model/i.test(field.id)) values[field.id] = 'stub';
    }
    return { id: 'openai', values };
  };
  if (values.pdf) {
    const pdf = await readFile(values.pdf);
    const { id: documentId } = await json('/api/documents', {
      method: 'POST',
      headers: { 'content-type': 'application/pdf' },
      body: pdf,
    });
    const chosen = values.service ? JSON.parse(values.service) : undefined;
    const out = values.out ?? join(values['data-dir'], 'smoke');
    await mkdir(out, { recursive: true });
    for (const engine of state.engines) {
      if (engine.id === 'pdf_inspector' || !engine.available) continue;
      if (values.engine && !values.engine.includes(engine.id)) continue;
      const translationService = stub ? stubSelection(engine.id) : chosen;
      const started = Date.now();
      const query = new URLSearchParams({
        engine: engine.id,
        page: values.page,
        language: values.language,
        threads: '4',
        pageLimit: '1',
      });
      const response = await api(`/api/math-page?${query}`, {
        method: 'POST',
        body: JSON.stringify({ documentId, translationService, cacheOnly: false }),
      });
      const seconds = Math.round((Date.now() - started) / 1000);
      if (!response.ok) {
        exitCode = 1;
        log(engine.id, 'math-page', response.status, await response.text(), `${seconds} s`);
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const file = join(out, `${engine.id}-page${values.page}.pdf`);
      await writeFile(file, bytes);
      const key = response.headers.get('x-layout-key');
      const layout = await json(`/api/math-layout/${encodeURIComponent(key)}`);
      const paragraphs = layout.paragraphs ?? [];
      log(
        engine.id,
        `math-page ${bytes.length} bytes -> ${file}`,
        `cache ${response.headers.get('x-translation-cache')}`,
        `model ${response.headers.get('x-translation-model')}`,
        `${paragraphs.length} paragraphs`,
        `${seconds} s`,
      );
      if (paragraphs[0]) log(engine.id, 'first paragraph', JSON.stringify(paragraphs[0]));
    }
    if (stub) log('stub calls', stub.calls());
  }
} catch (error) {
  exitCode = 1;
  log('failed:', error.stack ?? error.message);
} finally {
  stub?.server.close();
  await backend.close?.();
  process.exit(exitCode);
}
