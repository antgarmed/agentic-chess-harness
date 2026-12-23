import { expect, test } from "bun:test";
import { Glob } from "bun";

const core = `${import.meta.dir}/../../src/core`;

test("core depends only on itself and chess.js, and on no Bun API", async () => {
  const files = [...new Glob("**/*.ts").scanSync(core)];
  expect(files).not.toBeEmpty();
  const transpiler = new Bun.Transpiler({ loader: "ts" });

  for (const file of files) {
    const source = await Bun.file(`${core}/${file}`).text();
    // Matched on the source, because the transpiler drops type-only imports.
    const specifiers = [
      ...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g),
      ...transpiler.scanImports(source).map((found) => [found.path, found.path]),
    ].map((match) => match[1] ?? "");
    const outside = specifiers.filter(
      (path) => path !== "chess.js" && !/^\.\/[\w-]+\.ts$/.test(path),
    );

    expect({ file, outside }).toEqual({ file, outside: [] });
    expect(source).not.toMatch(/\bBun\b/);
  }
});
