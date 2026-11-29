"use client";

import useSWR from "swr";
import { Tooltip } from "@/components/ui/Tooltip";
import { fetchApiJson, formatHours, formatPercent, formatWindow } from "@/lib/metrics/format";
import type { RepoMetricsSummary } from "@/lib/metrics/types";
import type { RepoHealthResponse } from "@/lib/metrics/leaderboard-page";

export type { RepoHealthResponse };

const SAMPLE_NOTE =
  "Based on up to 100 recently updated closed PRs and closed issues per repo (bot accounts excluded), refreshed about once a day. A sample, not full history.";

function Stat({
  label,
  value,
  tooltip,
}: {
  label: string;
  value: string;
  tooltip: React.ReactNode;
}) {
  return (
    <Tooltip content={tooltip}>
      <span
        tabIndex={0}
        className="text-xs sm:text-sm text-zinc-500 cursor-help rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
      >
        {label}: <strong className="text-zinc-300 font-medium">{value}</strong>
      </span>
    </Tooltip>
  );
}

function RepoRow({ repo, metrics }: { repo: string; metrics: RepoMetricsSummary | null }) {
  if (!metrics) {
    return (
      <li className="p-3 rounded-lg bg-zinc-800/10 border border-zinc-700/50">
        <span className="font-mono text-sm text-zinc-300">{repo}</span>
        <p className="text-xs text-zinc-500 mt-1">Not collected yet.</p>
      </li>
    );
  }
  const { pulls, issues } = metrics;
  const prWindow = formatWindow(pulls?.window);
  const issueWindow = formatWindow(issues?.window);
  const merge = pulls?.timeToMerge;
  const close = issues?.timeToClose;

  return (
    <li className="p-3 rounded-lg bg-zinc-800/10 border border-zinc-700/50">
      <a
        href={`https://github.com/${repo}`}
        target="_blank"
        rel="noopener noreferrer"
        className="font-mono text-sm text-zinc-300 hover:text-amber-400 no-underline"
      >
        {repo}
      </a>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
        <Stat
          label="Median merge time"
          value={formatHours(merge?.medianHours)}
          tooltip={
            <>
              Time from PR opened to merged, over {merge?.count ?? 0} merged PRs in the sample.
              {merge?.p75Hours != null && <> 75% merged within {formatHours(merge.p75Hours)}.</>}{" "}
              A proxy for maintainer responsiveness, not first-response time.
            </>
          }
        />
        <Stat
          label="Merge rate"
          value={formatPercent(pulls?.mergeRate)}
          tooltip={`${pulls?.merged ?? 0} of ${pulls?.closed ?? 0} closed PRs in the sample were merged (the rest were closed without merging).`}
        />
        <Stat
          label="Median issue close time"
          value={formatHours(close?.medianHours)}
          tooltip={
            <>
              Time from issue opened to closed, over {close?.count ?? 0} closed issues in the
              sample. Includes issues closed as not planned. A proxy for responsiveness; first
              response is usually faster.
            </>
          }
        />
        <Stat
          label="Sample"
          value={`${pulls?.closed ?? 0} PRs · ${issues?.closed ?? 0} issues`}
          tooltip={
            <>
              {prWindow && <>PRs closed {prWindow}. </>}
              {issueWindow && <>Issues closed {issueWindow}. </>}
              {SAMPLE_NOTE}
            </>
          }
        />
      </div>
    </li>
  );
}

export function RepoHealth({
  projectId,
  initialData,
}: {
  projectId: string;
  /** Server-rendered metrics; used as-is without a refetch on mount. */
  initialData?: RepoHealthResponse | null;
}) {
  const fallback = initialData && initialData.project === projectId ? initialData : undefined;
  const { data, error, isLoading } = useSWR<RepoHealthResponse>(
    projectId ? `/api/metrics/${encodeURIComponent(projectId)}` : null,
    fetchApiJson,
    {
      revalidateOnFocus: false,
      fallbackData: fallback,
      revalidateOnMount: fallback ? false : undefined,
    }
  );

  if (isLoading) return null;

  const repos = data?.repos ?? [];
  const anyCollected = repos.some((r) => r.metrics !== null);

  return (
    <section aria-labelledby="repo-health-heading" className="mt-10">
      <div className="flex items-center gap-2 mb-3">
        <h2 id="repo-health-heading" className="text-lg font-semibold text-zinc-100">
          Repo health
        </h2>
        <Tooltip content={SAMPLE_NOTE}>
          <button
            type="button"
            aria-label="About repo health metrics"
            className="text-xs text-zinc-500 hover:text-zinc-300 rounded-full border border-zinc-600 w-5 h-5 inline-flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-amber-500"
          >
            ?
          </button>
        </Tooltip>
      </div>
      {error ? (
        <p className="text-sm text-zinc-500">Repo health is unavailable right now.</p>
      ) : !anyCollected ? (
        <p className="text-sm text-zinc-500">
          Not collected yet. Repo health is gathered by the daily background refresh.
        </p>
      ) : (
        <ul className="space-y-2">
          {repos.map((r) => (
            <RepoRow key={r.repo} repo={r.repo} metrics={r.metrics} />
          ))}
        </ul>
      )}
    </section>
  );
}
