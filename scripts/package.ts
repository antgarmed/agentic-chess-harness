/**
 * Puts `dist/ach` and the notices that must travel with it in an archive for the current platform,
 * `dist/release/ach-<version>-<os>-<arch>` (`.tar.gz`, or `.zip` on Windows). Run it after the build.
 *
 * With `--sources` it also downloads there the sources to publish next to the archives, because the
 * executable contains LGPL code.
 */
import { $ } from "bun";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { dependencies, version } from "../package.json";

const windows = process.platform === "win32";
const system = windows ? "windows" : process.platform === "darwin" ? "macos" : process.platform;
const platform = `${system}-${process.arch}`;
const name = `ach-${version}-${platform}`;
const release = join("dist", "release");
const stage = join(release, name);
const licenses = join(stage, "third-party-licenses");
const native = `@opentui/core-${process.platform}-${process.arch}`;

const NOTICE_FILE = /^(licen[cs]e|copying|notice|patents|authors|ffmpeg-source)/i;

interface Manifest {
  version: string;
  license?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

/** Looks for an installed package the way a module in `from` would. */
function locate(dependency: string, from: string): string | undefined {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", dependency);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dirname(directory) === directory) return undefined;
  }
}

/** Copies the notices of every package that can end up in the executable, and lists them. */
async function copyPackageNotices(): Promise<string[]> {
  const lines = new Map<string, string>();
  const pending = Object.keys(dependencies).map((dependency) => [dependency, process.cwd()]);
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [dependency = "", from = ""] = next;
    const directory = locate(dependency, from);
    // Native packages of other platforms are optional dependencies that are not installed.
    if (!directory) continue;
    const manifest = (await Bun.file(join(directory, "package.json")).json()) as Manifest;
    const id = `${dependency}@${manifest.version}`;
    if (lines.has(id)) continue;

    const target = join(licenses, dependency.replace("/", "__"));
    const files = (await readdir(directory)).filter((file) => NOTICE_FILE.test(file));
    await mkdir(target, { recursive: true });
    for (const file of files) await cp(join(directory, file), join(target, file));
    if (files.length === 0) {
      // Some Apache 2.0 packages ship without the text, which is the same as ours.
      if (manifest.license !== "Apache-2.0") throw new Error(`${id} has no license file`);
      await cp("LICENSE", join(target, "LICENSE"));
    }
    lines.set(id, `- ${id}: ${manifest.license ?? "see its files"}`);

    const own = { ...manifest.dependencies, ...manifest.optionalDependencies };
    for (const child of Object.keys(own)) pending.push([child, directory]);
  }
  if (![...lines.keys()].some((id) => id.startsWith(`${native}@`))) {
    throw new Error(`${native} is not installed`);
  }
  return [...lines.values()].toSorted();
}

async function download(url: string, file: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = await response.bytes();
  await Bun.write(file, bytes);
  return bytes;
}

async function writeNotices(packages: string[]): Promise<void> {
  const bun = `https://github.com/oven-sh/bun/tree/bun-v${Bun.version}`;
  await download(
    `https://raw.githubusercontent.com/oven-sh/bun/bun-v${Bun.version}/LICENSE.md`,
    join(licenses, "bun", "LICENSE.md"),
  );
  await cp(join("third_party", "tree-sitter.txt"), join(licenses, "tree-sitter.txt"));
  await Bun.write(
    join(stage, "THIRD_PARTY_NOTICES.md"),
    `# Third-party notices

Agentic Chess Harness is licensed under Apache 2.0 (see \`LICENSE\`). The \`ach\` executable also
contains the software below. Their license texts are in \`third-party-licenses/\`.

## LGPL code

This program uses libraries covered by the GNU Lesser General Public License. You may modify them,
use your modified version with this program and reverse engineer it to debug your changes. The
license text is in \`third-party-licenses/${native.replace("/", "__")}/LICENSE-FFMPEG\`.

- **FFmpeg** (LGPL 2.1 or later) is statically linked into the OpenTUI native library. The exact
  source and build notes are in \`FFMPEG-SOURCE.md\`, next to that license. To use a modified
  FFmpeg, rebuild \`libopentui\` from the OpenTUI sources of the version listed below and run
  \`ach\` with the environment variable \`OPENTUI_LIB_PATH\` set to your library. The sources of
  FFmpeg and OpenTUI are published with each release of \`ach\`.
- **Bun ${Bun.version}**, the runtime inside the executable, statically links JavaScriptCore and
  WebKit (LGPL 2) and TinyCC (LGPL 2.1). Its notice, \`third-party-licenses/bun/LICENSE.md\`, says
  where their sources are and how to relink Bun. Source of this version: <${bun}>. To rebuild
  \`ach\` with your Bun, use its sources and \`bun run build\`.

## Packages

${packages.join("\n")}
`,
  );
}

/** Downloads the sources of the OpenTUI native library and of the FFmpeg inside it. */
async function downloadSources(): Promise<void> {
  const directory = locate(native, process.cwd());
  if (!directory) throw new Error(`${native} is not installed`);
  const notes = await Bun.file(join(directory, "FFMPEG-SOURCE.md")).text();
  const url = /https:\/\/ffmpeg\.org\/releases\/ffmpeg-[\d.]+\.tar\.xz/.exec(notes)?.[0];
  const hash = /SHA-256: `([0-9a-f]{64})`/.exec(notes)?.[1];
  if (!url || !hash) throw new Error("FFMPEG-SOURCE.md no longer says where FFmpeg comes from");
  const ffmpeg = await download(url, join(release, url.slice(url.lastIndexOf("/") + 1)));
  if (new Bun.CryptoHasher("sha256").update(ffmpeg).digest("hex") !== hash) {
    throw new Error(`${url} does not match the SHA-256 in FFMPEG-SOURCE.md`);
  }
  const opentui = dependencies["@opentui/core"];
  await download(
    `https://github.com/anomalyco/opentui/archive/refs/tags/v${opentui}.tar.gz`,
    join(release, `opentui-${opentui}-source.tar.gz`),
  );
}

await rm(release, { recursive: true, force: true });
await mkdir(join(licenses, "bun"), { recursive: true });
const executable = windows ? "ach.exe" : "ach";
await cp(join("dist", executable), join(stage, executable));
for (const file of ["LICENSE", "README.md"]) await cp(file, join(stage, file));
await writeNotices(await copyPackageNotices());

if (windows) {
  const zip = join(release, `${name}.zip`);
  await $`powershell -NoProfile -NonInteractive -Command ${`Compress-Archive -Path '${stage}' -DestinationPath '${zip}'`}`;
} else {
  await $`tar -czf ${join(release, `${name}.tar.gz`)} -C ${release} ${name}`;
}
await rm(stage, { recursive: true });

if (Bun.argv.includes("--sources")) await downloadSources();
