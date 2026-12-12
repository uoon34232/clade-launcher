// Assembles the portable package from explicitly named inputs and writes the ZIP and its SHA-256 file.
//
//   node scripts/release/package.mjs --exe <Clade.exe> --webview2 <runtime dir> --license <LICENSE>
//        --notices <THIRD-PARTY-NOTICES.txt> --webview2-license <file> --version X.Y.Z --out <dir>
//        [--no-webview2]    # development package: no runtime, named ...-NO-WEBVIEW2.zip
//
// The package is built from a clean staging folder that receives only those inputs; the whole repository
// is never copied. The staged file list is validated against the allowlist BEFORE the ZIP is written and
// the finished ZIP is validated again afterwards, so a bad input stops the build instead of shipping.

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  PACKAGE_ROOT,
  ZIP_NAME,
  buildZip,
  listFiles,
  parseSha256File,
  sha256File,
  sha256Line,
} from "./common.mjs";
import { scanText, validateNames, validateZipFile } from "./validate-package.mjs";

const HERE = new URL(".", import.meta.url);
const README_TEMPLATE = new URL("portable-readme.txt", HERE);
const MAX_DOS_EPOCH = Date.UTC(2107, 11, 31, 23, 59, 59) / 1000;

const TEXT_SCANNED = (name) =>
  name === "README.txt" ||
  name === "LICENSE" ||
  name === "THIRD-PARTY-NOTICES.txt" ||
  name.startsWith("licenses/");

/** Parses and validates `SOURCE_DATE_EPOCH` against finite non-negative DOS/ZIP bounds. */
export function parseSourceDateEpoch(raw) {
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new Error(
      `invalid SOURCE_DATE_EPOCH "${raw}": expected a non-negative integer Unix timestamp`,
    );
  }
  const epoch = Number(raw);
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > MAX_DOS_EPOCH) {
    throw new Error(
      `invalid SOURCE_DATE_EPOCH "${raw}": must be an integer between 0 and ${MAX_DOS_EPOCH} (2107-12-31T23:59:59Z)`,
    );
  }
  return epoch;
}

export function portableReadme(version) {
  return readFileSync(README_TEMPLATE, "utf8")
    .replace(/\r\n/g, "\n")
    .replaceAll("{{VERSION}}", version);
}

/**
 * Stages the package inside a fresh temporary directory under `<out>` (`<out>/.staging-.../Clade-Launcher`)
 * so any existing `<out>/Clade-Launcher` folder (for example a local test copy holding `data/` or
 * `instances/`) is never deleted or overwritten. Returns the staged `Clade-Launcher` path.
 */
export function stage({
  exe,
  webview2Dir = null,
  license,
  notices,
  webview2License,
  version,
  out,
}) {
  for (const [what, p] of [
    ["Clade.exe", exe],
    ["LICENSE", license],
    ["THIRD-PARTY-NOTICES.txt", notices],
    ["the WebView2 licence", webview2License],
  ]) {
    if (!p || !existsSync(p)) throw new Error(`missing input: ${what} (${p ?? "not given"})`);
  }
  if (webview2Dir && !existsSync(join(webview2Dir, "msedgewebview2.exe")))
    throw new Error(`missing input: msedgewebview2.exe in ${webview2Dir}`);
  mkdirSync(out, { recursive: true });
  const stagingRoot = mkdtempSync(join(out, ".staging-"));
  const dir = join(stagingRoot, PACKAGE_ROOT);
  try {
    mkdirSync(join(dir, "licenses"), { recursive: true });
    copyFileSync(exe, join(dir, "Clade.exe"));
    copyFileSync(license, join(dir, "LICENSE"));
    copyFileSync(notices, join(dir, "THIRD-PARTY-NOTICES.txt"));
    copyFileSync(webview2License, join(dir, "licenses", "WebView2-Fixed-Version-License.txt"));
    writeFileSync(join(dir, "README.txt"), portableReadme(version), "utf8");
    if (webview2Dir) cpSync(webview2Dir, join(dir, "runtimes", "webview2"), { recursive: true });
    return dir;
  } catch (e) {
    rmSync(stagingRoot, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Replaces `zipPath` and `shaPath` together from their validated temp files. If either rename fails
 * (including a failure between the ZIP rename and the `.sha256` rename), rolls back to the previous
 * matching pair—or removes the newly placed ZIP when no previous package existed—so a new ZIP is
 * never left paired with an old or missing checksum.
 */
export function commitArtifactPair({
  zipPath,
  shaPath,
  tempZipPath,
  tempShaPath,
  rename = renameSync,
}) {
  const backupZipPath = `${zipPath}.${process.pid}.bak`;
  const backupShaPath = `${shaPath}.${process.pid}.bak`;
  rmSync(backupZipPath, { force: true });
  rmSync(backupShaPath, { force: true });

  const hadZip = existsSync(zipPath);
  const hadSha = existsSync(shaPath);
  let zipBackedUp = false;
  let shaBackedUp = false;
  let zipCommitted = false;
  let shaCommitted = false;

  try {
    if (hadZip) {
      rename(zipPath, backupZipPath);
      zipBackedUp = true;
    }
    if (hadSha) {
      rename(shaPath, backupShaPath);
      shaBackedUp = true;
    }
    rename(tempZipPath, zipPath);
    zipCommitted = true;
    rename(tempShaPath, shaPath);
    shaCommitted = true;
  } catch (e) {
    if (shaCommitted && !shaBackedUp) {
      rmSync(shaPath, { force: true });
    }
    if (zipCommitted) {
      rmSync(zipPath, { force: true });
    }
    if (zipBackedUp && existsSync(backupZipPath)) {
      try {
        renameSync(backupZipPath, zipPath);
      } catch {
        // Best-effort rollback; original error still propagates.
      }
    }
    if (shaBackedUp && existsSync(backupShaPath)) {
      try {
        renameSync(backupShaPath, shaPath);
      } catch {
        // Best-effort rollback; original error still propagates.
      }
    }
    throw e;
  } finally {
    if (shaCommitted) {
      rmSync(backupZipPath, { force: true });
      rmSync(backupShaPath, { force: true });
    }
  }
}

/** Builds the package. Throws, leaving any previous ZIP and SHA-256 intact, if staging or validation fails. */
export function buildPackage({
  withoutWebview2 = false,
  epoch = 315532800,
  _rename = renameSync,
  ...inputs
}) {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > MAX_DOS_EPOCH) {
    throw new Error(
      `invalid epoch ${String(epoch)}: must be an integer between 0 and ${MAX_DOS_EPOCH} (2107-12-31T23:59:59Z)`,
    );
  }
  const out = resolve(inputs.out);
  mkdirSync(out, { recursive: true });
  const dir = stage({ ...inputs, out, webview2Dir: withoutWebview2 ? null : inputs.webview2Dir });
  const stagingRoot = dirname(dir);
  const zipName = withoutWebview2 ? ZIP_NAME.replace(".zip", "-NO-WEBVIEW2.zip") : ZIP_NAME;
  const zipPath = join(out, zipName);
  const shaPath = `${zipPath}.sha256`;
  const tempZipPath = join(out, `.${zipName}.${process.pid}.tmp`);
  const tempShaPath = join(out, `.${zipName}.sha256.${process.pid}.tmp`);
  try {
    const files = listFiles(dir);
    const problems = validateNames(files, { allowMissingWebview2: withoutWebview2 });
    if (problems.length)
      throw new Error(`the staged package is not acceptable:\n - ${problems.join("\n - ")}`);
    const textProblems = [];
    const entries = files.map((name) => {
      const data = readFileSync(join(dir, name));
      if (TEXT_SCANNED(name)) textProblems.push(...scanText(name, data.toString("utf8")));
      return { name: `${PACKAGE_ROOT}/${name}`, data };
    });
    if (textProblems.length)
      throw new Error(`the staged package is not acceptable:\n - ${textProblems.join("\n - ")}`);
    writeFileSync(tempZipPath, buildZip(entries, { epoch }));
    const hex = sha256File(tempZipPath);
    writeFileSync(tempShaPath, sha256Line(hex, zipName), "utf8");
    const check = validateZipFile(tempZipPath, {
      version: null,
      allowMissingWebview2: withoutWebview2,
    });
    if (check.problems.length)
      throw new Error(`the finished ZIP failed validation:\n - ${check.problems.join("\n - ")}`);
    commitArtifactPair({ zipPath, shaPath, tempZipPath, tempShaPath, rename: _rename });
    return { zipPath, zipName, sha256: hex, files };
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
    rmSync(tempZipPath, { force: true });
    rmSync(tempShaPath, { force: true });
  }
}

/** True when the `.sha256` file next to the ZIP names it and matches its content. */
export function checkSha256File(zipPath) {
  const sidecar = `${zipPath}.sha256`;
  if (!existsSync(sidecar)) return { ok: false, reason: "the .sha256 file is missing" };
  const parsed = parseSha256File(readFileSync(sidecar, "utf8"));
  if (!parsed) return { ok: false, reason: "the .sha256 file is not in the expected format" };
  if (parsed.name !== zipPath.split(/[\\/]/).pop())
    return { ok: false, reason: `the .sha256 file names ${parsed.name}` };
  const actual = sha256File(zipPath);
  return actual === parsed.hex
    ? { ok: true, hex: actual }
    : { ok: false, reason: `SHA-256 mismatch: file says ${parsed.hex}, the ZIP is ${actual}` };
}

function main(argv) {
  const arg = (n) => {
    const i = argv.indexOf(n);
    if (i < 0) return null;
    const v = argv[i + 1];
    if (!v || !v.trim() || v.startsWith("-")) return null;
    return v;
  };
  const need = (n) => {
    const v = arg(n);
    if (!v) {
      console.error(`missing or invalid value for ${n}`);
      process.exit(2);
    }
    return v;
  };
  const withoutWebview2 = argv.includes("--no-webview2");
  try {
    const r = buildPackage({
      exe: resolve(need("--exe")),
      webview2Dir: withoutWebview2 ? null : resolve(need("--webview2")),
      license: resolve(need("--license")),
      notices: resolve(need("--notices")),
      webview2License: resolve(need("--webview2-license")),
      version: need("--version"),
      out: resolve(need("--out")),
      withoutWebview2,
      epoch: parseSourceDateEpoch(process.env.SOURCE_DATE_EPOCH),
    });
    console.log(`${r.zipName}  ${r.files.length} files  SHA-256 ${r.sha256}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
