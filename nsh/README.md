# PDFMathReader on Native Shell (pilot)

A native client for PDFMathReader built with [Native Shell](https://nsh.dev) (NSH 0.10). It runs beside the
Electron app as a pilot, following NSH's own advice for teams coming from Electron: rebuild one important path
natively, keep the rest, and compare. Nothing outside `nsh/` changes how the Electron app works.

The path rebuilt here is the core reading loop: open a PDF, read its pages, and translate the page in view.

## Architecture

| Layer                                    | Where                              | What it does                                                                                                                                             |
| ---------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI (TSX on QuickJS, native AppKit views) | `App.tsx`, `src/`                  | Library, reader with a virtualized page list, translation panel, menus, drag and drop                                                                    |
| PDF engine (Rust nshm)                   | `ext/pdf-native/`                  | Imports documents by content hash, renders pages with Core Graphics to PNG, extracts lines with PDFKit and joins them into paragraphs, reads the outline |
| Backend (unchanged Node server)          | `backend/serve.mjs` → `../server/` | The existing translation routes, providers and cache, started headless on a free `127.0.0.1` port behind a per-launch token                              |

The app spawns `node backend/serve.mjs` through NSH's `process` module and talks to `/api/translate-batch`
with the `x-preview-token` header. The backend exits when the app closes its standard input, so it never
outlives the app. `nsh.json` declares narrow capabilities: HTTP to `127.0.0.1` only, `node` as the only
executable, files in the app's own data and cache directories, the open panel and one window.

## Running

```sh
brew install longbridge/tap/nsh   # the nsh CLI (not Homebrew's unrelated `nsh` shell)
bun install                       # the backend's dependencies, at the repository root
nsh run nsh                       # from the repository root: builds the Rust crate and opens the app
```

Open a PDF with **Open PDF…** (⌘O), by dropping it on the window, or from the recent list. The first run
compiles the crate and the macOS development host, which takes a minute or two.

Translation uses the backend's default service: `OPENAI_API_KEY` from the environment when set, otherwise
the free service. To use a backend that is already running, store
`{"origin":"http://127.0.0.1:<port>","token":"<token>"}` under the `backend` storage key.

## Testing

```sh
cd nsh
nsh check .   # TypeScript and cargo check
nsh test .    # the crate's Rust tests, then App.test.tsx headless
```

The headless tests open the real app with the real PDF crate. They pick a generated PDF
(`tests/sample-pdf.ts`) and stub the backend's HTTP. `nsh test App.tsx --target macos` runs steps from
standard input on the AppKit host, which also starts the real backend.

## What the pilot covers, and what it does not

Covered: the library, opening by panel, drop or Finder, crisp page rendering at the screen's pixel density,
zoom, the current page, paragraph extraction, batch translation into eight languages with per-page caching,
error display, and menus with shortcuts.

Not yet ported from the Electron app: layout-aware kernels (`pdf_math_fast` and `pdf_math_precise`),
translations drawn over the page, annotations, search, outline and thumbnails in the UI, tabs, settings and
provider keys, the companion API, and the reading aids (bionic reading, TF-IDF emphasis). PDF rendering is
macOS-only (PDFKit and Core Graphics). Other platforms need another renderer, such as PDFium, behind the same
`Pdf` module.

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
