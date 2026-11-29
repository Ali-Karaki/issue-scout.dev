"use client";

import { Link } from "next-view-transitions";
import type { UserProfile } from "@/lib/profile";
import type { Recommendation } from "@/lib/personalize";
import { formatDate } from "@/lib/utils";
import { IssueCard } from "@/components/IssueCard";
import { Tooltip } from "@/components/ui/Tooltip";

export function ProfileHeader({
  profile,
  onForget,
}: {
  profile: UserProfile;
  onForget: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-zinc-700 bg-zinc-800/30 p-4">
      {profile.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote GitHub avatar, no image config needed
        <img
          src={profile.avatarUrl}
          alt=""
          width={56}
          height={56}
          className="w-14 h-14 rounded-full border border-zinc-600"
        />
      ) : (
        <div className="w-14 h-14 rounded-full bg-zinc-700" aria-hidden />
      )}
      <div className="flex-1 min-w-0">
        <a
          href={profile.htmlUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-lg font-medium text-zinc-200 hover:text-amber-400 no-underline break-all"
        >
          @{profile.login}
        </a>
        <p className="text-sm text-zinc-400">
          {profile.publicRepos} public repos
          {profile.totalPrs !== null && <> · {profile.totalPrs} PRs on GitHub</>}
        </p>
      </div>
      <button
        type="button"
        onClick={onForget}
        className="min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg text-sm bg-zinc-800 border border-zinc-600 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500 transition-colors"
      >
        Forget me
      </button>
    </div>
  );
}

export function TopLanguages({ profile }: { profile: UserProfile }) {
  if (!profile.topLanguages.length) {
    return (
      <p className="text-sm text-zinc-400">
        {profile.partialReasons.includes("repos_unavailable")
          ? "Couldn't load public repos right now."
          : "No languages found in public, non-fork repos."}
      </p>
    );
  }
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Top languages">
      {profile.topLanguages.map((l) => (
        <li key={l.language}>
          <Tooltip content={`${l.repos} repo${l.repos === 1 ? "" : "s"}, weighted by recent pushes and stars`}>
            <span className="inline-flex items-center gap-1.5 text-sm px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-600 text-zinc-200">
              {l.language}
              <span className="text-amber-500 text-xs">{Math.round(l.share * 100)}%</span>
            </span>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

export function ContributionDashboard({ profile }: { profile: UserProfile }) {
  const searchMissing =
    profile.partialReasons.includes("search_rate_limited") ||
    profile.partialReasons.includes("search_unavailable");

  if (searchMissing) {
    return (
      <p className="text-sm text-amber-400">
        {profile.partialReasons.includes("search_rate_limited")
          ? "GitHub search is rate-limited right now, so contribution stats are missing. They'll fill in on a later visit."
          : "Couldn't load pull requests from GitHub right now."}
      </p>
    );
  }

  if (!profile.contributions.length) {
    return (
      <p className="text-sm text-zinc-400">
        No pull requests found in tracked projects
        {profile.prsTruncated ? " among your most recently updated PRs" : ""}. The
        recommendations below are a good place to start.
      </p>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-zinc-700">
        <table className="w-full text-sm">
          <thead className="bg-zinc-800/50 text-zinc-400">
            <tr>
              <th scope="col" className="text-left font-medium px-3 py-2">Project</th>
              <th scope="col" className="text-right font-medium px-3 py-2">Merged</th>
              <th scope="col" className="text-right font-medium px-3 py-2">Open</th>
              <th scope="col" className="text-right font-medium px-3 py-2">Closed</th>
              <th scope="col" className="text-left font-medium px-3 py-2 hidden sm:table-cell">Last activity</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Links</span></th>
            </tr>
          </thead>
          <tbody>
            {profile.contributions.map((c) => (
              <tr key={c.projectId} className="border-t border-zinc-700/70">
                <td className="px-3 py-2">
                  <Link
                    href={`/project/${c.projectId}`}
                    className="text-zinc-200 hover:text-amber-400 no-underline"
                  >
                    {c.projectName}
                  </Link>
                </td>
                <td className="px-3 py-2 text-right text-emerald-400 tabular-nums">{c.merged}</td>
                <td className="px-3 py-2 text-right text-amber-400 tabular-nums">{c.open}</td>
                <td className="px-3 py-2 text-right text-zinc-400 tabular-nums">{c.closed}</td>
                <td className="px-3 py-2 text-zinc-400 hidden sm:table-cell">
                  {c.lastActivityAt ? formatDate(c.lastActivityAt) : "—"}
                </td>
                <td className="px-3 py-2 text-right">
                  <a
                    href={c.searchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-amber-500 hover:text-amber-400 no-underline whitespace-nowrap"
                    aria-label={`Your PRs in ${c.projectName} on GitHub`}
                  >
                    Your PRs ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(profile.prsTruncated || profile.mergeStatusUnknown) && (
        <p className="text-xs text-zinc-500 mt-2">
          {profile.prsTruncated &&
            "Counts cover your 100 most recently updated PRs. "}
          {profile.mergeStatusUnknown &&
            "GitHub didn't report merge status for some closed PRs; they're counted as closed."}
        </p>
      )}
    </div>
  );
}

export function RecommendationList({
  recommendations,
}: {
  recommendations: Recommendation[];
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {recommendations.map((r) => (
        <li key={r.issue.id} className="flex flex-col gap-1.5">
          <p className="text-xs text-amber-400">
            <span className="sr-only">Why recommended: </span>
            {r.reason}
          </p>
          <IssueCard issue={r.issue} />
        </li>
      ))}
    </ul>
  );
}
