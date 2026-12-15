// The sync remote: a git repository. Only fast-forward commits are ever made, so a device
// working from an out-of-date copy can never overwrite what another device pushed.

export interface RemoteHead {
  /** Commit sha, or null if the repository has no commits yet. */
  commit: string | null;
  /** path -> blob sha */
  tree: Map<string, string>;
}

export interface RemoteChange {
  path: string;
  /** New bytes, or null to remove the path. */
  content: Uint8Array | null;
  /** True for UTF-8 text (sent inline); false for binary (uploaded as a blob first). */
  text: boolean;
}

export class StaleHeadError extends Error {
  constructor() {
    super('The sync repo changed while syncing');
  }
}

export interface Remote {
  /** Current head. If knownCommit equals the head, the tree may be omitted (returned as null). */
  head(knownCommit?: string | null): Promise<{ commit: string | null; tree: Map<string, string> | null }>;
  blob(sha: string): Promise<Uint8Array>;
  /** Commit on top of parent. Throws StaleHeadError if the branch moved since parent. */
  commit(parent: string | null, changes: RemoteChange[], message: string): Promise<string>;
}
