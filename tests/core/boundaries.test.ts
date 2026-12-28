import { expect, test } from "bun:test";
import { Glob } from "bun";
import { readdirSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const src = resolve(import.meta.dir, "../../src");

/** The other folders of `src` that each folder may import. */
const allowed: Record<string, string[]> = {
  auth: [],
  config: ["core", "llm", "uci"],
  core: [],
  llm: ["core"],
  record: ["core", "llm", "uci"],
  tui: ["core", "llm"],
  uci: ["core"],
};

async function readImports(folder: string) {
  const files = [...new Glob("**/*.ts").scanSync(`${src}/${folder}`)];
  expect(files).not.toBeEmpty();
  const transpiler = new Bun.Transpiler({ loader: "ts" });

  return Promise.all(
    files.map(async (file) => {
      const path = `${src}/${folder}/${file}`;
      const source = await Bun.file(path).text();
      // Matched on the source, because the transpiler drops type-only imports.
      const specifiers = [
        ...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g),
        ...transpiler.scanImports(source).map((found) => [found.path, found.path]),
      ].map((match) => match[1] ?? "");
      return { file, path, source, specifiers };
    }),
  );
}

test("core depends only on itself and chess.js, and on no Bun API", async () => {
  for (const { file, source, specifiers } of await readImports("core")) {
    const outside = specifiers.filter(
      (path) => path !== "chess.js" && !/^\.\/[\w-]+\.ts$/.test(path),
    );

    expect({ file, outside }).toEqual({ file, outside: [] });
    expect(source).not.toMatch(/\bBun\b/);
  }
});

test("every folder of src has a dependency rule", () => {
  const folders = readdirSync(src, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  expect(folders.sort()).toEqual(Object.keys(allowed).sort());
});

test.each(Object.entries(allowed))("%s imports only the folders it may", async (folder, others) => {
  const folders = [folder, ...others];

  for (const { file, path, specifiers } of await readImports(folder)) {
    // Packages are not checked here. A relative path to a file directly in `src` is outside too.
    const outside = specifiers.filter((specifier) => {
      if (!specifier.startsWith(".")) return false;
      const [target = ""] = relative(src, resolve(dirname(path), specifier)).split(sep);
      return !folders.includes(target);
    });

    expect({ file: `${folder}/${file}`, outside }).toEqual({
      file: `${folder}/${file}`,
      outside: [],
    });
  }
});
