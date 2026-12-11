'use strict';

/**
 * A tiny local HTTP server that serves the PAC script to the OS.
 *
 * The system proxy points at this URL, so the script can change without
 * touching the OS settings again. One server is shared by every backend.
 */

const http = require('node:http');

const { PAC_PORTS } = require('./pac');

let server = null;
let port = null;
let body = '';

async function serve(pacBody) {
  body = String(pacBody || '');
  if (server && port) return port;

  for (const candidate of PAC_PORTS) {
    const started = await new Promise(resolve => {
      const listener = http.createServer((_request, response) => {
        response.writeHead(200, {
          'content-type': 'application/x-ns-proxy-autoconfig',
          'cache-control': 'no-store',
        });
        response.end(body);
      });

      listener.once('error', () => {
        try {
          listener.close();
        } catch {
          /* it never listened */
        }
        resolve(null);
      });

      listener.listen(candidate, '127.0.0.1', () => resolve(listener));
    });

    if (started) {
      server = started;
      port = candidate;
      return port;
    }
  }

  return null;
}

function url() {
  return port ? `http://127.0.0.1:${port}/iprotate.pac` : null;
}

function close() {
  if (!server) return;

  try {
    server.close();
  } catch {
    /* already closed */
  }

  server = null;
  port = null;
}

module.exports = { PAC_PORTS, serve, url, close };
