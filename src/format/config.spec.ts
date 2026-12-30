import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { clearConfigCache, defaultConfig, loadConfig } from './config';
import type { FormatConfig } from './config';

describe('loadConfig', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comet-config-'));
    clearConfigCache();
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('keeps the quote and comma style next to the rules of .oxlintrc.json', () => {
    fs.writeFileSync(path.join(dir, '.oxlintrc.json'), '{ "rules": { "@stylistic/semi": "error" } }');

    expect(Object.keys(loadConfig(path.join(dir, 'a.ts')).stylistic).sort())
      .toEqual(['@stylistic/comma-dangle', '@stylistic/quotes', '@stylistic/semi']);
  });

  it('lets .oxlintrc.json set the quote style', () => {
    fs.writeFileSync(path.join(dir, '.oxlintrc.json'), '{ "rules": { "@stylistic/quotes": ["error", "double"] } }');

    expect(loadConfig(path.join(dir, 'a.ts')).stylistic['@stylistic/quotes']).toEqual(['error', 'double']);
  });

  const load = (settings = {}): FormatConfig => loadConfig(path.join(dir, 'a.ts'), settings);
  const sizes = ({ indent, printWidth, stylistic }: FormatConfig): unknown[] => {
    const rule = (name: string): unknown => (stylistic[name] as unknown[] | undefined)?.[1];
    return [indent, rule('@stylistic/indent'), printWidth, (rule('@stylistic/max-len') as { code?: number } | undefined)?.code];
  };

  it('keeps the indent and width options and their rules the same', () => {
    expect(sizes(load())).toEqual([2, 2, 120, 120]);
    expect(sizes(load({ indent: 4, printWidth: 100 }))).toEqual([4, 4, 100, 100]);
    expect(sizes(load({ stylistic: { '@stylistic/max-len': ['error', 80], '@stylistic/indent': ['error', 3] } })))
      .toEqual([3, 3, 80, undefined]);
    expect(load({ printWidth: 100 }).stylistic['@stylistic/max-len'])
      .toEqual(['error', { code: 100, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreComments: true }]);
    expect(sizes(load({ stylistic: {}, indent: 4 }))).toEqual([4, undefined, 120, undefined]);
  });

  it('puts the files of the repository over the VS Code settings', () => {
    const settings = { indent: 8, printWidth: 200, selfClose: false, stylistic: { '@stylistic/quotes': 'off' } };
    fs.writeFileSync(path.join(dir, '.oxlintrc.json'), '{ "rules": { "@stylistic/indent": ["error", 3] } }');
    expect(load(settings)).toMatchObject({
      indent: 3,
      printWidth: 200,
      selfClose: false,
      stylistic: { '@stylistic/quotes': 'off', '@stylistic/indent': ['error', 3] },
    });

    clearConfigCache();
    fs.writeFileSync(path.join(dir, '.cmt-format.json'), '{ "indent": 4, "selfClose": true }');
    expect(sizes(load(settings))).toEqual([4, 4, 200, undefined]);
    expect(load(settings).selfClose).toBe(true);

    clearConfigCache();
    fs.writeFileSync(path.join(dir, '.editorconfig'), '[*.ts]\nindent_size = 5\nmax_line_length = 90\n');
    expect(sizes(load(settings))).toEqual([5, 5, 90, undefined]);
  });
});

describe('README', () => {
  const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');

  it('lists the default formatter config', () => {
    const block = /```json\n(\{\s*"indent"[\s\S]*?)```/.exec(readme.replaceAll('\r\n', '\n'));

    expect(JSON.parse(block![1])).toEqual(defaultConfig);
  });

  const { contributes } = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const settings: Record<string, { default: unknown }> = contributes.configuration.properties;

  it('lists every VS Code setting with its default', () => {
    for (const [name, setting] of Object.entries(settings)) {
      const row = readme.split('\n').find(line => line.startsWith(`| \`${name}\` |`));
      expect(row?.split('|')[3].trim(), name).toBe(`\`${JSON.stringify(setting.default).replaceAll(',', ', ')}\``);
    }
  });

  it('has a VS Code setting with the same default for every formatter option', () => {
    for (const [name, value] of Object.entries(defaultConfig)) {
      expect(settings[`comet.format.${name}`]?.default, name).toEqual(name === 'stylistic' ? null : value);
    }
  });
});
