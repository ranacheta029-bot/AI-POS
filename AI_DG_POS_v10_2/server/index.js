'use strict';
const { createServer } = require('./app');

// Starts the server and returns a handle. Port 0 picks a free port (used by tests and the desktop app).
async function start(overrides = {}) {
  const srv = createServer(overrides);
  const port = await srv.listen();
  const publicUrl = new URL(srv.cfg.publicOrigin);
  publicUrl.port = String(port);
  const url = publicUrl.origin;
  return { url, port, ...srv, stop: srv.close };
}

module.exports = { start, createServer };
