import {describe,it,expect} from 'vitest';
import type {WatchlistProjection,WatchObservation} from './workspaceArchitectureWatchlist';
import {exportArchitectureWatchlist,watchlistExportSummary,MAX_WATCHLIST_EXPORT_UNITS}
  from './workspaceArchitectureWatchlistExport';
function observation(index:number,changes:Partial<WatchObservation>={}):WatchObservation {
  return {
    record:{nodeId:'module-'+index,kind:'module',label:'Module '+index,priority:'important',
      note:'Review when this module changes',observedGeneration:'gen-1',
      evidenceSignature:'sig:'+index,firstRecordedAt:1,lastConfirmedAt:2,revision:1},
    state:'current',currentSignature:'sig:'+index,observedName:'module-'+index+'.srp',
    observedRisk:'medium',incoming:1,outgoing:2,cyclic:false,relatedNodes:['parent','child'],needsReview:false,
    ...changes,
  };
}
function projection(observations:readonly WatchObservation[]=[observation(1)]):WatchlistProjection {
  return {generation:'gen-1',complete:true,observations,current:observations.length,
    changed:0,generationStale:0,missing:0,unverified:0,urgent:0,requiringReview:0};
}

describe('watchlist export formats',()=>{
  for(const format of ['text','json','csv','markdown'] as const){
    it('exports a usable '+format+' review document',()=>{
      const result=exportArchitectureWatchlist(projection(),format);
      expect(result.format).toBe(format);
      expect(result.text.length).toBeGreaterThan(25);
      expect(result.omitted).toBe(0);
      expect(result.filename).toContain('scarp-architecture-watchlist');
    });
  }
  it('emits a parseable JSON envelope with self-verification disclaimer',()=>{
    const output=exportArchitectureWatchlist(projection(),'json');
    const parsed=JSON.parse(output.text) as {schema:string;compilerVerified:boolean;records:{status:string}[]};
    expect(parsed.schema).toBe('scarp-studio-architecture-watchlist-report/1');
    expect(parsed.compilerVerified).toBe(false);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]?.status).toBe('current');
  });
  it('includes source generation without inventing native paths',()=>{
    const output=exportArchitectureWatchlist(projection(),'text');
    expect(output.text).toContain('gen-1');
    expect(output.text).not.toContain('C:\\');
  });
  it('renders Markdown with stable table headers',()=>{
    const output=exportArchitectureWatchlist(projection(),'markdown');
    expect(output.text).toContain('| priority | kind |');
    expect(output.text).toContain('## Scarp Studio');
  });
  it('produces a consistent CSV header and rows',()=>{
    const output=exportArchitectureWatchlist(projection(),'csv');
    expect(output.text.split('\n')[0]).toContain('priority');
    expect(output.text.split('\n')[1]).toContain('important');
  });
  it('handles an empty watchlist without fabricating nodes',()=>{
    const output=exportArchitectureWatchlist(projection([]),'json');
    const parsed=JSON.parse(output.text) as {records:unknown[]};
    expect(parsed.records).toEqual([]);
    expect(output.rows).toBe(0);
  });
});

describe('safe watchlist export of user-entered notes',()=>{
  it('neutralizes spreadsheet formula text',()=>{
    const item=observation(1,{record:{...observation(1).record,note:'=HYPERLINK("bad")'}});
    const output=exportArchitectureWatchlist(projection([item]),'csv');
    expect(output.text).toContain("'=HYPERLINK");
    expect(output.text).not.toContain(',=HYPERLINK');
  });
  it('quotes commas and embedded double-quotes in CSV',()=>{
    const item=observation(1,{record:{...observation(1).record,note:'Step, "run"'}});
    const output=exportArchitectureWatchlist(projection([item]),'csv');
    expect(output.text).toContain('"Step, ""run"""');
  });
  it('escapes raw Markdown pipes inside labels',()=>{
    const item=observation(1,{observedName:'some|module.srp'});
    const output=exportArchitectureWatchlist(projection([item]),'markdown');
    expect(output.text).toContain('some\\|module.srp');
  });
  it('escapes HTML brackets in Markdown labels',()=>{
    const item=observation(1,{observedName:'<script>file</script>'});
    const output=exportArchitectureWatchlist(projection([item]),'markdown');
    expect(output.text).toContain('&lt;script&gt;');
    expect(output.text).not.toContain('<script>');
  });
  it('removes Unicode bidi overrides',()=>{
    const item=observation(1,{record:{...observation(1).record,note:'ABC\u202Ehidden'}});
    const output=exportArchitectureWatchlist(projection([item]),'text');
    expect(output.text).not.toContain('\u202E');
  });
  it('prevents an unbounded user-entered string from flooding exports',()=>{
    const item=observation(1,{record:{...observation(1).record,note:'x'.repeat(100000)}});
    const output=exportArchitectureWatchlist(projection([item]),'json');
    expect(output.text.length).toBeLessThan(3000);
  });
});

describe('watchlist report row and size limits',()=>{
  it('restricts the number of exported records',()=>{
    const all=projection(Array.from({length:30},(_,i)=>observation(i)));
    const output=exportArchitectureWatchlist(all,'json',8);
    expect(output.rows).toBe(8);
    expect(output.omitted).toBe(22);
    expect((JSON.parse(output.text) as {records:unknown[]}).records).toHaveLength(8);
  });
  it('recovers from an invalid requested row limit',()=>{
    const output=exportArchitectureWatchlist(projection(),'json',Number.NaN);
    expect(output.rows).toBe(1);
  });
  it('clamps a nonpositive limit to at least one row',()=>{
    const output=exportArchitectureWatchlist(projection(),'text',-10);
    expect(output.rows).toBe(1);
  });
  it('never truncates the middle of a valid JSON document',()=>{
    const all=projection(Array.from({length:64},(_,i)=>observation(i,{
      record:{...observation(i).record,note:'test'.repeat(400)},
    })));
    const output=exportArchitectureWatchlist(all,'json',64);
    expect(output.text.length<=MAX_WATCHLIST_EXPORT_UNITS).toBe(true);
    expect(Boolean(JSON.parse(output.text))).toBe(true);
  });
  it('preserves a reliable report completeness summary',()=>{
    const all=projection(Array.from({length:8},(_,i)=>observation(i)));
    const summary=watchlistExportSummary(exportArchitectureWatchlist(all,'text',3));
    expect(summary).toContain('5 omitted');
    expect(summary).toContain('not compiler-confirmed');
  });
  it('does not mutate the reviewed watchlist projection',()=>{
    const input=projection();const before=JSON.stringify(input);
    exportArchitectureWatchlist(input,'markdown');
    expect(JSON.stringify(input)).toBe(before);
  });
  it('produces deterministic output for the same observation set',()=>{
    const input=projection();
    expect(exportArchitectureWatchlist(input,'csv').text).toBe(exportArchitectureWatchlist(input,'csv').text);
  });
});
