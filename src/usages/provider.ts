import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Project } from './project';
import type { Usage } from './project';

const STYLE_SELECTOR: vscode.DocumentSelector = ['css', 'scss', 'less'].map(language => ({ language, scheme: 'file' }));
const FILES = '**/*.{html,ts,css,scss,less}';
const SOURCE_FILE = /\.(?:html|ts|css|scss|less)$/;
/** Dependencies, build output, dot folders (`.angular`, worktrees under `.claude`), tests and typings. */
const IGNORED = /(?:^|[\\/])(?:node_modules|dist|coverage|\.[^\\/]+)[\\/]|\.(?:spec|test|d)\.ts$/;
const IGNORED_FOLDERS = '**/{node_modules,dist,coverage}/**';

/** Go to Definition on a selector in a stylesheet: the places in templates and components that use it. */
export function registerSelectorUsages(output: vscode.LogOutputChannel): vscode.Disposable {
  const projects = new Map<string, Promise<Project>>();

  const projectOf = (folder: vscode.WorkspaceFolder): Promise<Project> => {
    const key = folder.uri.toString();
    let project = projects.get(key);
    if (!project) {
      project = loadProject(folder, output);
      project.catch(() => projects.delete(key));
      projects.set(key, project);
    }
    return project;
  };

  const refresh = async (uri: vscode.Uri): Promise<void> => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const loading = folder && projects.get(folder.uri.toString());
    if (!loading || !isSource(folder, uri)) {
      return;
    }
    try {
      const project = await loading;
      const text = await readText(uri);
      if (text === undefined) {
        project.delete(uri.fsPath);
      } else if (text !== project.text(uri.fsPath)) {
        project.set(uri.fsPath, text);
      }
    } catch (error) {
      output.error(`${uri.fsPath}:`, error);
    }
  };

  const watcher = vscode.workspace.createFileSystemWatcher(FILES);
  return vscode.Disposable.from(
    watcher,
    watcher.onDidChange(refresh),
    watcher.onDidCreate(refresh),
    watcher.onDidDelete(refresh),
    vscode.workspace.onDidChangeTextDocument(event => refresh(event.document.uri)),
    // Closing without saving goes back to the text on disk.
    vscode.workspace.onDidCloseTextDocument(document => refresh(document.uri)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => projects.clear()),
    vscode.languages.registerDefinitionProvider(STYLE_SELECTOR, {
      provideDefinition: async (document, position) => {
        const folder = vscode.workspace.getWorkspaceFolder(document.uri);
        if (!folder) {
          return undefined;
        }
        const project = await projectOf(folder);
        await refresh(document.uri);
        const started = performance.now();
        const result = project.selectorUsages(document.fileName, document.offsetAt(position));
        if (!result) {
          return undefined;
        }
        const elapsed = Math.round(performance.now() - started);
        output.debug(`${document.fileName}: ${result.usages.length} usages in ${elapsed} ms`);
        const origin = new vscode.Range(document.positionAt(result.start), document.positionAt(result.end));
        return links(project, result.usages, origin);
      },
    }),
  );
}

async function loadProject(folder: vscode.WorkspaceFolder, output: vscode.LogOutputChannel): Promise<Project> {
  const started = performance.now();
  const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, FILES), IGNORED_FOLDERS);
  const project = new Project();
  await Promise.all(uris.filter(uri => isSource(folder, uri)).map(async uri => {
    const text = await readText(uri);
    if (text !== undefined) {
      project.set(uri.fsPath, text);
    }
  }));
  output.debug(`${folder.name}: read for selector usages in ${Math.round(performance.now() - started)} ms`);
  return project;
}

function isSource(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
  return uri.scheme === 'file' && SOURCE_FILE.test(uri.fsPath)
    && !IGNORED.test(path.relative(folder.uri.fsPath, uri.fsPath));
}

/** The text in the editor when the file is open, otherwise on disk; `undefined` when there is no such file. */
async function readText(uri: vscode.Uri): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find(document => document.uri.toString() === uri.toString());
  if (open) {
    return open.getText();
  }
  try {
    return (await fs.readFile(uri.fsPath, 'utf8')).replace(/^\uFEFF/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

function links(project: Project, usages: Usage[], originSelectionRange: vscode.Range): vscode.LocationLink[] {
  const lineStarts = new Map<string, number[]>();
  const position = (file: string, offset: number): vscode.Position => {
    let starts = lineStarts.get(file);
    if (!starts) {
      starts = [0, ...Array.from(project.text(file).matchAll(/\r\n?|\n/g), match => match.index + match[0].length)];
      lineStarts.set(file, starts);
    }
    const line = starts.findLastIndex(start => start <= offset);
    return new vscode.Position(line, offset - starts[line]);
  };
  return usages.map(({ file, start, end }) => {
    const targetRange = new vscode.Range(position(file, start), position(file, end));
    return { originSelectionRange, targetUri: vscode.Uri.file(file), targetRange, targetSelectionRange: targetRange };
  });
}
