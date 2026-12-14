import { isServer } from "@solidjs/web";
import type { BeforeLeaveSlot, LocationChange, RouterUtils } from "../types.js";

export function bindEvent(target: EventTarget, type: string, handler: EventListener) {
  target.addEventListener(type, handler);
  return () => target.removeEventListener(type, handler);
}

// Depth stamping supports blocking browser-initiated navigation (back/forward)
// for `useBeforeLeave`. It stays always-on — a couple of history.state writes —
// so blocking stays exact no matter when the first guard subscribes, while the
// guard machinery itself lives behind the lazy `beforeLeave` slot.

let depth: number;
export function saveCurrentDepth() {
  const h = window.history;
  let d = h.state?._depth;
  if (d == null) {
    // an entry the router didn't push (e.g. a `#anchor` jump) sits one above
    // the last known one; `length` only counts once nothing is known (#694)
    d = depth == null ? h.length - 1 : depth + 1;
    h.replaceState({ ...h.state, _depth: d }, "");
  }
  depth = h.state?._depth ?? d;
}

function keepDepth(state: any) {
  return {
    ...state,
    _depth: window.history.state && window.history.state._depth
  };
}

// A pushed entry sits one above the current one. Stamp it from `depth`, not
// `history.length`: once the browser's session history is full (50 entries in
// Chromium and Firefox) a push drops the oldest entry and `length` stays the
// same, so `length - 1` would give every new entry the depth of the one below.
function nextDepth(state: any) {
  return {
    ...state,
    _depth: (depth ?? window.history.length - 1) + 1
  };
}

function notifyIfNotBlocked(
  notify: (value?: string | LocationChange) => void,
  block: (delta: number | null) => boolean
) {
  let ignore = false;
  return () => {
    const prevDepth = depth;
    saveCurrentDepth();
    const delta = prevDepth == null ? null : depth - prevDepth;
    if (ignore) {
      ignore = false;
      return;
    }
    if (delta && block(delta)) {
      ignore = true;
      window.history.go(-delta);
    } else {
      notify();
    }
  };
}

function scrollToHash(hash: string, scroll?: boolean) {
  const el = hash && document.getElementById(hash);
  if (el) {
    el.scrollIntoView();
    if (scroll === false) return;

    // A control named "focus" shadows the method on its form.
    const focus = el instanceof HTMLFormElement ? HTMLElement.prototype.focus : el.focus;
    if (typeof focus !== "function") return;

    // pushState doesn't move the starting point for Tab like a native
    // fragment navigation. Make plain targets such as <main> focusable briefly.
    const needsTabIndex = el.tabIndex < 0 && !el.hasAttribute("tabindex");
    if (needsTabIndex) el.tabIndex = -1;
    try {
      focus.call(el, { preventScroll: true });
    } finally {
      if (needsTabIndex && el.tabIndex === -1) el.removeAttribute("tabindex");
    }
  } else if (scroll) {
    window.scrollTo(0, 0);
  }
}

/**
 * A history adapter: the source of truth for the current URL and how
 * navigations write back to it. Adapters are plain imported values so
 * unused ones never enter the bundle — `createRouter` defaults to browser
 * history on the client and the request URL on the server.
 */
export interface RouterHistory {
  get: () => string | LocationChange;
  set: (next: LocationChange) => void;
  init?: (notify: (value?: string | LocationChange) => void) => () => void;
  utils?: Partial<RouterUtils>;
}

export function browserHistory(): RouterHistory {
  const getSource = () => {
    const s = window.history.state;
    return {
      value: window.location.pathname + window.location.search + window.location.hash,
      state: s && s._depth && Object.keys(s).length === 1 ? undefined : s
    };
  };
  const beforeLeave: BeforeLeaveSlot = {};
  if (!isServer) saveCurrentDepth();
  return {
    get: getSource,
    set({ value, replace, scroll, state }) {
      if (replace) {
        window.history.replaceState(keepDepth(state), "", value);
      } else {
        window.history.pushState(nextDepth(state), "", value);
      }
      scrollToHash(decodeURIComponent(window.location.hash.slice(1)), scroll);
      saveCurrentDepth();
    },
    init: notify =>
      bindEvent(
        window,
        "popstate",
        notifyIfNotBlocked(notify, delta => {
          const guard = beforeLeave.current;
          if (!guard) return false;
          if (delta) {
            return !guard.confirm(delta);
          } else {
            const s = getSource();
            return !guard.confirm(s.value, { state: s.state });
          }
        })
      ),
    utils: {
      go: delta => window.history.go(delta),
      beforeLeave
    }
  };
}

export function hashParser(str: string) {
  const to = str.replace(/^.*?#/, "");
  // Hash-only hrefs like `#foo` from plain anchors will come in as `/#foo` whereas a link to
  // `/foo` will be `/#/foo`. Check if the to starts with a `/` and if not append it as a hash
  // to the current path so we can handle these in-page anchors correctly.
  if (!to.startsWith("/")) {
    const [, path = "/"] = window.location.hash.split("#", 2);
    return `${path}#${to}`;
  }
  return to;
}

export function hashHistory(): RouterHistory {
  const getSource = () => window.location.hash.slice(1);
  const beforeLeave: BeforeLeaveSlot = {};
  if (!isServer) saveCurrentDepth();
  return {
    get: getSource,
    set({ value, replace, scroll, state }) {
      if (replace) {
        window.history.replaceState(keepDepth(state), "", "#" + value);
      } else {
        window.history.pushState(nextDepth(state), "", "#" + value);
      }
      const hashIndex = value.indexOf("#");
      const hash = hashIndex >= 0 ? value.slice(hashIndex + 1) : "";
      scrollToHash(hash, scroll);
      saveCurrentDepth();
    },
    init: notify =>
      bindEvent(
        window,
        "hashchange",
        notifyIfNotBlocked(notify, delta => {
          const guard = beforeLeave.current;
          return !!guard && !guard.confirm(delta && delta < 0 ? delta : getSource());
        })
      ),
    utils: {
      go: delta => window.history.go(delta),
      renderPath: path => `#${path}`,
      parsePath: hashParser,
      beforeLeave
    }
  };
}

export interface MemoryHistoryAdapter extends RouterHistory {
  get: () => string;
  go: (delta: number) => void;
  back: () => void;
  forward: () => void;
  listen: (listener: (value: string) => void) => () => void;
}

export function memoryHistory(initial: string = "/"): MemoryHistoryAdapter {
  const entries = [initial];
  let index = 0;
  const listeners: ((value: string) => void)[] = [];

  const go = (n: number) => {
    // https://github.com/remix-run/react-router/blob/682810ca929d0e3c64a76f8d6e465196b7a2ac58/packages/router/history.ts#L245
    index = Math.max(0, Math.min(index + n, entries.length - 1));

    const value = entries[index];
    listeners.forEach(listener => listener(value));
  };

  const listen = (listener: (value: string) => void) => {
    listeners.push(listener);
    return () => {
      const i = listeners.indexOf(listener);
      listeners.splice(i, 1);
    };
  };

  return {
    get: () => entries[index],
    set: ({ value, scroll, replace }: LocationChange) => {
      if (replace) {
        entries[index] = value;
      } else {
        entries.splice(index + 1, entries.length - index, value);
        index++;
      }

      listeners.forEach(listener => listener(value));

      setTimeout(() => {
        if (scroll) {
          scrollToHash(value.split("#")[1] || "", true);
        }
      }, 0);
    },
    back: () => go(-1),
    forward: () => go(1),
    go,
    listen,
    init: listen,
    utils: { go }
  };
}
