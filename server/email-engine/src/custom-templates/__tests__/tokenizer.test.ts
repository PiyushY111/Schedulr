import { describe, expect, it } from 'vitest';

import { tokenize } from '../tokenizer';

describe('tokenize', () => {
  it('splits text and variables, keeping each token’s position', () => {
    const { tokens, issues } = tokenize('Hi {{ invitee.name }},\nsee {{event.title}}');

    expect(issues).toEqual([]);
    expect(tokens).toEqual([
      { type: 'text', value: 'Hi ', offset: 0, line: 1, column: 1 },
      { type: 'variable', name: 'invitee.name', offset: 3, end: 21, line: 1, column: 4 },
      { type: 'text', value: ',\nsee ', offset: 21, line: 1, column: 22 },
      { type: 'variable', name: 'event.title', offset: 27, end: 42, line: 2, column: 5 },
    ]);
  });

  it('turns \\{{ into a literal {{', () => {
    const { tokens, issues } = tokenize('Use \\{{literal}} braces');

    expect(issues).toEqual([]);
    expect(
      tokens.map((token) => (token.type === 'text' ? token.value : `<${token.name}>`)),
    ).toEqual(['Use ', '{{', 'literal}} braces']);
  });

  it.each([
    ['{{ invitee.name', 'malformed_token', 'Unclosed {{'],
    ['{{}}', 'malformed_token', 'Empty {{ }}'],
    ['{{   }}', 'malformed_token', 'Empty {{ }}'],
    ['{{ a {{ b }} }}', 'malformed_token', 'Nested {{'],
    ['{{{ invitee.name }}}', 'malformed_token', 'Triple braces are not supported'],
    ['{{ invitee name }}', 'malformed_token', 'Variable names use letters, digits, _ and .'],
    ['{{ #if x }}', 'malformed_token', 'Variable names use letters, digits, _ and .'],
    ['{{ invitee..name }}', 'malformed_token', 'Variable names use letters, digits, _ and .'],
  ])('reports %j as %s', (source, code, message) => {
    const { issues } = tokenize(source);

    expect(issues).toEqual([{ code, message, offset: 0, line: 1, column: 1 }]);
  });

  it('reports a malformed token at its own line and column', () => {
    const { issues } = tokenize('line one\n  ok {{ bad name }}');

    expect(issues).toEqual([
      expect.objectContaining({ code: 'malformed_token', line: 2, column: 6, offset: 14 }),
    ]);
  });

  it('keeps a malformed token as literal text so the rest still tokenizes', () => {
    const { tokens } = tokenize('{{ bad name }} and {{ event.title }}');

    expect(tokens.at(-1)).toMatchObject({ type: 'variable', name: 'event.title' });
    expect(tokens[0]).toMatchObject({ type: 'text', value: '{{ bad name }} and ' });
  });
});
