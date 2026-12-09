# Flow production runbook

Tools live here in `tools/` (in git). Data lives in `outputs/` (not in git): manifests, batches, queue/queue.json, episode folders.
Run tools from `outputs/`, e.g. `python3 ../tools/queue.py status`.

## Daily clip run (Mon–Sat 09:06, Sun 19:06 Lagos; each run books the next)
1. flow_connect (retry once). `queue.py status`, `queue.py plan`.
2. flow_batch_start(file, only) for each planned batch, one at a time. `queue.py mark <batch_id>` after each.
3. QA every clip: `ffmpeg -i X.mp4 -vf "fps=3,scale=400:-1,tile=4x3" -frames:v 1 grid.jpg`. The key action must match the prompt; redo wrong ones the same day (reserve).
4. When an episode's clips are done: `queue.py finals <ep>`; check redo files landed in final/.

## Credits
- 50 a day, only if a clip was made the day before. Never let a day pass without one clip.
- Since Dec 9 2026: Veo 3.1 - Lite, 8s, 10 credits (default for clips; mute its audio). Omni 1.2 Flash: 4s only, 12 credits, blocks more (kids). Images are free. Reserve: see queue.json reserve_left.

## Stills
- Several manifests back to back: a chain file `{"chain": ["outputs/manifests/a.json", ...]}` passed to flow_batch_start.
- After a stills batch: re-run failed items with only=[...]; `queue.py post_stills <ep>`; check sizes (2752x1536 / 1536x2752); contact sheets with `sheet.py`.
- If Flow's 2K upscaler fails, items fall back to 1K; re-pull later with download items ({"label","type":"download","sizes":["2K"]}) and `swap2k.py <dir>`.

## Known Flow issues
- Start-slot bug: fixed in code (animateFromTileVerified).
- "What's new" dialog blocks clicks: fixed (src/browser/popups.js).
- Ratio is a dropdown since Dec 2026: fixed (pickRatioDropdown). A ratio it can't set now fails the item.
- Redos never overwrite: they save as <label>_<timestamp>.<ext>; swap by hand.
- "No new media appeared" but it's in Flow: flow_download_latest with project_name.
- "Job already in progress" / "Browser not connected": cancel batch, flow_queue_reset, flow_connect, restart.
- Policy blocks: people in fire, someone sinking underwater, kids in frame ("related to minors"), near-nudity. Don't retry blocked clips; they stay stills.
