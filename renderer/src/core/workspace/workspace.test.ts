import { describe, expect, it } from 'vitest';
import {
  buildPrompt, defaultPromptKind, formatSize, isValidName, nameProblem, nextVersionNumber, parseBrief, parsePalette, parseSize,
  parseVersionFileName, promptLine, serializeBrief, serializePalette, slugify, versionDisplayName, versionFileName, versionFileNames,
  validationFor, versionId, WorkspaceFileError, type Brief, type Palette,
} from './index.ts';

const SPEC_PALETTE = `name: tudor-cottage
version: "26.3"
families: [cobblestone, andesite, tuff, spruce, dark_oak, white_concrete, calcite, deepslate, diorite]
strict: false   # true: only these Families; false: may add a few bridging blocks
`;

const SPEC_BRIEF = `---
name: cottage
palette: tudor-cottage
size: 9x12x9          # largest W×H×D
style: tudor cottage  # free text until style guides exist
references: [refs/front.png]
---
A small two-room cottage on a stone base…
`;

describe('Palette', () => {
  it('reads the spec example', () => {
    expect(parsePalette(SPEC_PALETTE, 'palettes/tudor-cottage.yaml')).toEqual({
      name: 'tudor-cottage',
      version: '26.3',
      families: ['cobblestone', 'andesite', 'tuff', 'spruce', 'dark_oak', 'white_concrete', 'calcite', 'deepslate', 'diorite'],
      strict: false,
    });
  });

  it('writes in the spec style and reads back the same', () => {
    const p = parsePalette(SPEC_PALETTE, 'p.yaml');
    const text = serializePalette(p);
    expect(text).toBe(
      'name: tudor-cottage\nversion: "26.3"\nfamilies: [cobblestone, andesite, tuff, spruce, dark_oak, white_concrete, calcite, deepslate, diorite]\nstrict: false\n',
    );
    expect(parsePalette(text, 'p.yaml')).toEqual(p);
    expect(serializePalette({ name: 'empty', version: '26.3', families: [], strict: true })).toBe('name: empty\nversion: "26.3"\nfamilies: []\nstrict: true\n');
  });

  it('keeps an unquoted version as written, and strict defaults to false', () => {
    expect(parsePalette('name: a\nversion: 26.10\nfamilies: [stone]\n', 'a.yaml')).toEqual({ name: 'a', version: '26.10', families: ['stone'], strict: false });
  });

  it('names the file and the problem', () => {
    const problem = (text: string) => {
      try {
        parsePalette(text, 'palettes/x.yaml');
      } catch (e) {
        expect(e).toBeInstanceOf(WorkspaceFileError);
        return (e as Error).message;
      }
      throw new Error('no error');
    };
    expect(problem('name: x\nversion: "26.3"\nfamilies: [a, b\n')).toMatch(/^palettes\/x\.yaml: line \d+: invalid YAML/);
    expect(problem('- a\n- b\n')).toBe('palettes/x.yaml: expected fields like "name: …", found something else');
    expect(problem('version: "26.3"\nfamilies: []\n')).toMatch(/^palettes\/x\.yaml: "name" is missing/);
    expect(problem('name: Tudor Cottage\nversion: "26.3"\nfamilies: []\n')).toMatch(/"name": "Tudor Cottage" may only hold lowercase/);
    expect(problem('name: x\nfamilies: []\n')).toMatch(/"version" must be the Target version/);
    expect(problem('name: x\nversion: "26.3"\nfamilies: spruce\n')).toMatch(/"families" must be a list/);
    expect(problem('name: x\nversion: "26.3"\nfamilies: [spruce, Dark Oak]\n')).toMatch(/"families" entry 2 \("Dark Oak"\)/);
    expect(problem('name: x\nversion: "26.3"\nfamilies: [spruce, spruce]\n')).toMatch(/lists spruce twice/);
    expect(problem('name: x\nversion: "26.3"\nfamilies: []\nstrict: maybe\n')).toMatch(/"strict" must be true or false/);
    expect(problem('name: x\nversion: "26.3"\nfamilies: []\npin: [stone]\n')).toMatch(/unknown field "pin" \(known: name, version, families, strict\)/);
    expect(problem('name: x\nname: y\nversion: "26.3"\nfamilies: []\n')).toMatch(/invalid YAML/);
  });
});

describe('Brief', () => {
  const brief: Brief = {
    name: 'cottage',
    palette: 'tudor-cottage',
    size: { width: 9, height: 12, depth: 9 },
    style: 'tudor cottage',
    references: ['refs/front.png'],
    body: 'A small two-room cottage on a stone base…\n',
  };

  it('reads the spec example', () => {
    const legacy = parseBrief(SPEC_BRIEF, 'builds/cottage/brief.md');
    expect(validationFor(legacy)).toEqual({ enabled: false, production: false, containment: false });
    expect(legacy).toStrictEqual(brief);
  });

  it('defaults technical and combined Builds to both checks and only allows technical Builds to omit the Palette', () => {
    const technical = parseBrief('---\nname: coop\nbuildType: technical\n---\nCollect eggs.', 'brief.md');
    expect(technical).toStrictEqual({ name: 'coop', buildType: 'technical', palette: '', style: '', references: [], body: 'Collect eggs.' });
    expect(serializeBrief(technical)).not.toMatch(/^(palette|style|validation):/m);
    expect(parseBrief(serializeBrief(technical), 'brief.md')).toStrictEqual(technical);
    for (const buildType of ['technical', 'both'] as const) {
      expect(validationFor({ ...brief, buildType })).toStrictEqual({ enabled: true, production: true, containment: true });
    }
    for (const buildType of ['architectural', 'both'] as const) {
      expect(() => parseBrief(`---\nname: coop\nbuildType: ${buildType}\n---\n`, 'brief.md')).toThrow(/palette/);
      expect(() => serializeBrief({ ...brief, buildType, palette: '' })).toThrow(/palette/);
    }
  });

  it('round-trips explicit choices and free text without interpreting YAML or changing the idea', () => {
    for (const buildType of ['technical', 'both'] as const) {
      const validation = { enabled: false, production: true, containment: false, target: '200', conditions: 'Time: day #1\n---\nNo players' };
      const b = { ...brief, buildType, style: buildType === 'technical' ? '' : brief.style, validation };
      const parsed = parseBrief(serializeBrief(b), 'brief.md');
      expect(parsed).toStrictEqual(b);
      expect(validationFor(parsed)).toStrictEqual(validation);
    }
  });

  it('rejects unrecognised types and malformed simulation preferences', () => {
    const read = (fields: string) => parseBrief(`---\nname: coop\npalette: p\n${fields}\n---\n`, 'brief.md');
    expect(() => read('buildType: machine')).toThrow(/buildType/);
    expect(() => read('validation: {enabled: true, production: false, containment: false}')).toThrow(/at least one measurement/);
    expect(read('validation: {enabled: false, production: false, containment: false}').validation?.enabled).toBe(false);
    for (const value of ['null', '[]', 'yes', '{enabled: true}', '{enabled: true, production: true, containment: "false"}']) {
      expect(() => read(`validation: ${value}`)).toThrow(/validation/);
    }
    for (const field of ['target: 42', 'conditions: [abc]', 'extra: true']) {
      expect(() => read(`validation: {enabled: true, production: true, containment: true, ${field}}`)).toThrow(/target|conditions|extra/);
    }
  });

  it('writes and reads back the same, keeping the body byte for byte', () => {
    const bodies = ['', '\n', 'no newline at the end', '\n\n# Heading\r\n---\nnot frontmatter\n  indented\t\n', 'ünïcødé 🏠\n'];
    for (const body of bodies) {
      const b = { ...brief, body };
      const text = serializeBrief(b);
      expect(parseBrief(text, 'brief.md')).toEqual(b);
      expect(text.endsWith(body)).toBe(true);
    }
    expect(serializeBrief(brief)).toBe(
      '---\nname: cottage\npalette: tudor-cottage\nsize: 9x12x9\nstyle: tudor cottage\nreferences: [refs/front.png]\n---\nA small two-room cottage on a stone base…\n',
    );
  });

  it('omits size for automatic sizing and preserves individual limits', () => {
    const auto = parseBrief('---\nname: hut\npalette: p\n---\nA tiny hut.', 'brief.md');
    expect(auto).not.toHaveProperty('size');
    expect(serializeBrief(auto)).not.toContain('size:');
    expect(parseBrief(serializeBrief(auto), 'brief.md')).toEqual(auto);
    for (const size of [{ width: 19, depth: 20 }, { height: 12 }, { depth: 5 }]) {
      const limited = { ...auto, size };
      expect(parseBrief(serializeBrief(limited), 'brief.md')).toStrictEqual(limited);
    }
    expect(serializeBrief({ ...auto, size: { width: 19, depth: 20 } })).toContain('size: 19 x auto x 20\n');
  });

  it('quotes free text that YAML would read differently', () => {
    for (const style of ['', 'true', '12', 'a: b', 'tudor # cottage', ' padded ', '[x]', 'say "hi"', 'null', 'line\nbreak']) {
      const b = { ...brief, style, references: ['refs/a b.png', 'refs/c,d.png', 'refs/[e].png'] };
      expect(parseBrief(serializeBrief(b), 'brief.md')).toEqual(b);
    }
  });

  it('reads CRLF files, optional fields and sizes with ×', () => {
    const text = '---\r\nname: hut\r\npalette: p\r\nsize: 7 × 9 × 7\r\n---\r\nbody\r\n';
    expect(parseBrief(text, 'brief.md')).toEqual({ name: 'hut', palette: 'p', size: { width: 7, height: 9, depth: 7 }, style: '', references: [], body: 'body\r\n' });
    expect(parseBrief('---\nname: hut\npalette: p\nsize: 1x2x3\n---', 'b.md').body).toBe('');
  });

  it('names the file and the problem', () => {
    const problem = (text: string) => {
      try {
        parseBrief(text, 'builds/x/brief.md');
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error('no error');
    };
    const head = (fields: string) => `---\n${fields}\n---\nbody\n`;
    expect(problem('just text')).toMatch(/^builds\/x\/brief\.md: a Brief must start with a "---" line/);
    expect(problem('---\nname: x\n')).toMatch(/never closed/);
    expect(problem(head('name: x\npalette: p\nsize: [9'))).toMatch(/^builds\/x\/brief\.md: line \d+: invalid YAML/);
    expect(problem(head('palette: p\nsize: 9x9x9'))).toMatch(/"name" is missing/);
    expect(problem(head('name: x\nsize: 9x9x9'))).toMatch(/"palette" is missing/);
    expect(problem(head('name: x\npalette: p\nsize: 19 x auto x 0'))).toMatch(/"size" must be/);
    expect(problem(head('name: x\npalette: p\nsize: null'))).toMatch(/"size" must be/);
    expect(problem(head('name: x\npalette: p\nsize: 9x0x9'))).toMatch(/"size" must be .*\(found "9x0x9"\)/);
    expect(problem(head('name: x\npalette: p\nsize: 9'))).toMatch(/"size" must be/);
    expect(problem(head('name: x\npalette: p\nsize: 9x9x9\nreferences: [front.png]'))).toMatch(/"references": "front.png" is not a file under refs\//);
    expect(problem(head('name: x\npalette: p\nsize: 9x9x9\nreferences: [refs/../secret]'))).toMatch(/"\.\." part/);
    expect(problem(head('name: x\npalette: p\nsize: 9x9x9\nidea: big'))).toMatch(/unknown field "idea"/);
  });

  it('parses and formats sizes', () => {
    expect(parseSize('9x12x9')).toEqual({ width: 9, height: 12, depth: 9 });
    expect(parseSize('9X12×9')).toEqual({ width: 9, height: 12, depth: 9 });
    expect(parseSize('9x12')).toBeUndefined();
    expect(parseSize('0x1x1')).toBeUndefined();
    expect(formatSize({ width: 7, height: 9, depth: 7 })).toBe('7x9x7');
  });
});

describe('names', () => {
  it('accepts slugs only', () => {
    for (const ok of ['cottage', 'tudor-cottage', 'a', 'build-2', '2-story']) expect(isValidName(ok)).toBe(true);
    for (const bad of ['', 'Cottage', 'tudor_cottage', 'tudor--cottage', '-a', 'a-', 'a b', 'café', '../x', 'a'.repeat(65)]) {
      expect(nameProblem(bad)).toBeDefined();
    }
  });

  it('slugifies free text', () => {
    expect(slugify('Tudor Cottage!')).toBe('tudor-cottage');
    expect(slugify('  Café  du Lac ')).toBe('cafe-du-lac');
    expect(slugify('my_build_v2')).toBe('my-build-v2');
    expect(slugify('!!!')).toBe('');
    expect(isValidName(slugify('x'.repeat(63) + ' y'))).toBe(true);
  });

  it('names Version files and reads them back', () => {
    expect(versionId('cottage', 1)).toBe('cottage_v001');
    expect(versionId('cottage', 1000)).toBe('cottage_v1000');
    expect(versionFileNames('cottage', 2)).toEqual({ schematic: 'cottage_v002.litematic', notes: 'cottage_v002.notes.md', feedback: 'cottage_v002.feedback.md' });
    expect(parseVersionFileName('cottage_v002.notes.md')).toEqual({ build: 'cottage', number: 2, kind: 'notes' });
    expect(parseVersionFileName('tudor-cottage_v1000.litematic')).toEqual({ build: 'tudor-cottage', number: 1000, kind: 'schematic' });
    for (const n of [1, 12, 999, 1000, 12345]) {
      for (const kind of ['schematic', 'notes', 'feedback'] as const) expect(parseVersionFileName(versionFileName('a-b', n, kind))).toEqual({ build: 'a-b', number: n, kind });
    }
    for (const no of ['cottage_v2.litematic', 'cottage_v0002.litematic', 'cottage_v000.litematic', 'cottage.litematic', 'cottage_v001.md', 'Cottage_v001.litematic', 'brief.md', 'cottage_v001.litematic.bak']) {
      expect(parseVersionFileName(no)).toBeUndefined();
    }
    expect(() => versionId('cottage', 0)).toThrow(RangeError);
  });

  it('gives the name stored inside the Schematic', () => {
    expect(versionDisplayName('cottage', 1)).toBe('Cottage v001');
    expect(versionDisplayName('tudor-cottage', 12)).toBe('Tudor Cottage v012');
  });

  it('numbers the next Version past the highest ever used', () => {
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([1, 2, 5])).toBe(6);
  });
});

describe('prompt line', () => {
  it('points the build skill at the Build folder', () => {
    expect(buildPrompt('/home/me/ws/builds/cottage', false)).toBe('Use the build skill to start the Build in `/home/me/ws/builds/cottage/`.');
    expect(buildPrompt('/home/me/ws/builds/cottage/', true)).toBe('Use the build skill to revise the Build in `/home/me/ws/builds/cottage/`.');
    expect(buildPrompt('/home/me/ws/builds/cottage', true, { fresh: true })).toBe('Use the build skill for a fresh take on the Build in `/home/me/ws/builds/cottage/`.');
    expect(buildPrompt('/w/builds/c', false, { fresh: true })).toBe(promptLine('/w/builds/c', 'start'));
    expect(promptLine('C:\\Users\\me\\ws\\builds\\cottage', 'start')).toBe('Use the build skill to start the Build in `C:\\Users\\me\\ws\\builds\\cottage\\`.');
    expect(defaultPromptKind(false)).toBe('start');
  });

  it('needs an absolute path that fits in the line', () => {
    expect(() => buildPrompt('builds/cottage', false)).toThrow(/absolute path/);
    expect(() => buildPrompt('/a`b', false)).toThrow(/can't go in a prompt line/);
  });
});

describe('Palette type', () => {
  it('is what parse returns', () => {
    const p: Palette = parsePalette(SPEC_PALETTE, 'x');
    expect(p.strict).toBe(false);
  });
});
