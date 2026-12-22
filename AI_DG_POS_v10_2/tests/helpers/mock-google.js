'use strict';
const http = require('http');
const { freePort } = require('./harness');

// Behaves like the parts of Google's OAuth 2.0 and Gmail API used by the app.
async function startMockGoogle() {
  const port = await freePort();
  const state = {
    sent: [],          // { to, subject, raw (decoded MIME text), attachments }
    failNextSends: 0,  // number of upcoming send calls to answer with HTTP 500
    refreshGrants: 0,
    codes: new Set(['good-code']),
    accessTokens: new Set(),
    lastCodeVerifier: null,
    revokeRefresh: false,
  };
  let counter = 0;

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = new URLSearchParams(body);
        if (form.get('client_id') !== 'test-client' || form.get('client_secret') !== 'test-secret') return json(401, { error: 'invalid_client' });
        if (form.get('grant_type') === 'authorization_code') {
          if (!state.codes.has(form.get('code'))) return json(400, { error: 'invalid_grant' });
          state.lastCodeVerifier = form.get('code_verifier');
          const access = `AT-${++counter}`;
          state.accessTokens.add(access);
          return json(200, { access_token: access, refresh_token: 'RT-test-1', expires_in: 3599, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/gmail.send' });
        }
        if (form.get('grant_type') === 'refresh_token') {
          if (state.revokeRefresh || form.get('refresh_token') !== 'RT-test-1') return json(400, { error: 'invalid_grant' });
          state.refreshGrants++;
          const access = `AT-${++counter}`;
          state.accessTokens.add(access);
          return json(200, { access_token: access, expires_in: 3599, token_type: 'Bearer' });
        }
        return json(400, { error: 'unsupported_grant_type' });
      }
      const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (!state.accessTokens.has(auth)) return json(401, { error: { code: 401, message: 'Invalid Credentials' } });
      if (req.method === 'GET' && url.pathname === '/gmail/v1/users/me/profile') {
        return json(200, { emailAddress: 'shop@example.com', messagesTotal: state.sent.length });
      }
      if (req.method === 'POST' && url.pathname === '/gmail/v1/users/me/messages/send') {
        if (state.failNextSends > 0) { state.failNextSends--; return json(500, { error: 'backend' }); }
        const { raw } = JSON.parse(body || '{}');
        const mime = Buffer.from(raw, 'base64url').toString('utf8');
        const headerEnd = mime.indexOf('\r\n\r\n');
        const headers = mime.slice(0, headerEnd);
        const subject = (headers.match(/^Subject: (.*)$/m) || [])[1] || '';
        const to = (headers.match(/^To: (.*)$/m) || [])[1] || '';
        const attachments = [...mime.matchAll(/(?:file)?name="?([^";\r\n]+\.[A-Za-z0-9]{2,5})"?/g)].map(m => m[1]);
        const id = `msg-${state.sent.length + 1}`;
        state.sent.push({ id, to, subject, raw: mime, attachments });
        return json(200, { id, threadId: id, labelIds: ['SENT'] });
      }
      return json(404, { error: 'not found' });
    });
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise(r => server.close(r)),
  };
}

module.exports = { startMockGoogle };
