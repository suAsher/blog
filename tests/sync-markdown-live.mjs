/** Run only against a fresh loopback fixture. No deployment credentials or project documents. */
import { startPrivateServer, readLocalCredentials } from '../scripts/local-private-server.mjs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const fixture = `/tmp/asher-sync-qa-${process.pid}-${port}.json`;
const service = await startPrivateServer({ port, fixture });
try {
  const { username, password } = await readLocalCredentials(service.origin, fixture);
  const script = fileURLToPath(new URL('./sync_markdown_live.py', import.meta.url));
  const child = spawn('python3', ['-IB', script], { stdio: ['pipe','inherit','inherit'], timeout: 120000 });
  const done = once(child, 'exit');
  // Only ephemeral fixture data, via one pipe. Never use the command line or client preferences.
  child.stdin.end(JSON.stringify({ origin: service.origin, username, password, pem: service.certificatePEM }));
  const [code] = await done;
  if (code !== 0) throw new Error('Local sync regression failed.');
} finally {
  await service.stop();
}
