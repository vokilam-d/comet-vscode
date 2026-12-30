# Comet DevEx

Opinionated developer-experience tools for TypeScript and Angular projects. Each feature has its own setting, so you can turn off any you don't want:

- a **formatter** for TypeScript (`.ts`) and Angular templates (`.html`) with a strict house style. It picks up the repository's `.oxlintrc.json` and covers what Prettier cannot;
- **selector usages**: `Ctrl+Click` a CSS selector to go to the elements it can match, with their number above each selector;
- **rules of a class**: `Ctrl+Click` or hover a class in a template to see the rules that apply to it;
- **class and id suggestions** in templates, from the stylesheets that reach them;
- **CSS variables**: go to definition, references, completion and color previews, across every stylesheet the project loads;
- **package.json**: `Ctrl+Click` a dependency to open that package's own `package.json`.

## Install

From the Marketplace: [vokilam.comet-vscode](https://marketplace.visualstudio.com/items?itemName=vokilam.comet-vscode), or **Extensions** → search "Comet DevEx".

From a local build:

```bash
npm install
npm run package
code --install-extension comet-vscode-<version>.vsix
```

Then make Comet the formatter for both languages, in the workspace's `.vscode/settings.json` or the user settings:

```json
{
  "[html]": { "editor.defaultFormatter": "vokilam.comet-vscode" },
  "[typescript]": { "editor.defaultFormatter": "vokilam.comet-vscode" }
}
```

Formatting runs only on request: **Format Document** (`Shift+Alt+F`) or **Format Selection** (`Ctrl+K Ctrl+F`), and on save when `editor.formatOnSave` is on. There is no CLI and no whole-repository run.

Errors and refusals go to the **Comet** output channel (a log channel), with a short status bar message. Each format's edit count and time are logged at debug level: **Developer: Set Log Level…** → Comet → Debug.

## What it formats

What follows is the default; see [Configuration](#configuration) to change it.

**HTML**:

- one attribute stays on the tag line, two or more go one per line at +2, with `>` aligned to `<`;
- `for`, `id`, `aria-*` and `role` do not count towards that limit;
- content at +2 inside elements and `@if` / `@for` / `@switch` blocks, closing tags aligned to opening ones;
- content of a split tag starts on its own line;
- sibling elements and blocks on separate lines get a blank line between them; a comment stays attached to the tag below it, consecutive `@let` lines stay together, and siblings on one line are left on one line;
- empty components self-close (`<app-foo />`);
- text is never wrapped across lines.

**TypeScript**:

- Angular lifecycle hooks are ordered and placed before the first method;
- an arrow body that does not fit is braced; a long call, parameter list, array or object is split one item per line with a trailing comma;
- every configured `@stylistic` rule with an autofix is applied.

It never adds or removes `void`, `await` or `.catch()`: each of those changes what the code does.

**Format Selection** formats the smallest statement, class member, element or block that holds the selected lines, and keeps lifecycle hooks where they are.

## Configuration

Every feature has a VS Code setting, for the user, a workspace or a folder. A change applies without a reload.

### Navigation and suggestions

| Setting | Values | Default | |
| --- | --- | --- | --- |
| `comet.selectorUsages.goToDefinition` | `true`, `false` | `true` | `Ctrl+Click` on a selector in a stylesheet goes to its usages. |
| `comet.selectorUsages.codeLens` | `true`, `false` | `true` | Number of usages above the class and id selectors. |
| `comet.classRules.goToDefinition` | `true`, `false` | `true` | `Ctrl+Click` on a class or id in a template goes to its rules. |
| `comet.classRules.hover` | `true`, `false` | `true` | Hovering a class or id in a template shows its rules. |
| `comet.classRules.hoverMaxRules` | number, at least 1 | `5` | How many rules the hover shows. |
| `comet.classRules.hoverMaxLines` | number, at least 2 | `40` | How many lines of each rule the hover shows. |
| `comet.classNames.completion` | `true`, `false` | `true` | Suggestions for classes and ids in templates. |
| `comet.classNames.packages` | package names; a `*` stands for any characters | `[]` | Packages whose classes and ids get suggestions, go to definition and hover too. |
| `comet.cssVariables.goToDefinition` | `true`, `false` | `true` | `Ctrl+Click` on a CSS variable goes to its declarations. |
| `comet.cssVariables.references` | `true`, `false` | `true` | `Shift+F12` on a CSS variable lists its uses. |
| `comet.cssVariables.completion` | `true`, `false` | `true` | Suggestions for the variables of other files. |
| `comet.cssVariables.colors` | `true`, `false` | `true` | Color previews next to `var(--x)`. |
| `comet.cssVariables.packages` | `true`, `false` | `true` | Also reads the variables of the package stylesheets that the project loads. |
| `comet.packageJson.goToDefinition` | `true`, `false` | `true` | `Ctrl+Click` on a dependency in `package.json` opens that package's `package.json`. |

Color previews also follow VS Code's `editor.colorDecorators`, and the number of usages follows `editor.codeLens`. With every setting of this table that is `true` set to `false`, Comet reads no project files.

### Formatter

| Setting | Values | Default | |
| --- | --- | --- | --- |
| `comet.format.enable` | `true`, `false` | `true` | Turns the formatter off without unsetting the default formatter. Can be set per language: `"[html]": { "comet.format.enable": false }`. |
| `comet.format.indent` | number of spaces | `2` | Indent of HTML and TypeScript. |
| `comet.format.printWidth` | number of characters | `120` | Line width of TypeScript. HTML has none. |
| `comet.format.inlineAttributes` | attribute names; a trailing `*` matches a prefix | `["for", "id", "aria-*", "role"]` | HTML attributes that do not count towards `maxInlineAttributes`. Replaces the default list. |
| `comet.format.maxInlineAttributes` | number, at least 0 | `1` | How many attributes a tag can have before they go one per line. |
| `comet.format.selfClose` | `true`, `false` | `true` | Writes empty components as `<app-foo />`. |
| `comet.format.blankLines` | `true`, `false` | `true` | Blank line between sibling elements and blocks on separate lines. |
| `comet.format.lifecycleOrder` | `true`, `false` | `true` | Orders Angular lifecycle hooks and puts them before the first method. |
| `comet.format.arrowBodies` | `true`, `false` | `true` | Joins the body of an arrow function with its arrow, or gives it braces when it does not fit. |
| `comet.format.splitLongLines` | `true`, `false` | `true` | Splits long calls, parameter lists, arrays, objects and expressions over several lines. |
| `comet.format.stylistic` | rules by name, or `null` | `null` | [`@stylistic` rules](https://eslint.style/rules) in ESLint form. They replace the built-in set below, so list every rule you want; `null` keeps that set and `{}` turns all of them off. |

The formatter reads files of the repository too, so that everyone gets the same result. They win over the settings above. Each is looked for from the formatted file's folder upwards, and the nearest one counts. In this order, each one over the last:

1. the built-in defaults;
2. the `comet.format.*` settings that are set;
3. `.oxlintrc.json`;
4. `.cmt-format.json`;
5. `.editorconfig`.

**`.cmt-format.json`** can hold every `comet.format.*` setting apart from `enable`, without the prefix. All keys are optional, and comments are allowed. These are the defaults:

```json
{
  "indent": 2,
  "printWidth": 120,
  "inlineAttributes": ["for", "id", "aria-*", "role"],
  "maxInlineAttributes": 1,
  "selfClose": true,
  "blankLines": true,
  "lifecycleOrder": true,
  "arrowBodies": true,
  "splitLongLines": true,
  "stylistic": {
    "@stylistic/max-len": ["error", { "code": 120, "ignoreStrings": true, "ignoreTemplateLiterals": true, "ignoreComments": true }],
    "@stylistic/array-bracket-newline": ["error", "consistent"],
    "@stylistic/array-element-newline": ["error", "consistent"],
    "@stylistic/function-call-argument-newline": ["error", "consistent"],
    "@stylistic/function-paren-newline": ["error", "multiline-arguments"],
    "@stylistic/block-spacing": ["error", "always"],
    "@stylistic/multiline-ternary": ["error", "always-multiline"],
    "@stylistic/operator-linebreak": ["error", "before"],
    "@stylistic/key-spacing": "error",
    "@stylistic/space-infix-ops": "error",
    "@stylistic/space-before-blocks": ["error", "always"],
    "@stylistic/object-property-newline": ["error", { "allowAllPropertiesOnSameLine": true }],
    "@stylistic/brace-style": ["error", "1tbs", { "allowSingleLine": true }],
    "@stylistic/type-annotation-spacing": "error",
    "@stylistic/function-call-spacing": "error",
    "@stylistic/indent": ["error", 2, { "SwitchCase": 1, "MemberExpression": 1, "FunctionDeclaration": { "parameters": "first" }, "ArrayExpression": "first", "ObjectExpression": "first" }],
    "@stylistic/keyword-spacing": "error",
    "@stylistic/no-extra-semi": "error",
    "@stylistic/object-curly-spacing": ["error", "always", { "arraysInObjects": true }],
    "@stylistic/semi": "error",
    "@stylistic/space-before-function-paren": ["error", { "anonymous": "always", "named": "never", "asyncArrow": "always" }],
    "@stylistic/quotes": ["error", "single", { "avoidEscape": true }],
    "@stylistic/comma-dangle": ["error", "always-multiline"]
  }
}
```

A rule is `"off"`, `"error"` or `["error", …options]`. One without an autofix has no effect, apart from `@stylistic/max-len`. `indent` and the `@stylistic/indent` rule are one value, and so are `printWidth` and `@stylistic/max-len`: setting either sets both, and the key wins when one place sets both.

**`.oxlintrc.json`**: only `rules` is read, not `overrides` or `extends`.

| Rule | |
| --- | --- |
| `@stylistic/*` | Any of them replaces the default rule set, except `@stylistic/quotes` and `@stylistic/comma-dangle`, which keep their value unless set here. |
| `@stylistic/indent` | Its number also sets `indent`. |
| `@stylistic/max-len` | Its `code` also sets `printWidth`. |

**`.editorconfig`**: read from the sections `[*]`, `[**]`, `[*.ts]`, `[*.html]` and lists such as `[*.{ts,html}]`.

| Key | |
| --- | --- |
| `indent_size` | Sets `indent`. |
| `max_line_length` | Sets `printWidth`. |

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

Classes on the same element count too: `.btn.active` leaves out an `active` element that cannot be a `btn`. Elements around it do not, so `.card .title` lists every `title` in reach.

The number of usages is shown above each selector; click it to go there. A selector that can only match inside one component and matches nothing says "no usages". A global one shows nothing then, since a package may use it.

Inline `styles`, attribute selectors and `.sass` files are not covered. Test files, `node_modules`, `dist`, `coverage` and dot folders are left out.

## Rules of a class

`Ctrl+Click` a class or id in a template, an inline template or `host` metadata to go to its rules. Hover it to read them in full, with the selectors and media queries around them. This works in every form listed above, `[class.x]` included.

It is the reverse of selector usages, with the same reach: the component's own stylesheets and their partials first, then the global ones. Rules for another element (`.card .title` for `card`) appear only when no rule styles the element itself.

## Class and id suggestions

Typing a class or id in a template, an inline template or `host` metadata suggests the ones that the component's own stylesheets and the global ones have rules for, own ones first. A `:host(.x)` class is suggested on the component's element. The details of a suggestion show its rules.

This works in every form listed under selector usages, `[class.x]`, `[ngClass]` and conditions included. Names that `&-suffix` builds are suggested in full.

Classes of a package are left out unless `comet.classNames.packages` names it, because most of them are internal. With `["@ui/*", "primeicons"]`, those packages' classes are suggested after the project's own, and `Ctrl+Click` and hover find their rules. The project has to load the package's stylesheet through `@use`, `@forward` or `@import`, or list it in `angular.json` or `project.json`. What such a package loads from other packages needs its own entry.

## CSS variables

**Go to Definition** on a variable goes to its declarations in any file, the one for the whole page first. **Find All References** (`Shift+F12`) lists its declarations and every place that uses it. Both work in stylesheets, templates and TypeScript: `var(--x)`, `[style.--x]`, and a string that is just the name, as in `setProperty('--x', …)`. References leave out uses inside packages.

In a stylesheet, `var(` or `--` in a value completes the variables declared in other files, with their value, where they are declared, and a color preview. `var(--x)` in the text gets a preview as well.

Variables come from the project's stylesheets, Sass maps with `--x` keys, `[style.--x]` and `setProperty()`, and the package stylesheets that the project imports or lists in `angular.json` or `project.json`. Values are followed through other CSS and Sass variables. Hex, named, `rgb()`, `hsl()` and `oklch()` colors get a preview.

VS Code completes the variables of the current file itself. It also repeats, without a value, the ones the file already uses.

## package.json

`Ctrl+Click` (or **Go to Definition**) on a package name under `dependencies`, `devDependencies`, `peerDependencies`, `peerDependenciesMeta` or `optionalDependencies` opens the `package.json` of the installed package, which shows its exact version. It is looked for as Node does: in the nearest `node_modules`, then further up, so it works in monorepos and from one package's `package.json` to the next. A linked workspace package opens where its source is. A package that is not installed has nothing to open.

## What it reads

A workspace folder is read when you first open a stylesheet in it, or `Ctrl+Click`, hover or type a class or CSS variable elsewhere, and stays in memory until the window closes. Folders in a multi-root workspace are kept apart.

## Development

| Script | |
| --- | --- |
| `build` / `watch` | Bundle `src/extension.ts` into `dist/extension.js` with esbuild. |
| `test` | Vitest specs in `src/`. |
| `typecheck` | `tsc --noEmit`. |
| `package` | Build minified (`vscode:prepublish`) and create `comet-vscode-<version>.vsix`. |
