import { readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { scalableType } from './scalable-type.mjs';

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
// Kinds that validateDiagram() never lets through; their code would only add weight.
const UNUSED = /\/(?:c4Diagram|swimlanes|gitGraph|gantt|infoDiagram|pieDiagram|quadrant|xychart|requirement|journey|timeline|kanban|sankey|blockDiagram|architecture|ishikawa|venn|usecase|wardley|cynefin|railroad|ebnf|abnf|peg)[\w-]*\.mjs$/i;

/** The Go service embeds these files and serves them under /blog/reader/, the
 * only place an anonymous reader may load scripts from. */
export async function buildPublicReader() {
  const out = file('../../auth/public/reader/');
  for (const name of await readdir(out)) if (name !== '.gitkeep') await rm(out + name, { recursive: true });
  const result = await build({
    configFile: false, logLevel: 'error', base: '/blog/reader/', publicDir: false,
    css: { postcss: { plugins: [scalableType()] } },
    plugins: [{ name: 'skip-unused-diagrams', enforce: 'pre', load: (id) => (UNUSED.test(id.split('?')[0]) ? 'export const diagram = undefined; export const render = undefined; export default undefined;' : null) }],
    // The service serves this one folder and nothing below it.
    worker: { format: 'es', rollupOptions: { output: { entryFileNames: '[name]-[hash].js', chunkFileNames: '[name]-[hash].js' } } },
    build: {
      outDir: out, emptyOutDir: false, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 2000,
      rollupOptions: {
        input: { site: file('../public-reader/site.ts'), reader: file('../public-reader/main.ts'), diagram: file('../public-reader/diagram-frame.ts') },
        output: { entryFileNames: '[name]-[hash].js', chunkFileNames: '[name]-[hash].js', assetFileNames: '[name]-[hash][extname]' },
      },
    },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap(({ output }) => output);
  const entry = (name) => files.find((item) => item.type === 'chunk' && item.isEntry && item.name === name).fileName;
  const style = (name) => [...files.find((item) => item.type === 'chunk' && item.isEntry && item.name === name).viteMetadata.importedCss][0];
  await writeFile(out + 'manifest.json', JSON.stringify({ site: entry('site'), script: entry('reader'), style: style('reader'), diagram: entry('diagram') }) + '\n');
}

export const publicReader = {
  name: 'public-reader',
  hooks: { 'astro:build:done': buildPublicReader },
};
