"""The isolation every backend test runs under."""

from __future__ import annotations

import asyncio
import unittest
from pathlib import Path

import httpx
import openai

from dataforge.platform.data_dir import data_dir
from testing_fixtures import isolate_test_database, refused_requests

isolate_test_database()


class RealRequestTests(unittest.TestCase):
    def test_a_real_request_is_refused_and_recorded(self) -> None:
        with self.assertRaises(httpx.ConnectError):
            httpx.get("http://127.0.0.1:1/models")

        # Taken back, or the runner would fail this test for making it.
        self.assertEqual(refused_requests.pop(), "GET http://127.0.0.1:1/models")

    def test_an_async_request_is_refused_too(self) -> None:
        async def fetch() -> None:
            async with httpx.AsyncClient() as client:
                await client.get("http://127.0.0.1:1/models")

        with self.assertRaises(httpx.ConnectError):
            asyncio.run(fetch())

        self.assertEqual(refused_requests.pop(), "GET http://127.0.0.1:1/models")

    def test_the_openai_client_is_refused_too(self) -> None:
        client = openai.OpenAI(base_url="http://127.0.0.1:1/v1", api_key="test", max_retries=0)

        with self.assertRaises(openai.APIConnectionError):
            client.models.list()

        self.assertEqual(refused_requests.pop(), "GET http://127.0.0.1:1/v1/models")

    def test_the_async_openai_client_is_refused_too(self) -> None:
        async def fetch() -> None:
            async with openai.AsyncOpenAI(
                base_url="http://127.0.0.1:1/v1", api_key="test", max_retries=0
            ) as client:
                await client.models.list()

        with self.assertRaises(openai.APIConnectionError):
            asyncio.run(fetch())

        self.assertEqual(refused_requests.pop(), "GET http://127.0.0.1:1/v1/models")

    def test_a_mocked_transport_still_answers(self) -> None:
        transport = httpx.MockTransport(lambda _request: httpx.Response(204))
        with httpx.Client(transport=transport) as client:
            self.assertEqual(client.get("http://comfy.test/").status_code, 204)

        self.assertEqual(refused_requests, [])


class DataFolderTests(unittest.TestCase):
    def test_the_app_keeps_its_files_in_a_temporary_folder(self) -> None:
        from dataforge.assets.media_cache import get_thumbnail_cache_dir
        from dataforge.modules.editing.fill.chain import results_root
        from dataforge.platform.data_dir import data_path

        folder = data_dir()

        self.assertNotEqual(folder, Path(__file__).resolve().parent / "data")
        for path in (
            data_path("dataforge.db", "DATAFORGE_DB_PATH"),
            get_thumbnail_cache_dir(),
            results_root(),
        ):
            self.assertTrue(path.is_relative_to(folder), path)


if __name__ == "__main__":
    unittest.main()
