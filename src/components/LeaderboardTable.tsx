"use client";

import { Link } from "next-view-transitions";
import { Tooltip } from "@/components/ui/Tooltip";
import { PROJECTS } from "@/lib/projects.config";
import { formatHours } from "@/lib/metrics/format";
import type { LeaderboardEntry } from "@/lib/metrics/types";

export type RankedEntry = LeaderboardEntry & { rank: number };

const projectNames = new Map(PROJECTS.map((p) => [p.id, p.name]));

function avatarSrc(url: string, size: number): string {
  return `${url}${url.includes("?") ? "&" : "?"}s=${size}`;
}

function HeaderCell({
  children,
  tooltip,
  align = "left",
}: {
  children: React.ReactNode;
  tooltip?: string;
  align?: "left" | "right";
}) {
  const cls = `px-3 py-2 text-xs font-medium uppercase tracking-wider text-zinc-500 ${
    align === "right" ? "text-right" : "text-left"
  }`;
  if (!tooltip) return <th scope="col" className={cls}>{children}</th>;
  return (
    <th scope="col" className={cls}>
      <Tooltip content={tooltip}>
        <span tabIndex={0} className="cursor-help border-b border-dotted border-zinc-600 focus:outline-none focus:ring-2 focus:ring-amber-500 rounded-sm">
          {children}
        </span>
      </Tooltip>
    </th>
  );
}

export function LeaderboardTable({ entries }: { entries: RankedEntry[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-700">
      <table className="w-full text-sm">
        <thead className="bg-zinc-800/50 border-b border-zinc-700">
          <tr>
            <HeaderCell align="right">#</HeaderCell>
            <HeaderCell>Contributor</HeaderCell>
            <HeaderCell
              align="right"
              tooltip="Merged PRs in the sample of up to 100 recently updated closed PRs per repo."
            >
              Merged PRs
            </HeaderCell>
            <HeaderCell
              align="right"
              tooltip="Distinct issues referenced by the contributor's merged PRs (fixes/closes/resolves/refs #N, or #N in the title). Approximate: GitHub's list API doesn't say who closed an issue."
            >
              Issues resolved
            </HeaderCell>
            <HeaderCell
              align="right"
              tooltip="Median time from PR opened to merged across the contributor's merged PRs in the sample."
            >
              Median merge time
            </HeaderCell>
            <HeaderCell>Top projects</HeaderCell>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr
              key={e.login}
              className="border-b border-zinc-800 last:border-b-0 hover:bg-zinc-800/30 transition-colors"
            >
              <td className="px-3 py-2 text-right text-zinc-500 tabular-nums">{e.rank}</td>
              <td className="px-3 py-2">
                <a
                  href={`https://github.com/${encodeURIComponent(e.login)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-zinc-200 hover:text-amber-400 no-underline"
                >
                  {e.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- small external avatar; no next/image remote config
                    <img
                      src={avatarSrc(e.avatarUrl, 48)}
                      alt=""
                      width={24}
                      height={24}
                      loading="lazy"
                      className="w-6 h-6 rounded-full bg-zinc-700"
                    />
                  ) : (
                    <span aria-hidden="true" className="w-6 h-6 rounded-full bg-zinc-700 inline-block" />
                  )}
                  <span className="font-medium">{e.login}</span>
                </a>
              </td>
              <td className="px-3 py-2 text-right text-zinc-300 tabular-nums">{e.mergedPrs}</td>
              <td className="px-3 py-2 text-right text-zinc-300 tabular-nums">{e.issuesResolved}</td>
              <td className="px-3 py-2 text-right text-zinc-300 tabular-nums">
                {formatHours(e.medianMergeHours)}
              </td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1.5">
                  {(e.topProjects ?? []).map((p) => (
                    <Link
                      key={p.id}
                      href={`/project/${p.id}`}
                      className="text-xs px-2 py-0.5 rounded bg-zinc-700/50 text-zinc-400 hover:text-amber-400 no-underline"
                    >
                      {projectNames.get(p.id) ?? p.id}
                      <span className="text-zinc-500"> · {p.mergedPrs}</span>
                    </Link>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
