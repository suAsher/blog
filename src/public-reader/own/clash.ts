import { announce, control, make } from '../../reader-kit/dom';
import { ago, settleNote, type Note } from './shelf';

export const when = (at: number) => `${ago(at)} ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(at)}`;

/** Two devices have changed one note, or one has deleted what the other wrote on.
 * Both sides are shown, and nothing is decided without the reader. */
export function chooser(key: string, note: Note, other: NonNullable<Note['clash']>, done: () => void) {
  const part = make('div', 'note-clash');
  const settle = (body: string, how: 'keep' | 'drop' | 'new', said: string) => () => void settleNote(key, note, body, how).then((well) => { done(); announce(well ? said : '没有处理成，请联网后再试'); });
  const side = (name: string, body: string, at: number, act: string, go: () => void) => { const one = make('div'); one.append(make('b', '', name), make('small', '', when(at)), make('p', '', body || '（没有写字，只有高亮）'), control(act, '', go)); return one; };
  if (other.gone) {
    const mine = side('你在这台设备上改的', note.body, note.at, '恢复它，并用你改的', settle(note.body, 'keep', '批注已恢复，用的是你改的文字'));
    part.append(make('p', 'clash-say', `这条批注已经在另一台设备上删除（${when(other.at)}），你在这里又改过。`), mine);
    const row = make('div', 'clash-more');
    row.append(control('保持删除', '', settle('', 'drop', '已保持删除')), control('把你改的另存为一条新批注', '', settle(note.body, 'new', '已另存为一条新批注')));
    part.append(row);
    return part;
  }
  // A version is looked at in the field first. Until it is saved, both stay as they are.
  const field = make('textarea'), newer = note.at >= other.at, together = [note.body, other.body].filter(Boolean).join('\n');
  field.value = field.defaultValue = together; field.rows = 3; field.maxLength = Math.max(2000, together.length); field.setAttribute('aria-label', '要保存的批注');
  const store = control('', 'clash-save', () => settle(field.value.trim(), 'keep', '已保存')()), join = control('两段合在一起', '', () => put(together));
  const say = () => { const now = field.value.trim(); store.textContent = now === note.body.trim() ? '保存这台设备的' : now === other.body.trim() ? '保存另一台设备的' : '保存合并后的文字'; join.hidden = field.value === together; };
  const put = (words: string) => { field.value = words; say(); field.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' }); };
  const row = make('div', 'clash-more'); row.append(store, join);
  field.addEventListener('input', say); say();
  part.append(make('p', 'clash-say', '这条批注在两台设备上都改过，还没有合成一条。'),
    side(`这台设备的${newer ? '，较新' : ''}`, note.body, note.at, '用这台设备的', () => put(note.body)),
    side(`另一台设备的${newer ? '' : '，较新'}`, other.body, other.at, '用另一台设备的', () => put(other.body)),
    field, row);
  return part;
}
/** Whether somebody is putting two versions together just now. */
export const merging = (within: ParentNode) => [...within.querySelectorAll<HTMLTextAreaElement>('.note-clash textarea')].some((one) => one === document.activeElement || one.value !== one.defaultValue);
