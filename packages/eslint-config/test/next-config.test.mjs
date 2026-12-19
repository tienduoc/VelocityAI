import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { nextJsConfig } from "../next.js";

// Guards against a lint run that is green only because a plugin silently stopped
// running (e.g. eslint-plugin-react on a newer ESLint major).
const cwd = fileURLToPath(new URL(".", import.meta.url));
const code = `import { useState } from "react";
export function List({ items, flag }: { items: string[]; flag: boolean }) {
  if (flag) { useState(0); }
  return <ul>{items.map((i) => <li>{i}</li>)}<img src="/a.png" alt="" /></ul>;
}
`;

test("next config still runs the React, hooks and Next rules", async () => {
  const eslint = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: nextJsConfig });
  const [result] = await eslint.lintText(code, { filePath: join(cwd, "List.tsx") });
  const ruleIds = new Set(result.messages.map((m) => m.ruleId));
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  for (const id of ["react/jsx-key", "react-hooks/rules-of-hooks", "@next/next/no-img-element"]) {
    assert.ok(ruleIds.has(id), `${id} did not fire; got: ${[...ruleIds].join(", ")}`);
  }
});
