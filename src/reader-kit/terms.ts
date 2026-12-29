/** The rules of the directory's search (auth/catalog/search.go), for lists that
 * are narrowed in the page. A unit test keeps the short names the same. */
export const SHORT: Record<string, string> = {
  k8s: 'kubernetes', svc: 'service', pg: 'postgresql', postgres: 'postgresql', golang: 'go', py: 'python',
  configmaps: 'configmap', es: 'elasticsearch', ib: 'infiniband', js: 'javascript', prom: 'prometheus', tf: 'terraform' };
export const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** "GB300实测06" asks for the same as "GB300 实测 06". */
export const wordsOf = (query: string) => fold(query)
  .replace(/([a-z0-9])(?=\p{Script=Han})|(\p{Script=Han})(?=[a-z0-9])/gu, '$1$2 ').split(' ').filter(Boolean).map((word) => (Object.hasOwn(SHORT, word) ? SHORT[word] : word));

const latin = (letter: string | undefined) => Boolean(letter && letter < '\u2e80' && /[\p{L}\p{N}]/u.test(letter));
/** Latin words begin where a word begins, so B300 is not found in GB300. The
 * word still being typed may be unfinished. */
export function has(text: string, word: string, unfinished = false): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const end = at + word.length;
    if (!(latin(word[0]) && latin(text[at - 1])) && (unfinished || !(latin(word.at(-1)) && latin(text[end])))) return true;
  }
  return false;
}
