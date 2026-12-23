import { describe, expect, it } from 'vitest';
import { codeTokens, MAX_COMMENT_PREVIEW_UNITS, MAX_INSIGHT_SOURCE_UNITS, scanScarpSource, tokenAtOffset } from './sourceLex';
import { collectScarpRawImports } from '../model/sourceImports';
import { findScarpCommentTasks } from '../model/commentTasks';
import { summarizeScarpSource } from '../model/sourceSummary';

const ids = (source: string) => codeTokens(scanScarpSource(source).tokens)
  .filter(token => token.kind === 'identifier').map(token => token.text);

describe('compiler-compatible opaque lexical regions', () => {
  it('keeps inner comments and comment-looking delimiters opaque to code and line-task consumers', () => {
    const source = 'before /* outer 🌍\r\n/* nested */\rimport "not.srp" as ghost;\n// FIXME hidden\r*/ after\n// TODO visible';
    const report = scanScarpSource(source);
    expect(ids(source)).toEqual(['before', 'after']);
    expect(report.lineEnding).toBe('mixed');
    expect(report.commentCount).toBe(2);
    expect(report.issues).toEqual([]);
    expect(collectScarpRawImports(source).references).toEqual([]);
    expect(findScarpCommentTasks(source).tasks.map(task => task.description)).toEqual(['visible']);
    const interior = tokenAtOffset(report.tokens, source.indexOf('ghost'));
    expect(interior).toMatchObject({ kind: 'comment', start: 7 });
    expect(report.tokens.find(token => token.text === 'after')).toMatchObject({ line: 5, column: 4 });
  });

  it('uses bounded iterative nesting and retains a complete, truncated comment region', () => {
    const depth = 25_000;
    const text = '/*'.repeat(depth) + 'ghost' + '*/'.repeat(depth) + 'done';
    expect(text.length).toBeLessThan(MAX_INSIGHT_SOURCE_UNITS);
    const scan = scanScarpSource(text);
    expect(scan.complete).toBe(true);
    expect(scan.tokens).toHaveLength(2);
    expect(scan.tokens[0]).toMatchObject({ kind: 'comment', end: text.length - 4, previewTruncated: true });
    expect(scan.tokens[0].text).toHaveLength(MAX_COMMENT_PREVIEW_UNITS);
    expect(ids(text)).toEqual(['done']);
  });

  it('never invents code after an unterminated block opener or overlapping delimiter', () => {
    for (const source of ['before /*/', 'before /* nested /* done */\r\nimport "no.srp" as ghost;']) {
      const scan = scanScarpSource(source);
      expect(scan.complete).toBe(false);
      expect(ids(source)).toEqual(['before']);
      expect(scan.issues).toEqual([expect.objectContaining({
        kind: 'unterminated-block-comment', offset: 7, line: 1, column: 8,
      })]);
    }
    expect(ids('/**/okay /* /* */ */ valid')).toEqual(['okay', 'valid']);
    const comments = summarizeScarpSource('/* not closed').notes.join(' ');
    expect(comments).toContain('unterminated block comment');
    expect(comments).not.toContain('safety budget');
    const oversized = summarizeScarpSource('x'.repeat(MAX_INSIGHT_SOURCE_UNITS + 1)).notes.join(' ');
    expect(oversized).toContain('safety budget');
  });

  it('does not confuse nested block markers inside an ordinary quote or a line comment', () => {
    const source = 'print("/*") // /* not a block\rimport "ok.srp" as visible;';
    expect(scanScarpSource(source).issues).toEqual([]);
    expect(collectScarpRawImports(source).references.map(item => item.specifier)).toEqual(['ok.srp']);
  });
});

describe('hash-fenced raw Scarp text', () => {
  it('consumes exact fences without interpreting quote fragments, comment markers, imports or escapes', () => {
    const raw = 'r##"first\\n "#\r\nimport "ghost.srp" as hidden;\r// TODO hidden\n/* not a comment */"##';
    const source = 'before ' + raw + '\r\nimport "real.srp" as visible;\n// TODO real';
    const scan = scanScarpSource(source);
    expect(scan.issues).toEqual([]);
    expect(scan.stringCount).toBe(2);
    expect(scan.commentCount).toBe(1);
    const rawToken = scan.tokens[1];
    expect(rawToken).toMatchObject({ kind: 'string', start: 7, end: 7 + raw.length, text: raw });
    expect(ids(source)).toEqual(['before', 'import', 'as', 'visible']);
    expect(collectScarpRawImports(source).references.map(item => item.specifier)).toEqual(['real.srp']);
    expect(findScarpCommentTasks(source).tasks.map(task => task.description)).toEqual(['real']);
  });

  it('accepts the exact 16-mark limit, leaves an extra closing mark outside, and checks starts at token boundaries', () => {
    const fence = '#'.repeat(16);
    const valid = 'r' + fence + '"x"' + fence + '# after';
    const scan = scanScarpSource(valid);
    expect(scan.issues).toEqual([]);
    expect(scan.tokens[0]).toMatchObject({ kind: 'string', end: valid.indexOf(' after') - 1 });
    expect(scan.tokens[1].text).toBe('#');
    expect(ids(valid)).toEqual(['after']);
    expect(ids('other_r#name')).toEqual(['other_r', 'name']);
  });

  it('marks incomplete fences without making hidden tokens actionable', () => {
    for (const [source, issue] of [
      ['before r##"\nimport "ghost.srp" as hidden;', 'unterminated-string'],
      ['before r' + '#'.repeat(17) + '"bad\nimport "ghost.srp" as hidden;', 'raw-fence-limit'],
      ['before r' + '#'.repeat(90_000) + '"oversized\n// TODO hidden', 'raw-fence-limit'],
    ]) {
      const scan = scanScarpSource(source);
      expect(scan.complete).toBe(false);
      expect(scan.scannedUnits).toBe(source.length);
      expect(scan.issues).toEqual([expect.objectContaining({ kind: issue, offset: 7, line: 1, column: 8 })]);
      expect(ids(source)).toEqual(['before']);
      expect(findScarpCommentTasks(source).tasks).toEqual([]);
    }
  });
});
