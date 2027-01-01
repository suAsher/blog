/** The rules of the directory's search (auth/catalog/search.go), for lists that
 * are narrowed in the page. A unit test keeps the short names the same. */
export const SHORT: Record<string, string> = {
  k8s: 'kubernetes', svc: 'service', pg: 'postgresql', postgres: 'postgresql', golang: 'go', py: 'python',
  configmaps: 'configmap', es: 'elasticsearch', ib: 'infiniband', js: 'javascript', prom: 'prometheus', tf: 'terraform' };
export const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Marks between the words of a question are spaces; what belongs to a name stays:
 * C++, json.dumps, a/b, 1,024. */
const plainly = (folded: string) => {
  const words = folded.replaceAll('!=', '\0').replace(/(\d),(\d)/g, '$1\u0001$2').replace(/[、。“”‘’「」『』《》〈〉【】〔〕…·;?()[\]{}",!]/g, ' ').replace(/ +/g, ' ').trim();
  return words ? words.replaceAll('\0', '!=').replaceAll('\u0001', ',') : folded;
};
/** "GB300实测06" asks for the same as "GB300 实测 06". */
export const wordsOf = (query: string) => plainly(fold(query))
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

/** Other names for the same thing, as the directory knows them (auth/catalog/reach.go). */
export const ALIKE = [['kubernetes', 'k8s'], ['service', 'svc'], ['postgresql', 'postgres', 'pg'], ['go', 'golang'], ['python', 'py'], ['configmap', 'configmaps'], ['elasticsearch', 'es'], ['infiniband', 'ib'], ['prometheus', 'prom'], ['javascript', 'js'], ['terraform', 'tf'], ['大模型', 'llm']];
const hasOne = (text: string, word: string, unfinished: boolean) => has(text, word, unfinished) || ALIKE.some((same) => same.includes(word) && same.some((other) => has(text, other)));
/** Whether a title answers a question, by the rules of the search over the whole
 * site: "k8s svc" asks for the same as "Kubernetes Service", or just "Service". */
export function answers(title: string, query: string): boolean {
  let words = wordsOf(query);
  if (words.length > 1 && words[0] === 'kubernetes') words = words.slice(1);
  const text = fold(title);
  return words.every((word, index) => hasOne(text, word, index === words.length - 1));
}
