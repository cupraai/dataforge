from __future__ import annotations

import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from testing_fixtures import isolate_test_database, write_image

isolate_test_database()

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from dataforge.app.api.settings import router as settings_router
from dataforge.app.context import (
    AppContext,
    AppFeeds,
    create_context,
    get_context,
)
from dataforge.assets import claims
from dataforge.platform import db, events, settings
from dataforge.platform.context import current_context, set_current_context, use_context
from dataforge.platform.wire import AppSettingsUpdate

EXPECTED_TABLES = {
    "file_changes",
    "preferences",
    "jobs",
    "job_undo_records",
    "media_colors",
    "media_stars",
    "notifications",
    "video_project_versions",
    "video_project_grades",
    "video_project_drafts",
}

EXPECTED_INDEXES = {
    "idx_file_changes_folder_status",
    "idx_file_changes_volume_status",
    "idx_job_undo_records_job",
    "idx_jobs_folder",
    "idx_jobs_status",
    "idx_jobs_type",
    "idx_notifications_created",
    "idx_video_project_versions_project",
}


class AppContextIsolationTests(unittest.TestCase):
    def test_create_context_registers_and_creates_all_sqlite_tables(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = create_context(db_path=Path(tmp) / "isolated.db")
            self.addCleanup(ctx.db.close_all_connections)

            ctx.init_storage()

            with ctx.db.get_connection() as conn:
                tables = {
                    row[0]
                    for row in conn.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table'"
                    ).fetchall()
                }
                indexes = {
                    row[0]
                    for row in conn.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'index'"
                        " AND name NOT LIKE 'sqlite_%'"
                    ).fetchall()
                }

            self.assertEqual(tables, EXPECTED_TABLES)
            self.assertEqual(indexes, EXPECTED_INDEXES)

    def test_use_context_routes_module_facades_without_touching_default_context(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = create_context(db_path=Path(tmp) / "scoped.db")
            self.addCleanup(ctx.db.close_all_connections)
            ctx.init_storage()
            media = Path(tmp) / "sample.png"

            with use_context(ctx):
                db.set_preference("scoped_key", "scoped_value")
                settings.update_app_settings(AppSettingsUpdate(draft_caption_threshold=777))
                with claims.claim([media], "render"):
                    self.assertTrue(ctx.claims.is_claimed(media))
                    self.assertTrue(claims.is_claimed(media))

                self.assertEqual(ctx.db.get_preference("scoped_key"), "scoped_value")
                self.assertEqual(ctx.settings.effective().draft_caption_threshold, 777)

            self.assertIsNone(db.get_preference("scoped_key"))
            self.assertNotEqual(settings.effective_settings().draft_caption_threshold, 777)

    def test_get_context_dependency_injects_app_state_context(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx = create_context(db_path=Path(tmp) / "route.db")
            self.addCleanup(ctx.db.close_all_connections)
            ctx.init_storage()
            ctx.settings.update(AppSettingsUpdate(draft_caption_threshold=612))

            app = FastAPI()
            app.state.context = ctx
            app.include_router(settings_router, prefix="/api")

            @app.get("/probe")
            def probe(context: AppContext = Depends(get_context)) -> dict[str, bool]:
                return {"same": context is ctx}

            api = TestClient(app, base_url="http://127.0.0.1")
            self.assertEqual(api.get("/probe").json(), {"same": True})
            response = api.get("/api/settings")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["draft_caption_threshold"]["value"], 612)

    def test_each_context_owns_an_isolated_service_status_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx_a = create_context(db_path=Path(tmp) / "a.db")
            ctx_b = create_context(db_path=Path(tmp) / "b.db")
            self.addCleanup(ctx_a.db.close_all_connections)
            self.addCleanup(ctx_b.db.close_all_connections)

            eff = ctx_a.settings.effective().model_copy(
                update={"vision_base_url": "http://127.0.0.1:1234/v1", "vision_model": "qwen"}
            )
            ctx_a.service_status.record("vision", eff, reachable=True)
            ctx_b.service_status.record("vision", eff, reachable=False)

            self.assertEqual(ctx_a.service_status.status("vision", eff), "ready")
            self.assertEqual(ctx_b.service_status.status("vision", eff), "offline")

    def test_each_context_owns_isolated_platform_assets_and_library_services(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ctx_a = create_context(db_path=Path(tmp) / "a.db")
            ctx_b = create_context(db_path=Path(tmp) / "b.db")
            self.addCleanup(ctx_a.db.close_all_connections)
            self.addCleanup(ctx_b.db.close_all_connections)

            for attr in (
                "revisions",
                "comfy_gate",
                "trash",
                "media_cache",
                "thumbnails",
                "colors",
                "favorites",
                "watch",
            ):
                self.assertIsNot(getattr(ctx_a, attr), getattr(ctx_b, attr), attr)

            self.assertIs(ctx_a.thumbnails._active_media_cache(), ctx_a.media_cache)
            self.assertIs(ctx_b.thumbnails._active_media_cache(), ctx_b.media_cache)
            self.assertIs(ctx_a.snapshots._colors, ctx_a.colors)
            self.assertIs(ctx_a.snapshots._revisions, ctx_a.revisions)
            self.assertIs(ctx_b.snapshots._colors, ctx_b.colors)
            self.assertIs(ctx_b.snapshots._revisions, ctx_b.revisions)

            rev_a = ctx_a.revisions.next()
            rev_b = ctx_b.revisions.next()
            self.assertGreater(rev_a, 0)
            self.assertGreater(rev_b, 0)
            self.assertNotEqual(rev_a, ctx_a.revisions.next())

            ctx_a.watch.touch("tab-a", tmp)
            self.assertIn("tab-a", ctx_a.watch._watches)
            self.assertNotIn("tab-a", ctx_b.watch._watches)

            ctx_a.init_storage()
            ctx_b.init_storage()
            media = write_image(Path(tmp), "clip.png")
            trashed = Path(tmp) / "trashed.png"
            ctx_a.trash.remember_macos_trashed(media, trashed)
            self.assertEqual(len(ctx_a.trash._macos_trashed), 1)
            self.assertEqual(len(ctx_b.trash._macos_trashed), 0)

            # Direct DB isolation without ambient use_context().
            ctx_a.colors.remember_thumbnail_color(media, media)
            self.assertEqual(len(ctx_a.colors._remembered), 1)
            self.assertEqual(len(ctx_b.colors._remembered), 0)
            self.assertIn("clip.png", ctx_a.colors.folder_color_rows(Path(tmp)))
            self.assertEqual(ctx_b.colors.folder_color_rows(Path(tmp)), {})

            fav_dir = Path(tmp) / "fav"
            fav_dir.mkdir()
            ctx_a.favorites.add(str(fav_dir))
            self.assertIn(str(fav_dir.resolve()), ctx_a.favorites.get_paths())
            self.assertNotIn(str(fav_dir.resolve()), ctx_b.favorites.get_paths())


class AppContextLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_startup_and_shutdown_run_storage_engine_and_feeds(self) -> None:
        previous = current_context()
        started: list[str] = []
        cancelled: list[str] = []

        async def stub_feed(name: str) -> None:
            started.append(name)
            try:
                await asyncio.sleep(60)
            except asyncio.CancelledError:
                cancelled.append(name)
                raise

        def stub_prune() -> None:
            started.append("prune")

        with tempfile.TemporaryDirectory() as tmp:
            feeds = AppFeeds(
                prune_cache=stub_prune,
                external_jobs=lambda: stub_feed("external"),
                folder_watch=lambda: stub_feed("folder"),
                preset_watch=lambda: stub_feed("preset"),
                retention=lambda: stub_feed("retention"),
            )
            ctx = create_context(db_path=Path(tmp) / "life.db", feeds=feeds)
            self.addCleanup(ctx.db.close_all_connections)
            self.addCleanup(set_current_context, previous)

            with (
                patch("dataforge.app.context.configure_logging"),
                patch("dataforge.app.context.write_logs_to"),
            ):
                await ctx.startup()
                await asyncio.sleep(0.05)

                self.assertIs(current_context(), ctx)
                self.assertTrue(ctx.feeds.running)
                with events.subscribe() as sub:
                    ctx.events.publish({"type": "heartbeat"})
                    self.assertEqual(await sub.next_event(1.0), {"type": "heartbeat"})

                await ctx.shutdown()

            self.assertFalse(ctx.feeds.running)
            self.assertEqual(set(started), {"prune", "external", "folder", "preset", "retention"})
            self.assertEqual(set(cancelled), {"external", "folder", "preset", "retention"})


if __name__ == "__main__":
    unittest.main()
