import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LEGACY_CACHE_KEY, SWRCacheProvider } from "../SWRCacheProvider";

describe("SWRCacheProvider", () => {
  it("renders children without crashing", () => {
    render(
      <SWRCacheProvider>
        <div>Test content</div>
      </SWRCacheProvider>
    );
    expect(screen.getByText("Test content")).toBeInTheDocument();
  });

  it("removes the old persisted SWR cache instead of restoring it", () => {
    localStorage.setItem(LEGACY_CACHE_KEY, JSON.stringify([["/api/issues?page=1", { data: 1 }]]));
    render(
      <SWRCacheProvider>
        <div>x</div>
      </SWRCacheProvider>
    );
    expect(localStorage.getItem(LEGACY_CACHE_KEY)).toBeNull();
  });

  it("wraps children with SWRConfig", () => {
    const { container } = render(
      <SWRCacheProvider>
        <span data-testid="child">Child</span>
      </SWRCacheProvider>
    );
    expect(container.querySelector("[data-testid=child]")).toBeInTheDocument();
    expect(screen.getByText("Child")).toBeInTheDocument();
  });
});
