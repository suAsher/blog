import { getCollection, type CollectionEntry } from 'astro:content';
import type { SearchArticle } from './search';
import { exampleContentEnabled } from './examples';

export async function getArticles(): Promise<CollectionEntry<'articles'>[]> {
  const entries = await getCollection('articles');
  const examples = exampleContentEnabled(process.env.BLOG_INCLUDE_EXAMPLES);
  return entries.filter(entry => examples || !entry.data.demo)
    .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

/** The same rule as readingMinutes in auth/content/render.go: 350 Chinese characters,
 *  200 other words or 30 lines of code a minute. */
export function readingMinutes(body: string): number {
  let characters = 0, words = 0, lines = 0, fence = '';
  for (const line of body.replace(/!?\[([^\[\]\n]*)\]\([^()\n]*\)/g, '$1').split('\n')) {
    const text = line.trim();
    const mark = /^(?:`{3,}|~{3,})/.exec(text)?.[0] ?? '';
    if (!fence && mark) { fence = mark; continue; }
    if (fence && mark.startsWith(fence) && text === mark) { fence = ''; continue; }
    if (fence) { if (text) lines++; continue; }
    characters += text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
    words += text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ').match(/[\p{L}\p{Nd}]+/gu)?.length ?? 0;
  }
  return Math.max(1, Math.ceil(characters / 350 + words / 200 + lines / 30));
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10).replaceAll('-', '.');
}

export function toSearchArticle(entry: CollectionEntry<'articles'>): SearchArticle {
  return {
    id: entry.id,
    title: entry.data.title,
    description: entry.data.description,
    tags: [...entry.data.tags],
    category: entry.data.category,
    date: entry.data.date.toISOString().slice(0, 10),
    body: entry.body ?? '',
    cover: entry.data.cover,
    readingMinutes: readingMinutes(entry.body ?? ''),
    demo: entry.data.demo,
  };
}
