import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent, act, cleanup } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import { renderWithProviders } from "@/test-utils";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { IssuesView } from "../IssuesView";
import { ProjectView } from "../ProjectView";
import { LeaderboardView } from "../LeaderboardView";
import { ProjectsBrowser } from "../ProjectsBrowser";
import { INITIAL_FILTERS } from "@/lib/filters";
import { PROJECTS } from "@/lib/projects.config";
import type { IssuesResponse } from "@/lib/api/fetch-issues";
import type { NormalizedIssue } from "@/lib/types";
import type { LeaderboardResponse } from "@/lib/metrics/leaderboard-page";

vi.mock("next/navigation", () => ({ usePathname: () => "/issues" }));
vi.mock("next-view-transitions", () => ({
  Link: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const project = PROJECTS[0]!;

function issue(n: number): NormalizedIssue {
  return {
    id: `o/r#${n}`,
    number: n,
    title: `Server issue ${n}`,
    url: `https://github.com/o/r/issues/${n}`,
    repo: "o/r",
    project: project.id,
    labels: [],
    languages: ["TypeScript"],
    state: "open",
    comments: 1,
    updatedAt: "2024-01-01T23:30:00Z",
    createdAt: "2023-01-01T00:00:00Z",
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
  };
}

function response(n: number): IssuesResponse {
  const issues = Array.from({ length: n }, (_, i) => issue(i + 1));
  return {
    issues,
    summary: { total: n, likelyUnclaimed: n, beginnerFriendly: 0, stale: 0, reposCovered: 1, failedRepos: [] },
    filteredSummary: { total: n, likelyUnclaimed: n, beginnerFriendly: 0, stale: 0, reposCovered: 1, failedRepos: [] },
    pagination: { page: 1, limit: 50, total: n, hasMore: false },
  };
}

/** Fresh SWR cache per test so keys don't leak between tests. */
function Fresh({ children }: { children: React.ReactNode }) {
  return <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>;
}

describe("server-rendered views", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            String(url).startsWith("/api/leaderboard")
              ? { entries: [], generatedAt: null, minPrsForSpeed: 3, reposCovered: 0, totalContributors: 0, window: null }
              : response(1)
          ),
      })
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("IssuesView renders server data immediately and does not refetch on mount", async () => {
    renderWithProviders(
      <Fresh>
        <IssuesView initialFilters={INITIAL_FILTERS} initialPage={1} initialData={response(3)} />
      </Fresh>
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Open source issues");
    expect(screen.getAllByText("Server issue 2").length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("IssuesView still fetches when a filter changes", async () => {
    renderWithProviders(
      <Fresh>
        <IssuesView initialFilters={INITIAL_FILTERS} initialPage={1} initialData={response(3)} />
      </Fresh>
    );
    fireEvent.click(screen.getByRole("button", { name: "Unclaimed" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]![0])).toContain("status=likely_unclaimed");
    expect(window.location.search).toContain("status=likely_unclaimed");
  });

  it("IssuesView falls back to client fetching without server data", async () => {
    renderWithProviders(
      <Fresh>
        <IssuesView initialFilters={INITIAL_FILTERS} initialPage={1} initialData={null} />
      </Fresh>
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(await screen.findAllByText("Server issue 1")).not.toHaveLength(0);
  });

  it("ProjectView renders the project and its server data", () => {
    renderWithProviders(
      <Fresh>
        <ProjectView
          project={project}
          initialFilters={{ ...INITIAL_FILTERS, project: [project.id] }}
          initialPage={1}
          initialData={response(2)}
          initialRepoHealth={{ project: project.id, repos: [{ repo: project.repos[0]!, metrics: null }] }}
        />
      </Fresh>
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(project.name);
    expect(screen.getAllByText("Server issue 1").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Repo health" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hydrates server HTML without mismatches and switches dates to relative afterwards", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2024-01-03T12:00:00Z"));
    const ui = (
      <TooltipProvider>
        <Fresh>
          <IssuesView initialFilters={INITIAL_FILTERS} initialPage={1} initialData={response(2)} />
        </Fresh>
      </TooltipProvider>
    );
    const html = renderToString(ui);
    expect(html).toContain("Server issue 1");
    expect(html).toContain("Jan 1, 2024");
    expect(html).not.toContain('style="opacity:0');
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => errors.push(a));
    await act(async () => {
      hydrateRoot(container, ui, { onRecoverableError: (e) => errors.push(e) });
    });
    spy.mockRestore();
    vi.useRealTimers();
    expect(errors).toEqual([]);
    expect(container.textContent).toContain("1d ago");
    container.remove();
  });

  it("LeaderboardView renders server entries without fetching", async () => {
    const data: LeaderboardResponse = {
      entries: [
        { rank: 1, login: "octo", mergedPrs: 9, issuesResolved: 3, medianMergeHours: 5, repos: 1, topProjects: [] },
      ],
      sort: "merged",
      project: null,
      limit: 50,
      generatedAt: "2026-01-01T00:00:00Z",
      reposCovered: 4,
      totalContributors: 10,
      window: null,
      minPrsForSpeed: 3,
    };
    renderWithProviders(
      <Fresh>
        <LeaderboardView initialSort="merged" initialProject="" initialData={data} />
      </Fresh>
    );
    expect(screen.getByText("octo")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Issues resolved" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]![0])).toContain("sort=resolved");
  });

  it("ProjectsBrowser shows counts and filters by search", () => {
    renderWithProviders(<ProjectsBrowser summary={{ [project.id]: { total: 1234, unclaimed: 56 } }} />);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(PROJECTS.length);
    expect(screen.getByText(/1,234 open/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search projects"), { target: { value: project.name } });
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeLessThan(PROJECTS.length);
  });
});
