/** Small words that stand alone, so a line may end beside them. */
const ALONE = new Set('和与及或在从到是有没不未别也都就才还又再最更很太只仅先会能可要应该把被让给对向为按以将却仍已便若如则但而谁并');
/** Characters that finish the word before them and never start a line. */
const TRAILING = /^[的了吗呢吧啊嘛么着过得们个张台条次位份种项步层段行列秒天年月日里上下中内外间后前时端库率器者源键码化型性量度式机域区号串图表名版法面点缀话载办清满完住出掉懂成入口架卡类本核数节]$/u;
/** Characters that begin a word and take the next one along. */
const LEADING = /^[首尾大小慢快空旧新半子第微单总跨无高低另同每某一两三四五六七八九十几这那哪主副整零重浮前后]$/u;
const OPENING = /[（(「『“‘《【/._-]$/;
/** A figure and its unit are read together, with or without a space between them. */
const FIGURE = /\d%?\s?$/;
const single = (text: string) => /^\p{Script=Han}$/u.test(text);

/** Splits a title into pieces that stay in one line. The browser's own word list
 * misses many short words (回落, 尾延迟, 数据库), so single characters it leaves over
 * are joined to their neighbour unless they are small words by themselves. */
export function pieces(text: string): string[] {
  const found: string[] = [];
  let loose = '';
  for (const { segment, isWordLike } of new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)) {
    const last = found.length - 1;
    const joins = last >= 0 && (!isWordLike || OPENING.test(found[last]) || FIGURE.test(found[last]) && /^\p{Script=Han}/u.test(segment) ||
      (TRAILING.test(segment) && /[\p{L}\p{N}]\s?$/u.test(found[last])) || LEADING.test(loose) ||
      (single(segment) && !ALONE.has(segment) && loose !== '' && !ALONE.has(loose)));
    if (joins) found[last] += segment; else found.push(segment);
    // A pair is a word; a third character may begin the next one.
    loose = single(segment) && (!joins || LEADING.test(segment)) ? segment : '';
  }
  return found;
}

/** Lets a large title break between words, never inside one. The text stays the
 * same: only places where a line may end are marked. */
export function wordWrap<T extends HTMLElement>(line: T): T {
  if (typeof Intl.Segmenter !== 'function' || line.classList.contains('is-worded')) return line;
  const parts = pieces(line.textContent || '');
  line.classList.add('is-worded');
  line.replaceChildren(...parts.flatMap((part, index) => {
    // A space inside a short piece ("64 张卡") would still let the line end there.
    const piece = /\S\s+\S/.test(part) && part.length <= 16 ? Object.assign(document.createElement('span'), { className: 'title-piece', textContent: part }) : part;
    return index ? [document.createElement('wbr'), piece] : [piece];
  }));
  return line;
}
