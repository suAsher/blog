/** How the public pages move. Everything here only moves what is already there:
 * without it every link, form and text works as before. */
import { initGlass, initPress } from './glass';
import { initLayers } from './layers';
import { initLens } from './lens';
import { initBack, initBand, initFolds, initTitle } from './pages';
import { initReading } from './reading';

const all = (what: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(what)];

/** Rows and folds that a filter has put in anew. */
export function settle(within: ParentNode) {
  all('.seg', within).forEach(initLens);
}

export function initFeel() {
  document.documentElement.classList.add('feel');
  initLayers();
  initBack();
  initBand();
  initTitle();
  settle(document);
  initFolds(document);
  initGlass(all('.top .glass'));
  initPress(all('.top .find, .top .tone, .top .back'));
  initPress(all('.start, .search button, .m-lead, .m-row > article, .turn p'), true);
  if (document.body.classList.contains('is-article')) initReading();
}
