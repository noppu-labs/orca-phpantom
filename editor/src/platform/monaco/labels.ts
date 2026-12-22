// Monaco's label service for the editor: shows the open document under its file's name, as in the list beside a peek of references.
// The model is made before the worker finds the file, so its own URI (inmemory://phpantom/<id>.php) names no file.

/** The members of a Monaco URI that labels read. */
interface LabelUri {
  readonly scheme: string;
  readonly path: string;
  readonly fsPath: string;
  toString: () => string;
}

const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Labels a URI as Monaco's standalone label service does, except the URIs it was told to show as others. */
class ModelLabels {
  private readonly shownAs = new Map<string, LabelUri>();

  /** From now on each `[uri, file]` pair labels `uri` as `file`; earlier pairs are forgotten. */
  public showAs(pairs: readonly (readonly [LabelUri, LabelUri])[]): void {
    this.shownAs.clear();
    for (const [uri, file] of pairs) {
      this.shownAs.set(uri.toString(), file);
    }
  }

  public getUriLabel(resource: LabelUri): string {
    const shown = this.shown(resource);
    return shown.scheme === 'file' ? shown.fsPath : shown.path;
  }

  public getUriBasenameLabel(resource: LabelUri): string {
    return basename(this.shown(resource).path);
  }

  private shown(resource: LabelUri): LabelUri {
    return this.shownAs.get(resource.toString()) ?? resource;
  }
}

export { ModelLabels };
export type { LabelUri };
