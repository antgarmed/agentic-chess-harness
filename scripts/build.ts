/** Builds the AOT-compiled executable, `dist/ach`, for the current platform. */
import { $ } from "bun";

// OpenTUI lists a native package per platform and libc. Only the current one is installed,
// so the others must stay external or the bundler fails to resolve them.
const targets = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-arm64-musl",
  "linux-x64",
  "linux-x64-musl",
  "win32-arm64",
  "win32-x64",
];
const current = `${process.platform}-${process.arch}`;
const externals = targets
  .filter((target) => target !== current)
  .flatMap((target) => ["--external", `@opentui/core-${target}`]);

await $`${process.execPath} build --compile --aot ${externals} src/main.ts --outfile dist/ach`;
