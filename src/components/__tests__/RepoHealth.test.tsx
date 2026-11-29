import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { RepoHealth } from "../RepoHealth";
import type { RepoMetricsSummary } from "@/lib/metrics/types";

const fetchMock = vi.fn();

function renderIt() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <TooltipProvider>
        <RepoHealth projectId="facebook-react" />
      </TooltipProvider>
    </SWRConfig>
  );
}

function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  );
}

const METRICS: RepoMetricsSummary = {
  version: 1,
  repo: "facebook/react",
  project: "facebook-react",
  fetchedAt: "2026-03-01T00:00:00.000Z",
  pulls: {
    closed: 80,
    merged: 60,
    mergeRate: 0.75,
    timeToMerge: { count: 60, medianHours: 30, p75Hours: 90 },
    window: { oldest: "2026-02-01T00:00:00.000Z", newest: "2026-03-01T00:00:00.000Z" },
    botsExcluded: 5,
  },
  issues: {
    closed: 90,
    timeToClose: { count: 90, medianHours: 0.5, p75Hours: 72 },
    window: null,
    botsExcluded: 0,
  },
  contributors: 20,
};

describe("RepoHealth", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a not-collected state when no repo has metrics", async () => {
    respond({ project: "facebook-react", repos: [{ repo: "facebook/react", metrics: null }] });
    renderIt();
    expect(await screen.findByText(/Not collected yet/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/metrics/facebook-react");
  });

  it("renders per-repo stats", async () => {
    respond({
      project: "facebook-react",
      repos: [
        { repo: "facebook/react", metrics: METRICS },
        { repo: "facebook/other", metrics: null },
      ],
    });
    renderIt();
    expect(await screen.findByText("facebook/react")).toBeInTheDocument();
    expect(screen.getByText("30h")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("30m")).toBeInTheDocument();
    expect(screen.getByText("80 PRs · 90 issues")).toBeInTheDocument();
    expect(screen.getByText("Not collected yet.")).toBeInTheDocument();
  });

  it("handles partially missing fields without crashing", async () => {
    respond({
      project: "facebook-react",
      repos: [{ repo: "facebook/react", metrics: { repo: "facebook/react", fetchedAt: "x" } }],
    });
    renderIt();
    expect(await screen.findByText("facebook/react")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("shows an unavailable message on API error", async () => {
    respond({ error: "Redis cache required" }, 503);
    renderIt();
    await waitFor(() =>
      expect(screen.getByText(/Repo health is unavailable/)).toBeInTheDocument()
    );
  });
});
