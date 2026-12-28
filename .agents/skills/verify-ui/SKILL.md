---
name: verify-ui
description: Implement or verify UI behavior, layout, and accessibility changes using component tests and a look at the running UI.
---

# Verify a UI change

Choose the user action and visible outcome to verify, and cover it with colocated component
or hook tests. jsdom has no layout: where a test depends on scrolling or measured sizes, set
`scrollTop`, rects, and scroll events the way the browser would.

## Smoke test

`frontend/e2e/` holds one smoke test, not a feature suite; do not add specs for a UI change.
Read `docs/development.md#ci-and-end-to-end-tests` and `frontend/playwright.config.ts` when
it needs attention. It starts its own backend and Vite servers on ports 18090 and 18091 with
temporary data and stand-in services; do not point it at a user's dataset or at real model,
ComfyUI, or training servers. From `frontend/`, run it with `npm run test:e2e`, installing
the configured Chromium only if it is missing. Follow `AGENTS.md` for the required final checks.

## Visible checks

Inspect the changed screen in a browser, including keyboard and focus behavior when the
changed control is interactive. Check the relevant loading, empty, error, or recovery
state when the change affects it; a screenshot of the success state cannot verify these.

Use accessible roles, names, and user actions in assertions where possible.
Verify UI changes keep Zustand store selectors granular (`Gallery.test.tsx` card re-render
guard), route dialogs through `DialogShell` / `OverlayHost`, keep `Command` palette and
toolbar state consistent, and keep Review free of editor code (sharing only `MediaStage`).
For moved controls or changed retention behavior, review the related user-guide wording.
Report what was observed directly, which tests ran, and any unavailable UI inspection.
