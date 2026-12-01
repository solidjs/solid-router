// Counts `URL` constructions to show which claimed links skip resolution and which fall back.
import { claimElementTree, render } from "@solidjs/web";
import { For } from "solid-js";
import { vi } from "vitest";
import { createRouter, memoryHistory, pendingLinks } from "../src/index.js";
import type { Navigator } from "../src/index.js";
import { useNavigate } from "../src/index.js";

const settle = async () => {
  await new Promise<void>(resolve => queueMicrotask(() => resolve()));
  await new Promise(resolve => setTimeout(resolve, 0));
};

const routes = [
  { path: "/", component: () => <div data-route="home" /> },
  { path: "/about", component: () => <div data-route="about" /> },
  { path: "/users/:id", component: () => <div data-route="user" /> },
  { path: "/users/:id/settings", component: () => <div data-route="settings" /> }
] as const;

const NativeURL = URL;
let parses = 0;

function renderLinks(
  hrefs: string[],
  options: { location: string; base?: string; links?: typeof pendingLinks }
) {
  const div = document.createElement("div");
  document.body.appendChild(div);
  let navigate!: Navigator;
  const Router = createRouter({
    routes,
    base: options.base,
    history: memoryHistory(options.location),
    links: options.links
  });
  parses = 0;
  const dispose = render(
    () => (
      <Router>
        {props => {
          navigate = useNavigate();
          return (
            <>
              <For each={hrefs}>{href => <a href={href}>link</a>}</For>
              {props.children}
            </>
          );
        }}
      </Router>
    ),
    div
  );
  const anchors = [...div.querySelectorAll("a")];
  return {
    navigate,
    state: () =>
      anchors.map(a =>
        a.getAttribute("aria-current")
          ? "current"
          : a.hasAttribute("data-active")
            ? "active"
            : a.hasAttribute("data-pending")
              ? "pending"
              : "none"
      ),
    dispose: () => {
      dispose();
      div.remove();
    }
  };
}

describe("claimed anchors that can't match the location", () => {
  const originalScrollTo = window.scrollTo;
  beforeEach(() => {
    window.scrollTo = vi.fn();
    globalThis.URL = class extends NativeURL {
      constructor(url: string | URL, base?: string | URL) {
        super(url, base);
        parses++;
      }
    } as typeof URL;
  });
  afterEach(() => {
    globalThis.URL = NativeURL;
  });
  afterAll(() => {
    window.scrollTo = originalScrollTo;
  });

  const unrelated = Array.from({ length: 20 }, (_, i) => `/server-side-rendered/${i}`);

  test("unrelated links get no attributes and no URL parse, at claim or on navigation", async () => {
    const { state, navigate, dispose } = renderLinks(unrelated, {
      location: "/client-side-rendered"
    });
    try {
      expect(state()).toEqual(unrelated.map(() => "none"));
      expect(parses).toBeLessThan(5);
      parses = 0;
      navigate("/about");
      await settle();
      expect(state()).toEqual(unrelated.map(() => "none"));
      expect(parses).toBeLessThan(10);
    } finally {
      dispose();
    }
  });

  test("the location and its parents are still marked", () => {
    const hrefs = [
      "/users/1/settings",
      "/Users/1",
      "/users",
      "/users/2",
      "/users/1/settingsx",
      "/"
    ];
    const { state, dispose } = renderLinks(hrefs, { location: "/users/1/settings" });
    try {
      expect(state()).toEqual(["current", "active", "active", "none", "none", "none"]);
    } finally {
      dispose();
    }
  });

  test("under a base path, only managed links under it are marked", () => {
    const hrefs = ["/app/about", "/app", "/about", "/app/users/1", "/apple"];
    const { state, dispose } = renderLinks(hrefs, { location: "/app/about", base: "/app" });
    try {
      expect(state()).toEqual(["current", "none", "none", "none", "none"]);
    } finally {
      dispose();
    }
  });

  test("a query, hash or non-plain href falls back to URL resolution", () => {
    const hrefs = [
      "/about?x=1",
      "/about#top",
      "/other?x=1",
      "/%61bout",
      "/users/../about",
      "//about",
      "/about/",
      "about",
      "/a\\b"
    ];
    const { state, dispose } = renderLinks(hrefs, { location: "/about" });
    try {
      expect(state()).toEqual([
        "active",
        "current",
        "none",
        "none",
        "current",
        "none",
        "current",
        "current",
        "none"
      ]);
      expect(parses).toBeGreaterThanOrEqual(hrefs.length);
    } finally {
      dispose();
    }
  });

  test("a links plugin resolves every link for its pending state", async () => {
    const { state, navigate, dispose } = renderLinks(unrelated, {
      location: "/about",
      links: pendingLinks
    });
    try {
      expect(state()).toEqual(unrelated.map(() => "none"));
      expect(parses).toBeGreaterThanOrEqual(unrelated.length);
      navigate("/users/1");
      await settle();
      expect(state()).toEqual(unrelated.map(() => "none"));
    } finally {
      dispose();
    }
  });

  test("a later navigation marks a link that was skipped at claim", async () => {
    const { state, navigate, dispose } = renderLinks(["/users/1", "/users/1/settings"], {
      location: "/about"
    });
    try {
      expect(state()).toEqual(["none", "none"]);
      navigate("/users/1/settings");
      await settle();
      expect(state()).toEqual(["active", "current"]);
      navigate("/about");
      await settle();
      expect(state()).toEqual(["none", "none"]);
    } finally {
      dispose();
    }
  });

  test("an authored data-active on an unrelated link is still cleared", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const Router = createRouter({ routes, history: memoryHistory("/about") });
    const dispose = render(
      () => (
        <Router>
          {props => (
            <>
              <a data-testid="stale" href="/users/1" data-active>
                stale
              </a>
              {props.children}
            </>
          )}
        </Router>
      ),
      div
    );
    try {
      expect(div.querySelector('[data-testid="stale"]')!.hasAttribute("data-active")).toBe(false);
    } finally {
      dispose();
      div.remove();
    }
  });

  test("server state on a connected unrelated link is cleared, an authored aria-current kept", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    (globalThis as any)._$HY = { r: { links: 1 } };
    const Router = createRouter({ routes, history: memoryHistory("/about") });
    const dispose = render(() => <Router>{props => props.children}</Router>, div);
    const owned = document.createElement("a");
    owned.setAttribute("href", "/users/1");
    owned.setAttribute("aria-current", "page");
    owned.setAttribute("data-active", "");
    const authored = document.createElement("a");
    authored.setAttribute("href", "/users/2");
    authored.setAttribute("aria-current", "step");
    div.append(owned, authored);
    try {
      claimElementTree(div);
      expect(owned.hasAttribute("aria-current")).toBe(false);
      expect(owned.hasAttribute("data-active")).toBe(false);
      expect(authored.getAttribute("aria-current")).toBe("step");
    } finally {
      dispose();
      div.remove();
      delete (globalThis as any)._$HY;
    }
  });
});
