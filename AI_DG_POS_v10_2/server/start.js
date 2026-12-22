'use strict';
// Loads .env from the project folder when present (values already set in the environment win).
const fs = require('fs');
const path = require('path');
const envFile = path.join(process.cwd(), '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envFile);
const { start } = require('./index');

start()
  .then(srv => {
    console.log(`AI DG POS server running at ${srv.url}`);
    console.log(`Data folder: ${srv.cfg.dataDir}`);
  })
  .catch(err => {
    console.error('Could not start the server:', err.message);
    process.exit(1);
  });

process.on('SIGINT', () => process.exit(0));
