import type { GraphDiffItem, GraphHistoryDiff } from './workspaceArchitectureGraphHistory';

/** Human-readable, bounded reports of observed graph changes. */
export const MAX_GRAPH_HISTORY_REPORT_UNITS = 128 * 1024;
export const GRAPH_HISTORY_REPORT_FORMATS = ['markdown','json','csv','text'] as const;
export type GraphHistoryReportFormat = typeof GRAPH_HISTORY_REPORT_FORMATS[number];
export interface GraphHistoryReportOptions {
  readonly maxUnits: number;
  readonly includeInternalIds: boolean;
}
export interface GraphHistoryReport {
  readonly text: string;
  readonly format: GraphHistoryReportFormat;
  readonly rows: number;
  readonly omittedRows: number;
  readonly truncated: boolean;
  readonly warning: string | null;
}
export const DEFAULT_GRAPH_HISTORY_REPORT_OPTIONS: GraphHistoryReportOptions = Object.freeze({
  maxUnits: MAX_GRAPH_HISTORY_REPORT_UNITS,includeInternalIds:false,
});

interface Row {
  readonly id: string;
  readonly entity: GraphDiffItem['entity'];
  readonly change: GraphDiffItem['change'];
  readonly label: string;
  readonly fields: string;
  readonly before: string;
  readonly after: string;
  readonly confidence: string;
  readonly reviewFlags: string;
}
function sanitize(value:unknown):string {
  const text=String(value??'');let result='';
  for(let i=0;i<text.length;i++) {
    const ch=text.charCodeAt(i);
    if(ch>=0xd800&&ch<=0xdbff) {
      const next=text.charCodeAt(i+1);
      if(next>=0xdc00&&next<=0xdfff){result+=text.slice(i,i+2);i++;}
      else result+='�';
      continue;
    }
    if(ch>=0xdc00&&ch<=0xdfff){result+='�';continue;}
    if(ch<32&&ch!==9&&ch!==10&&ch!==13||ch===127||
       ch===0x061c||ch===0x200e||ch===0x200f||ch>=0x202a&&ch<=0x202e||
       ch>=0x2066&&ch<=0x2069) result+='\\u'+ch.toString(16).padStart(4,'0');
    else result+=text[i];
  }
  return result;
}
function markdown(value:unknown):string {
  return sanitize(value).replace(/\\/g,'\\\\').replace(/\|/g,'\\|')
    .replace(/\r?\n/g,' ').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function csv(value:unknown):string {
  const text=sanitize(value).replace(/\r?\n/g,' ');
  const guarded=/^\s*[=+\-@]/.test(text)?"'"+text:text;
  return /[",\r\n]/.test(guarded)?'"'+guarded.replace(/"/g,'""')+'"':guarded;
}
function rows(items:readonly GraphDiffItem[],includeIds:boolean):Row[] {
  return items.map((item,index)=>({
    id:includeIds?sanitize(item.id):'change-'+(index+1),
    entity:item.entity,change:item.change,label:sanitize(item.label),
    fields:item.fields.map(sanitize).join(', '),
    before:sanitize(item.before??''),after:sanitize(item.after??''),
    confidence:item.confidence,
    reviewFlags:[item.riskIncreased?'risk-increase':'',item.cycleIntroduced?'new-cycle':'',
      item.ambiguousIntroduced?'new-ambiguity':''].filter(Boolean).join(', '),
  }));
}
function renderMarkdown(diff:GraphHistoryDiff,items:readonly Row[]):string {
  return [
    '# Scarp Studio — observed graph changes','',
    '> This is a lexical graph comparison, not a compiler test or proof of a fixed dependency.',
    '',
    `${diff.nodeAdded} nodes added, ${diff.nodeRemoved} removed; `+
      `${diff.edgeAdded} edge groups added, ${diff.edgeRemoved} removed.`,
    '',
    '| Entity | Change | Label | Fields | Review flags | Confidence |',
    '| --- | --- | --- | --- | --- | --- |',
    ...items.map(item=>`| ${markdown(item.entity)} | ${markdown(item.change)} | `+
      `${markdown(item.label)} | ${markdown(item.fields)} | ${markdown(item.reviewFlags)} | `+
      `${markdown(item.confidence)} |`),
    '', '## Interpretation limits','',
    ...diff.warnings.map(warning=>'- '+markdown(warning)),
  ].join('\n');
}
function renderCsv(items:readonly Row[]):string {
  const columns=['id','entity','change','label','fields','before','after','confidence','reviewFlags'] as const;
  return [columns.join(','),...items.map(item=>columns.map(column=>csv(item[column])).join(','))].join('\n');
}
function renderJson(diff:GraphHistoryDiff,items:readonly Row[]):string {
  return JSON.stringify({
    schema:'scarp-studio-architecture-graph-change-review/1',
    source:'bounded-lexical-observation',
    complete:diff.beforeComplete&&diff.afterComplete&&diff.exactCaptureComparable,
    counts:{
      nodeAdded:diff.nodeAdded,nodeRemoved:diff.nodeRemoved,nodeChanged:diff.nodeChanged,
      edgeAdded:diff.edgeAdded,edgeRemoved:diff.edgeRemoved,edgeChanged:diff.edgeChanged,
      riskIncreases:diff.riskIncreases,newlyCyclic:diff.newlyCyclic,newAmbiguity:diff.newAmbiguity,
    },
    warnings:diff.warnings.map(sanitize),
    items,
  },null,2);
}
function renderText(diff:GraphHistoryDiff,items:readonly Row[]):string {
  return [
    'SCARP STUDIO · OBSERVED ARCHITECTURE GRAPH CHANGES',
    'No compiler tests or runtime analysis were performed by this report.',
    '',
    `Nodes: ${diff.nodeAdded} added / ${diff.nodeRemoved} removed / ${diff.nodeChanged} changed`,
    `Edges: ${diff.edgeAdded} added / ${diff.edgeRemoved} removed / ${diff.edgeChanged} changed`,
    '',
    ...items.flatMap((item,index)=>[
      `${index+1}. ${sanitize(item.entity)} ${sanitize(item.change)}: ${sanitize(item.label)}`,
      `   Changed fields: ${sanitize(item.fields)||'(new or removed)'}`,
      `   Confidence: ${sanitize(item.confidence)}${item.reviewFlags?' · '+sanitize(item.reviewFlags):''}`,
    ]),
    '', ...diff.warnings.map(warning=>'* '+sanitize(warning)),
  ].join('\n');
}
function render(diff:GraphHistoryDiff,format:GraphHistoryReportFormat,items:readonly Row[]):string {
  return format==='markdown'?renderMarkdown(diff,items):format==='json'?renderJson(diff,items):
    format==='csv'?renderCsv(items):renderText(diff,items);
}

/** Never slice formatted data through a JSON, CSV, or Markdown record. */
export function exportGraphHistoryDiff(
  diff:GraphHistoryDiff,
  format:GraphHistoryReportFormat,
  options:Partial<GraphHistoryReportOptions>={},
):GraphHistoryReport {
  if(!GRAPH_HISTORY_REPORT_FORMATS.includes(format)) throw new Error('Unsupported graph diff report format.');
  const limit=Number.isSafeInteger(options.maxUnits)?
    Math.max(0,Math.min(MAX_GRAPH_HISTORY_REPORT_UNITS,options.maxUnits!)):
    MAX_GRAPH_HISTORY_REPORT_UNITS;
  const candidates=rows(diff.items,options.includeInternalIds===true);
  const renderCount=(count:number):string=>render(diff,format,candidates.slice(0,count));
  if(renderCount(0).length>limit) return Object.freeze({
    text:'',format,rows:0,omittedRows:diff.omittedItems+candidates.length,truncated:true,
    warning:'Output limit cannot contain even the graph comparison metadata.',
  });
  let low=0,high=candidates.length;
  while(low<high) {
    const mid=Math.ceil((low+high)/2);
    if(renderCount(mid).length<=limit)low=mid;
    else high=mid-1;
  }
  const omittedRows=diff.omittedItems+candidates.length-low;
  return Object.freeze({
    text:renderCount(low),format,rows:low,omittedRows,
    truncated:omittedRows>0,
    warning:omittedRows?`${omittedRows} observed change rows omitted by output or capture limits.`:null,
  });
}
export function graphHistoryFilename(format:GraphHistoryReportFormat):string {
  return 'scarp-observed-architecture-changes.'+(format==='markdown'?'md':format==='text'?'txt':format);
}
