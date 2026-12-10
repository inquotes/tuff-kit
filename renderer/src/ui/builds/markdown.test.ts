import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from './markdown.ts';

const text = (v: string) => ({ t: 'text', v });

describe('parseMarkdown', () => {
  it('reads the notes a Run writes', () => {
    const blocks = parseMarkdown(
      [
        '## What changed (from v001’s Feedback)',
        '- Walls now **white concrete** and `calcite` infill',
        '- Roof ridge raised by one block,',
        '  steeper pitch.',
        '',
        '1. Base',
        '2. Frame',
        '',
        'tuff-kit commit 1c41cbf',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.t)).toEqual(['heading', 'list', 'list', 'para']);
    expect(blocks[0]).toEqual({ t: 'heading', level: 2, c: [text('What changed (from v001’s Feedback)')] });
    const list = blocks[1] as Extract<(typeof blocks)[number], { t: 'list' }>;
    expect(list.ordered).toBe(false);
    expect(list.items).toHaveLength(2);
    expect(list.items[0]!.c).toEqual([text('Walls now '), { t: 'strong', c: [text('white concrete')] }, text(' and '), { t: 'code', v: 'calcite' }, text(' infill')]);
    expect(list.items[1]!.c).toEqual([text('Roof ridge raised by one block, steeper pitch.')]);
    expect(blocks[2]).toMatchObject({ t: 'list', ordered: true, start: 1 });
  });

  it('keeps HTML as text (the DOM builder makes text nodes of it)', () => {
    const blocks = parseMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(blocks).toEqual([{ t: 'para', c: [text('<script>alert(1)</script> <img src=x onerror=alert(1)>')] }]);
  });

  it('leaves out a comment on a line of its own, but not inside code', () => {
    const blocks = parseMarkdown('<!-- Facts. Leave them as they are. -->\n- Made today\n\n```\n<!-- kept -->\n```');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ t: 'list' });
    expect(blocks[1]).toMatchObject({ t: 'code', text: '<!-- kept -->' });
  });

  it('reads fenced code as it is', () => {
    const blocks = parseMarkdown('```ts\nconst a = **1**;\n<b>\n```\nafter');
    expect(blocks).toEqual([
      { t: 'code', lang: 'ts', text: 'const a = **1**;\n<b>' },
      { t: 'para', c: [text('after')] },
    ]);
  });

  it('nests lists by indent and reads task boxes', () => {
    const blocks = parseMarkdown('- [x] roof\n  - spruce stairs\n  - slabs\n- [ ] chimney');
    const list = blocks[0] as Extract<(typeof blocks)[number], { t: 'list' }>;
    expect(list.items.map((i) => i.task)).toEqual(['done', 'open']);
    expect(list.items[0]!.children[0]).toMatchObject({ t: 'list', items: [{ c: [text('spruce stairs')] }, { c: [text('slabs')] }] });
  });

  it('reads tables, quotes and rules', () => {
    const blocks = parseMarkdown('| View | Rounds |\n|---|---:|\n| front-left | 2 |\n\n> checked\n\n---');
    expect(blocks[0]).toEqual({ t: 'table', head: [[text('View')], [text('Rounds')]], rows: [[[text('front-left')], [text('2')]]] });
    expect(blocks[1]).toEqual({ t: 'quote', blocks: [{ t: 'para', c: [text('checked')] }] });
    expect(blocks[2]).toEqual({ t: 'rule' });
  });

  it('cuts notes that are far too long, and says so', () => {
    const blocks = parseMarkdown('x'.repeat(300_000));
    expect(blocks.at(-1)).toMatchObject({ t: 'para', c: [{ t: 'em' }] });
  });
});

describe('parseInline', () => {
  it('leaves underscores inside words alone', () => {
    expect(parseInline('cottage_v002 and snake_case_name')).toEqual([text('cottage_v002 and snake_case_name')]);
    expect(parseInline('_this_ is em')).toEqual([{ t: 'em', c: [text('this')] }, text(' is em')]);
  });

  it('reads links and images without following them', () => {
    expect(parseInline('see [the render](renders/front.png) ![front](x.png)')).toEqual([
      text('see '),
      { t: 'link', c: [text('the render')], href: 'renders/front.png' },
      text(' '),
      { t: 'image', alt: 'front', src: 'x.png' },
    ]);
  });

  it('reads escapes, strike and stray markers as text', () => {
    expect(parseInline('\\*not em\\* ~~gone~~ 2 * 3 * 4')).toEqual([text('*not em* '), { t: 'del', c: [text('gone')] }, text(' 2 * 3 * 4')]);
  });

  it('joins soft line breaks with a space', () => {
    expect(parseInline('one\ntwo')).toEqual([text('one two')]);
  });
});
