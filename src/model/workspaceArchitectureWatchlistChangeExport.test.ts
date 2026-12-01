import {describe,it,expect} from 'vitest';
import type {WatchlistChangeReport} from './workspaceArchitectureWatchlistChanges';
import {MAX_WATCH_CHANGE_EXPORT_UNITS,exportArchitectureWatchChanges}
  from './workspaceArchitectureWatchlistChangeExport';
function result(index:number,label='main.srp'):WatchlistChangeReport {
  return {nodeId:'node-'+index,state:'changed',previousGeneration:'g1',currentGeneration:'g2',
    previousLabel:label,currentLabel:label,addedIncoming:['a'],removedIncoming:[],
    addedOutgoing:['b'],removedOutgoing:['c'],addedCycles:[],removedCycles:[],
    previousRisk:'medium',currentRisk:'high',riskChanged:true,labelChanged:false,
    generationChanged:true,omittedEdgeDetails:0,reliableWithinBounds:true,summary:'Structural change observed'};
}
describe('portable structural watch change reports',()=>{
  for(const format of ['markdown','json','csv','text'] as const){
    it('exports '+format+' without source code or raw edge IDs',()=>{
      const output=exportArchitectureWatchChanges([result(1)],format);
      expect(output.format).toBe(format);
      expect(output.rows).toBe(1);
      expect(output.text).toContain('main.srp');
      expect(output.text).not.toContain('node-1');
    });
  }
  it('keeps JSON valid under a restricted row limit',()=>{
    const output=exportArchitectureWatchChanges([result(1),result(2)],'json',1);
    expect(output.rows).toBe(1);expect(output.omitted).toBe(1);
    expect((JSON.parse(output.text) as {records:unknown[]}).records).toHaveLength(1);
  });
  it('prevents formula injection into CSV cells',()=>{
    const output=exportArchitectureWatchChanges([result(1,'=SUM(1+1)')],'csv');
    expect(output.text).toContain("'=SUM(1+1)");
    expect(output.text).not.toContain(',=SUM(1+1)');
  });
  it('escapes Markdown special characters',()=>{
    const output=exportArchitectureWatchChanges([result(1,'<A|B>')],'markdown');
    expect(output.text).toContain('&lt;A\\|B&gt;');
  });
  it('removes invisible control and direction overrides',()=>{
    const output=exportArchitectureWatchChanges([result(1,'safe\u202Eunsafe')],'text');
    expect(output.text).not.toContain('\u202E');
  });
  it('never exceeds the output bound under large batches',()=>{
    const many=Array.from({length:64},(_,index)=>result(index,'long'.repeat(200)));
    const output=exportArchitectureWatchChanges(many,'json',64);
    expect(output.text.length<=MAX_WATCH_CHANGE_EXPORT_UNITS).toBe(true);
    expect(Boolean(JSON.parse(output.text))).toBe(true);
  });
  it('rejects nonpositive limits by clamping to one',()=>{
    expect(exportArchitectureWatchChanges([result(1)],'text',0).rows).toBe(1);
  });
  it('has an explicit disclaimer against independent compiler verification',()=>{
    expect(exportArchitectureWatchChanges([result(1)]).warning).toContain('not verified');
  });
});
