import type { Mermaid, MermaidConfig } from 'mermaid';

const light = { primaryColor: '#e8ecf6', primaryTextColor: '#1b2340', primaryBorderColor: '#97a1bd', lineColor: '#5b647c', secondaryColor: '#f7f8fc', tertiaryColor: '#ffffff' };
const dark = { primaryColor: '#272d3c', primaryTextColor: '#e7eaf3', primaryBorderColor: '#667089', lineColor: '#9ba3b7', secondaryColor: '#141823', tertiaryColor: '#1a1e2a' };

/** The one configuration for every place that draws diagrams. */
export const diagramConfig = (isDark: boolean): MermaidConfig => ({
  startOnLoad: false, securityLevel: 'strict', maxTextSize: 20_000, maxEdges: 250, suppressErrorRendering: true,
  htmlLabels: false, theme: 'base', fontFamily: 'system-ui, sans-serif',
  flowchart: { htmlLabels: false, useMaxWidth: true, curve: 'basis' },
  themeVariables: isDark ? dark : light,
  // The words on a line stand on a ground of their own, not with the line through them.
  themeCSS: '.edgeLabel rect, .edgeLabel .background { opacity: 1 !important; }',
});

/** Drops everything active from drawn SVG: scripts, embeds, handlers and outside links. */
export function safeDiagram(svg: string): SVGSVGElement {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') throw new Error('流程图渲染结果无效，请查看原文。');
  parsed.querySelectorAll('script,foreignObject,image,iframe,object,embed').forEach((element) => element.remove());
  parsed.querySelectorAll('*').forEach((element) => {
    [...element.attributes].forEach((attribute) => {
      if (/^on/i.test(attribute.name) || (/(?:^|:)href$/i.test(attribute.name) && !attribute.value.startsWith('#'))) element.removeAttribute(attribute.name);
    });
  });
  return document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
}

export interface Drawing { src: string; width: number; height: number }
/** A finished diagram as a self-contained picture of known size. */
export function asPicture(drawn: SVGSVGElement): Drawing {
  const svg = drawn.cloneNode(true) as SVGSVGElement;
  const [, , width = 0, height = 0] = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) throw new Error('流程图尺寸无效。');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.removeAttribute('style');
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`, width, height };
}

let number = 0;
export async function drawDiagram(mermaid: Mermaid, source: string, isDark: boolean): Promise<SVGSVGElement> {
  mermaid.initialize(diagramConfig(isDark));
  return safeDiagram((await mermaid.render(`asher-diagram-${++number}`, source)).svg);
}

const names: Record<string, string> = { flowchart: '流程图', graph: '关系图', sequenceDiagram: '时序图', classDiagram: '类图', 'stateDiagram-v2': '状态图', erDiagram: '实体关系图', mindmap: '思维导图' };
export const diagramName = (source: string) => names[/^\s*([\w-]+)/.exec(source)?.[1] || ''] || '图解';
