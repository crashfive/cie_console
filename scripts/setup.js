#!/usr/bin/env node
'use strict';

/*
 * First-time setup helper. Phase 1 intentionally does nothing beyond
 * printing the manual install steps — real provisioning lives in later
 * phases once the AD/GPO wiring is finalized.
 */

/* eslint-disable no-console */

const steps = [
  '1. Install Node.js 24 LTS and SQL Server 2019 Express on SRV-01.',
  '2. Create the empty database:   sqlcmd -S .\\SQLEXPRESS -E -Q "CREATE DATABASE CIEConsole;"',
  '3. Apply the schema:            sqlcmd -S .\\SQLEXPRESS -d CIEConsole -E -i src\\db\\schema.sql',
  '4. Install npm dependencies:    npm ci',
  '5. Seed reference data:         node src\\db\\seed.js',
  '6. Start via PM2:               pm2 start server.js --name cie-console',
  '7. Configure IIS with the provided public\\web.config (reverse proxy on /appmanager).'
];

console.log('CIE Console — Phase 1 setup guide');
console.log('='.repeat(50));
for (const line of steps) console.log(line);
