import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { setting } from '../settings';
import { isInPackages, loadLibraries } from './libraries';
import { Project, STYLE_FILE } from './project';
import type { StyleImport } from './project';

const FILES = '**/*.{html,ts,css,scss,less}';
const SOURCE_FILE = /\.(?:html|ts|css|scss|less)$/;
/** Dependencies, build output, dot folders (`.angular`, worktrees under `.claude`), tests and typings. */
const IGNORED = /(?:^|[\\/])(?:node_modules|dist|coverage|\.[^\\/]+)[\\/]|\.(?:spec|test|d)\.ts$/;
const IGNORED_FOLDERS = '**/{node_modules,dist,coverage}/**';
/** Stylesheets that `angular.json` and Nx's `project.json` add to the page. */
const BUILD_CONFIG = '**/{angular,project}.json';
const PACKAGE_STYLE = /"(?:\.?\/)?node_modules\/([^"]+\.(?:css|scss|less))"/g;

const PACKAGE_SETTINGS = ['comet.cssVariables.packages', 'comet.classNames.packages'];

/** A project for each workspace folder, read when it is first needed and kept up to date after that. */
export class Projects implements vscode.Disposable {
  private readonly projects = new Map<string, Promise<Project>>();
  private readonly packageImports = new WeakMap<Project, string>();
  private readonly changed = new vscode.EventEmitter<void>();
  private changeTimer: NodeJS.Timeout | undefined;
  private readonly subscriptions: vscode.Disposable;

  /** Fires once the files have been left alone for a moment. */
  readonly onDidChange = this.changed.event;

  constructor(private readonly output: vscode.LogOutputChannel) {
    const refresh = (uri: vscode.Uri): Promise<void> => this.refresh(uri);
    const watcher = vscode.workspace.createFileSystemWatcher(FILES);
    this.subscriptions = vscode.Disposable.from(
      this.changed,
      watcher,
      watcher.onDidChange(refresh),
      watcher.onDidCreate(refresh),
      watcher.onDidDelete(refresh),
      vscode.workspace.onDidChangeTextDocument(event => refresh(event.document.uri)),
      // Closing without saving goes back to the text on disk.
      vscode.workspace.onDidCloseTextDocument(document => refresh(document.uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.projects.clear()),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (PACKAGE_SETTINGS.some(section => event.affectsConfiguration(section))) {
          this.projects.clear();
        }
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.changeTimer);
    this.subscriptions.dispose();
  }

  /** The project of the document's folder, with the document's current text; `undefined` outside a folder. */
  async of(document: vscode.TextDocument): Promise<Project | undefined> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder || !isSource(folder, document.uri)) {
      return undefined;
    }
    const key = folder.uri.toString();
    let loading = this.projects.get(key);
    if (!loading) {
      loading = this.load(folder);
      loading.catch(() => this.projects.delete(key));
      this.projects.set(key, loading);
    }
    const project = await loading;
    if (project.text(document.uri.fsPath) !== document.getText()) {
      project.set(document.uri.fsPath, document.getText());
    }
    return project;
  }

  private async load(folder: vscode.WorkspaceFolder): Promise<Project> {
    const started = performance.now();
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, FILES), IGNORED_FOLDERS);
    const project = new Project();
    await Promise.all(uris.filter(uri => isSource(folder, uri)).map(async uri => {
      const text = await readText(uri);
      if (text !== undefined) {
        project.set(uri.fsPath, text);
      }
    }));
    await this.loadPackages(folder, project);
    this.output.debug(`${folder.name}: ${uris.length} files read in ${Math.round(performance.now() - started)} ms`);
    return project;
  }

  /** Reads the package stylesheets again when the project starts or stops loading one. */
  private async loadPackages(folder: vscode.WorkspaceFolder, project: Project): Promise<void> {
    const readVariables = setting(folder, 'cssVariables.packages', true);
    const packages = setting<string[]>(folder, 'classNames.packages', []);
    if (!readVariables && !packages.length) {
      return;
    }
    const imports = project.packageImports();
    const key = JSON.stringify(imports);
    if (this.packageImports.get(project) === key) {
      return;
    }
    this.packageImports.set(project, key);
    const configs = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, BUILD_CONFIG), IGNORED_FOLDERS);
    const listed = await Promise.all(configs.map(async (uri): Promise<StyleImport[]> => {
      const text = await readText(uri) ?? '';
      return Array.from(text.matchAll(PACKAGE_STYLE), match => ({ file: uri.fsPath, specifier: match[1] }));
    }));
    project.setLibraries(await loadLibraries(folder.uri.fsPath, [...listed.flat(), ...imports]), {
      variables: () => readVariables,
      names: file => isInPackages(file, packages),
    });
  }

  private async refresh(uri: vscode.Uri): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const loading = folder && this.projects.get(folder.uri.toString());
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
      clearTimeout(this.changeTimer);
      this.changeTimer = setTimeout(() => this.changed.fire(), 500);
      if (STYLE_FILE.test(uri.fsPath)) {
        await this.loadPackages(folder, project);
      }
    } catch (error) {
      this.output.error(`${uri.fsPath}:`, error);
    }
  }
}

/** A project of this one file, for what can be told without the others. */
export function projectOf(document: vscode.TextDocument): Project {
  const project = new Project();
  project.set(document.fileName, document.getText());
  return project;
}

/** Whether the document can hold classes and ids to look up; a script has them only in Angular metadata. */
export function mayHoldNames(document: vscode.TextDocument): boolean {
  return document.languageId !== 'typescript' || /@(?:Component|Directive)\b/.test(document.getText());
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
