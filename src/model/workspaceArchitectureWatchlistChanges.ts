import type {WorkspaceArchitecture} from './workspaceArchitecture';
import {
  watchlistNodeBaseline,type WatchlistRecord,type WatchlistBaseline,
} from './workspaceArchitectureWatchlist';

/** Structural differences are lexical source observations, not compiler truth. */
export const MAX_WATCHLIST_CHANGE_EDGES=40;
export type WatchChangeState='unchanged'|'changed'|'missing'|'unverified'|'baseline-unavailable';
export interface WatchlistChangeReport {
  readonly nodeId:string;
  readonly state:WatchChangeState;
  readonly previousGeneration:string;
  readonly currentGeneration:string;
  readonly previousLabel:string;
  readonly currentLabel:string|null;
  readonly addedIncoming:readonly string[];
  readonly removedIncoming:readonly string[];
  readonly addedOutgoing:readonly string[];
  readonly removedOutgoing:readonly string[];
  readonly addedCycles:readonly string[];
  readonly removedCycles:readonly string[];
  readonly previousRisk:WatchlistBaseline['risk'];
  readonly currentRisk:WatchlistBaseline['risk'];
  readonly riskChanged:boolean;
  readonly labelChanged:boolean;
  readonly generationChanged:boolean;
  readonly omittedEdgeDetails:number;
  readonly reliableWithinBounds:boolean;
  readonly summary:string;
}
function differences(previous:readonly string[],current:readonly string[]):readonly string[] {
  const known=new Set(current);
  return Object.freeze(previous.filter(value=>!known.has(value)).sort());
}
function clamp(values:readonly string[]):readonly string[] {
  return Object.freeze(values.slice(0,MAX_WATCHLIST_CHANGE_EDGES));
}
export function inspectWatchlistChange(
  record:WatchlistRecord,architecture:WorkspaceArchitecture,
):WatchlistChangeReport {
  const previous=record.baseline;
  const current=watchlistNodeBaseline(architecture,record.nodeId);
  const generationChanged=record.observedGeneration!==architecture.generation;
  const missing=current===null;
  const reliableWithinBounds=architecture.summary.complete&&
    !previous?.truncated&&!current?.truncated;
  const state:WatchChangeState=!previous?'baseline-unavailable':
    missing?architecture.summary.complete?'missing':'unverified':
    !reliableWithinBounds?'unverified':
    JSON.stringify(previous)===JSON.stringify(current)?'unchanged':'changed';
  const addIncoming=previous&&current?differences(current.incoming,previous.incoming):[];
  const removeIncoming=previous&&current?differences(previous.incoming,current.incoming):[];
  const addOutgoing=previous&&current?differences(current.outgoing,previous.outgoing):[];
  const removeOutgoing=previous&&current?differences(previous.outgoing,current.outgoing):[];
  const addCycles=previous&&current?differences(current.cycles,previous.cycles):[];
  const removeCycles=previous&&current?differences(previous.cycles,current.cycles):[];
  const detailCount=[addIncoming,removeIncoming,addOutgoing,removeOutgoing,addCycles,removeCycles]
    .reduce((sum,values)=>sum+values.length,0);
  const omittedEdgeDetails=[addIncoming,removeIncoming,addOutgoing,removeOutgoing,addCycles,removeCycles]
    .reduce((sum,values)=>sum+Math.max(0,values.length-MAX_WATCHLIST_CHANGE_EDGES),0);
  const riskChanged=Boolean(previous&&current&&previous.risk!==current.risk);
  const labelChanged=Boolean(previous&&current&&previous.label!==current.label);
  const summary=state==='missing'?'Node absent from the complete bounded observation.':
    state==='unverified'?'Not enough source coverage to identify exact changes.':
    state==='baseline-unavailable'?'Imported or legacy watch has no trusted structural baseline. Reconfirm it.':
    state==='unchanged'?(generationChanged?
      'No structural changes observed, but source generation changed. Reconfirm after testing.':
      'No structural changes detected in the captured dependency graph.'):
      `${detailCount} edge or cycle changes observed${riskChanged?' · risk changed':''}`+
      `${labelChanged?' · label changed':''}. Verify this with compiler and targeted tests.`;
  return Object.freeze({nodeId:record.nodeId,state,
    previousGeneration:record.observedGeneration,currentGeneration:architecture.generation,
    previousLabel:record.label,currentLabel:current?.label??null,
    addedIncoming:clamp(addIncoming),removedIncoming:clamp(removeIncoming),
    addedOutgoing:clamp(addOutgoing),removedOutgoing:clamp(removeOutgoing),
    addedCycles:clamp(addCycles),removedCycles:clamp(removeCycles),
    previousRisk:previous?.risk??null,currentRisk:current?.risk??null,
    riskChanged,labelChanged,generationChanged,omittedEdgeDetails,
    reliableWithinBounds,summary,
  });
}
export function watchlistChangeReportText(report:WatchlistChangeReport):string {
  const lines=[
    `Architecture watch: ${report.previousLabel}`,
    `Observed state: ${report.state} · generation changed: ${report.generationChanged}`,
    report.summary,
    `Risk: ${report.previousRisk??'unknown'} → ${report.currentRisk??'unknown'}`,
  ];
  for(const [title,values] of [
    ['Added incoming',report.addedIncoming],['Removed incoming',report.removedIncoming],
    ['Added outgoing',report.addedOutgoing],['Removed outgoing',report.removedOutgoing],
    ['New cycles',report.addedCycles],['Removed cycles',report.removedCycles],
  ] as const)if(values.length)lines.push(title+': '+values.join(', '));
  if(report.omittedEdgeDetails)lines.push(report.omittedEdgeDetails+' additional changes omitted by the bound.');
  return lines.join('\n');
}
export function inspectWatchlistAll(
  records:readonly WatchlistRecord[],architecture:WorkspaceArchitecture,
):readonly WatchlistChangeReport[] {
  return Object.freeze(records.slice(0,64).map(record=>inspectWatchlistChange(record,architecture)));
}

/** Aggregated diff overview, never a proof of runtime behavior or CI success. */
export interface WatchlistChangeTotals {
  readonly inspected:number;
  readonly structuralChanges:number;
  readonly sourceGenerationsChanged:number;
  readonly missingOrUnverified:number;
  readonly baselineUnavailable:number;
  readonly newlyObservedCycles:number;
  readonly removedObservedCycles:number;
  readonly addedDependencyEdges:number;
  readonly removedDependencyEdges:number;
  readonly riskEscalations:number;
  readonly riskReductions:number;
  readonly completeWithinEditorBounds:boolean;
}
const RISK_SCORE:Readonly<Record<'low'|'medium'|'high'|'critical',number>>={
  low:1,medium:2,high:3,critical:4,
};
export function summarizeWatchlistChanges(
  reports:readonly WatchlistChangeReport[],
):WatchlistChangeTotals {
  const rank=(risk:WatchlistChangeReport['currentRisk'])=>risk?RISK_SCORE[risk]:0;
  const changeRisk=(item:WatchlistChangeReport)=>
    item.previousRisk!==null&&item.currentRisk!==null?
      rank(item.currentRisk)-rank(item.previousRisk):0;
  return Object.freeze({
    inspected:reports.length,
    structuralChanges:reports.filter(item=>item.state==='changed').length,
    sourceGenerationsChanged:reports.filter(item=>item.generationChanged).length,
    missingOrUnverified:reports.filter(item=>item.state==='missing'||item.state==='unverified').length,
    baselineUnavailable:reports.filter(item=>item.state==='baseline-unavailable').length,
    newlyObservedCycles:reports.reduce((sum,item)=>sum+item.addedCycles.length,0),
    removedObservedCycles:reports.reduce((sum,item)=>sum+item.removedCycles.length,0),
    addedDependencyEdges:reports.reduce((sum,item)=>sum+item.addedIncoming.length+item.addedOutgoing.length,0),
    removedDependencyEdges:reports.reduce((sum,item)=>sum+item.removedIncoming.length+item.removedOutgoing.length,0),
    riskEscalations:reports.filter(item=>changeRisk(item)>0).length,
    riskReductions:reports.filter(item=>changeRisk(item)<0).length,
    completeWithinEditorBounds:reports.every(item=>item.reliableWithinBounds),
  });
}
export function watchlistChangeTotalsSummary(totals:WatchlistChangeTotals):string {
  return `${totals.inspected} watches inspected · ${totals.structuralChanges} structural changes · `+
    `${totals.newlyObservedCycles} newly observed cycle memberships · `+
    `${totals.riskEscalations} observed risk increases · ${totals.sourceGenerationsChanged} old-generation reviews · `+
    `${totals.baselineUnavailable} unconfirmed imported baselines. Compiler verification still required.`;
}
