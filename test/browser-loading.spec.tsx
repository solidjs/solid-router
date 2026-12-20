import { render } from "@solidjs/web";
import { createMemo, Loading, type ParentProps } from "solid-js";
import { vi } from "vitest";
import {
  browserHistory,
  createRouter,
  hashHistory,
  memoryHistory,
  useNavigate,
  type Navigator,
  type RouterHistory
} from "../src/index.js";

const DELAY = 100;
const wait = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

/** jsdom has no Navigation API: fires `navigate` for history writes, as browsers do. */
function stubNavigation(canIntercept = true) {
  const target = new EventTarget();
  let ongoing: AbortController | undefined;
  const holds: { done: boolean; focusReset: string; scroll: string }[] = [];
  const spies = (["pushState", "replaceState"] as const).map(method => {
    const original = window.history[method];
    return vi.spyOn(window.history, method).mockImplementation(function (this: History, ...args) {
      ongoing?.abort();
      const { signal } = (ongoing = new AbortController());
      const event = Object.assign(new Event("navigate"), {
        canIntercept,
        signal,
        intercept({ handler, focusReset, scroll }: any) {
          const hold = { done: false, focusReset, scroll };
          holds.push(hold);
          handler().then(() => (hold.done = true));
        }
      });
      target.dispatchEvent(event);
      return original.apply(window.history, args);
    });
  });
  (window as any).navigation = target;
  return {
    holds,
    abort: () => ongoing?.abort(),
    target,
    restore() {
      spies.forEach(s => s.mockRestore());
      delete (window as any).navigation;
    }
  };
}

function setup(history?: RouterHistory) {
  let release!: () => void;
  let navigate!: Navigator;
  window.history.replaceState(null, "", "/");
  const Slow = () => {
    const data = createMemo(() => new Promise<string>(r => (release = () => r("slow"))));
    return <div data-route="slow">{data()}</div>;
  };
  const Router = createRouter({
    routes: [
      { path: "/", component: () => <div data-route="home" /> },
      { path: "/a", component: () => <div data-route="a" /> },
      { path: "/slow", component: Slow }
    ],
    history
  });
  const div = document.createElement("div");
  document.body.appendChild(div);
  const dispose = render(
    () => (
      <Router>
        {(props: ParentProps) => {
          navigate = useNavigate();
          return <Loading fallback={<div data-loading />}>{props.children}</Loading>;
        }}
      </Router>
    ),
    div
  );
  return {
    div,
    navigate: (to: string) => navigate(to),
    release: () => release(),
    cleanup() {
      dispose();
      div.remove();
    }
  };
}

describe("browser loading indicator", () => {
  test("holds one browser navigation until the page commits, keeping history.state", async () => {
    const nav = stubNavigation();
    const app = setup();
    try {
      await wait();
      const { state, length } = window.history;
      app.navigate("/slow");
      await wait(DELAY + 20);
      expect(nav.holds).toEqual([{ done: false, focusReset: "manual", scroll: "manual" }]);
      expect(window.location.pathname).toBe("/");
      expect(window.history.state).toEqual(state);
      expect(window.history.length).toBe(length);
      app.release();
      await vi.waitFor(() => expect(window.location.pathname).toBe("/slow"));
      await wait();
      expect(nav.holds.map(h => h.done)).toEqual([true]);
      expect(window.history.state._depth).toBe(state._depth + 1);
    } finally {
      app.cleanup();
      nav.restore();
    }
  });

  test("a navigation faster than the delay never starts one", async () => {
    const nav = stubNavigation();
    const app = setup();
    try {
      await wait();
      app.navigate("/a");
      await wait(DELAY + 50);
      app.navigate("/slow");
      await wait(10);
      app.release();
      await wait(DELAY + 50);
      expect(window.location.pathname).toBe("/slow");
      expect(nav.holds).toEqual([]);
    } finally {
      app.cleanup();
      nav.restore();
    }
  });

  test("navigating away from a held page, and unmounting, both end it", async () => {
    const nav = stubNavigation();
    const app = setup();
    try {
      await wait();
      app.navigate("/slow");
      await wait(DELAY + 20);
      app.navigate("/a");
      await wait(DELAY + 20);
      expect(window.location.pathname).toBe("/a");
      expect(nav.holds.map(h => h.done)).toEqual([true]);
      app.navigate("/slow");
      await wait(DELAY + 20);
      expect(nav.holds.map(h => h.done)).toEqual([true, false]);
      app.cleanup();
      await wait();
      expect(nav.holds.map(h => h.done)).toEqual([true, true]);
    } finally {
      app.cleanup();
      nav.restore();
    }
  });

  test("navigates normally without the Navigation API, or when it can't intercept", async () => {
    for (const nav of [undefined, stubNavigation(false)]) {
      const app = setup();
      try {
        await wait();
        app.navigate("/slow");
        await wait(DELAY + 20);
        app.release();
        await vi.waitFor(() => expect(window.location.pathname).toBe("/slow"));
        expect(nav ? nav.holds : []).toEqual([]);
      } finally {
        app.cleanup();
        nav && nav.restore();
      }
    }
  });

  test("hash and explicit browser history show it too; a memory router leaves the page's history alone", async () => {
    for (const [history, holds] of [
      [hashHistory(), [true]],
      [browserHistory(), [true]],
      [memoryHistory(), []]
    ] as const) {
      const nav = stubNavigation();
      const app = setup(history);
      try {
        await wait();
        app.navigate("/slow");
        await wait(DELAY + 20);
        app.release();
        await vi.waitFor(() => expect(app.div.querySelector("[data-route=slow]")).toBeTruthy());
        await wait();
        expect(nav.holds.map(h => h.done)).toEqual(holds);
      } finally {
        app.cleanup();
        nav.restore();
      }
    }
  });

  test("a navigation after the held one was aborted shows it again; an abort alone does not", async () => {
    const nav = stubNavigation();
    const app = setup();
    try {
      await wait();
      app.navigate("/slow?1");
      await vi.waitFor(() => expect(nav.holds.length).toBe(1));
      nav.abort();
      await wait(DELAY + 50);
      expect(nav.holds.length).toBe(1);
      app.navigate("/slow?2");
      await vi.waitFor(() => expect(nav.holds.length).toBe(2));
      app.release();
      await vi.waitFor(() => expect(window.location.search).toBe("?2"));
      await wait();
      expect(nav.holds.map(h => h.done)).toEqual([true, true]);
    } finally {
      app.cleanup();
      nav.restore();
    }
  });

  test("a refused history write leaves no listener behind", async () => {
    const nav = stubNavigation();
    const app = setup();
    try {
      await wait();
      const removed = vi.spyOn(nav.target, "removeEventListener");
      vi.spyOn(window.history, "replaceState").mockImplementationOnce(() => {
        throw new DOMException("rate limited", "SecurityError");
      });
      app.navigate("/slow");
      await vi.waitFor(() => expect(removed).toHaveBeenCalled());
      app.release();
      await vi.waitFor(() => expect(window.location.pathname).toBe("/slow"));
      expect(nav.holds).toEqual([]);
    } finally {
      app.cleanup();
      nav.restore();
    }
  });
});
