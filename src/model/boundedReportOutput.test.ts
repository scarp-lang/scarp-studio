import { describe, expect, it } from 'vitest';
import { escapeReportMarkdownCell, fitReportRows, quoteReportCsvCell, spreadsheetSafeCell } from './boundedReportOutput';

describe('format-preserving report budgets', () => {
  const rows = ['alpha', 'beta', 'gamma', 'delta'];
  const json = (values: readonly string[]) => JSON.stringify({ rows: values });

  it('retains the complete report when it exactly fits', () => {
    expect(fitReportRows(rows, json, json(rows).length)).toEqual({
      text: json(rows), rows: 4, truncated: false,
    });
  });

  it('retains a maximal parseable JSON prefix', () => {
    const limit = json(rows.slice(0, 2)).length;
    const result = fitReportRows(rows, json, limit);
    expect(result.rows).toBe(2);
    expect(result.truncated).toBe(true);
    expect(JSON.parse(result.text)).toEqual({ rows: rows.slice(0, 2) });
  });

  it('retains valid empty JSON if the first record cannot fit', () => {
    expect(fitReportRows(rows, json, json([]).length)).toEqual({
      text: json([]), rows: 0, truncated: true,
    });
  });

  it('rejects impossible or invalid budgets', () => {
    for (const budget of [-1, 1.5, NaN, Infinity]) {
      expect(() => fitReportRows(rows, json, budget)).toThrow(RangeError);
    }
    expect(() => fitReportRows(rows, json, 1)).toThrow(RangeError);
  });

  it('preserves complete Unicode data and CSV rows', () => {
    const emojis = ['😀', '🐈'];
    const result = fitReportRows(emojis, json, json(emojis.slice(0, 1)).length);
    expect(JSON.parse(result.text).rows).toEqual(['😀']);
    const csv = (items: readonly string[]) => ['name', ...items.map(quoteReportCsvCell)].join('\n');
    const csvResult = fitReportRows(['a', 'b,"c"', 'd'], csv, csv(['a', 'b,"c"']).length);
    expect(csvResult.rows).toBe(2);
    expect(csvResult.text).toBe('name\na\n"b,""c"""');
  });

  it('finds the exact largest prefix for every budget', () => {
    for (let budget = json([]).length; budget <= json(rows).length + 1; budget++) {
      const expected = rows.filter((_, i) => json(rows.slice(0, i + 1)).length <= budget).length;
      const actual = fitReportRows(rows, json, budget);
      expect(actual.rows).toBe(expected);
      expect(actual.text).toBe(json(rows.slice(0, expected)));
    }
  });
});

describe('safe report encoding', () => {
  it('neutralizes formula-like source strings', () => {
    for (const value of ['=1+1', '+SUM(A1)', '-1+2', '@SUM(A1)', '  =1', '\tvalue', '＝1', '\uFEFF=1']) {
      expect(spreadsheetSafeCell(value)).toMatch(/^'/);
    }
  });

  it('leaves genuine numbers and ordinary strings untouched', () => {
    expect(spreadsheetSafeCell(-42)).toBe('-42');
    expect(spreadsheetSafeCell('normal.srp')).toBe('normal.srp');
    expect(spreadsheetSafeCell('a=b')).toBe('a=b');
  });

  it('quotes escaped CSV data after neutralizing formula strings', () => {
    expect(quoteReportCsvCell('=SUM(1,2)')).toBe('"\'=SUM(1,2)"');
    expect(quoteReportCsvCell('a\r\nb\rc\nd')).toBe('a b c d');
    expect(quoteReportCsvCell('a,"b"')).toBe('"a,""b"""');
  });

  it('renders raw HTML, Markdown links and separators as escaped text', () => {
    expect(escapeReportMarkdownCell('<img src=x>')).toBe('&lt;img src=x&gt;');
    expect(escapeReportMarkdownCell('[label](url)')).toBe('\\[label\\](url)');
    expect(escapeReportMarkdownCell('a|b\\c')).toBe('a\\|b\\\\c');
    expect(escapeReportMarkdownCell('&lt;')).toBe('&amp;lt;');
  });
});
