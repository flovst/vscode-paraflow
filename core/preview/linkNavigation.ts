import {
  normalizeRelativeNotePath,
  type PathPolicy,
} from "../note-root/pathPolicy";
import type { PreviewTarget } from "./markdownRenderer";
import type { WikiCandidate } from "./wikiLinks";

export type LocalMarkdownResolution =
  | { kind: "ready"; noteId: string }
  | { kind: "missing" }
  | { kind: "ambiguous"; candidates: readonly WikiCandidate[] };

export type LinkNavigationStatus =
  | { kind: "local-missing"; relativePath: string }
  | {
      kind: "local-ambiguous";
      relativePath: string;
      candidates: readonly WikiCandidate[];
    }
  | { kind: "wiki-missing" }
  | { kind: "fragment-missing"; fragment: string };

type MaybePromise<T> = T | Promise<T>;

export interface PreviewLinkNavigationDependencies {
  openExternal(url: string): MaybePromise<void>;
  openLocalFile(absolutePath: string): MaybePromise<void>;
  openNote(
    noteId: string,
    fragment: string | undefined,
    navigationIsCurrent: () => boolean,
  ): MaybePromise<void>;
  resolveLocalMarkdown(
    relativePath: string,
  ): MaybePromise<LocalMarkdownResolution>;
  chooseWikiCandidate(
    candidates: readonly WikiCandidate[],
  ): MaybePromise<WikiCandidate | undefined>;
  navigateFragment(
    fragment: string,
    navigationIsCurrent: () => boolean,
  ): MaybePromise<void>;
  clearStatus(): void;
  showStatus(status: LinkNavigationStatus): void;
  onError(error: unknown): void;
}

export interface PreviewLinkNavigation {
  open(target: PreviewTarget): boolean;
  invalidate(): void;
  destroy(): void;
}

const markdownExtension = /\.md$/i;

export function resolveReadyLocalMarkdown(
  relativePath: string,
  candidates: readonly WikiCandidate[],
  policy: PathPolicy,
): LocalMarkdownResolution {
  const target = normalizeRelativeNotePath(relativePath, policy);
  if (!target.ok) return { kind: "missing" };
  const matches = candidates.filter((candidate) => {
    const path = normalizeRelativeNotePath(candidate.relativePath, policy);
    return path.ok && path.value.pathKey === target.value.pathKey;
  });
  if (matches.length === 0) return { kind: "missing" };
  if (matches.length === 1)
    return { kind: "ready", noteId: matches[0]!.noteId };
  return { kind: "ambiguous", candidates: matches };
}

export function createPreviewLinkNavigation(
  dependencies: PreviewLinkNavigationDependencies,
): PreviewLinkNavigation {
  let destroyed = false;
  let generation = 0;

  const isCurrent = (expectedGeneration: number): boolean =>
    !destroyed && generation === expectedGeneration;

  const reportAsyncError = (
    error: unknown,
    expectedGeneration: number,
  ): void => {
    if (isCurrent(expectedGeneration)) dependencies.onError(error);
  };

  const runNavigation = (
    operation: () => MaybePromise<void>,
    expectedGeneration: number,
  ): void => {
    try {
      void Promise.resolve(operation()).catch((error: unknown) => {
        reportAsyncError(error, expectedGeneration);
      });
    } catch (error) {
      reportAsyncError(error, expectedGeneration);
    }
  };

  const openNote = (
    noteId: string,
    fragment: string | undefined,
    expectedGeneration: number,
  ): MaybePromise<void> =>
    dependencies.openNote(noteId, fragment, () =>
      isCurrent(expectedGeneration),
    );

  const openLocalMarkdown = (
    target: Extract<PreviewTarget, { kind: "local" }>,
    expectedGeneration: number,
  ): void => {
    let resolution: MaybePromise<LocalMarkdownResolution>;
    try {
      resolution = dependencies.resolveLocalMarkdown(target.relativePath);
    } catch (error) {
      reportAsyncError(error, expectedGeneration);
      return;
    }
    void Promise.resolve(resolution).then(
      (resolved) => {
        if (!isCurrent(expectedGeneration)) return;
        if (resolved.kind === "ready") {
          runNavigation(
            () =>
              openNote(resolved.noteId, target.fragment, expectedGeneration),
            expectedGeneration,
          );
          return;
        }
        dependencies.showStatus(
          resolved.kind === "missing"
            ? { kind: "local-missing", relativePath: target.relativePath }
            : {
                kind: "local-ambiguous",
                relativePath: target.relativePath,
                candidates: resolved.candidates,
              },
        );
      },
      (error: unknown) => {
        reportAsyncError(error, expectedGeneration);
      },
    );
  };

  const chooseWikiTarget = (
    target: Extract<PreviewTarget, { kind: "ambiguous" }>,
    expectedGeneration: number,
  ): void => {
    let choice: MaybePromise<WikiCandidate | undefined>;
    try {
      choice = dependencies.chooseWikiCandidate(target.candidates);
    } catch (error) {
      reportAsyncError(error, expectedGeneration);
      return;
    }
    void Promise.resolve(choice).then(
      (selected) => {
        if (!isCurrent(expectedGeneration) || selected === undefined) {
          return;
        }
        runNavigation(
          () => openNote(selected.noteId, target.heading, expectedGeneration),
          expectedGeneration,
        );
      },
      (error: unknown) => {
        reportAsyncError(error, expectedGeneration);
      },
    );
  };

  return {
    open(target) {
      if (destroyed || target.kind === "blocked") return false;
      dependencies.clearStatus();
      const clickGeneration = ++generation;
      switch (target.kind) {
        case "external":
          runNavigation(
            () => dependencies.openExternal(target.url),
            clickGeneration,
          );
          break;
        case "fragment":
          runNavigation(
            () =>
              dependencies.navigateFragment(target.fragment, () =>
                isCurrent(clickGeneration),
              ),
            clickGeneration,
          );
          break;
        case "local":
          if (markdownExtension.test(target.relativePath)) {
            openLocalMarkdown(target, clickGeneration);
          } else {
            runNavigation(
              () => dependencies.openLocalFile(target.absolutePath),
              clickGeneration,
            );
          }
          break;
        case "ready":
          runNavigation(
            () => openNote(target.noteId, target.heading, clickGeneration),
            clickGeneration,
          );
          break;
        case "missing":
          dependencies.showStatus({ kind: "wiki-missing" });
          break;
        case "ambiguous":
          chooseWikiTarget(target, clickGeneration);
      }
      return true;
    },
    invalidate() {
      generation += 1;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      generation += 1;
    },
  };
}
