import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import * as router from "../src/index.jsx";

// src/index.d.rx declares the package for ReactiveScript. Nothing checks it
// against the JavaScript when an app compiles, so this does.
const declaration = resolve(__dirname, "../src/index.d.rx");
const source = readFileSync(declaration, "utf-8");
const declared = [...source.matchAll(/^export (?:pure )?fn (\w+)/gm)].map(match => match[1]!);

/** Exports .rx cannot use, or has no use for. */
const omitted: Record<string, string> = {
  query: "a function a call returns is io in .rx; made in a JS module",
  liveQuery: "as query",
  formAction: "as query",
  action: "deprecated name of formAction",
  defineRoute: "a component is a value only in createRouter's own argument",
  defineRoutes: "as defineRoute",
  int: "a constant; .d.rx declares functions",
  pendingLinks: "a constant; .d.rx declares functions",
  createBeforeLeave: "internal",
  RouterContext: "internal",
  serverRouteComponent: "used by the file-routes adapter",
  _mergeSearchString: "internal"
};

describe("index.d.rx", () => {
  test("declares or omits every export", () => {
    expect([...declared, ...Object.keys(omitted)].sort()).toEqual(Object.keys(router).sort());
  });

  test("is used in full by the fixture", () => {
    const fixture = readFileSync(resolve(__dirname, "fixtures/rx/App.rx"), "utf-8");
    expect(declared.filter(name => !new RegExp(`\\b${name}\\(`).test(fixture))).toEqual([]);
  });

  // Needs @reactivescript/compiler 0.5 or later, the first with components in a .d.rx.
  const compiler = (() => {
    try {
      return createRequire(import.meta.url)("@reactivescript/compiler") as {
        app(entry: string, target: string, moduleName: string, spa: boolean): string;
      };
    } catch {
      return undefined;
    }
  })();

  test.skipIf(!compiler)("compiles in an app", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "router-rx-")));
    try {
      const dist = join(root, "node_modules/@solidjs/router/dist");
      mkdirSync(dist, { recursive: true });
      const { name, exports } = JSON.parse(
        readFileSync(resolve(__dirname, "../package.json"), "utf-8")
      );
      writeFileSync(join(dist, "../package.json"), JSON.stringify({ name, exports }));
      for (const file of ["index.js", "index.jsx"]) writeFileSync(join(dist, file), "");
      cpSync(declaration, join(dist, "index.d.rx"));
      cpSync(resolve(__dirname, "fixtures/rx"), join(root, "src"), { recursive: true });

      const out = JSON.parse(compiler!.app(join(root, "src/App.rx"), "dom", "@solidjs/web", true));
      expect(out.diagnostics ?? out.error ?? []).toEqual([]);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});
