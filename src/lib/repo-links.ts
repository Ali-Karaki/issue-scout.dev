/**
 * Pure helpers that build onboarding / environment links for a GitHub repo.
 * Every builder validates its input and returns null for anything that is not
 * a plain `owner/name` repo string, so callers can render nothing instead of a
 * broken or unsafe link.
 */

export interface RepoRef {
  owner: string;
  name: string;
}

export interface RepoLinks {
  /** GitHub's contribute page: contributing guidelines + good first issues. */
  contribute: string;
  /** Create a GitHub Codespace on the repo's default branch. */
  codespaces: string;
  /** Open the repo in the github.dev web editor. */
  githubDev: string;
  /** The repo's GitHub page. */
  repo: string;
}

export interface IssueLinks extends RepoLinks {
  /** The issue itself on GitHub. */
  issue: string;
}

// GitHub owners: 1-39 alphanumerics or single hyphens (no leading hyphen).
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// Repo names: 1-100 of alphanumerics, '.', '_' or '-'; "." and ".." are reserved.
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Parse a strict `owner/name` string. Returns null for anything else. */
export function parseRepo(repo: unknown): RepoRef | null {
  if (typeof repo !== "string") return null;
  const parts = repo.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts as [string, string];
  if (!OWNER_RE.test(owner) || owner.endsWith("-")) return null;
  if (!NAME_RE.test(name) || name === "." || name === "..") return null;
  return { owner, name };
}

function path({ owner, name }: RepoRef): string {
  return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function getContributeUrl(repo: string): string | null {
  const ref = parseRepo(repo);
  return ref ? `https://github.com/${path(ref)}/contribute` : null;
}

export function getCodespacesUrl(repo: string): string | null {
  const ref = parseRepo(repo);
  return ref ? `https://codespaces.new/${path(ref)}` : null;
}

export function getGithubDevUrl(repo: string): string | null {
  const ref = parseRepo(repo);
  return ref ? `https://github.dev/${path(ref)}` : null;
}

export function getRepoLinks(repo: string): RepoLinks | null {
  const ref = parseRepo(repo);
  if (!ref) return null;
  const p = path(ref);
  return {
    contribute: `https://github.com/${p}/contribute`,
    codespaces: `https://codespaces.new/${p}`,
    githubDev: `https://github.dev/${p}`,
    repo: `https://github.com/${p}`,
  };
}

/**
 * Links for working on one issue: the issue URL plus the repo's environment
 * links. The issue URL is rebuilt from repo + number rather than trusted, so
 * the result always points at that repo's issue on github.com.
 */
export function getIssueLinks(issue: {
  repo: string;
  number: number;
}): IssueLinks | null {
  const links = getRepoLinks(issue.repo);
  if (!links) return null;
  const n = issue.number;
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return { ...links, issue: `${links.repo}/issues/${n}` };
}

/**
 * Return the URL if it is an absolute http(s) URL, else null. Used for
 * config-provided links before they go into an href.
 */
export function safeExternalUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
