import type {WatchlistProjection,WatchObservation} from './workspaceArchitectureWatchlist';
/** Immutable, source-redacted watchlist exports. Never include native source paths. */
export const MAX_WATCHLIST_EXPORT_UNITS=64*1024;
export const MAX_WATCHLIST_EXPORT_ROWS=64;
export type WatchlistExportFormat='json'|'text'|'markdown'|'csv';
export interface WatchlistExport {
  readonly format:WatchlistExportFormat;
  readonly text:string;
  readonly rows:number;
  readonly omitted:number;
  readonly filename:string;
}
const forbidden=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const columns=['priority','kind','name','status','risk','incoming','outgoing',
  'cyclic','note','generation','related'] as const;
function safe(value:unknown,limit=400):string {
  const content=String(value??'').replace(forbidden,' ').replace(/[\r\n\t]/g,' ').trim();
  if(content.length<=limit)return content;
  const end=limit-1;
  return content.slice(0,end-(/[\ud800-\udbff]/.test(content[end-1]??'')?1:0))+'…';
}
function spreadsheet(value:unknown):string {
  let result=safe(value);
  if(/^[\s\uFEFF]*[=+@-]/u.test(result))result="'"+result;
  return /[",\r\n]/.test(result)?'"'+result.replace(/"/g,'""')+'"':result;
}
function md(value:unknown):string {
  return safe(value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/\|/g,'\\|');
}
function row(item:WatchObservation):Record<(typeof columns)[number],string|number> {
  return {priority:item.record.priority,kind:item.record.kind,
    name:safe(item.observedName??item.record.label),status:item.state,
    risk:item.observedRisk??'unknown',incoming:item.incoming,outgoing:item.outgoing,
    cyclic:item.cyclic?'yes':'no',note:safe(item.record.note),
    generation:item.record.observedGeneration,related:item.relatedNodes.join('; ')};
}
function render(items:readonly WatchObservation[],format:WatchlistExportFormat,generation:string):string {
  const records=items.map(row);
  if(format==='json')return JSON.stringify({schema:'scarp-studio-architecture-watchlist-report/1',
    generation,compilerVerified:false,records},null,2);
  if(format==='csv')return [columns.map(spreadsheet).join(','),...records.map(record=>
    columns.map(key=>spreadsheet(record[key])).join(','))].join('\n');
  if(format==='markdown')return ['## Scarp Studio architecture watchlist',
    '',`Observed generation: ${md(generation)}. Lexical observations only.`,
    '', '| '+columns.map(md).join(' | ')+' |',
    '| '+columns.map(()=>'---').join(' | ')+' |',
    ...records.map(record=>'| '+columns.map(key=>md(record[key])).join(' | ')+' |')].join('\n');
  return ['Architecture watchlist · generation='+safe(generation),
    'Not compiler-confirmed; human review required.',
    ...records.map(record=>'\n'+columns.map(key=>key+'='+safe(record[key])).join(' · '))].join('\n');
}
export function exportArchitectureWatchlist(
  projection:WatchlistProjection,format:WatchlistExportFormat='markdown',
  maxRows=MAX_WATCHLIST_EXPORT_ROWS,
):WatchlistExport {
  const supported:readonly WatchlistExportFormat[]=['text','markdown','csv','json'];
  const chosen=supported.includes(format)?format:'markdown';
  const bound=Number.isSafeInteger(maxRows)?Math.max(1,Math.min(MAX_WATCHLIST_EXPORT_ROWS,maxRows)):
    MAX_WATCHLIST_EXPORT_ROWS;
  let rows=projection.observations.slice(0,bound);
  let text=render(rows,chosen,projection.generation);
  // Preserve validity: drop whole rows before ever cutting serialized content.
  while(rows.length&&text.length>MAX_WATCHLIST_EXPORT_UNITS){
    rows=rows.slice(0,-1);text=render(rows,chosen,projection.generation);
  }
  const omitted=projection.observations.length-rows.length;
  return Object.freeze({format:chosen,text,rows:rows.length,omitted,
    filename:'scarp-architecture-watchlist.'+(chosen==='markdown'?'md':chosen==='text'?'txt':chosen),
  });
}
export function watchlistExportSummary(exported:WatchlistExport):string {
  return `${exported.rows} watched targets exported${exported.omitted?' · '+exported.omitted+' omitted':''}. `+
    'Observed dependencies are not compiler-confirmed.';
}
