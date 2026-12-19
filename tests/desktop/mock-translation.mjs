import { createServer } from 'node:http';

export async function startMockTranslation(translate = () => 'Mock translated paragraph') {
  const requests = [];
  const server = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || '{}');
    const text = String(body.messages?.at(-1)?.content || body.prompt || '');
    requests.push({ body, text });
    const content = await translate(text, body);
    if (body.stream) {
      const chunk = (delta, finish_reason) =>
        `data: ${JSON.stringify({
          id: 'desktop-smoke',
          object: 'chat.completion.chunk',
          created: 0,
          model: body.model,
          choices: [{ index: 0, delta, finish_reason }],
        })}\n\n`;
      response.setHeader('Content-Type', 'text/event-stream');
      response.end(
        chunk({ role: 'assistant', content }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n',
      );
      return;
    }
    const completion = {
      id: 'desktop-smoke',
      object: 'chat.completion',
      model: body.model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(completion));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  return {
    requests,
    values: { model: 'desktop-smoke-model', base_url: baseUrl },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
