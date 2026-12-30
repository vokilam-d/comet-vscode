import * as vscode from 'vscode';
import { setting } from '../settings';
import { nameCompletions, variableCompletions } from './completions';
import type { Project, SelectorUsages, VariableAt } from './project';
import { mayHoldNames, projectOf, Projects } from './projects';
import { links, locations, rangeOf, rulesMarkdown } from './render';

const STYLES: vscode.DocumentFilter[] = ['css', 'scss', 'less'].map(language => ({ language, scheme: 'file' }));
const TEMPLATES: vscode.DocumentFilter[] = ['html', 'typescript'].map(language => ({ language, scheme: 'file' }));

/** Navigation between stylesheets and the templates they style, and completion of what stylesheets declare. */
export function registerStyles(output: vscode.LogOutputChannel): vscode.Disposable {
  const projects = new Projects(output);
  return vscode.Disposable.from(
    projects,
    vscode.languages.registerDefinitionProvider(STYLES, {
      provideDefinition: async (document, position) => {
        const project = setting(document, 'selectorUsages.goToDefinition', true)
          ? await projectForName(projects, document, position)
          : undefined;
        const result = project?.selectorUsages(document.fileName, document.offsetAt(position));
        return result && links(project!, result.usages, rangeOf(document, result));
      },
    }),
    vscode.languages.registerDefinitionProvider(TEMPLATES, {
      provideDefinition: async (document, position) => {
        const project = setting(document, 'classRules.goToDefinition', true)
          ? await projectForName(projects, document, position)
          : undefined;
        const result = project?.nameRules(document.fileName, document.offsetAt(position));
        return result && links(project!, result.rules, rangeOf(document, result));
      },
    }),
    vscode.languages.registerHoverProvider(TEMPLATES, {
      provideHover: async (document, position) => {
        const project = setting(document, 'classRules.hover', true)
          ? await projectForName(projects, document, position)
          : undefined;
        const result = project?.nameRules(document.fileName, document.offsetAt(position));
        if (!project || !result?.rules.length) {
          return undefined;
        }
        const maxRules = setting(document, 'classRules.hoverMaxRules', 5);
        const maxLines = setting(document, 'classRules.hoverMaxLines', 40);
        return new vscode.Hover(rulesMarkdown(project, result.rules, maxRules, maxLines), rangeOf(document, result));
      },
    }),
    vscode.languages.registerDefinitionProvider([...STYLES, ...TEMPLATES], {
      provideDefinition: async (document, position) => {
        const variable = setting(document, 'cssVariables.goToDefinition', true)
          ? variableAt(document, position)
          : undefined;
        // On a declaration VS Code's own CSS support answers with the first one in the file, and on that one it shows
        // the references.
        const project = variable && !variable.declared ? await projects.of(document) : undefined;
        return project && links(project, project.variableDeclarations(variable!.name), rangeOf(document, variable!));
      },
    }),
    vscode.languages.registerReferenceProvider([...STYLES, ...TEMPLATES], {
      provideReferences: async (document, position, { includeDeclaration }) => {
        const variable = setting(document, 'cssVariables.references', true)
          ? variableAt(document, position)
          : undefined;
        const project = variable && await projects.of(document);
        return project && locations(project, [
          ...(includeDeclaration ? project.variableDeclarations(variable.name) : []),
          ...project.variableReferences(variable.name),
        ]);
      },
    }),
    vscode.languages.registerCompletionItemProvider(STYLES, {
      provideCompletionItems: (document, position) => variableCompletions(projects, document, position),
    }, '-', '('),
    // `-` ends a word in TypeScript, where `btn-` would otherwise close the list.
    vscode.languages.registerCompletionItemProvider(TEMPLATES, nameCompletions(projects), '"', '\'', ' ', '.', '-'),
    registerAgainOnChange('comet.selectorUsages.codeLens', () => {
      return vscode.languages.registerCodeLensProvider(STYLES, usageLenses(projects));
    }),
    registerAgainOnChange('comet.cssVariables', () => {
      return vscode.languages.registerColorProvider(STYLES, variableColors(projects));
    }),
  );
}

/** VS Code asks for code lenses and colors again only after an edit, or when their provider is registered. */
function registerAgainOnChange(section: string, register: () => vscode.Disposable): vscode.Disposable {
  let registration = register();
  const listener = vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration(section)) {
      registration.dispose();
      registration = register();
    }
  });
  return new vscode.Disposable(() => {
    listener.dispose();
    registration.dispose();
  });
}

/** The CSS variable at the position, from the document alone. */
function variableAt(document: vscode.TextDocument, position: vscode.Position): VariableAt | undefined {
  // Most positions are not on a variable, and this runs on every one the mouse stops at with Ctrl held.
  const word = document.getWordRangeAtPosition(position, /--[\w-]+/);
  return word && projectOf(document).variableAt(document.fileName, document.offsetAt(position));
}

/** The project, when there is a name at the position; otherwise nothing is read. */
async function projectForName(
  projects: Projects,
  document: vscode.TextDocument,
  position: vscode.Position,
): Promise<Project | undefined> {
  const found = mayHoldNames(document)
    && projectOf(document).hasNameAt(document.fileName, document.offsetAt(position));
  return found ? projects.of(document) : undefined;
}

function usageLenses(projects: Projects): vscode.CodeLensProvider {
  return {
    onDidChangeCodeLenses: projects.onDidChange,
    provideCodeLenses: async document => {
      if (!setting(document, 'selectorUsages.codeLens', true)) {
        return [];
      }
      const project = await projects.of(document);
      if (!project) {
        return [];
      }
      const lines = new Map<number, Map<string, SelectorUsages>>();
      for (const item of project.allSelectorUsages(document.fileName)) {
        const { line } = document.positionAt(item.start);
        const names = lines.get(line) ?? new Map<string, SelectorUsages>();
        const text = document.getText(rangeOf(document, item));
        // Without a usage a global class can still come from a package, so only a component's own is called unused.
        if (!names.has(text) && (item.usages.length || item.exhaustive)) {
          names.set(text, item);
        }
        lines.set(line, names);
      }
      return [...lines.values()].flatMap(names => Array.from(names, ([text, item]) => {
        const count = item.usages.length;
        const title = `${count || 'no'} ${count === 1 ? 'usage' : 'usages'}`;
        const range = rangeOf(document, item);
        return new vscode.CodeLens(range, {
          title: names.size > 1 ? `${text} ${title}` : title,
          command: count ? 'editor.action.goToLocations' : '',
          arguments: [document.uri, range.start, locations(project, item.usages), 'peek'],
        });
      }));
    },
  };
}

function variableColors(projects: Projects): vscode.DocumentColorProvider {
  return {
    provideDocumentColors: async document => {
      const project = setting(document, 'cssVariables.colors', true) && document.getText().includes('var(')
        ? await projects.of(document)
        : undefined;
      return project?.variableColors(document.fileName).map(item => {
        const { red, green, blue, alpha } = item.color;
        return new vscode.ColorInformation(rangeOf(document, item), new vscode.Color(red, green, blue, alpha));
      });
    },
    // Picking a color would replace the variable with a literal.
    provideColorPresentations: () => [],
  };
}
