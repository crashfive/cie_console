'use strict';

const express = require('express');
const bus = require('../lib/eventBus');
const config = require('../../config');
const logger = require('../lib/logger');

const router = express.Router();

function writeEvent(res, eventName, data) {
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

router.get('/', (req, res) => {
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders?.();

  writeEvent(res, 'ready', { reqId: req.id, ts: Date.now() });

  const handlers = {};
  for (const name of Object.values(bus.events)) {
    handlers[name] = (payload) => writeEvent(res, name, payload);
    bus.on(name, handlers[name]);
  }

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat ${Date.now()}\n\n`);
  }, config.sse.heartbeatMs);

  req.on('close', () => {
    clearInterval(heartbeat);
    for (const [name, fn] of Object.entries(handlers)) bus.off(name, fn);
    logger.debug('sse.client_disconnected', { reqId: req.id });
  });
});

module.exports = router;
