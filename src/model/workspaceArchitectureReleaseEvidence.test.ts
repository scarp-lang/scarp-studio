import { describe, expect, it } from 'vitest';
import {
  EMPTY_RELEASE_EVIDENCE_STORE,
  RELEASE_CHECKS,
  recordReleaseEvidence,
  removeReleaseEvidence,
  projectReleaseEvidence,
  releaseEvidenceSummaryText,
  MAX_RELEASE_EVIDENCE_NOTE,
  MAX_RELEASE_EVIDENCE_EVENTS,
  type ReleaseEvidenceStore,
  type ReleaseEvidenceOutcome,
} from './workspaceArchitectureReleaseEvidence';

function command(checkId='frontend-typecheck',outcome:ReleaseEvidenceOutcome='passed') {
  return {
    checkId,outcome,generation:'gen-1',expectedRevision:0,
    environment:'Windows 11 x64 + current toolchain',
    note:'I ran the specified check locally and observed a successful result.',at:100,
  };
}
function save(store:ReleaseEvidenceStore,checkId='frontend-typecheck',status:ReleaseEvidenceOutcome='passed') {
  const result=recordReleaseEvidence(store,{...command(checkId,status),expectedRevision:store.revision,at:100+store.revision});
  if(!result.ok)throw new Error(result.error);
  return result.value;
}

describe('human-entered release evidence',()=>{
  it('starts with no tests auto-marked as passed',()=>{
    const summary=projectReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,'gen-1');
    expect(summary.currentPass).toBe(0);
    expect(summary.missingRequired).toBeGreaterThan(0);
    expect(summary.allRequiredSelfReported).toBe(false);
  });
  it('registers unique required and recommended checklist identities',()=>{
    expect(new Set(RELEASE_CHECKS.map(check=>check.id)).size).toBe(RELEASE_CHECKS.length);
    expect(RELEASE_CHECKS.some(check=>check.priority==='required')).toBe(true);
    expect(RELEASE_CHECKS.some(check=>check.priority==='recommended')).toBe(true);
    expect(RELEASE_CHECKS.every(check=>check.expectedProof.length>10)).toBe(true);
  });
  it('does not claim CI was automatically run',()=>{
    const summary=projectReleaseEvidence(save(EMPTY_RELEASE_EVIDENCE_STORE),'gen-1');
    expect(releaseEvidenceSummaryText(summary)).toContain('NOT been independently verified');
  });
  it('requires a matching session revision before saving',()=>{
    const state=save(EMPTY_RELEASE_EVIDENCE_STORE);
    expect(recordReleaseEvidence(state,command()).ok).toBe(false);
  });
  it('rejects unknown checklist keys',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,command('random-check')).ok).toBe(false);
  });
  it('rejects outcomes outside the human proof vocabulary',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),outcome:'auto-verified' as 'passed'}).ok).toBe(false);
  });
  it('requires a specific evidence note, even for blocked checks',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command('browser-workflow','blocked'),note:'   '}).ok).toBe(false);
  });
  it('rejects overlong test evidence and Unicode direction controls',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),note:'a'.repeat(MAX_RELEASE_EVIDENCE_NOTE+1)}).ok).toBe(false);
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),note:'\u202ehidden result'}).ok).toBe(false);
  });
  it('rejects malformed surrogate halves',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),note:'bad \ud800'}).ok).toBe(false);
  });
  it('requires a known nonempty source generation',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),generation:' '}).ok).toBe(false);
  });
  it('rejects impossible timestamps',()=>{
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),at:-2}).ok).toBe(false);
    expect(recordReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,{...command(),at:Number.NaN}).ok).toBe(false);
  });
  it('counts explicitly entered passes without marking other checks passed',()=>{
    const summary=projectReleaseEvidence(save(EMPTY_RELEASE_EVIDENCE_STORE),'gen-1');
    expect(summary.currentPass).toBe(1);
    expect(summary.pending).toBe(RELEASE_CHECKS.length-1);
  });
  it('treats a newer source generation as stale evidence',()=>{
    const summary=projectReleaseEvidence(save(EMPTY_RELEASE_EVIDENCE_STORE),'gen-2');
    expect(summary.currentPass).toBe(0);
    expect(summary.stale).toBe(1);
    expect(summary.missingRequired).toBeGreaterThan(0);
  });
  it('keeps failures and blocked checks in separate categories',()=>{
    let store=save(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-typecheck','failed');
    store=save(store,'compiler-execution','blocked');
    const summary=projectReleaseEvidence(store,'gen-1');
    expect(summary.currentFail).toBe(1);
    expect(summary.currentBlock).toBe(1);
    expect(summary.allRequiredSelfReported).toBe(false);
  });
  it('never considers incomplete required evidence a completed release',()=>{
    let state=EMPTY_RELEASE_EVIDENCE_STORE;
    for(const check of RELEASE_CHECKS.filter(item=>item.priority==='recommended'))
      state=save(state,check.id);
    expect(projectReleaseEvidence(state,'gen-1').allRequiredSelfReported).toBe(false);
  });
  it('remains explicitly self-reported even after recording all required passes',()=>{
    let state=EMPTY_RELEASE_EVIDENCE_STORE;
    for(const check of RELEASE_CHECKS.filter(item=>item.priority==='required'))
      state=save(state,check.id);
    const summary=projectReleaseEvidence(state,'gen-1');
    expect(summary.allRequiredSelfReported).toBe(true);
    expect(releaseEvidenceSummaryText(summary)).toContain('NOT been independently verified');
  });
  it('supports a later rerun without losing the audit sequence',()=>{
    const first=save(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-typecheck','failed');
    const updated=save(first,'frontend-typecheck','passed');
    expect(updated.records).toHaveLength(1);
    expect(updated.records[0]?.revision).toBe(2);
    expect(updated.events.map(event=>event.kind)).toEqual(['recorded','retested']);
  });
  it('retains monotonically increasing timestamps on reruns',()=>{
    const first=save(EMPTY_RELEASE_EVIDENCE_STORE);
    const result=recordReleaseEvidence(first,{...command(),expectedRevision:first.revision,at:10});
    if(!result.ok)throw new Error(result.error);
    expect(result.value.records[0]?.lastRecordedAt).toBe(100);
  });
  it('requires an explicit revision-matched removal',()=>{
    const first=save(EMPTY_RELEASE_EVIDENCE_STORE);
    expect(removeReleaseEvidence(first,'frontend-typecheck',0,110).ok).toBe(false);
    const removed=removeReleaseEvidence(first,'frontend-typecheck',1,110);
    if(!removed.ok)throw new Error(removed.error);
    expect(removed.value.records).toHaveLength(0);
    expect(removed.value.events[1]?.kind).toBe('removed');
  });
  it('refuses to remove an absent check',()=>{
    expect(removeReleaseEvidence(EMPTY_RELEASE_EVIDENCE_STORE,'frontend-typecheck',0,100).ok).toBe(false);
  });
  it('does not implicitly discard earlier evidence from other checks',()=>{
    let state=save(EMPTY_RELEASE_EVIDENCE_STORE);
    state=save(state,'browser-workflow','failed');
    const removed=removeReleaseEvidence(state,'browser-workflow',state.revision,120);
    if(!removed.ok)throw new Error(removed.error);
    expect(removed.value.records.map(item=>item.checkId)).toEqual(['frontend-typecheck']);
  });
  it('caps growing audit events without changing stored current outcomes',()=>{
    let state=EMPTY_RELEASE_EVIDENCE_STORE;
    for(let index=0;index<MAX_RELEASE_EVIDENCE_EVENTS+10;index++) {
      state=save(state);
    }
    expect(state.events).toHaveLength(MAX_RELEASE_EVIDENCE_EVENTS);
    expect(state.records).toHaveLength(1);
    expect(state.records[0]?.revision).toBe(MAX_RELEASE_EVIDENCE_EVENTS+10);
  });
  it('rejects stale revisions after any explicit removal',()=>{
    const first=save(EMPTY_RELEASE_EVIDENCE_STORE);
    const removed=removeReleaseEvidence(first,'frontend-typecheck',1,110);
    if(!removed.ok)throw new Error(removed.error);
    expect(recordReleaseEvidence(removed.value,{...command(),expectedRevision:1}).ok).toBe(false);
  });
  it('is deterministic for the same ledger and source generation',()=>{
    const state=save(EMPTY_RELEASE_EVIDENCE_STORE);
    expect(projectReleaseEvidence(state,'gen-1')).toEqual(projectReleaseEvidence(state,'gen-1'));
  });
});
