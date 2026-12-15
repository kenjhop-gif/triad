// GitHub implementation of the sync remote (REST git data API, called straight from the browser).
import { fromBase64, toBase64 } from './hash';
import { StaleHeadError, type Remote, type RemoteChange } from './remote';

export interface GitHubConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

export class GitHubError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

const API = 'https://api.github.com';

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, {
    ...init,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = ((await res.json()) as { message?: string }).message ?? msg;
    } catch {
      /* ignore */
    }
    throw new GitHubError(friendly(res.status, msg), res.status);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

function friendly(status: number, msg: string) {
  if (status === 401) return 'GitHub rejected the access token (expired or revoked?)';
  if (status === 403 && /rate limit/i.test(msg)) return 'GitHub rate limit reached; will retry later';
  if (status === 403) return 'The access token cannot write to this repo (it needs Contents: Read and write)';
  if (status === 404) return 'Repo not found, or the token has no access to it';
  return `GitHub: ${msg}`;
}

/** Parse "owner/repo" or a github.com URL. */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const m = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(input.trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

/** Check the repo and token. Refuses public repos so songs are never published by accident. */
export async function checkRepo(owner: string, repo: string, token: string): Promise<{ branch: string }> {
  const r = await gh<{ private: boolean; default_branch: string; permissions?: { push?: boolean } }>(token, `/repos/${owner}/${repo}`);
  if (!r.private) throw new Error('That repo is public. Use a private repo so your songs stay private.');
  if (r.permissions && !r.permissions.push) throw new Error('The token can read but not write this repo. Give it Contents: Read and write.');
  return { branch: r.default_branch || 'main' };
}

export class GitHubRemote implements Remote {
  constructor(private cfg: GitHubConfig) {}

  private get base() {
    return `/repos/${this.cfg.owner}/${this.cfg.repo}`;
  }

  private req<T>(path: string, init?: RequestInit) {
    return gh<T>(this.cfg.token, this.base + path, init);
  }

  async head(knownCommit?: string | null) {
    let commit: string;
    try {
      const ref = await this.req<{ object: { sha: string } }>(`/git/ref/heads/${encodeURIComponent(this.cfg.branch)}`);
      commit = ref.object.sha;
    } catch (e) {
      // Empty repository (no commits yet)
      if (e instanceof GitHubError && (e.status === 409 || e.status === 404)) {
        if (e.status === 404) await this.req(''); // repo itself missing -> rethrows the 404
        return { commit: null, tree: new Map<string, string>() };
      }
      throw e;
    }
    if (knownCommit && knownCommit === commit) return { commit, tree: null };
    const c = await this.req<{ tree: { sha: string } }>(`/git/commits/${commit}`);
    const t = await this.req<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>(`/git/trees/${c.tree.sha}?recursive=1`);
    if (t.truncated) throw new Error('The sync repo is too large to list');
    const tree = new Map<string, string>();
    for (const e of t.tree) if (e.type === 'blob') tree.set(e.path, e.sha);
    return { commit, tree };
  }

  async blob(sha: string) {
    const b = await this.req<{ content: string; encoding: string }>(`/git/blobs/${sha}`);
    return b.encoding === 'base64' ? fromBase64(b.content) : new TextEncoder().encode(b.content);
  }

  async commit(parent: string | null, changes: RemoteChange[], message: string) {
    if (!parent) {
      // The git data API can't write to an empty repo; create a first commit with the contents API.
      await this.req(`/contents/README.md`, {
        method: 'PUT',
        body: JSON.stringify({
          message: 'Set up Triad sync',
          branch: this.cfg.branch,
          content: toBase64(new TextEncoder().encode('# Triad songbook sync\n\nWritten by the Triad app. Every sync is a commit, so the history keeps every version.\n')),
        }),
      });
      throw new StaleHeadError(); // start over from the new head
    }
    const parentCommit = await this.req<{ tree: { sha: string } }>(`/git/commits/${parent}`);
    const entries: Record<string, unknown>[] = [];
    for (const ch of changes) {
      if (ch.content === null) entries.push({ path: ch.path, mode: '100644', type: 'blob', sha: null });
      else if (ch.text) entries.push({ path: ch.path, mode: '100644', type: 'blob', content: new TextDecoder().decode(ch.content) });
      else {
        const b = await this.req<{ sha: string }>(`/git/blobs`, { method: 'POST', body: JSON.stringify({ content: toBase64(ch.content), encoding: 'base64' }) });
        entries.push({ path: ch.path, mode: '100644', type: 'blob', sha: b.sha });
      }
    }
    const tree = await this.req<{ sha: string }>(`/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parentCommit.tree.sha, tree: entries }) });
    const c = await this.req<{ sha: string }>(`/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [parent] }) });
    try {
      // force: false -> only a fast-forward is accepted
      await this.req(`/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) });
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 422 || e.status === 409)) throw new StaleHeadError();
      throw e;
    }
    return c.sha;
  }
}
