import express from 'express';

// The ChatGPT Subscription account for a client without Electron's IPC (the NSH app):
// the same actions as `chatgptSubscription:*`, checked as Electron's main process checks them.
// `account` is `nsh/backend/chatgpt-account.mjs`'s: `signIn` answers once the browser can be
// sent to the authorization page (`url`), and the client polls `status` until it settles.
export function registerChatGPTAccountRoutes(app, account) {
  const base = '/api/chatgpt-subscription';
  const clientId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256;
  const run = (action) => async (req, res) => {
    try {
      res.json(await action(req));
    } catch (error) {
      res.status(400).json({ error: error?.message || 'ChatGPT Subscription request failed.' });
    }
  };
  app.get(
    `${base}/status`,
    run(() => account.status()),
  );
  app.post(
    `${base}/sign-in`,
    express.json({ limit: '4kb' }),
    run((req) => {
      const value = req.body?.clientId;
      if (value !== undefined && value !== null && value !== '' && !clientId(value))
        throw Error('Invalid ChatGPT sign-in request.');
      return account.signIn(value === undefined ? {} : { clientId: value || '' });
    }),
  );
  app.post(
    `${base}/cancel`,
    run(() => account.cancel()),
  );
  for (const [path, action] of [
    ['select', 'select'],
    ['sign-out', 'signOut'],
  ])
    app.post(
      `${base}/${path}`,
      express.json({ limit: '4kb' }),
      run((req) => {
        if (!clientId(req.body?.clientId)) throw Error('Invalid ChatGPT account.');
        return account[action](req.body.clientId);
      }),
    );
  app.get(
    `${base}/models`,
    run(() => account.models()),
  );
}
