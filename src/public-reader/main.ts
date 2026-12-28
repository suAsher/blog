/** Public article pages: the text is complete without this file. It only adds
 * ways to read what the server already sent. */
import '../reader-kit/kit.css';
import { wordWrap } from '../reader-kit/headline';
import { enhanceCode } from '../reader-kit/code';
import { enhanceImages } from '../reader-kit/image';
import { enhanceTables } from '../reader-kit/table';
import { followContents } from '../reader-kit/contents';
import { showLength } from './length';

const headline = document.querySelector<HTMLElement>('.title-headline');
if (headline) wordWrap(headline);
followContents(document.querySelectorAll<HTMLElement>('.contents-side, .contents-inline'));
const body = document.querySelector<HTMLElement>('.prose');
if (body) showLength(body);
if (body && !body.dataset.kit) {
  body.dataset.kit = 'ready';
  enhanceCode(body);
  enhanceTables(body);
  enhanceImages(body);
  if (body.querySelector('code.language-mermaid')) void import('./diagram').then(({ enhanceDiagrams }) => enhanceDiagrams(body)).catch(() => undefined);
  if (body.querySelector('.math')) void Promise.all([import('../scripts/math'), import('../reader-kit/formula')])
    .then(([{ renderMath }, { rememberTeX, enhanceFormulas }]) => { rememberTeX(body); renderMath(body); enhanceFormulas(body); })
    .catch(() => undefined);
}
