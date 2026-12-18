# PDFMathReader on Native Shell (pilot)

A native client for PDFMathReader built with [Native Shell](https://nsh.dev) (NSH 0.10). It runs beside the
Electron app as a pilot, following NSH's own advice for teams coming from Electron: rebuild one important path
natively, keep the rest, and compare. Nothing outside `nsh/` changes how the Electron app works.

The app now covers the reading loop end to end: open PDFs in tabs, read and search them, translate the
pages in view over the original text, highlight and comment, rearrange pages, and choose how translation runs.

## The app

- **Toolbar** (`src/shell/Toolbar.tsx`): the window's hidden title bar. It holds the thumbnail sidebar toggle, the
  document title and page, and the page gallery, annotation, translation (with a progress ring), search and settings
  buttons.
- **Tabs** (`src/tabs/`, state in `src/session.ts`): each tab has its own document, page, zoom, scroll offset,
  search and view mode. The tab bar shows while two or more tabs are open. Tabs reorder by dragging, close with
  their button, the middle button or the context menu, and switch with ⌃Tab, ⌃⇧Tab and ⌘1 to ⌘9. ⌘W works as
  in the Electron app: a document goes back to the start page, or its tab closes while another tab shows a
  document; on a start page it closes the tab, and quits the app when no tab shows a document. ⇧⌘T reopens what
  was closed.
- **Translation overlay** (`src/translation/`): paragraphs from the backend's layout route are translated and
  drawn over the page image, a few pages ahead of and behind the one in view. ⌘R switches between original and
  translation.
- **Annotations** (`src/annotations/`): highlights and comments on the page's text, saved as JSON beside the
  library.
- **Search** (`src/search/`): ⌘F opens a bar over the pages, or puts the focus back in it when it is open. It
  matches fuzzy, exact or regex, in the original or the translated text. Return, ⇧Return, ⌘G and ⇧⌘G step
  through the matches.
- **Settings** (`src/settings/`, ⌘,): General (kernel, how new documents open), Appearance (light, dark or
  automatic; interface language: system, 简体中文 or English), Translation Behavior (languages, mode,
  parallelism, reuse), Providers (service, OpenAI-compatible key, model and base URL), Keyboard Shortcuts
  (read-only) and About. The API key is kept in the macOS Keychain (`ext/pdf-native/src/keychain.rs`); a key
  that earlier builds saved in Storage moves there at launch.
- **Page gallery** (`src/gallery/`): thumbnails of every page to reorder, rotate, copy, paste and delete, with
  undo and redo (⌘Z, ⇧⌘Z, and the Edit menu while the gallery shows).

Everything follows the light and dark appearance through the tokens in `src/shell/theme.ts`.

## Architecture

| Layer                                    | Where                              | What it does                                                                                                                                          |
| ---------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI (TSX on QuickJS, native AppKit views) | `App.tsx`, `src/`                  | Library, tabs, reader, overlays, menus, settings, drag and drop                                                                                       |
| PDF engine (Rust nshm)                   | `ext/pdf-native/`                  | Imports documents by content hash, renders pages with Core Graphics, reads text, outlines and annotations, edits pages, keeps secrets in the Keychain |
| Backend (unchanged Node server)          | `backend/serve.mjs` → `../server/` | The existing translation routes, providers and cache, started headless on a free `127.0.0.1` port behind a per-launch token                           |

The app spawns `node backend/serve.mjs` through NSH's `process` module and sends the `x-preview-token` header.
The backend exits when the app closes its standard input, so it never outlives the app. `nsh.json` declares
narrow capabilities: HTTP to `127.0.0.1` only, `node` as the only executable, files in the app's own data and
cache directories, the open panel and one window.

## Running

```sh
brew install longbridge/tap/nsh   # the nsh CLI (not Homebrew's unrelated `nsh` shell)
bun install                       # the backend's dependencies, at the repository root
nsh run nsh                       # from the repository root: builds the Rust crate and opens the app
```

Open a PDF with **Open PDF…** (⌘O), by dropping it on the window, or from the recent list. The first run
compiles the crate and the macOS development host, which takes a minute or two. To use a backend that is already
running, store `{"origin":"http://127.0.0.1:<port>","token":"<token>"}` under the `backend` storage key.

## Packaging

```sh
node nsh/scripts/package.mjs                                    # universal app, signed ad hoc
node nsh/scripts/package.mjs --arch arm64                       # Apple silicon only, about half the size
node nsh/scripts/package.mjs --sign "Apple Development: …"      # Hardened Runtime, for testing on your Macs
node nsh/scripts/package.mjs --sign "Developer ID Application: …"   # for notarizing and distributing
```

The script runs `nsh package` and adds `Contents/Resources/backend/` to the app, so it needs neither this checkout
nor an installed Node: the backend bundled by esbuild, the packages it cannot bundle (`@firecrawl/pdf-inspector`,
`pdfjs-dist`, `onnxruntime-node`), the official Node build (version and SHA-256 pinned in the script, downloaded once
to `.nsh/cache/`) and the prebuilt Apple Translation helper. An app made by plain `nsh package` has no backend and
says so when it opens. `nsh run` keeps using the checkout and the Node on `PATH` (`ext/pdf-native/src/bundle.rs`),
and compiles the helper at first use.

`--arch` defaults to `universal`: the NSH runner, Node and the helper are joined with `lipo`, and onnxruntime keeps
its Apple silicon and Intel builds. On Intel the server reads PDFs with PDF.js, as the Electron app does, since
`@firecrawl/pdf-inspector` ships no Intel macOS build. The script runs on Apple silicon and needs Xcode's command
line tools and Rust's Intel target (`rustup target add x86_64-apple-darwin`).

Sizes measured on December 18, 2026 (files added up, as the script prints them; the zip is `ditto -c -k`):

| `--arch`              | App without backend | App with backend | Zipped   |
| --------------------- | ------------------- | ---------------- | -------- |
| `universal` (default) | 66.8 MB             | 409.6 MB         | 143.1 MB |
| `arm64`               | 33.3 MB             | 210.9 MB         | 73.8 MB  |

Most of the backend is Node (`bin/`, 249.0 MB universal, 122.8 MB arm64) and the native packages (`node_modules/`,
91.9 MB and 53.7 MB).

uv, which installs the Fast and Precise kernels, is not bundled, as in the Electron app: Settings installs it from
astral.sh into the app's data directory (`engines/tools/bin`) the first time a kernel is installed. The Fast kernel's
environment takes about 800 MB there, plus about 1.1 GB of uv's download cache.

With a certificate, every executable is signed inside out with Hardened Runtime and a secure timestamp: the native
modules, the helper, Node (with the JIT and library-validation entitlements V8 and native modules need), then the
app. To distribute outside the Mac App Store, sign with a Developer ID Application certificate, then notarize and
staple:

```sh
node nsh/scripts/package.mjs --sign "Developer ID Application: Example (ABCDE12345)"
cd nsh/.nsh/out
xcrun notarytool store-credentials pmr-notary --apple-id you@example.com --team-id ABCDE12345   # once
ditto -c -k --keepParent "PDFMathReader NSH.app" PDFMathReader-notarize.zip
xcrun notarytool submit PDFMathReader-notarize.zip --keychain-profile pmr-notary --wait
xcrun stapler staple "PDFMathReader NSH.app"
spctl --assess --type execute --verbose "PDFMathReader NSH.app"   # accepted, source=Notarized Developer ID
```

An Apple Development certificate signs the same way, but Apple notarizes only Developer ID builds. Check the
signature with `codesign --verify --deep --strict` before the first launch: choosing an icon other than the default
in Settings › Appearance saves it as the bundle's Finder icon, as the Electron app does, and the strict check
rejects that afterwards. The default icon writes nothing to the bundle.

## Testing

Checks that do not open windows run on the host:

```sh
cd nsh
nsh check .                                 # TypeScript and cargo check
(cd ext/pdf-native && cargo test)           # the crate's Rust tests
```

The tests that run the app go in a Tart macOS VM (`pmr-nsh-test`, set up once with `scripts/vm-setup.sh`), so
they never take the desktop's focus. `scripts/vm.sh` copies the checkout into the VM with rsync, runs the command
in its `nsh/` and copies `nsh/.shots/` back. `PMR_VM_DIR` names a separate VM-side copy, so parallel runs do not
overwrite each other; GUI runs (`--target`) take a lock and run one at a time.

```sh
PMR_VM_DIR=work/mine nsh/scripts/vm.sh 'nsh test tests/tabs.test.tsx'       # headless, from the repository root
PMR_VM_DIR=work/mine nsh/scripts/vm.sh 'nsh test App.test.tsx'
PMR_VM_DIR=work/mine nsh/scripts/vm.sh 'nsh test App.tsx --target macos < .shots/steps.txt'   # AppKit host
```

The headless tests (`App.test.tsx`, `tests/*.test.tsx`) open the real app or a harness with the real PDF crate,
generated PDFs (`tests/sample-pdf.ts`) and a stubbed backend; native functions such as `Keychain.get` are stubbed
per test. Steps files under `.shots/` drive the AppKit host and save screenshots there with
`await app.screenshot(".shots/<name>.png")`.

## Not ported yet

The layout-aware kernels (`pdf_math_fast`, `pdf_math_precise`), whole-document translation, the comparison
view, ChatGPT Subscription, the companion API, reading aids (bionic reading, TF-IDF emphasis), page crop,
pages per row and Fit Height (whose ⌘1 to ⌘3 and ⌘9 the tabs use until then), editable shortcuts, and the
Advanced, Performance and Experimental settings. PDF rendering and the Keychain are macOS-only; other
platforms need another renderer, such as PDFium, behind the same `Pdf` module.

## Findings so far

- The toolchain worked as documented: `nsh init --template mixed`, typed Rust ↔ TSX bindings generated from the
  Rust signatures, and headless tests that drive the real crate.
- Declaring `capabilities` denies everything not listed, including the app's own window; the headless runner
  did not catch the missing `windows` grant, the AppKit host did.
- Headless hosts have no data or cache directory. The crate falls back to `pdfmathreader-nsh/` in the
  system's temporary directory, and images there are outside the read grants, so headless runs log warnings
  about them.
- Paragraphs come from line geometry (gaps, font size changes, indentation) plus text rules. A page with only
  two lines gives too little to measure, so a quotation and its attribution can end up in one paragraph.
