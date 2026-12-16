import { EventEmitter } from 'node:events';

/** Tiny pub/sub used to push live updates to the front-end through Server-Sent Events. */
export function createEventBus() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  return {
    publish(type, data) {
      emitter.emit('event', { type, data, at: new Date().toISOString() });
    },
    subscribe(fn) {
      emitter.on('event', fn);
      return () => emitter.off('event', fn);
    },
  };
}

export function sseHandler(bus, getSnapshot) {
  return (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', getSnapshot());
    const unsubscribe = bus.subscribe((e) => send(e.type, e.data));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  };
}
