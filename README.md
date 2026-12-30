# comet-vscode

Editor tools for the Comet repositories:

- a **formatter** for Angular templates (`.html`) and TypeScript (`.ts`). It follows the repository's `.oxlintrc.json` and covers what Prettier cannot;
- **selector usages**: `Ctrl+Click` a CSS selector to go to the elements it can match.

## Install

From the Marketplace: [vokilam.comet-vscode](https://marketplace.visualstudio.com/items?itemName=vokilam.comet-vscode), or **Extensions** → search "Comet Tools".

From a local build:

```bash
npm install
npm run package
code --install-extension comet-vscode-0.1.0.vsix
```

Then make Comet the formatter for both languages, in the workspace's `.vscode/settings.json` or the user settings:

```json
{
  "[html]": { "editor.defaultFormatter": "vokilam.comet-vscode" },
  "[typescript]": { "editor.defaultFormatter": "vokilam.comet-vscode" }
}
```

Formatting runs only on request: **Format Document** (`Shift+Alt+F`) or **Format Selection** (`Ctrl+K Ctrl+F`), and on save when `editor.formatOnSave` is on. There is no CLI and no whole-repository run.

| Setting | Default | |
| --- | --- | --- |
| `comet.format.enable` | `true` | Turns the formatter off for a workspace or folder without unsetting the default formatter. |

Errors and refusals go to the **Comet** output channel (a log channel), with a short status bar message. Each format's edit count and time are logged at debug level: **Developer: Set Log Level…** → Comet → Debug.

## What it formats

**HTML**:

- one attribute stays on the tag line, two or more go one per line at +2, with `>` aligned to `<`;
- attributes listed in `inlineAttributes` (default `for`, `id`, `aria-*` and `role`; a trailing `*` matches a prefix) do not count towards that limit;
- content at +2 inside elements and `@if` / `@for` / `@switch` blocks, closing tags aligned to opening ones;
- content of a split tag starts on its own line;
- sibling elements and blocks on separate lines get a blank line between them; a comment stays attached to the tag below it, consecutive `@let` lines stay together, and siblings on one line are left on one line;
- empty components self-close (`<cmt-foo />`);
- text is never wrapped across lines.

**TypeScript**:

- Angular lifecycle hooks are ordered and placed before the first method;
- an arrow body that does not fit is braced; a long call, parameter list, array or object is split one item per line with a trailing comma;
- every configured `@stylistic` rule with an autofix is applied.

It never adds or removes `void`, `await` or `.catch()`: each of those changes what the code does.

**Format Selection** formats the smallest statement, class member, element or block that holds the selected lines, and keeps lifecycle hooks where they are.

## Configuration

Read from the file's folder upwards, in this order, each one over the last:

1. built-in defaults: comet-web-admin's `@stylistic` rules plus single quotes and `always-multiline` trailing commas;
2. `.oxlintrc.json`: its `@stylistic/*` rules replace the default set, and `@stylistic/indent` and `@stylistic/max-len` set the indent and line width. Single quotes and trailing commas still apply on top, so the lint config does not have to flag them; a `@stylistic/quotes` or `@stylistic/comma-dangle` rule there wins;
3. `.cmt-format.json`: overrides any key below;
4. `.editorconfig`: `indent_size` and `max_line_length`.

A change to any of these files is picked up without a reload.

```json
{
  "indent": 2,
  "printWidth": 120,
  "inlineAttributes": ["for", "id", "aria-*", "role"],
  "stylistic": {
    "@stylistic/quotes": ["error", "single", { "avoidEscape": true }]
  }
}
```

`stylistic` replaces the whole rule set, like `.oxlintrc.json` does, so list every rule you want.

## Safety

A file is changed only when the result is safe to keep; otherwise the formatter reports an error and leaves it as it is:

- the output must parse, with no new syntax errors;
- the TypeScript tokens must stay the same, apart from semicolons, trailing commas, quote style and the `{ return …; }` of a braced arrow body;
- a second run over the output must change nothing.

## Adding a rule

- **HTML**: `src/format/html.ts` prints the parsed template; add the rule to the printer and a case to `html.spec.ts`.
- **TypeScript**: a rule that `@stylistic` has goes in the config. A rule it lacks is a pass in `src/format/ts.ts` (added to `PASSES`) that returns edited text, with a case in `ts.spec.ts`.

## Selector usages

`Ctrl+Click` (or **Go to Definition**, **Peek Definition**) on a class, id or element name in a `.css`, `.scss` or `.less` selector goes to its usages: straight there when there is one, a peek list when there are more. `&-suffix` and nested rules are resolved to the full name.

Where it looks depends on what the stylesheet can reach:

| Selector | Searched |
| --- | --- |
| in a component's stylesheet | that component's template and class, and the host classes of the components and directives in the template |
| `:host(.x)`, `:host.x` | the component's `host` metadata, and its element in other templates |
| after `::ng-deep`, or in `:host-context()` | the whole workspace folder |
| in a partial | every component that loads it through `@use`, `@forward` or `@import`; the whole folder when a global stylesheet loads it too |
| in a global stylesheet, or a component with `ViewEncapsulation.None` | the whole workspace folder |

A stylesheet is global when no component and no other stylesheet loads it, as with `styles.scss`.

It finds `class`, `[class.x]`, `[class]`, `[ngClass]`, `routerLinkActive`, inputs such as `panelClass`, `id`, `host` metadata, `@HostBinding`, `classList` and `Renderer2`, in template files and inline templates. A partly computed name matches by its fixed start: `btn-{{ size }}` is a usage of `.btn-small`. When none of these has a class, two weaker matches are tried: any string with that name in the TypeScript code, then the element of the same name (`<mat-icon>` for `.mat-icon`).

Limits: it matches the one name under the cursor, not the whole selector, so `.card .title` lists every `title` in reach. Inline `styles`, attribute selectors and `.sass` files are not covered. Test files, `node_modules`, `dist`, `coverage` and dot folders are left out.

## Development

| Script | |
| --- | --- |
| `build` / `watch` | Bundle `src/extension.ts` into `dist/extension.js` with esbuild. |
| `test` | Vitest specs in `src/`. |
| `typecheck` | `tsc --noEmit`. |
| `package` | Build minified (`vscode:prepublish`) and create `comet-vscode-<version>.vsix`. |
