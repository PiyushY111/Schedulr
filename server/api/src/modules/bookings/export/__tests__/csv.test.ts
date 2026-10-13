import { describe, expect, it } from 'vitest';

import { csvCell, csvLine, UTF8_BOM } from '../csv';

describe('csvCell', () => {
  it.each([
    ['=HYPERLINK("http://evil.test","x")', `"'=HYPERLINK(""http://evil.test"",""x"")"`],
    ['+1 555', "'+1 555"],
    ['-5', "'-5"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tlead tab', "'\tlead tab"],
    ['\rlead cr', `"'\rlead cr"`],
  ])('neutralises a formula-looking cell %j', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });

  it('quotes commas, quotes and line breaks, doubling embedded quotes', () => {
    expect(csvCell('Lee, Sam')).toBe('"Lee, Sam"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
  });

  it('leaves plain text, numbers and booleans alone; empty for null', () => {
    expect(csvCell('Intro call')).toBe('Intro call');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('joins lists with "; "', () => {
    expect(csvCell(['a', 'b'])).toBe('a; b');
  });
});

describe('csvLine', () => {
  it('ends every line with CRLF (RFC 4180)', () => {
    expect(csvLine(['a', 'b,c', null])).toBe('a,"b,c",\r\n');
  });

  it('exposes the UTF-8 BOM Excel needs', () => {
    expect(UTF8_BOM).toBe('﻿');
  });
});
