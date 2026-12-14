import { afterEach, describe, expect, test, vi } from "vitest";
import { browserHistory, hashHistory } from "../src/index.js";

describe("browserHistory", () => {
  afterEach(() => vi.restoreAllMocks());

  test.each([
    ["browserHistory", browserHistory],
    ["hashHistory", hashHistory]
  ] as const)(
    "%s moves focus to a skip link target without leaving a tabindex",
    (_, createHistory) => {
      const target = document.createElement("main");
      target.id = "main";
      target.scrollIntoView = vi.fn();
      const onFocus = vi.fn();
      target.addEventListener("focus", onFocus);
      document.body.append(target);
      try {
        createHistory().set({ value: "/#main", scroll: true });

        expect(target.scrollIntoView).toHaveBeenCalledOnce();
        expect(onFocus).toHaveBeenCalledOnce();
        expect(target.hasAttribute("tabindex")).toBe(false);
      } finally {
        target.remove();
      }
    }
  );

  test("focuses a form with a control named focus and keeps its new tab stop", () => {
    const target = document.createElement("form");
    target.id = "signup";
    target.scrollIntoView = vi.fn();
    const input = document.createElement("input");
    input.name = "focus";
    target.append(input);
    // jsdom doesn't expose named form controls as properties on the form.
    Object.defineProperty(target, "focus", { value: input });
    target.addEventListener("focus", () => {
      target.tabIndex = 0;
    });
    document.body.append(target);
    try {
      browserHistory().set({ value: "/#signup", scroll: true });
      expect(target.getAttribute("tabindex")).toBe("0");
    } finally {
      target.remove();
    }
  });

  test("preserves an explicit tabindex and leaves focus alone on a search update", () => {
    const target = document.createElement("main");
    target.id = "main";
    target.tabIndex = -1;
    target.scrollIntoView = vi.fn();
    const input = document.createElement("input");
    document.body.append(target, input);
    try {
      const history = browserHistory();
      history.set({ value: "/#main", scroll: true });
      expect(document.activeElement).toBe(target);
      expect(target.getAttribute("tabindex")).toBe("-1");

      input.focus();
      history.set({ value: "/?q=a#main", scroll: false });
      expect(document.activeElement).toBe(input);
    } finally {
      target.remove();
      input.remove();
    }
  });

  test("does not throw when replaceState leaves history.state null", () => {
    vi.spyOn(window.history, "state", "get").mockReturnValue(null);
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});

    expect(() => browserHistory()).not.toThrow();
  });

  // #694: browsers cap session history (50 entries in Chromium and Firefox).
  // Once full, a push drops the oldest entry and history.length stops growing.
  test("stamps increasing depths on push when history.length is capped", () => {
    window.history.replaceState({ _depth: 48 }, "", "/");
    vi.spyOn(window.history, "length", "get").mockReturnValue(50);
    const history = browserHistory();

    const depths: number[] = [];
    for (let i = 1; i <= 3; i++) {
      history.set({ value: `/${i}` });
      depths.push(window.history.state._depth);
    }
    expect(depths).toEqual([49, 50, 51]);

    history.set({ value: "/3?replaced", replace: true });
    expect(window.history.state._depth).toBe(51);
  });

  test("an entry pushed outside the router counts up from the last depth when history.length is capped", () => {
    window.history.replaceState({ _depth: 49 }, "", "/");
    vi.spyOn(window.history, "length", "get").mockReturnValue(50);
    const notify = vi.fn();
    const unbind = browserHistory().init!(notify);
    window.history.pushState(null, "", "/#anchor");
    window.dispatchEvent(new PopStateEvent("popstate"));
    unbind();
    expect(window.history.state._depth).toBe(50);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test("keeps user state when stamping the depth on push", () => {
    window.history.replaceState({ _depth: 3 }, "", "/");
    const history = browserHistory();
    history.set({ value: "/next", state: { from: "test" } });
    expect(window.history.state).toEqual({ from: "test", _depth: 4 });
  });

  test("hashHistory stamps increasing depths on push when history.length is capped", () => {
    window.history.replaceState({ _depth: 48 }, "", "/");
    vi.spyOn(window.history, "length", "get").mockReturnValue(50);
    const history = hashHistory();

    const depths: number[] = [];
    for (let i = 1; i <= 3; i++) {
      history.set({ value: `/${i}` });
      depths.push(window.history.state._depth);
    }
    expect(depths).toEqual([49, 50, 51]);
  });
});
