/** Runs inside /blog/diagram/: a sandboxed page of its own whose only job is to
 * turn one definition into one picture. The article keeps its strict policy. */
import mermaid from 'mermaid';
import { asPicture, drawDiagram } from '../reader-kit/diagram-engine';

let queue: Promise<unknown> = Promise.resolve();
addEventListener('message', (event) => {
  if (event.source !== parent) return;
  const { id, source, dark } = (event.data || {}) as { id?: number; source?: string; dark?: boolean };
  if (typeof id !== 'number' || typeof source !== 'string' || source.length > 20_000) return;
  queue = queue.then(async () => {
    try {
      const picture = asPicture(await drawDiagram(mermaid, source, dark === true));
      parent.postMessage({ id, ...picture }, '*');
    } catch {
      parent.postMessage({ id, failed: true }, '*');
    }
  });
});
parent.postMessage({ ready: true }, '*');
