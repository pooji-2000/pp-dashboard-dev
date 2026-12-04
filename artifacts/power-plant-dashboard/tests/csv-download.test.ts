import Papa from 'papaparse';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { csvDownload } from '../src/lib/dashboard';

function readBlob(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('csvDownload', () => {
  let blobs: Blob[];
  let downloads: { filename: string; href: string }[];
  let createObjectURL: ReturnType<typeof vi.fn<(blob: Blob) => string>>;
  let revokeObjectURL: ReturnType<typeof vi.fn<(url: string) => void>>;
  let click: MockInstance<() => void>;

  beforeEach(() => {
    blobs = [];
    downloads = [];
    createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:csv-${blobs.length}`;
    });
    revokeObjectURL = vi.fn<(url: string) => void>();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    });
    // Intercept the real anchor's handoff so jsdom never attempts navigation.
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ filename: this.download, href: this.href });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function expectDownload(expectedCsv: string, expectedRows: string[][]) {
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(blobs).toHaveLength(1);
    expect(blobs[0]).toBeInstanceOf(Blob);
    expect(blobs[0].type).toBe('text/csv;charset=utf-8');
    expect(createObjectURL).toHaveBeenCalledWith(blobs[0]);
    expect(click).toHaveBeenCalledTimes(1);
    expect(downloads).toEqual([{ filename: 'plant readings.csv', href: 'blob:csv-1' }]);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:csv-1');
    expect(createObjectURL.mock.invocationCallOrder[0]).toBeLessThan(click.mock.invocationCallOrder[0]);
    expect(click.mock.invocationCallOrder[0]).toBeLessThan(revokeObjectURL.mock.invocationCallOrder[0]);

    const content = await readBlob(blobs[0]);
    expect(content).toBe(expectedCsv);
    // An independent CSV parser catches shifted columns and unintended records.
    const parsed = Papa.parse<string[]>(content, { newline: '\n' });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toEqual(expectedRows);
  }

  it.each([
    {
      name: 'commas',
      header: 'Plant, location',
      value: 'Colombo, Sri Lanka',
      quotedHeader: '"Plant, location"',
      quotedValue: '"Colombo, Sri Lanka"',
    },
    {
      name: 'double quotes',
      header: 'Unit "name"',
      value: 'Generator "A"',
      quotedHeader: '"Unit ""name"""',
      quotedValue: '"Generator ""A"""',
    },
    {
      name: 'line feeds',
      header: 'Plant\nlocation',
      value: 'First line\nsecond line',
      quotedHeader: '"Plant\nlocation"',
      quotedValue: '"First line\nsecond line"',
    },
    {
      name: 'Windows line breaks',
      header: 'Plant\r\nlocation',
      value: 'First line\r\nsecond line',
      quotedHeader: '"Plant\r\nlocation"',
      quotedValue: '"First line\r\nsecond line"',
    },
    {
      name: 'combined commas, quotes, and line breaks',
      header: 'Plant, "name"\nlocation',
      value: 'Unit "A", online\nColombo',
      quotedHeader: '"Plant, ""name""\nlocation"',
      quotedValue: '"Unit ""A"", online\nColombo"',
    },
  ])('preserves headers and cells containing $name', async ({ header, value, quotedHeader, quotedValue }) => {
    csvDownload('plant readings.csv', [
      { id: 'first', [header]: value, status: 'online' },
      { id: 'second', [header]: 'ordinary', status: 'offline' },
    ]);

    await expectDownload(
      `"id",${quotedHeader},"status"\n"first",${quotedValue},"online"\n"second","ordinary","offline"`,
      [['id', header, 'status'], ['first', value, 'online'], ['second', 'ordinary', 'offline']],
    );
  });

  it('keeps null, undefined, and empty cells in place without discarding zero or false', async () => {
    csvDownload('plant readings.csv', [
      { first: null, middle: undefined, empty: '', zero: 0, flag: false, last: null },
      { first: 'A', middle: null, empty: 'B', zero: 12.5, flag: true, last: undefined },
    ]);

    await expectDownload(
      '"first","middle","empty","zero","flag","last"\n"","","","0","false",""\n"A","","B","12.5","true",""',
      [
        ['first', 'middle', 'empty', 'zero', 'flag', 'last'],
        ['', '', '', '0', 'false', ''],
        ['A', '', 'B', '12.5', 'true', ''],
      ],
    );
  });

  it('prefixes formula-like text while preserving actual numeric values, including negatives', async () => {
    csvDownload('plant readings.csv', [
      {
        '=header': 'ordinary text',
        equals: '=1+1',
        plus: '+SUM(A1:A2)',
        minus: '-2+3',
        at: '@SUM(A1)',
        leadingSpace: '  =HYPERLINK("https://example.com")',
        leadingTab: '\ttext',
        fullWidth: '＝1+1',
        positiveNumber: 12,
        negativeNumber: -12.5,
        negativeBigInt: -12n,
      },
    ]);

    await expectDownload(
      '"\'=header","equals","plus","minus","at","leadingSpace","leadingTab","fullWidth","positiveNumber","negativeNumber","negativeBigInt"\n"ordinary text","\u0027=1+1","\u0027+SUM(A1:A2)","\u0027-2+3","\u0027@SUM(A1)","\u0027  =HYPERLINK(""https://example.com"")","\u0027\ttext","\u0027＝1+1","12","-12.5","-12"',
      [
        ["'=header", 'equals', 'plus', 'minus', 'at', 'leadingSpace', 'leadingTab', 'fullWidth', 'positiveNumber', 'negativeNumber', 'negativeBigInt'],
        ['ordinary text', "'=1+1", "'+SUM(A1:A2)", "'-2+3", "'@SUM(A1)", "'  =HYPERLINK(\"https://example.com\")", "'\ttext", "'＝1+1", '12', '-12.5', '-12'],
      ],
    );
  });

  it('keeps first-row columns aligned when later rows reorder, omit, or add properties', async () => {
    csvDownload('plant readings.csv', [
      { plant: 'A', output: 10, status: 'online' },
      { status: 'offline', output: 20, plant: 'B', note: 'ignored' },
      { plant: 'C', note: 'also ignored' },
    ]);

    await expectDownload(
      '"plant","output","status"\n"A","10","online"\n"B","20","offline"\n"C","",""',
      [
        ['plant', 'output', 'status'],
        ['A', '10', 'online'],
        ['B', '20', 'offline'],
        ['C', '', ''],
      ],
    );
  });

  it('does not create a file or trigger a download for no rows', () => {
    csvDownload('empty.csv', []);

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(blobs).toEqual([]);
    expect(downloads).toEqual([]);
  });
});
