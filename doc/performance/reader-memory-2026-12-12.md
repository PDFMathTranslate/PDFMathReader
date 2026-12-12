# PDF reader memory and responsiveness

Both production builds used the working tree at `7e5525c`, including the same
pre-existing annotation export edits. All builds, checks and measurements ran
in a disposable Tart clone of `tahoe-base` with macOS 26.6.2 on Apple silicon,
two virtual CPUs, 5 GiB of memory and Electron 44.5.1.

## Opening a PDF

The synthetic PDF had 120 text pages and a 48 MiB unused stream to isolate the
cost of moving a large file through the app. Its total size was 50,503,112 bytes.
Each route used five fresh profiles per build, alternating the order of the
builds. The table shows medians. The peak includes the first 1.2 seconds after
the reader became ready.

| Route              | Original peak | Revised peak | Change | Original ready | Revised ready |
| ------------------ | ------------: | -----------: | -----: | -------------: | ------------: |
| Desktop file queue |   1,161.5 MiB |    794.9 MiB | −31.6% |         928 ms |        790 ms |
| Recents tile       |   1,199.5 MiB |    801.9 MiB | −33.1% |         633 ms |        606 ms |
| File input         |   1,016.7 MiB |    804.4 MiB | −20.9% |         707 ms |        638 ms |

All 30 runs produced the same first-page canvas PNG hash. Selecting a native
file through the input opened the correct path in the existing blank reader.
The renderer called `File.arrayBuffer()` once per selection in the original
build and zero times in the revised build.

## Repeated use of one window

Each build ran two five-document sessions per route. The five files had
different paths and different content hashes. Changing one byte in the
unused stream kept their rendered pages identical. Each open checked the
document path, Recents entry, page count and first-page hash. Each close
checked for an empty reader and zero resident canvas bytes.

| Route              | Original after fifth close | Revised after fifth close | Change |
| ------------------ | -------------------------: | ------------------------: | -----: |
| Desktop file queue |                1,261.5 MiB |                 650.5 MiB | −48.4% |
| File input         |                  966.5 MiB |                 770.6 MiB | −20.3% |

The table uses the last 400 ms of a 1.1-second wait after the empty reader
returned, then takes the median across sessions. The original desktop route
kept five complete PDF buffers in the annotation source map after the fifth
close, totaling 240.8 MiB. The revised reader cleared the source map and
delivery tickets on every close. Those buffers contribute to the process
footprint, so the two measurements overlap.

## Scanned pages

Each run opened a 526-page PDF containing 1600 × 2200 grayscale scans and
made 42 moves. The reader stepped from page 1 to 13 and back, jumped forward
in four-page increments through page 36, stepped back to 32, then returned
via pages 28, 20, 12, 4 and 1. Every target rendered at the full 2× display
ratio. The first-page PNG hash matched before and after each round trip.

The first five runs per build showed slower jumps back. Six further runs
per build tested this finding alongside a larger cache, using every ordering
of the three builds. The larger cache used more memory without consistently
improving navigation. The tables pool all 11 runs each of the original and
revised builds, excluding the experimental cache.

| Median across runs                  |    Original |     Revised |
| ----------------------------------- | ----------: | ----------: |
| Peak during the entire run          | 1,715.0 MiB | 1,696.0 MiB |
| Average during navigation           | 1,209.5 MiB | 1,157.0 MiB |
| Settled after returning to page one | 1,193.3 MiB | 1,004.2 MiB |
| Estimated decoded images at rest    |   322.3 MiB |    94.0 MiB |
| Time to open the scan               |      683 ms |      710 ms |

Rapid navigation peaks varied substantially and overlapped. At rest, the
revised reader retained seven decoded scan pages instead of 24. It kept
14 during navigation. The estimate uses page-local bitmap dimensions or
typed-array lengths and excludes shared resources. The displayed canvases
had the same backing size in both builds.

| Move          | Moves per build | Original median | Revised median | Original p90 | Revised p90 |
| ------------- | --------------: | --------------: | -------------: | -----------: | ----------: |
| Next page     |             132 |         16.7 ms |        16.9 ms |      27.7 ms |     31.3 ms |
| Previous page |             176 |            0 ms |           0 ms |         0 ms |        0 ms |
| Jump ahead    |              99 |         79.1 ms |        77.0 ms |     145.6 ms |    120.3 ms |
| Jump back     |              55 |         47.8 ms |        45.0 ms |      95.5 ms |     99.8 ms |

Frame times use the renderer clock from issuing the move to the first frame
presentation at the destination. Zero means the page was already painted.
Settled memory uses the final 400 ms of a 2.2-second pause.

## Measurement

The sampler summed macOS physical footprint (`ri_phys_footprint`) for Electron
and its descendant processes roughly every 20–22 ms. Shared resources can
count more than once and short spikes can fall between samples. These are
comparisons of the two app builds on synthetic workloads. The guest used
manual translation, reduced motion, zoom 1, a single column and the sidebar.
There was no forced garbage collection.

Opening time runs from the desktop delivery, tile click or file selection
until the reader reports a painted page and opening has finished. Polling
every 40 ms limits the precision of small timing differences.

## Regression checks

The production build, Prettier and ESLint passed. The automated suite passed
637 tests and skipped two Windows integration checks on macOS.

All 15 desktop checks passed, including the 1,000-page stress test, scan
thumbnails, file input and export, editing and undo, tab restoration,
text selection, zoom, cropping, service mode and resource use. The performance
check now expects the existing 32 MiB bitmap limit. It previously expected
64 MiB.

Three other desktop scripts failed on the starting build as well. Separate
guest-only checks used the current annotation menus, window close behavior
and reader task API. They verified native annotation persistence, independent
readers and directional translation prefetch. These checks are separate from
the 15 desktop checks above.
