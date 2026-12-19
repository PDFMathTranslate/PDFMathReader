import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReaderTasks } from '../../server/translation/reader-tasks.mjs';

const settle = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// Runs the real reader task scheduler in the test process. The renderer's requests for it are
// handed over here, and its own backend requests are answered by `backend(path, body, signal)`.
export async function startReaderTaskBridge(window, backend) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'pdfmathreader-task-bridge-'));
  const service = createReaderTasks({
    documents: { getEntry: (id) => ({ id }) },
    origin: () => 'http://reader-tasks.invalid',
    token: 'desktop-smoke',
    tempRoot,
    fetchImpl: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : {};
      return Response.json(await backend(new URL(url).pathname, body, options.signal));
    },
  });
  const run = (code) => window.webContents.executeJavaScript(code);
  let closed = false;

  async function answer({ method, path, body }) {
    const [, id, , number] = path.match(/^\/api\/reader-tasks(?:\/([^/]+)(\/pages\/(\d+))?)?$/);
    if (method === 'POST') return [202, { id: service.create(JSON.parse(body)).id }];
    if (method === 'DELETE') return [service.cancel(id) ? 204 : 404, null];
    const task = service.get(id);
    if (!task) return [404, { error: 'Reader task not found.' }];
    if (!number) return [200, service.status(task)];
    const page = service.page(id, Number(number));
    if (!page) return [404, { error: 'Page is not part of this reader task.' }];
    if (['queued', 'running'].includes(page.state)) return [202, { state: 'pending' }];
    if (page.state !== 'done') return [422, { error: page.error || 'Page failed.' }];
    return [200, JSON.parse(await readFile(page.resultPath, 'utf8'))];
  }

  const loop = (async () => {
    while (!closed) {
      const requests = await Promise.race([
        run('window.readerTaskRequests?.splice(0)||[]').catch(() => []),
        settle(1000).then(() => []),
      ]);
      for (const request of requests)
        void answer(request)
          .catch((error) => [error.status || 500, { error: error.message }])
          .then(([status, body]) =>
            run(`window.readerTaskReplies?.[${request.key}]?.(${status},${JSON.stringify(body)})`),
          )
          .catch(() => {});
      await settle(15);
    }
  })();

  return {
    // A reload drops the override, so install it again afterwards.
    install: () =>
      run(`(()=>{
        const original=window.fetch.bind(window);let key=0;
        window.readerTaskRequests=[];window.readerTaskReplies={};window.externalRequests=[];
        window.fetch=(input,options={})=>{
          const url=new URL(input?.url||String(input),location.href);
          if(url.origin!==location.origin){window.externalRequests.push(url.href);return Promise.reject(new Error('External request blocked'));}
          if(!url.pathname.startsWith('/api/reader-tasks'))return original(input,options);
          return new Promise(resolve=>{const id=++key;
            window.readerTaskReplies[id]=(status,body)=>{delete window.readerTaskReplies[id];resolve(new Response(status===204?null:JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}}));};
            window.readerTaskRequests.push({key:id,method:options.method||'GET',path:url.pathname,body:options.body||''});});
        };
        return true;
      })()`),
    close: async () => {
      closed = true;
      await loop;
      await service.close();
      await rm(tempRoot, { recursive: true, force: true });
    },
  };
}
