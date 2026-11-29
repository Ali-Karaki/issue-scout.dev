"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { LoadingSpinner } from "@/components/LoadingSpinner";
import { LeaderboardTable } from "@/components/LeaderboardTable";
import { PROJECTS } from "@/lib/projects.config";
import { fetchApiJson, formatWindow } from "@/lib/metrics/format";
import { LEADERBOARD_DEFAULT_LIMIT } from "@/lib/metrics/leaderboard";
import type { LeaderboardResponse } from "@/lib/metrics/leaderboard-page";
import type { LeaderboardSort } from "@/lib/metrics/types";

const SORT_OPTIONS: { value: LeaderboardSort; label: string }[] = [
  { value: "merged", label: "Merged PRs" },
  { value: "resolved", label: "Issues resolved" },
  { value: "speed", label: "Fastest merges" },
];

export function leaderboardKey(sort: LeaderboardSort, project: string): string {
  const params = new URLSearchParams({ sort, limit: String(LEADERBOARD_DEFAULT_LIMIT) });
  if (project) params.set("project", project);
  return `/api/leaderboard?${params.toString()}`;
}

export interface LeaderboardViewProps {
  initialSort: LeaderboardSort;
  /** Project id, or "" for all projects. */
  initialProject: string;
  /** Server-rendered response for initialSort/initialProject; null makes the client fetch. */
  initialData: LeaderboardResponse | null;
}

export function LeaderboardView({ initialSort, initialProject, initialData }: LeaderboardViewProps) {
  const pathname = usePathname();
  const [sort, setSort] = useState<LeaderboardSort>(initialSort);
  const [project, setProject] = useState<string>(initialProject);

  const sortedProjects = useMemo(
    () => [...PROJECTS].sort((a, b) => a.name.localeCompare(b.name)),
    []
  );

  const syncUrl = useCallback(
    (nextSort: LeaderboardSort, nextProject: string) => {
      const params = new URLSearchParams();
      if (nextSort !== "merged") params.set("sort", nextSort);
      if (nextProject) params.set("project", nextProject);
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname]
  );

  const key = leaderboardKey(sort, project);
  const [initialKey] = useState(key);
  const fallback = initialData && key === initialKey ? initialData : undefined;
  const { data, error, isLoading, mutate } = useSWR<LeaderboardResponse>(key, fetchApiJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
    fallbackData: fallback,
    revalidateOnMount: fallback ? false : undefined,
  });

  const sampleWindow = formatWindow(data?.window);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-white mb-2">
        Contributor leaderboard
      </h1>
      <p className="text-zinc-400 mb-8">
        Who is getting PRs merged across tracked projects, from a recent sample of up to 100
        closed PRs per repo. Bots are excluded.
      </p>

      <div className="mb-6 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Sort leaderboard by">
          {SORT_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={sort === o.value}
              onClick={() => {
                setSort(o.value);
                syncUrl(o.value, project);
              }}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                sort === o.value
                  ? "bg-amber-600 text-zinc-900"
                  : "bg-zinc-800 border border-zinc-600 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <select
          value={project}
          onChange={(e) => {
            setProject(e.target.value);
            syncUrl(sort, e.target.value);
          }}
          aria-label="Filter by project"
          className="min-h-[44px] sm:min-h-0 px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-600 text-zinc-200 text-sm focus:outline-none focus:border-amber-600"
        >
          <option value="">All projects</option>
          {sortedProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {sort === "speed" && data && (
        <p className="text-xs text-zinc-500 mb-3">
          Only contributors with at least {data.minPrsForSpeed} merged PRs in the sample are ranked by
          speed.
        </p>
      )}

      {isLoading && !data ? (
        <LoadingSpinner />
      ) : error ? (
        <div className="p-4 rounded-xl border border-red-500/50 bg-red-500/10 text-red-400">
          <p className="mb-3">{error instanceof Error ? error.message : "Failed to load leaderboard"}</p>
          <button
            type="button"
            onClick={() => mutate()}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-zinc-900 font-medium transition-colors duration-200"
          >
            Retry
          </button>
        </div>
      ) : !data || data.generatedAt === null ? (
        <div className="text-center py-16 text-zinc-500 rounded-xl border border-zinc-700 bg-zinc-800/30">
          Not collected yet. Contributor stats are gathered by the daily background refresh.
        </div>
      ) : data.entries.length === 0 ? (
        <div className="text-center py-16 text-zinc-500 rounded-xl border border-zinc-700 bg-zinc-800/30">
          No contributors match.
        </div>
      ) : (
        <LeaderboardTable entries={data.entries} />
      )}

      {data?.generatedAt && (
        <p className="text-xs text-zinc-500 mt-4">
          {data.reposCovered} repo{data.reposCovered === 1 ? "" : "s"} sampled
          {sampleWindow && <>, PRs closed {sampleWindow}</>}. {data.totalContributors} contributors found.
          &quot;Issues resolved&quot; counts issues referenced by merged PRs and is approximate.
          Merge time is a proxy for review speed, not effort.
        </p>
      )}
    </div>
  );
}
