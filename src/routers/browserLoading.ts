// TypeScript's DOM lib does not have the Navigation API yet
interface NavigateEvent extends Event {
  readonly canIntercept: boolean;
  readonly signal?: AbortSignal;
  intercept(options: { handler(): Promise<void>; focusReset: "manual"; scroll: "manual" }): void;
}

/** How long a navigation is held before the browser hears of it, so fast ones don't flash. */
const DELAY = 100;

/**
 * Shows the browser's own loading indicator (Chrome's tab spinner) while
 * navigations are held. History is only written once the next page is ready,
 * so without this the browser never knows one is in progress. Does nothing
 * without the Navigation API.
 */
export function createBrowserLoading() {
  let held = 0;
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done: (() => void) | undefined;
  const stop = () => {
    clearTimeout(timer);
    done && done();
    done = undefined;
    active = false;
  };
  // another navigation (or the Stop button) ended it: the next one starts over
  const aborted = () => (active = false);
  return {
    start() {
      held++;
      if (active) return;
      stop();
      active = true;
      timer = setTimeout(() => (done = holdNavigation(aborted)), DELAY);
    },
    settled() {
      --held || stop();
    },
    stop
  };
}

export type BrowserLoading = ReturnType<typeof createBrowserLoading>;

/** Starts a same-document navigation the browser sees as pending until the returned function is called. */
function holdNavigation(aborted: () => void): (() => void) | undefined {
  const { navigation } = window as unknown as { navigation?: EventTarget };
  if (!navigation) return;
  let done!: () => void;
  const pending = new Promise<void>(resolve => (done = resolve));
  const intercept = (event: Event) => {
    const e = event as NavigateEvent;
    if (!e.canIntercept) return;
    e.intercept({ handler: () => pending, focusReset: "manual", scroll: "manual" });
    e.signal && e.signal.addEventListener("abort", aborted);
  };
  navigation.addEventListener("navigate", intercept);
  try {
    // unlike `navigation.navigate()`, this keeps `history.state` and the depth stamped on it
    window.history.replaceState(window.history.state, "");
  } catch {
    // browsers refuse history writes past a rate limit
  } finally {
    navigation.removeEventListener("navigate", intercept);
  }
  return done;
}
