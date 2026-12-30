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
from dataforge.assets.edit_state import begin_edit
from dataforge.assets.probe.stills import video_frame_max_pixels_for_seconds
from dataforge.modules.captions.model_media import media_kind_max_pixels
from dataforge.modules.captions.operations.auto_caption import get_draft_caption_threshold
from dataforge.modules.system.gpu_memory import GpuProcessMemoryCache, service_ports
from dataforge.modules.training.fizgig import FizgigTrainer
from dataforge.modules.training.ostris import open_ostris_client
from dataforge.modules.training.ostris_trainer import OstrisTrainer
from dataforge.platform.comfy.client import open_comfy_client
from dataforge.platform.model_server.client import model_client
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
    "studio_failures",
    "studio_projects",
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
        tmp = self.enterContext(tempfile.TemporaryDirectory())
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

    def test_separate_contexts_keep_db_settings_and_claims_isolated(self) -> None:
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        ctx_a = create_context(db_path=Path(tmp) / "a.db")
        ctx_b = create_context(db_path=Path(tmp) / "b.db")
        self.addCleanup(ctx_a.db.close_all_connections)
        self.addCleanup(ctx_b.db.close_all_connections)
        ctx_a.init_storage()
        ctx_b.init_storage()
        media = Path(tmp) / "sample.png"

        ctx_a.db.set_preference("scoped_key", "scoped_value")
        ctx_a.settings.update(AppSettingsUpdate(draft_caption_threshold=777))
        with ctx_a.claims.claim([media], "render"):
            self.assertTrue(ctx_a.claims.is_claimed(media))
            self.assertFalse(ctx_b.claims.is_claimed(media))

        self.assertEqual(ctx_a.db.get_preference("scoped_key"), "scoped_value")
        self.assertEqual(ctx_a.settings.effective().draft_caption_threshold, 777)
        self.assertIsNone(ctx_b.db.get_preference("scoped_key"))
        self.assertNotEqual(ctx_b.settings.effective().draft_caption_threshold, 777)

    def test_get_context_dependency_injects_app_state_context(self) -> None:
        tmp = self.enterContext(tempfile.TemporaryDirectory())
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
        tmp = self.enterContext(tempfile.TemporaryDirectory())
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
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        ctx_a = create_context(db_path=Path(tmp) / "a.db")
        ctx_b = create_context(db_path=Path(tmp) / "b.db")
        self.addCleanup(ctx_a.db.close_all_connections)
        self.addCleanup(ctx_b.db.close_all_connections)

        for attr in (
            "revisions",
            "trash",
            "media_cache",
            "thumbnails",
            "colors",
            "favorites",
            "watch",
        ):
            self.assertIsNot(getattr(ctx_a, attr), getattr(ctx_b, attr), attr)

        self.assertIs(ctx_a.thumbnails._media_cache, ctx_a.media_cache)
        self.assertIs(ctx_b.thumbnails._media_cache, ctx_b.media_cache)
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

    def test_db_saved_settings_and_trash_reach_clients_and_services(self) -> None:
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        ctx = create_context(db_path=Path(tmp) / "overrides.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()
        ctx.settings.update(
            AppSettingsUpdate(
                vision_base_url="http://127.0.0.1:19101/v1",
                vision_api_key="db-key",
                vision_model="db-vision-model",
                comfy_base_url="http://127.0.0.1:19102",
                draft_caption_threshold=321,
                image_max_pixels=250_000,
                video_frame_max_pixels=180_000,
                ai_toolkit_base_url="http://127.0.0.1:19103",
                fizgig_base_url="http://127.0.0.1:19104",
            )
        )
        eff = ctx.settings.effective()

        with patch.dict("os.environ", {}, clear=True):
            with (
                patch("openai.DefaultHttpxClient"),
                patch("openai.OpenAI") as mock_openai,
            ):
                with model_client(eff) as vision_client:
                    self.assertIs(vision_client, mock_openai.return_value)
                kwargs = mock_openai.call_args.kwargs
                self.assertEqual(kwargs["base_url"], eff.vision_base_url)
                self.assertEqual(kwargs["api_key"], "db-key")

            with patch("httpx.Client") as mock_httpx:
                with open_comfy_client(1.0, settings=eff):
                    pass
                self.assertEqual(mock_httpx.call_args.kwargs["base_url"], eff.comfy_base_url)

            self.assertEqual(get_draft_caption_threshold(eff), 321)
            self.assertEqual(media_kind_max_pixels("image", settings=eff), 250_000)
            self.assertEqual(video_frame_max_pixels_for_seconds(None, settings=eff), 180_000)

            fizgig = FizgigTrainer(settings=ctx.settings)
            self.assertEqual(fizgig._base_url(), "http://127.0.0.1:19104")
            ostris = OstrisTrainer(settings=ctx.settings)
            ostris_eff = ostris._effective()
            self.assertIsNotNone(ostris_eff)
            with patch("httpx.Client") as mock_httpx:
                with open_ostris_client(1.0, settings=ostris_eff):
                    pass
                self.assertEqual(mock_httpx.call_args.kwargs["base_url"], "http://127.0.0.1:19103")

            fizgig_adapter = ctx.training.trainers["fizgig"]
            ostris_adapter = ctx.training.trainers["ai_toolkit"]
            assert isinstance(fizgig_adapter, FizgigTrainer)
            assert isinstance(ostris_adapter, OstrisTrainer)
            self.assertIs(fizgig_adapter._settings, ctx.settings)
            self.assertIs(ostris_adapter._settings, ctx.settings)
            self.assertIs(ctx.system._gpu_cache._settings, ctx.settings)
            cache = GpuProcessMemoryCache(settings=ctx.settings)
            assert cache._settings is not None
            ports = service_ports(cache._settings.effective())
            self.assertEqual(
                ports,
                {
                    19101: "Vision server",
                    19102: "ComfyUI",
                    19103: "AI-Toolkit",
                    19104: "Fizgig",
                },
            )

        self.assertIs(ctx.changes.trash, ctx.trash)

    def test_running_folders_tracks_only_running_jobs_and_wires_watch_service(self) -> None:
        from dataforge.engine.model import Job
        from dataforge.library.watch import watch_key

        tmp = self.enterContext(tempfile.TemporaryDirectory())
        ctx = create_context(db_path=Path(tmp) / "watch_busy.db")
        self.addCleanup(ctx.db.close_all_connections)
        ctx.init_storage()

        running_folder = str((Path(tmp) / "Active").resolve())
        queued_folder = str((Path(tmp) / "Queued").resolve())
        done_folder = str((Path(tmp) / "Done").resolve())
        with ctx.engine._lock:
            ctx.engine._jobs["j-run"] = Job(
                id="j-run", folder=running_folder, job_type="auto_caption", status="running"
            )
            ctx.engine._jobs["j-queue"] = Job(
                id="j-queue", folder=queued_folder, job_type="auto_caption", status="queued"
            )
            ctx.engine._jobs["j-done"] = Job(
                id="j-done", folder=done_folder, job_type="auto_caption", status="completed"
            )

        self.assertEqual(ctx.engine.running_folders(), {running_folder})
        self.assertEqual(ctx.watch._busy_folders(), {watch_key(running_folder)})
        folder = Path(tmp) / "media"
        folder.mkdir()
        media = write_image(folder, "frame.png")
        with ctx.claims.claim([media], "edit"):
            with ctx.changes.begin(paths=[media], activity="edit") as change:
                self.assertIs(change.trash_service, ctx.trash)
                with patch(
                    "dataforge.assets.edit_state.adopt_if_replaced", return_value=False
                ) as mock_adopt:
                    begin_edit(media, claims=ctx.claims, change=change)
                    self.assertIs(mock_adopt.call_args.kwargs["trash"], ctx.trash)


class AppContextLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_startup_and_shutdown_run_storage_engine_and_feeds(self) -> None:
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

        tmp = self.enterContext(tempfile.TemporaryDirectory())
        feeds = AppFeeds(
            prune_cache=stub_prune,
            external_jobs=lambda: stub_feed("external"),
            folder_watch=lambda: stub_feed("folder"),
            preset_watch=lambda: stub_feed("preset"),
            service_status=lambda: stub_feed("service"),
            retention=lambda: stub_feed("retention"),
        )
        ctx = create_context(db_path=Path(tmp) / "life.db", feeds=feeds)
        self.addCleanup(ctx.db.close_all_connections)

        with (
            patch("dataforge.app.context.configure_logging"),
            patch("dataforge.app.context.write_logs_to"),
        ):
            await ctx.startup()
            await asyncio.sleep(0.05)

            self.assertTrue(ctx.feeds.running)
            with ctx.events.subscribe() as sub:
                ctx.events.publish({"type": "heartbeat"})
                self.assertEqual(await sub.next_event(1.0), {"type": "heartbeat"})

            await ctx.shutdown()

        self.assertFalse(ctx.feeds.running)
        self.assertEqual(
            set(started), {"prune", "external", "folder", "preset", "service", "retention"}
        )
        self.assertEqual(set(cancelled), {"external", "folder", "preset", "service", "retention"})


if __name__ == "__main__":
    unittest.main()
