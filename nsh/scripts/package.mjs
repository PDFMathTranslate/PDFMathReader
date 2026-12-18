#!/usr/bin/env node
/**
 * Builds the self-contained macOS app: `nsh package`, then the Node backend, the Node runtime that
 * runs it and the Apple Translation helper in `Contents/Resources/backend/`, as the Electron app
 * carries its own (`electron/build/`). Plain `nsh package` leaves them out, and its app says so.
 *
 *   node nsh/scripts/package.mjs [--arch universal|arm64|x86_64] [--sign <identity>]
 *                                [--no-timestamp] [--out <dir>]
 *
 * `--arch` defaults to `universal`, one app for Apple silicon and Intel: the NSH runner, Node and
 * the helper are universal executables, and onnxruntime keeps both builds. On Intel the server reads
 * PDFs with PDF.js, as Electron's does (`hasNativeInspector`), so `@firecrawl/pdf-inspector`'s
 * native build is Apple silicon only. `--sign` defaults to `-` (ad hoc); a certificate ("Apple
 * Development: …", "Developer ID Application: …") signs every executable with Hardened Runtime and
 * a secure timestamp (`--no-timestamp` leaves it out, for a certificate Apple did not issue). The
 * Developer ID build is ready to notarize (README › Packaging). `--out` defaults to
 * `nsh/.nsh/out`. It runs on Apple silicon with Xcode's command line tools, the repository's
 * `node_modules` and, for Intel, Rust's `x86_64-apple-darwin` target.
 *
 * `backend/` keeps the checkout's layout, since the server finds its files from the `package.json`
 * above it (`runtime/node/application-paths.mjs`):
 *   nsh/backend/{serve,companion}.mjs, server/formula/formula-ocr-worker.mjs   bundled by esbuild
 *   server/kernels/python/*.py, resources/local-translation, bin/node, node_modules/, licenses/
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** Node as nodejs.org builds it: one executable that links only system libraries (Homebrew's needs
 * its own), signed and notarized by the Node.js project. `NODE_SHA256` is the archive's entry in
 * that release's `SHASUMS256.txt`; change both together. */
const NODE_VERSION = '24.23.0';
const NODE_SHA256 = {
  arm64: 'fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6',
  x64: 'fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666',
};
/** What Node needs under Hardened Runtime, as its own signature grants it: V8 writes code at run
 * time, and native modules (`.node`) are signed apart from it. */
const NODE_ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
</dict></plist>
`;

const NSH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(NSH, '..');
const CACHE = join(NSH, '.nsh/cache');
const STAGE = join(NSH, '.nsh/backend');

const { values } = parseArgs({
  options: {
    arch: { type: 'string', default: 'universal' },
    sign: { type: 'string', default: '-' },
    timestamp: { type: 'boolean', default: true },
    out: { type: 'string', default: join(NSH, '.nsh/out') },
  },
  allowNegative: true,
});
/** Node's names for the processors the app is built for. */
const ARCHES = { universal: ['arm64', 'x64'], arm64: ['arm64'], x86_64: ['x64'] }[values.arch];
if (!ARCHES) throw Error(`--arch is universal, arm64 or x86_64, not ${values.arch}.`);
const SWIFT_TARGETS = { arm64: 'arm64-apple-macosx26.0', x64: 'x86_64-apple-macosx26.0' };
const OUT = resolve(values.out);
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw Error('The app is packaged on a Mac with Apple silicon.');

const run = (command, args, options = {}) =>
  execFileSync(command, args, { stdio: 'inherit', ...options });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Every file under `directory` and its size in bytes. */
function files(directory) {
  return readdirSync(directory, { recursive: true })
    .map((name) => join(directory, name))
    .map((path) => ({ path, stats: lstatSync(path) }))
    .filter(({ stats }) => stats.isFile())
    .map(({ path, stats }) => ({ path, bytes: stats.size }));
}
const megabytes = (directory) =>
  `${(files(directory).reduce((sum, file) => sum + file.bytes, 0) / 1e6).toFixed(1)} MB`;

/** The directory of package `name` as `from` sees it. */
function packageDirectory(name, from = ROOT) {
  for (let directory = realpathSync(from); ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(directory) === directory) throw Error(`Cannot find the package ${name}.`);
  }
}

function copyLicenses(name, source) {
  const target = join(STAGE, 'licenses', name);
  for (const file of readdirSync(source))
    if (/^(licen[sc]e|copying|notice)(\.|$)/i.test(file))
      cpSync(join(source, file), join(target, file), { recursive: true });
}

/** Copies a package that cannot be bundled (it loads native code or files beside it), keeping the
 * entries `keep` accepts by their path in the package. */
function copyPackage(name, keep = () => true, from = ROOT) {
  const source = packageDirectory(name, from);
  cpSync(source, join(STAGE, 'node_modules', name), {
    recursive: true,
    dereference: true,
    filter: (path) => {
      const inside = path.slice(source.length + 1);
      return !inside || (!inside.split('/').includes('node_modules') && keep(inside));
    },
  });
  copyLicenses(name, source);
  return source;
}

/** Accepts the paths in `kept`, what they hold, and the directories that lead to them. */
const only =
  (...kept) =>
  (path) =>
    kept.some(
      (entry) => path === entry || path.startsWith(`${entry}/`) || entry.startsWith(`${path}/`),
    );

async function bundleBackend() {
  const esbuild = createRequire(join(realpathSync(join(ROOT, 'node_modules')), 'package.json'))(
    'esbuild',
  );
  const { metafile } = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [
      'nsh/backend/serve.mjs',
      'nsh/backend/companion.mjs',
      'server/formula/formula-ocr-worker.mjs',
    ],
    outdir: STAGE,
    outbase: '.',
    outExtension: { '.js': '.mjs' },
    chunkNames: 'chunks/[name]-[hash]',
    bundle: true,
    splitting: true,
    metafile: true,
    banner: {
      js: "import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);",
    },
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'eof',
    mainFields: ['module', 'main'],
    external: [
      'electron',
      'vite',
      'onnxruntime-node',
      '@firecrawl/pdf-inspector',
      '@firecrawl/pdf-inspector/*',
      'pdfjs-dist/*',
    ],
    logLevel: 'warning',
  });
  const bundled = new Set();
  for (const path of Object.keys(metafile.inputs)) {
    const name = path.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1];
    if (name) bundled.add(name);
  }
  for (const name of bundled) {
    const path = Object.keys(metafile.inputs).find((input) =>
      input.includes(`node_modules/${name}/`),
    );
    const end = path.lastIndexOf(`node_modules/${name}/`) + `node_modules/${name}`.length;
    copyLicenses(name, resolve(ROOT, path.slice(0, end)));
  }
}

function copyResources() {
  cpSync(join(ROOT, 'server/kernels/python'), join(STAGE, 'server/kernels/python'), {
    recursive: true,
    filter: (path) => !path.includes('__pycache__'),
  });
  copyPackage('@firecrawl/pdf-inspector');
  if (ARCHES.includes('arm64')) copyPackage('@firecrawl/pdf-inspector-darwin-arm64');
  copyPackage(
    'pdfjs-dist',
    only(
      'package.json',
      'legacy/build/pdf.mjs',
      'legacy/build/pdf.worker.mjs',
      'cmaps',
      'standard_fonts',
      'wasm',
      'iccs',
    ),
  );
  const onnx = copyPackage(
    'onnxruntime-node',
    only('package.json', 'dist', ...ARCHES.map((arch) => `bin/napi-v6/darwin/${arch}`)),
  );
  copyPackage('onnxruntime-common', only('package.json', 'dist/cjs'), onnx);
  const { name, version } = readJson(join(ROOT, 'package.json'));
  writeFileSync(
    join(STAGE, 'package.json'),
    JSON.stringify({ name, version, private: true, type: 'module' }, null, 2) + '\n',
  );
}

/** Joins the executables `parts` (one per processor) into `target`. */
function joinExecutables(parts, target) {
  if (parts.length === 1) cpSync(parts[0], target);
  else run('/usr/bin/lipo', ['-create', '-output', target, ...parts]);
  chmodSync(target, 0o755);
}

/** Builds the Apple Translation helper the server loads from `resources/`; a checkout compiles it
 * at first use instead (`server/platform/macos/local-translation.mjs`). */
function buildTranslationHelper() {
  const target = join(STAGE, 'resources/local-translation');
  mkdirSync(dirname(target), { recursive: true });
  const parts = ARCHES.map((arch) => {
    const part = join(CACHE, `local-translation-${arch}`);
    run('/usr/bin/swiftc', [
      '-O',
      '-parse-as-library',
      '-target',
      SWIFT_TARGETS[arch],
      '-framework',
      'Translation',
      '-module-cache-path',
      join(CACHE, 'swift-modules'),
      '-o',
      part,
      join(ROOT, 'server/platform/macos/local-translation.swift'),
    ]);
    return part;
  });
  joinExecutables(parts, target);
}

/** Downloads Node for `arch` once, checks it against `NODE_SHA256` and extracts it to the cache;
 * resolves with the archive's directory there. */
async function downloadNode(arch) {
  const name = `node-v${NODE_VERSION}-darwin-${arch}`;
  const archive = join(CACHE, `${name}.tar.gz`);
  if (!existsSync(archive)) {
    const url = `https://nodejs.org/dist/v${NODE_VERSION}/${name}.tar.gz`;
    console.log(`Downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw Error(`${url} answered ${response.status}.`);
    writeFileSync(`${archive}.part`, Buffer.from(await response.arrayBuffer()));
    renameSync(`${archive}.part`, archive);
  }
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (digest !== NODE_SHA256[arch]) {
    rmSync(archive);
    throw Error(`${name}.tar.gz has the SHA-256 ${digest}, not ${NODE_SHA256[arch]}.`);
  }
  run('/usr/bin/tar', ['-xzf', archive, '-C', CACHE, `${name}/bin/node`, `${name}/LICENSE`]);
  return join(CACHE, name);
}

/** Node for each processor the app runs on, as one executable, and its license. */
async function addNode() {
  const directories = [];
  for (const arch of ARCHES) directories.push(await downloadNode(arch));
  mkdirSync(join(STAGE, 'bin'), { recursive: true });
  joinExecutables(
    directories.map((directory) => join(directory, 'bin/node')),
    join(STAGE, 'bin/node'),
  );
  mkdirSync(join(STAGE, 'licenses/node'), { recursive: true });
  cpSync(join(directories[0], 'LICENSE'), join(STAGE, 'licenses/node/LICENSE'));
}

/** Signs from the inside out, as `codesign` requires: the native modules, the helper and Node
 * (with `NODE_ENTITLEMENTS`; a universal Node is a new executable, so its own signature is gone),
 * then the app around them. A certificate adds Hardened Runtime, which notarization needs. */
function sign(app) {
  const options =
    values.sign === '-'
      ? ['--timestamp=none']
      : ['--options', 'runtime', values.timestamp ? '--timestamp' : '--timestamp=none'];
  const codesign = (...args) =>
    run('/usr/bin/codesign', ['--force', '--sign', values.sign, ...options, ...args]);
  const backend = join(app, 'Contents/Resources/backend');
  for (const { path } of files(backend)) if (/\.(node|dylib)$/.test(path)) codesign(path);
  codesign(join(backend, 'resources/local-translation'));
  const nodeEntitlements = join(CACHE, 'node.entitlements');
  writeFileSync(nodeEntitlements, NODE_ENTITLEMENTS);
  codesign('--entitlements', nodeEntitlements, join(backend, 'bin/node'));
  const executable = readdirSync(join(app, 'Contents/MacOS'))[0];
  const entitlements = join(OUT, `${executable}.entitlements`);
  codesign(...(existsSync(entitlements) ? ['--entitlements', entitlements] : []), app);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
}

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
mkdirSync(CACHE, { recursive: true });
await bundleBackend();
copyResources();
buildTranslationHelper();
await addNode();

const app = join(OUT, `${readJson(join(NSH, 'nsh.json')).name}.app`);
rmSync(app, { recursive: true, force: true });
run('nsh', ['package', 'App.tsx', '--target', 'macos', '--arch', values.arch, '--out', OUT], {
  cwd: NSH,
});
const before = megabytes(app);
cpSync(STAGE, join(app, 'Contents/Resources/backend'), {
  recursive: true,
  verbatimSymlinks: true,
});
sign(app);
for (const name of readdirSync(STAGE))
  if (lstatSync(join(STAGE, name)).isDirectory())
    console.log(`  ${name}: ${megabytes(join(STAGE, name))}`);
console.log(`${app}\n${before} before the backend, ${megabytes(app)} with it`);
