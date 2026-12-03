import { createMemo, getOwner, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";
import type {
  StandardSchemaV1,
  MatchFilter,
  MatchFilters,
  PathMatch,
  RouteDescription,
  SearchParams,
  SetSearchParams
} from "./types.js";

const hasSchemeRegex = /^(?:[a-z0-9]+:)?\/\//i;
export const mockBase = "http://sr";

function trimPath(path: string) {
  let start = 0;
  let end = path.length;
  while (start < end && path.charCodeAt(start) === 47) start++;
  if (start === end) return "";
  while (end > start + 1 && path.charCodeAt(end - 1) === 47 && path.charCodeAt(end - 2) === 47) {
    end--;
  }
  return path.slice(start, end);
}

function stripTrailingSlashes(path: string) {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return end === path.length ? path : path.slice(0, end);
}

export function normalizePath(path: string, omitSlash: boolean = false) {
  const s = trimPath(path);
  return s ? (omitSlash || /^[?#]/.test(s) ? s : "/" + s) : "";
}

/**
 * Pathname stripped of search/hash and trailing slash, percent-encoded the
 * way `URL` (and so `location.pathname`) reports it, lowercased — the form
 * link matching compares. Raw and encoded spellings (`/café`, `/caf%C3%A9`)
 * meet; escapes are never decoded, so `%2F` is not a path separator.
 */
export const comparablePath = (path: string) => {
  const p = normalizePath(path.split(/[?#]/, 1)[0]);
  return (isServer && isPlainPath(p) ? p : new URL(mockBase + p).pathname)
    .toLowerCase()
    .replace(/\/$/, "");
};

// characters `URL` keeps verbatim in a special-scheme path (no `%`, `\`)
const plainPathRegex = /^[\w\-.~!$&'()*+,;=:@/]*$/;
const dotSegmentRegex = /(?:^|\/)\.\.?(?:\/|$)/;
// a root-relative href whose path and query `URL` would keep verbatim
const plainHrefRegex =
  /^(\/(?![/\\])[\w\-.~!$&'()*+,;=:@/]*)(?:\?([\w\-.~!$&()*+,;=:@/?]*))?(?:#|$)/;

const hasDotSegment = (path: string) => path.includes("/.") && dotSegmentRegex.test(path);

/** Whether `URL` would report this pathname unchanged, so it can skip the parse. */
const isPlainPath = (path: string) => plainPathRegex.test(path) && !hasDotSegment(path);

/** A root-relative href's pathname, search and comparable path, or `undefined` if `URL` would change them. */
export function plainHref(href: string) {
  const m = plainHrefRegex.exec(href);
  if (!m || hasDotSegment(m[1])) return;
  const pathname = m[1];
  const comparable = stripTrailingSlashes(pathname).toLowerCase();
  return { pathname, search: m[2] ? "?" + m[2] : "", comparable };
}

/**
 * Whether a URL path (query and hash ignored) is the router's base path or under it, on a segment
 * boundary: base `/app` covers `/app`, `/app/` and `/app/x`, not `/apple`.
 * Case-insensitive; no base (`""` or `/`) covers every path.
 */
export function isUnderBase(pathname: string, base: string) {
  const b = stripTrailingSlashes(base).toLowerCase();
  const p = pathname.split(/[?#]/, 1)[0].toLowerCase();
  return !b || !p || p === b || p.startsWith(b + "/");
}

/** A query string as an order-independent comparable string. */
const comparableQuery = (search: string) => {
  const params = new URLSearchParams(search);
  params.sort();
  return params.toString();
};

/**
 * The link-state rule shared by claimed anchors and `useLinkState`, bound to
 * a location so links matched against the same one share its parse. The
 * returned matcher takes a link's already-resolved target (path, optional
 * query and hash):
 *
 * - `current` — same pathname and same query (parameter order and hash aside)
 * - `active` — same pathname or one under it; the router's root (`base`, or
 *   `/` without one) only matches exactly, since it is a prefix of every
 *   page. `end` makes every link exact-only.
 */
export function linkMatcher(
  { pathname, search }: { pathname: string; search: string },
  base: string,
  end?: boolean
) {
  const loc = comparablePath(pathname);
  const root = comparablePath(base);
  return (
    target: string | undefined,
    path = target === undefined ? "" : comparablePath(target)
  ): { active: boolean; current: boolean } => {
    if (target === undefined) return { active: false, current: false };
    if (loc !== path)
      return {
        active: !end && path !== "" && path !== root && loc.startsWith(path + "/"),
        current: false
      };
    const hashless = target.split("#", 1)[0];
    const q = hashless.indexOf("?");
    return {
      active: true,
      current: comparableQuery(search) === comparableQuery(q < 0 ? "" : hashless.slice(q))
    };
  };
}

export function resolvePath(base: string, path: string, from?: string): string | undefined {
  if (hasSchemeRegex.test(path)) {
    return undefined;
  }
  const basePath = normalizePath(base);
  const fromPath = from && normalizePath(from);
  // A leading "/" is a full document path: the base is never added to it
  const result = path.startsWith("/")
    ? ""
    : !fromPath
      ? basePath
      : fromPath.toLowerCase().indexOf(basePath.toLowerCase()) !== 0
        ? basePath + fromPath
        : fromPath;
  return (result || "/") + normalizePath(path, !result);
}

export function invariant<T>(value: T | null | undefined, message: string): T {
  if (value == null) {
    throw new Error(message);
  }
  return value;
}

export function joinPaths(from: string, to: string): string {
  return normalizePath(from).replace(/\/*(\*.*)?$/g, "") + normalizePath(to);
}

/** Run a Standard Schema synchronously — the only mode search params support. */
export function validateSearch(schema: StandardSchemaV1<any, any>, raw: Record<string, any>) {
  const outcome = schema["~standard"].validate(raw);
  if (outcome instanceof Promise)
    throw new Error("Async Standard Schema validation is not supported for search params");
  return outcome;
}

export function extractSearchParams(url: URL): SearchParams {
  const params: SearchParams = Object.create(null);
  url.searchParams.forEach((value, key) => {
    if (key in params) {
      if (Array.isArray(params[key])) (params[key] as string[]).push(value);
      else params[key] = [params[key] as string, value];
    } else params[key] = value;
  });
  // Keep __proto__ as an own property on the plain object returned to callers.
  return { ...params };
}

export function createMatcher<S extends string>(
  path: S,
  partial?: boolean,
  matchFilters?: MatchFilters<S>
) {
  const [pattern, splat] = path.split("/*", 2);
  const segments = pattern.split("/").filter(Boolean);
  const len = segments.length;

  return (location: string): PathMatch | null => {
    const locSegments = location.split("/");
    // tolerate a single leading and trailing slash, but reject empty interior
    // segments so `/foo//bar` doesn't silently match `/foo/bar` (#567)
    if (locSegments[0] === "") locSegments.shift();
    if (locSegments.length && locSegments[locSegments.length - 1] === "") locSegments.pop();
    if (locSegments.includes("")) return null;
    const lenDiff = locSegments.length - len;
    if (lenDiff < 0 || (lenDiff > 0 && splat === undefined && !partial)) {
      return null;
    }

    const match: PathMatch = {
      path: len ? "" : "/",
      params: {}
    };

    const filters = matchFilters as Record<string, MatchFilter> | undefined;

    for (let i = 0; i < len; i++) {
      const segment = segments[i];
      const dynamic = segment[0] === ":";
      const locSegment = dynamic ? locSegments[i] : locSegments[i].toLowerCase();
      const key = dynamic ? segment.slice(1) : segment.toLowerCase();

      let value: string;
      if (dynamic && matchSegment((value = decodeParam(locSegment)), filters?.[key])) {
        match.params[key] = value;
      } else if (dynamic || !matchSegment(locSegment, key)) {
        return null;
      }
      match.path += `/${locSegment}`;
    }

    if (splat) {
      const remainder = lenDiff ? locSegments.slice(-lenDiff).map(decodeParam).join("/") : "";
      if (matchSegment(remainder, filters?.[splat])) {
        match.params[splat] = remainder;
      } else {
        return null;
      }
    }

    return match;
  };
}

// Params are decoded per segment after matching, so an encoded `%2F` can't
// split a segment (#220) and `paths` round-trips. A malformed escape stays raw.
const decodeParam = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

// a string filter is the segment itself; anything else not listed never matches
const matchSegment = (input: string, filter?: string | MatchFilter): boolean =>
  filter === undefined ||
  (typeof filter === "function"
    ? (filter as Function)(input)
    : Array.isArray(filter)
      ? filter.includes(input)
      : filter instanceof RegExp
        ? filter.test(input)
        : filter === input);

export function scoreRoute(route: RouteDescription): number {
  const [pattern, splat] = route.pattern.split("/*", 2);
  const segments = pattern.split("/").filter(Boolean);
  return segments.reduce(
    (score, segment) => score + (segment.startsWith(":") ? 2 : 3),
    segments.length - (splat === undefined ? 0 : 1)
  );
}

export function createMemoObject<T extends Record<string | symbol, unknown>>(fn: () => T): T {
  const map = new Map();
  const owner = getOwner()!;
  return new Proxy(<T>{}, {
    get(_, property) {
      if (!map.has(property)) {
        runWithOwner(owner, () =>
          map.set(
            property,
            createMemo(() => fn()[property])
          )
        );
      }
      return map.get(property)();
    },
    getOwnPropertyDescriptor() {
      return {
        enumerable: true,
        configurable: true
      };
    },
    ownKeys() {
      return Reflect.ownKeys(fn());
    },
    has(_, property) {
      return property in fn();
    }
  });
}

export function mergeSearchString(search: string, params: SetSearchParams) {
  const merged = new URLSearchParams(search);
  Object.entries(params).forEach(([key, value]) => {
    if (value == null || value === "" || (value instanceof Array && !value.length)) {
      merged.delete(key);
    } else {
      if (value instanceof Array) {
        // Delete all instances of the key before appending
        merged.delete(key);
        value.forEach(v => {
          merged.append(key, String(v));
        });
      } else {
        merged.set(key, String(value));
      }
    }
  });
  const s = merged.toString();
  return s ? `?${s}` : "";
}

export function expandOptionals(pattern: string): string[] {
  let match = /(\/?\:[^\/]+)\?/.exec(pattern);
  if (!match) return [pattern];

  let prefix = pattern.slice(0, match.index);
  let suffix = pattern.slice(match.index + match[0].length);
  const prefixes: string[] = [prefix, (prefix += match[1])];

  // This section handles adjacent optional params. We don't actually want all permuations since
  // that will lead to equivalent routes which have the same number of params. For example
  // `/:a?/:b?/:c`? only has the unique expansion: `/`, `/:a`, `/:a/:b`, `/:a/:b/:c` and we can
  // discard `/:b`, `/:c`, `/:b/:c` by building them up in order and not recursing. This also helps
  // ensure predictability where earlier params have precidence.
  while ((match = /^(\/\:[^\/]+)\?/.exec(suffix))) {
    prefixes.push((prefix += match[1]));
    suffix = suffix.slice(match[0].length);
  }

  return expandOptionals(suffix).reduce<string[]>(
    (results, expansion) => [...results, ...prefixes.map(p => p + expansion)],
    []
  );
}

export function setFunctionName<T>(obj: T, value: string) {
  Object.defineProperty(obj, "name", {
    value,
    writable: false,
    configurable: false
  });
  return obj;
}
