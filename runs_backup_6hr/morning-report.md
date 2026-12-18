# Nightshift morning report

Generated 2026-12-18T01:54:36.239Z
Log: `2026-12-18T01-54-12.831Z-29785.log`

## Scout

- dependency: ok, 0 found
- github: ok, 3 found
- sonar: ok, 0 found

## Failed after all attempts (3)

- `github:3` Include total runtime and task counts at the top of runs/morning-report.md (A write into the memory store directory was refused: target is symlink. Nothing was written.)
- `github:2` Add a --help flag to src/cli.js (tirion --cd exited 1: is kept tirion: Resume with: tirion --resume sess_220cdb45c5cd7efd warning: stopped waiting at shutdown with memory extraction still pending; nothing was stopped by force warning: final session usage is unavailable (memory_extraction_incomplete); the termination signal requeste)
- `github:1` Add a --version flag to src/cli.js (tirion --cd exited 1: warning: could not close the session · its unfinished work is kept tirion: Resume with: tirion --resume sess_312c938fd360102f warning: stopped waiting at shutdown with memory extraction still pending; nothing was stopped by force warning: final session usage is unavailable (mem)

To queue one of these again: `npm run nightshift -- approve <task id>`
