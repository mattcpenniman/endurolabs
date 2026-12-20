/** The shared header starts a single background sync on signed-in page loads. */
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import Header from "@/app/components/layout/Header";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it.each([
  ["/runs", true, true],
  ["/", false, false],
  ["/stats", true, false],
  ["/plan?view=current", true, false],
  ["/plan?view=list", true, true],
] as const)("handles page load at %s", async (url, signedIn, shouldSync) => {
  history.replaceState(null, "", url);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const request = vi.fn(async (path: string) => Response.json(path === "/api/auth/me"
    ? { user: signedIn ? { currentPlanId: "plan" } : null }
    : { synced: 1 }));
  vi.stubGlobal("fetch", request);
  const updated = vi.fn();
  window.addEventListener("endurolab-garmin-refreshed", updated);
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<StrictMode><Header /></StrictMode>));
    expect(request.mock.calls.filter(([path]) => path.endsWith("/garmin/sync")))
      .toHaveLength(shouldSync ? 1 : 0);
    expect(updated).toHaveBeenCalledTimes(shouldSync ? 1 : 0);
  } finally {
    window.removeEventListener("endurolab-garmin-refreshed", updated);
    await act(async () => root.unmount());
  }
});
