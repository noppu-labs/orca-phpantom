// The editor <-> worker contract, declared once. Types only: the editor imports this file as a relative path to
// `src/protocol.ts`, and the worker reads the same declarations.

import type { PluginRequests } from 'orca';

interface LspPosition {
  line: number;
  character: number;
}
interface GitBaseline {
  id: string;
  text?: string;
}
interface GitBlame {
  /** `<HEAD commit id>:<the worker's revision of the text>`; the frame sends it back as `previous`. */
  id: string;
  /** The worker's revision of the text it blamed; the frame's bridge replaces it with the model version it asked at, or -1 when stale. */
  version: number;
  /** Author names, each once. */
  authors: string[];
  /** Per line, from line 1: an index into `authors`, or -1 when the line is not committed. */
  lines: number[];
  /** Per line: the author time in seconds since the epoch, 0 when not committed. */
  times: number[];
}
interface LspRange {
  start: LspPosition;
  end: LspPosition;
}
type LspContentChange = { range: LspRange; text: string } | { text: string };
type Language = 'php' | 'blade' | 'twig';
type AttachStatus =
  | {
      state: 'ready';
      session: string;
      uri: string;
      capabilities: Record<string, unknown>;
      approximate?: true;
      reveal?: LspRange;
    }
  // More chunks are expected.
  | { state: 'pending' }
  | { state: 'single-file'; reason: 'no-file' | 'ambiguous' }
  | { state: 'remote'; host: string }
  | { state: 'error'; message: string };
declare module 'orca' {
  interface PluginRequests {
    'phpantom.open': {
      input: {
        docId: string;
        language: Language;
        workspaceId: string | null;
        branch: string | null;
        displayName: string | null;
        index: number;
        chunk: string;
        last: boolean;
        resync?: true;
      };
      output: AttachStatus;
    };
    'phpantom.change': {
      input: {
        docId: string;
        session: string;
        version: number;
        changes: LspContentChange[];
        length: number;
      };
      output: { ok: true } | { detached: true } | { resync: true };
    };
    'phpantom.request': {
      input: { docId: string; session: string; method: string; params: object };
      output: { result: unknown; truncated?: number } | { detached: true } | { error: string };
    };
    'phpantom.close': { input: { docId: string }; output: { ok: true } };
    'phpantom.navigate': {
      input: { docId: string; session: string; uri: string; range: LspRange };
      output:
        | { opened: true }
        | { opened: false; reason: 'outside-workspace' | 'not-a-file' | 'failed' };
    };
    'phpantom.gitBaseline': {
      input: { docId: string; session: string; previous: string | null };
      /** Null when the file has no baseline; detached when the worker does not hold this document under this session. */
      output: GitBaseline | { detached: true } | null;
    };
    'phpantom.gitBlame': {
      input: { docId: string; session: string; previous: string | null };
      /** Null when the file has no blame; detached for a stale session, a document the worker does not hold, or one waiting for its resync. */
      output: GitBlame | { id: string } | { detached: true } | null;
    };
    'phpantom.peek': {
      input: { docId: string; session: string; uris: string[] };
      output: { files: { uri: string; text: string }[]; omitted: number };
    };
    /** Renews the document's lease; the worker releases a document it has not heard from in three minutes. */
    'phpantom.ping': {
      input: { docId: string; session: string };
      output: { ok: true } | { detached: true };
    };
  }
  interface PluginPanelEvents {
    'phpantom.diagnostics': { docId: string; diagnostics: unknown[]; truncated: number };
    'phpantom.status': {
      docId: string;
      state: 'restarting' | 'stopped' | 'error';
      message?: string;
    };
    'phpantom.refresh': { kinds: ('semanticTokens' | 'inlayHints' | 'codeLens' | 'diagnostics')[] };
    'phpantom.reveal': { docId: string; range: LspRange };
  }
}

type RequestInput<Name extends keyof PluginRequests> = PluginRequests[Name]['input'];
type RequestOutput<Name extends keyof PluginRequests> = PluginRequests[Name]['output'];

export type {
  LspPosition,
  LspRange,
  LspContentChange,
  Language,
  AttachStatus,
  GitBaseline,
  GitBlame,
  RequestInput,
  RequestOutput,
};
