# Target architecture: logged behavior changes

- **T2.6 (Decision #7)**: Timeline export now combines overlapping fade-in and fade-out using `min` instead of multiplying them, matching the preview for both picture and sound.
- **T2.6 (Decision #7)**: Timeline export sizing in the frontend (`exportSize` and `ExportDialog`) now caps preset long sides at 7680 px (before square orientation, matching the backend), and the file size estimate follows the capped dimensions.
- **T2.6 (User decision)**: Frontend timeline `placement()` now clamps scaled layer dimensions to `MAX_RENDER_DIMENSION` (15360 px), matching the backend render limit.
- **T2.6 (User decision)**: Backend timeline `placed_size` and `export_size` now round `.5` ties half-up (`floor(v + 0.5)`) instead of banker's rounding, matching JS `Math.round`, FFmpeg, and `size_fit.py`.
- **T2.6 (User decision)**: Frontend timeline `croppedSize()` now quantizes crop fractions to 6 decimals before even-truncation, matching the backend and FFmpeg `crop` filter arguments.
- **T3.1 (Section 5 parity)**: Server-side plans for `edit_captions`, `backup_captions`, and `restore_captions` now deduplicate shared-stem captions (matching `run_caption_job` runtime counts and Section 5), fixing the old client-side over-counting on same-stem siblings.
