"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { UserProfile } from "@/lib/profile";
import type { NormalizedIssue } from "@/lib/types";
import {
  buildCandidateQueries,
  recommendIssues,
  type Recommendation,
} from "@/lib/personalize";
import {
  getSavedUsername,
  setSavedUsername,
  subscribeSavedUsername,
} from "@/lib/saved-username";

const FETCH_TIMEOUT_MS = 30_000;

export function useSavedUsername() {
  const username = useSyncExternalStore(
    subscribeSavedUsername,
    getSavedUsername,
    () => null
  );
  const save = useCallback((u: string) => setSavedUsername(u), []);
  const forget = useCallback(() => setSavedUsername(null), []);
  return { username, save, forget };
}

export type ProfileState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; profile: UserProfile }
  | { status: "not_found" }
  | { status: "invalid" }
  | { status: "rate_limited"; message: string }
  | { status: "error"; message: string };

type Settled = { key: string; state: ProfileState };

async function fetchJson(url: string): Promise<{ res: Response; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { res, body };
  } finally {
    clearTimeout(timer);
  }
}

function errorMessage(body: unknown, fallback: string): string {
  const e = (body as { error?: unknown } | null)?.error;
  return typeof e === "string" && e ? e : fallback;
}

export async function loadProfile(username: string): Promise<ProfileState> {
  try {
    const { res, body } = await fetchJson(`/api/profile/${encodeURIComponent(username)}`);
    if (res.ok) {
      const profile = (body as { profile?: UserProfile } | null)?.profile;
      if (!profile || typeof profile.login !== "string") {
        return { status: "error", message: "Unexpected response from server." };
      }
      return { status: "ok", profile };
    }
    if (res.status === 404) return { status: "not_found" };
    if (res.status === 400) return { status: "invalid" };
    if (res.status === 429 || (body as { rateLimited?: unknown } | null)?.rateLimited) {
      return {
        status: "rate_limited",
        message: errorMessage(body, "Too many requests. Try again in a minute."),
      };
    }
    return { status: "error", message: errorMessage(body, `Request failed (${res.status}).`) };
  } catch {
    return { status: "error", message: "Network error. Check your connection and retry." };
  }
}

export function useProfile(username: string | null) {
  const [nonce, setNonce] = useState(0);
  const [settled, setSettled] = useState<Settled | null>(null);
  const key = username ? `${username.toLowerCase()}#${nonce}` : "";

  useEffect(() => {
    if (!username) return;
    let cancelled = false;
    loadProfile(username).then((state) => {
      if (!cancelled) setSettled({ key, state });
    });
    return () => {
      cancelled = true;
    };
  }, [username, key]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const state: ProfileState = !username
    ? { status: "idle" }
    : settled?.key === key
      ? settled.state
      : { status: "loading" };
  return { state, retry };
}

export type RecommendationsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; recommendations: Recommendation[] }
  | { status: "error"; message: string };

/** Fetches a candidate pool from /api/issues (≤3 requests) and ranks it locally. */
export async function loadRecommendations(
  profile: UserProfile,
  limit = 12
): Promise<RecommendationsState> {
  const queries = buildCandidateQueries(profile);
  const results = await Promise.all(
    queries.map(async (q) => {
      try {
        const { res, body } = await fetchJson(`/api/issues?${q}`);
        if (!res.ok) return { ok: false as const, message: errorMessage(body, `Request failed (${res.status}).`) };
        const issues = (body as { issues?: unknown } | null)?.issues;
        return { ok: true as const, issues: Array.isArray(issues) ? (issues as NormalizedIssue[]) : [] };
      } catch {
        return { ok: false as const, message: "Network error. Check your connection and retry." };
      }
    })
  );
  const pool = results.flatMap((r) => (r.ok ? r.issues : []));
  const firstError = results.find((r) => !r.ok);
  if (!results.some((r) => r.ok) && firstError && !firstError.ok) {
    return { status: "error", message: firstError.message };
  }
  return { status: "ok", recommendations: recommendIssues(pool, profile, { limit }) };
}

export function useRecommendations(profile: UserProfile | null) {
  const [nonce, setNonce] = useState(0);
  const [settled, setSettled] = useState<{ key: string; state: RecommendationsState } | null>(null);
  const key = profile ? `${profile.login}|${profile.fetchedAt}#${nonce}` : "";

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    loadRecommendations(profile).then((state) => {
      if (!cancelled) setSettled({ key, state });
    });
    return () => {
      cancelled = true;
    };
  }, [profile, key]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const state: RecommendationsState = !profile
    ? { status: "idle" }
    : settled?.key === key
      ? settled.state
      : { status: "loading" };
  return { state, retry };
}
