import { vi, describe, it, expect, beforeEach } from "vitest";
import { kvMGet, __resetForTesting } from "../kv";

const mockMget = vi.fn();

vi.mock("@upstash/redis", () => ({
  Redis: vi.fn().mockImplementation(() => ({ mget: mockMget })),
}));

describe("kvMGet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    __resetForTesting();
  });

  function configure() {
    process.env.UPSTASH_REDIS_REST_URL = "https://test.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
    __resetForTesting();
  }

  it("returns null when unconfigured", async () => {
    expect(await kvMGet(["a"])).toBeNull();
    expect(mockMget).not.toHaveBeenCalled();
  });

  it("returns [] for no keys without a request", async () => {
    configure();
    expect(await kvMGet([])).toEqual([]);
    expect(mockMget).not.toHaveBeenCalled();
  });

  it("returns values in key order with one command", async () => {
    configure();
    mockMget.mockResolvedValue([{ a: 1 }, null]);
    expect(await kvMGet(["a", "b"])).toEqual([{ a: 1 }, null]);
    expect(mockMget).toHaveBeenCalledTimes(1);
    expect(mockMget).toHaveBeenCalledWith("a", "b");
  });

  it("returns null on error or non-array result", async () => {
    configure();
    mockMget.mockRejectedValueOnce(new Error("boom"));
    expect(await kvMGet(["a"])).toBeNull();
    mockMget.mockResolvedValueOnce("weird");
    expect(await kvMGet(["a"])).toBeNull();
  });
});
