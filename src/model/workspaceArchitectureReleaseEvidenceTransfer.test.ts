import {describe,it,expect} from 'vitest';
import {EMPTY_RELEASE_EVIDENCE_STORE,recordReleaseEvidence,
  projectReleaseEvidence,type ReleaseEvidenceStore} from './workspaceArchitectureReleaseEvidence';
import {
  exportReleaseEvidenceTransfer,importReleaseEvidenceTransfer,releaseTransferSummary,
  RELEASE_EVIDENCE_TRANSFER_SCHEMA,MAX_RELEASE_EVIDENCE_TRANSFER_UNITS,
} from './workspaceArchitectureReleaseEvidenceTransfer';
const GEN='source-g';
function local(store:ReleaseEvidenceStore=EMPTY_RELEASE_EVIDENCE_STORE,
  id='frontend-unit',outcome:'passed'|'failed'|'blocked'='passed'){
  const result=recordReleaseEvidence(store,{checkId:id,outcome,generation:GEN,
    expectedRevision:store.revision,note:'Actual command and logs inspected',
    environment:'Windows 11',at:100});
  if(!result.ok)throw new Error(result.error);
  return result.value;
}
function transfer(store=local()):string {
  const result=exportReleaseEvidenceTransfer(store,GEN,200);
  if(!result.ok)throw new Error(result.error);
  return result.value;
}
function imported(text=transfer(),into:ReleaseEvidenceStore=EMPTY_RELEASE_EVIDENCE_STORE){
  return importReleaseEvidenceTransfer(into,text,into.revision,300);
}
function editableDoc():Record<string,unknown> {return JSON.parse(transfer()) as Record<string,unknown>;}
function replaceRecord(callback:(record:Record<string,unknown>)=>void):string {
  const doc=editableDoc();const list=doc.records as Record<string,unknown>[];callback(list[0]!);
  return JSON.stringify(doc);
}

describe('release evidence transfer is explicitly untrusted',()=>{
  it('exports the documented schema and no independent CI assertion',()=>{
    const data=JSON.parse(transfer()) as Record<string,unknown>;
    expect(data.schema).toBe(RELEASE_EVIDENCE_TRANSFER_SCHEMA);
    expect(data.independentVerification).toBe(false);
  });
  it('imports only human records and does not claim they passed this environment',()=>{
    const result=imported();expect(result.ok).toBe(true);
    if(result.ok){
      expect(result.value.imported).toBe(1);
      expect(result.value.store.records[0]?.origin).toBe('imported-human-record');
      expect(projectReleaseEvidence(result.value.store,GEN).rows.find(item=>item.check.id==='frontend-unit')?.visibility).toBe('stale');
    }
  });
  it('reports imported records as unverified in the UI summary',()=>{
    const result=imported();if(!result.ok)throw new Error(result.error);
    expect(releaseTransferSummary(result.value)).toContain('unverified');
  });
  it('does not overwrite local human evidence with imported evidence',()=>{
    const store=local();const result=imported(transfer(local(undefined,'frontend-unit','failed')),store);
    expect(result.ok).toBe(true);
    if(result.ok){
      expect(result.value.imported).toBe(0);
      expect(result.value.preservedLocal).toBe(1);
      expect(result.value.store.records[0]?.outcome).toBe('passed');
    }
  });
  it('allows explicit reconfirmation of imported evidence after human review',()=>{
    const entry=imported();if(!entry.ok)throw new Error(entry.error);
    const localAgain=local(entry.value.store);
    expect(projectReleaseEvidence(localAgain,GEN).rows.find(item=>item.check.id==='frontend-unit')?.visibility).toBe('current');
    expect(localAgain.records[0]?.origin).toBe('human-entered');
  });
  it('cannot silently become independent CI evidence even after reconfirmation',()=>{
    const entry=imported();if(!entry.ok)throw new Error(entry.error);
    expect(projectReleaseEvidence(local(entry.value.store),GEN).currentPass).toBe(1);
    expect(entry.value.warning).toContain('independently');
  });
  it('records an explicit imported audit event',()=>{
    const result=imported();if(!result.ok)throw new Error(result.error);
    expect(result.value.store.events.at(-1)?.kind).toBe('imported');
  });
  it('roundtrips safely after an import without silently making it current',()=>{
    const result=imported();if(!result.ok)throw new Error(result.error);
    const exported=exportReleaseEvidenceTransfer(result.value.store,GEN,401);
    if(!exported.ok)throw new Error(exported.error);
    const next=imported(exported.value);
    if(!next.ok)throw new Error(next.error);
    expect(projectReleaseEvidence(next.value.store,GEN).stale).toBe(1);
  });
});

describe('release evidence transfer rejects malformed or dangerous payloads atomically',()=>{
  it('rejects malformed JSON',()=>{
    expect(imported('{not-json').ok).toBe(false);
  });
  it('rejects missing trust declaration',()=>{
    const doc=editableDoc();delete doc.independentVerification;
    expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('rejects false claims of independent verification',()=>{
    const doc=editableDoc();doc.independentVerification=true;
    expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('rejects an unknown schema',()=>{
    const doc=editableDoc();doc.schema='other';
    expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('rejects unsupported check IDs',()=>{
    expect(imported(replaceRecord(record=>{record.checkId='unknown-unsafe-command';})).ok).toBe(false);
  });
  it('rejects forged status values',()=>{
    expect(imported(replaceRecord(record=>{record.outcome='ci-verified';})).ok).toBe(false);
  });
  it('rejects negative timestamps',()=>{
    expect(imported(replaceRecord(record=>{record.recordedAt=-1;})).ok).toBe(false);
  });
  it('rejects invalid Unicode surrogate sequences',()=>{
    expect(imported(replaceRecord(record=>{record.note='bad\ud800';})).ok).toBe(false);
  });
  it('rejects Unicode direction overrides in imported notes',()=>{
    expect(imported(replaceRecord(record=>{record.note='safe\u202Ehidden';})).ok).toBe(false);
  });
  it('rejects duplicate check IDs',()=>{
    const doc=editableDoc();const list=doc.records as Record<string,unknown>[];
    list.push({...list[0]});expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('rejects an oversized transfer',()=>{
    const text='a'.repeat(MAX_RELEASE_EVIDENCE_TRANSFER_UNITS+1);
    expect(imported(text).ok).toBe(false);
  });
  it('rejects source generation omissions',()=>{
    const doc=editableDoc();doc.generation='';
    expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('rejects excessively long evidence notes',()=>{
    expect(imported(replaceRecord(record=>{record.note='x'.repeat(10000);})).ok).toBe(false);
  });
  it('does not mutate an existing ledger when import fails',()=>{
    const store=local();const before=JSON.stringify(store);
    imported('{',store);expect(JSON.stringify(store)).toBe(before);
  });
  it('rejects imports against stale store revisions',()=>{
    const store=local();
    expect(importReleaseEvidenceTransfer(store,transfer(),0,500).ok).toBe(false);
  });
  it('rejects noninteger import timestamps',()=>{
    expect(importReleaseEvidenceTransfer(EMPTY_RELEASE_EVIDENCE_STORE,transfer(),0,Number.NaN).ok).toBe(false);
  });
  it('rejects an unsupported record count',()=>{
    const doc=editableDoc();doc.records=Array.from({length:100},()=>({...((doc.records as object[])[0])}));
    expect(imported(JSON.stringify(doc)).ok).toBe(false);
  });
  it('does not create a new revision if only local conflicts are preserved',()=>{
    const store=local();const result=imported(transfer(),store);
    if(!result.ok)throw new Error(result.error);
    expect(result.value.store).toBe(store);
  });
});
