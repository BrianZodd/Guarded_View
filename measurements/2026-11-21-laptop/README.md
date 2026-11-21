# Latency measurement, 21 Nov 2026 (WBS 15.3)

Run by Amaurys Rodriguez on his Windows laptop (device 960QFG, built-in webcam), Microsoft Edge 157,
build `e8bc038`, `?demo=measure`, phase calibration, NUM_VIEWERS 1, face threshold 0.5, tick 2000 ms.

| File | What it is |
|---|---|
| `one-viewer.json` | Export after "1 authorised viewer" (48 ticks), 13:49 UTC |
| `one-viewer-then-nobody.rebuilt.json` | The same session after "Nobody in front of the screen" (48 + 27 ticks), 13:51 UTC. Rebuilt from the export's text; its saved summary was replaced by a note, and the scorer recomputes it from the ticks |
| `phone-pointed.json` | Second session, "Phone pointed at the screen" (39 ticks), 13:53 UTC |
| `phone-pointed-then-two-people.json` | The second session after "2 people in view" (42 + 18 ticks), 14:02 UTC |
| `combined.json` | Both sessions in one file (135 ticks); session 2 ticks renumbered 76 to 135, gaps kept as recorded |
| `combined.score.json` | `npm run measure:score -- measurements/2026-11-21-laptop/combined.json` |
| `phone-pointed-with-recording-check.rebuilt.json` | Third session, 21:19 UTC: "Phone pointed at the screen" with NO_EXT_RECORDING in the measured set (35 ticks). Rebuilt from the export's text like the nobody file |
| `phone-pointed-with-recording-check.score.json` | `npm run measure:score` on that file |

Results, face detector only (from `combined.score.json`):

- NFR-01: 135 of 135 decisions within 2 s (100%); median 20 ms, p95 35 ms, max 63 ms.
- NFR-02: 131 tick gaps, median 2025 ms, p95 2044 ms, max 2069 ms; none over 3000 ms. No errors.
- One viewer: 48 ALLOW (0 false rejects). Two people: 18 DENY (0 false accepts). Nobody: 27 UNKNOWN, all concealed.
- Phone pointed, first two attempts: not scored. NO_EXT_RECORDING was not in the measured set, so the 42 ticks only checked NUM_VIEWERS (all ALLOW, one face).

Results with NO_EXT_RECORDING (from `phone-pointed-with-recording-check.score.json`, 35 ticks, phone pointed at the screen throughout):

- The object detector ran on every check with a camera picture (34) and reported no object at all, not even a person, although a face was found on 29 of them. The phone was never detected: 30 ALLOW, 0 DENY, 5 UNKNOWN (no face or the camera still starting), so the photo stayed on screen on 30 of 35 checks.
- NFR-01: 34 of 35 decisions within 2 s (97.1%); median 97 ms, p95 148 ms. The exception is the first check with a picture, 4048 ms, while the detectors loaded.
- NFR-02: 34 gaps, median 2105 ms; one gap of 6064 ms right after that first check, every other gap at most 2158 ms.
- To investigate (detector owners): why EfficientDet-Lite0 returns nothing on this laptop (GPU delegate, input frame, or model file), and loading the detectors before the first timed check.
- NFR-10: not measured. No change was marked, so the export has no change-to-conceal or change-to-restore time.

Calibration on a laptop only: observed rates, not held-out validation, and not the phone run (Stage R).
