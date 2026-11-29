import { LeaderboardView } from "@/components/views/LeaderboardView";
import { JsonLd } from "@/components/JsonLd";
import { PROJECTS } from "@/lib/projects.config";
import {
  isLeaderboardSort,
  LEADERBOARD_DEFAULT_LIMIT as LEADERBOARD_LIMIT,
} from "@/lib/metrics/leaderboard";
import { getLeaderboardPage } from "@/lib/metrics/leaderboard-page";
import { breadcrumbJsonLd } from "@/lib/seo";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Server-rendered leaderboard (dynamic because of ?sort/?project). Data comes
 * from the data-cache entry shared with /api/leaderboard.
 */
export default async function LeaderboardPage({ searchParams }: Props) {
  const sp = await searchParams;
  const rawSort = first(sp.sort);
  const sort = isLeaderboardSort(rawSort) ? rawSort : "merged";
  const rawProject = first(sp.project) ?? "";
  const project = PROJECTS.some((p) => p.id === rawProject) ? rawProject : "";
  const data = await getLeaderboardPage(sort, project || null, LEADERBOARD_LIMIT).catch(
    () => null
  );

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "/" },
          { name: "Leaderboard", path: "/leaderboard" },
        ])}
      />
      <LeaderboardView
        key={`${sort}|${project}`}
        initialSort={sort}
        initialProject={project}
        initialData={data}
      />
    </>
  );
}
