import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { mockupPreviewPlugin } from "./mockupPreviewPlugin.ts";

test("discovers only public TSX mockups and rescans additions and deletions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mockup-discovery-"));
  const plugin = mockupPreviewPlugin();
  const generatedPath = path.join(root, "src/.generated/mockup-components.ts");
  const mockupsPath = path.join(root, "src/components/mockups");

  async function addFile(relativePath: string) {
    const file = path.join(mockupsPath, relativePath);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "export default function Mockup() { return null; }\n");
  }

  async function discoveredKeys() {
    assert.equal(typeof plugin.buildStart, "function");
    await Reflect.apply(plugin.buildStart as Function, {}, []);
    const source = await readFile(generatedPath, "utf8");
    return [...source.matchAll(/^\s*("[^"]+"): \(\) => import/gm)]
      .map((match) => JSON.parse(match[1]) as string)
      .sort();
  }

  try {
    assert.equal(typeof plugin.configResolved, "function");
    Reflect.apply(plugin.configResolved as Function, {}, [{ root }]);
    assert.deepEqual(await discoveredKeys(), []);

    await Promise.all([
      addFile("Overview.tsx"),
      addFile("nested/Detail.tsx"),
      addFile("_Private.tsx"),
      addFile("_internal/Hidden.tsx"),
      addFile("nested/_internal/Hidden.tsx"),
      addFile("nested/_Helper.tsx"),
      addFile(".hidden/Hidden.tsx"),
      addFile(".Hidden.tsx"),
      addFile("helper.ts"),
    ]);
    await mkdir(path.join(mockupsPath, "not-a-file.tsx"));
    assert.deepEqual(await discoveredKeys(), [
      "./components/mockups/Overview.tsx",
      "./components/mockups/nested/Detail.tsx",
    ]);
    const source = await readFile(generatedPath, "utf8");
    assert.ok(source.includes('import("../components/mockups/nested/Detail.tsx")'));

    await rm(path.join(mockupsPath, "Overview.tsx"));
    await addFile("nested/Added.tsx");
    assert.deepEqual(await discoveredKeys(), [
      "./components/mockups/nested/Added.tsx",
      "./components/mockups/nested/Detail.tsx",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
