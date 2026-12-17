// The NSH app's ChatGPT Subscription account against a stubbed OpenAI issuer (no real account):
// sign-in through the routes, the encrypted file, models and sign-out.
// Run: node --test backend/chatgpt-account.test.mjs (inside nsh/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { registerChatGPTAccountRoutes } from '../../server/http/chatgpt-account-routes.mjs';
import { createChatGPTAccount, keySafeStorage } from './chatgpt-account.mjs';

const issuer = 'https://auth.openai.com';
const scopes =
  'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct api.model.read api.responses.write';

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

class CallbackServer extends EventEmitter {
  constructor(handler, port) {
    super();
    Object.assign(this, { handler, port });
  }
  listen() {
    queueMicrotask(() => this.emit('listening'));
  }
  address() {
    return { address: '127.0.0.1', family: 'IPv4', port: this.port };
  }
  close(callback) {
    queueMicrotask(() => callback?.());
  }
  dispatch(url) {
    return new Promise((resolve) => {
      const response = {
        statusCode: 200,
        headers: {},
        setHeader: (name, value) => (response.headers[name] = value),
        end: (body = '') => resolve({ status: response.statusCode, body }),
      };
      this.handler({ method: 'GET', url }, response);
    });
  }
}

/** A stub issuer: discovery, keys, tokens for whatever client asks, models and revocation. */
function issuerStub() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ format: 'jwk' });
  const servers = [];
  const revoked = [];
  let nonce = '';
  const idToken = (clientId) => {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = `${part({ alg: 'RS256', kid: 'k', typ: 'JWT' })}.${part({
      iss: issuer,
      aud: clientId,
      sub: `subject-${clientId}`,
      email: 'reader@example.test',
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })}`;
    const signer = createSign('RSA-SHA256');
    signer.update(input);
    return `${input}.${signer.sign(privateKey).toString('base64url')}`;
  };
  const fetcher = async (url, options = {}) => {
    if (url === `${issuer}/.well-known/openid-configuration`)
      return json({
        issuer,
        authorization_endpoint: `${issuer}/api/accounts/authorize`,
        token_endpoint: `${issuer}/api/accounts/oauth/token`,
        revocation_endpoint: `${issuer}/api/accounts/oauth/revoke`,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
      });
    if (url === `${issuer}/.well-known/jwks.json`)
      return json({ keys: [{ ...key, kid: 'k', alg: 'RS256', use: 'sig' }] });
    if (url === `${issuer}/api/accounts/oauth/token`) {
      const form = new URLSearchParams(options.body);
      const clientId = form.get('client_id');
      return json({
        access_token: `access-${clientId}`,
        refresh_token: `refresh-${clientId}`,
        id_token: idToken(clientId),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: scopes,
      });
    }
    if (url === `${issuer}/api/accounts/oauth/revoke`) {
      revoked.push(new URLSearchParams(options.body).get('token'));
      return new Response('', { status: 200 });
    }
    if (url === 'https://api.openai.com/v1/models')
      return json({
        models: [{ slug: 'visible-model', display_name: 'Visible', visibility: 'list' }],
      });
    if (url === 'https://api.openai.com/v1/responses') {
      const event = (value) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
      return new Response(
        event({ type: 'response.output_text.delta', delta: 'Bonjour' }) +
          event({ type: 'response.completed', response: { model: 'visible-model' } }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }
    throw Error(`unexpected URL ${url}`);
  };
  let port = 42000;
  const serverFactory = (handler) => {
    const server = new CallbackServer(handler, port++);
    servers.push(server);
    return server;
  };
  return { fetcher, serverFactory, servers, revoked, setNonce: (value) => (nonce = value) };
}

async function serve(account) {
  const app = express();
  registerChatGPTAccountRoutes(app, account);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const response = await fetch(`${origin}/api/chatgpt-subscription/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('the storage key encrypts and only the same key decrypts', () => {
  const key = randomBytes(32);
  const sealed = keySafeStorage(key).encryptString('secret tokens');
  assert.ok(!sealed.toString('latin1').includes('secret tokens'));
  assert.equal(keySafeStorage(key).decryptString(sealed), 'secret tokens');
  assert.throws(() => keySafeStorage(randomBytes(32)).decryptString(sealed));
  assert.equal(keySafeStorage(null).isEncryptionAvailable(), false);
});

test('sign-in through the routes, models, restart with the key, sign-out', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pmr-chatgpt-'));
  const path = join(folder, 'chatgpt-subscription.enc');
  const key = randomBytes(32);
  const stub = issuerStub();
  try {
    const account = await createChatGPTAccount({ path, key, ...stub });
    const http = await serve(account);
    let state = await http.call('status');
    assert.equal(state.body.signedIn, false);
    assert.equal(state.body.storageAvailable, true);
    assert.equal((await http.call('sign-in', { clientId: 'x'.repeat(300) })).status, 400);

    const started = await http.call('sign-in', {});
    assert.equal(started.status, 200);
    const authorization = new URL(started.body.url);
    assert.equal(authorization.origin, issuer);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal((await http.call('status')).body.pending, true);
    assert.equal((await http.call('status')).body.authUrl, started.body.url);

    stub.setNonce(authorization.searchParams.get('nonce'));
    const callback = new URL(authorization.searchParams.get('redirect_uri'));
    callback.searchParams.set('code', 'authorization-code');
    callback.searchParams.set('state', authorization.searchParams.get('state'));
    callback.searchParams.set('client_id', 'oaiapp_nsh');
    const answer = await stub.servers[0].dispatch(`${callback.pathname}${callback.search}`);
    assert.equal(answer.status, 200);
    for (let tries = 0; tries < 100 && !state.body.signedIn; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      state = await http.call('status');
    }
    assert.equal(state.body.signedIn, true, JSON.stringify(state.body));
    assert.equal(state.body.pending, false);
    assert.equal(state.body.accounts[0].email, 'reader@example.test');
    const clientId = state.body.activeClientId;
    assert.equal(clientId, 'oaiapp_nsh');

    const saved = await readFile(path);
    assert.ok(!saved.toString('latin1').includes('access-'), 'tokens are encrypted on disk');
    const models = await http.call('models');
    assert.deepEqual(
      models.body.map((model) => model.slug),
      ['visible-model'],
    );
    const completion = await account.service.complete(
      { model: 'visible-model', messages: [{ role: 'user', content: 'Hello' }] },
      undefined,
      { clientId },
    );
    assert.match(JSON.stringify(completion), /Bonjour/);
    await http.close();
    await account.close();

    const reopened = await createChatGPTAccount({ path, key, ...issuerStub() });
    assert.equal(reopened.status().signedIn, true);
    await reopened.close();
    const wrongKey = await createChatGPTAccount({ path, key: randomBytes(32), ...issuerStub() });
    assert.equal(wrongKey.status().signedIn, false);
    assert.notEqual(wrongKey.status().error, '');
    await wrongKey.close();

    const again = await createChatGPTAccount({ path, key, ...stub });
    const http2 = await serve(again);
    const out = await http2.call('sign-out', { clientId });
    assert.equal(out.status, 200);
    assert.equal(out.body.signedIn, false);
    assert.ok(stub.revoked.length > 0, 'sign-out revokes the tokens');
    await http2.close();
    await again.close();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('cancel ends a pending sign-in', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pmr-chatgpt-'));
  try {
    const account = await createChatGPTAccount({
      path: join(folder, 'state.enc'),
      key: randomBytes(32),
      ...issuerStub(),
    });
    const started = await account.signIn({});
    assert.ok(started.url);
    assert.equal(account.status().pending, true);
    const after = await account.cancel();
    assert.equal(after.pending, false);
    await account.close();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
