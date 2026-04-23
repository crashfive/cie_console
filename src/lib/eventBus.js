'use strict';

const { EventEmitter } = require('events');

/*
 * App-wide event bus. Route handlers call bus.emit('scan:progress', payload),
 * and the /events SSE endpoint fans out to connected clients.
 */
const bus = new EventEmitter();
bus.setMaxListeners(0);

// Canonical event names for Phase 1.
bus.events = Object.freeze({
  SCAN_PROGRESS: 'scan:progress',
  SCAN_COMPLETE: 'scan:complete',
  DEPLOY_PROGRESS: 'deploy:progress',
  DEPLOY_COMPLETE: 'deploy:complete',
  LOG_NEW: 'log:new'
});

module.exports = bus;
