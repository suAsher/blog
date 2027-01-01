/** Runs inside /blog/diagram/: a sandboxed page of its own whose only job is to
 * turn one definition into one picture. The article keeps its strict policy. */
import mermaid from 'mermaid';
import { asPicture, diagramConfig, safeDiagram } from '../reader-kit/diagram-engine';

/* `ground` is --tint, the card the picture lies on. The colours of css/base.css: this page is a sandbox and cannot read them. */
const LIGHT = { ground: '#f2f2f7', paper: '#fcfcf9', tint: '#f0f3ee', board: '#a9c9bd', ink: '#14201b', soft: '#3f4b45', rule: '#98a49c' };
const DARK = { ground: '#1c1c1e', paper: '#131716', tint: '#1c2220', board: '#1c4239', ink: '#e2e7e2', soft: '#b3bdb6', rule: '#57635c' };
let number = 0;
async function draw(source: string, dark: boolean) {
  const usual = diagramConfig(dark), { ground, paper, tint, board, ink, soft, rule } = dark ? DARK : LIGHT;
  mermaid.initialize({
    ...usual, look: 'classic', flowchart: { ...usual.flowchart, curve: 'step' },
    themeVariables: {
      darkMode: dark, useGradient: false, dropShadow: 'none', strokeWidth: 1.4, fontFamily: usual.fontFamily, fontSize: '15px',
      background: paper, primaryColor: tint, primaryTextColor: ink, primaryBorderColor: ink, lineColor: soft, textColor: ink,
      clusterBkg: paper, clusterBorder: rule, edgeLabelBackground: ground, secondaryColor: board, tertiaryColor: paper,
      actorBkg: tint, actorBorder: ink, signalColor: soft, signalTextColor: ink, noteBkgColor: board, noteTextColor: ink, noteBorderColor: rule,
    },
  });
  return safeDiagram((await mermaid.render(`asher-diagram-${++number}`, source)).svg);
}

let queue: Promise<unknown> = Promise.resolve();
addEventListener('message', (event) => {
  if (event.source !== parent) return;
  const { id, source, dark } = (event.data || {}) as { id?: number; source?: string; dark?: boolean };
  if (typeof id !== 'number' || typeof source !== 'string' || source.length > 20_000) return;
  queue = queue.then(async () => {
    try {
      const picture = asPicture(await draw(source, dark === true));
      parent.postMessage({ id, ...picture }, '*');
    } catch {
      parent.postMessage({ id, failed: true }, '*');
    }
  });
});
parent.postMessage({ ready: true }, '*');
