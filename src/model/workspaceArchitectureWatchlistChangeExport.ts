import type {WatchlistChangeReport} from './workspaceArchitectureWatchlistChanges';
/** Bounded structural-delta summaries with no native file paths or raw edge IDs. */
export const MAX_WATCH_CHANGE_EXPORT_UNITS=32*1024;
export type WatchChangeExportFormat='markdown'|'json'|'csv'|'text';
export interface WatchChangeExport {
  readonly format:WatchChangeExportFormat;
  readonly text:string;
  readonly rows:number;
  readonly omitted:number;
  readonly warning:string;
}
const columns=['label','state','generationChanged','incomingAdded','incomingRemoved',
  'outgoingAdded','outgoingRemoved','newCycles','removedCycles','riskBefore','riskAfter'] as const;
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
function safe(value:unknown):string {
  return String(value??'').replace(unsafe,' ').replace(/[\r\n\t]+/g,' ').slice(0,300);
}
function csv(value:unknown):string {
  let text=safe(value);
  if(/^[\s\uFEFF]*[=+@-]/u.test(text))text="'"+text;
  return /[",]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;
}
function md(value:unknown):string {
  return safe(value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/\|/g,'\\|');
}
function row(report:WatchlistChangeReport):Record<(typeof columns)[number],string|number>{
  return {label:safe(report.currentLabel??report.previousLabel),state:report.state,
    generationChanged:report.generationChanged?'yes':'no',
    incomingAdded:report.addedIncoming.length,incomingRemoved:report.removedIncoming.length,
    outgoingAdded:report.addedOutgoing.length,outgoingRemoved:report.removedOutgoing.length,
    newCycles:report.addedCycles.length,removedCycles:report.removedCycles.length,
    riskBefore:report.previousRisk??'unknown',riskAfter:report.currentRisk??'unknown'};
}
function render(reports:readonly WatchlistChangeReport[],format:WatchChangeExportFormat):string {
  const rows=reports.map(row);
  if(format==='json')return JSON.stringify({schema:'scarp-studio-watch-differences/1',
    compilerVerified:false,records:rows},null,2);
  if(format==='csv')return [columns.map(csv).join(','),
    ...rows.map(record=>columns.map(key=>csv(record[key])).join(','))].join('\n');
  if(format==='markdown')return ['## Architecture watched changes','',
    'Bounded lexical observations; compiler verification not performed.','',
    '| '+columns.map(md).join(' | ')+' |','| '+columns.map(()=>'---').join(' | ')+' |',
    ...rows.map(record=>'| '+columns.map(key=>md(record[key])).join(' | ')+' |')].join('\n');
  return ['Architecture watched changes · lexical evidence only.',
    ...rows.map(record=>columns.map(key=>key+'='+safe(record[key])).join(' · '))].join('\n');
}
export function exportArchitectureWatchChanges(reports:readonly WatchlistChangeReport[],
  format:WatchChangeExportFormat='markdown',maxRows=64):WatchChangeExport {
  const valid:readonly WatchChangeExportFormat[]=['markdown','json','csv','text'];
  const selectedFormat=valid.includes(format)?format:'markdown';
  const limit=Number.isSafeInteger(maxRows)?Math.max(1,Math.min(64,maxRows)):64;
  let selected=reports.slice(0,limit);
  let output=render(selected,selectedFormat);
  while(selected.length&&output.length>MAX_WATCH_CHANGE_EXPORT_UNITS){
    selected=selected.slice(0,-1);output=render(selected,selectedFormat);
  }
  return Object.freeze({format:selectedFormat,text:output,rows:selected.length,
    omitted:reports.length-selected.length,
    warning:'Only bounded structural differences were exported; source code and CI outcomes were not verified.',
  });
}
