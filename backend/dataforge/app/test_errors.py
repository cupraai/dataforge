from __future__ import annotations

import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.testclient import TestClient
from pydantic import BaseModel

from dataforge.app.errors import domain_error_handler, validation_error_handler
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.errors import folder_not_found
from dataforge.engine.manager import JobUndoError
from dataforge.modules.captions.files import CaptionConflictError
from dataforge.modules.editing.fill.chain import FillUnavailableError
from dataforge.platform.errors import (
    ConflictError,
    DomainError,
    InvalidInputError,
    NotFoundError,
    StorageError,
    UnavailableError,
)


def _error_app() -> FastAPI:
    app = FastAPI()
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(DomainError, domain_error_handler)

    @app.get("/folder-missing")
    def missing() -> None:
        raise folder_not_found()

    @app.get("/busy")
    def busy() -> None:
        raise MediaBusyError(Path("photo.png"), "render")

    @app.get("/caption-conflict")
    def caption_conflict() -> None:
        raise CaptionConflictError("Caption changed")

    @app.get("/job-undo")
    def job_undo() -> None:
        raise JobUndoError("Cannot undo")

    @app.get("/fill-unavailable")
    def fill_unavailable() -> None:
        raise FillUnavailableError("Model missing")

    @app.get("/invalid")
    def invalid() -> None:
        raise InvalidInputError("Invalid folder name")

    @app.get("/not-found")
    def not_found() -> None:
        raise NotFoundError("Item missing")

    @app.get("/conflict")
    def conflict() -> None:
        raise ConflictError("Folder already exists")

    @app.get("/unavailable")
    def unavailable() -> None:
        raise UnavailableError("This folder can't be read right now.")

    @app.get("/storage")
    def storage() -> None:
        raise StorageError("Failed to delete folder")

    @app.get("/locked")
    def locked() -> None:
        raise DomainError("File is locked", kind="locked", headers={"X-Retry": "1"})

    class ValueBody(BaseModel):
        value: float

    @app.post("/validate")
    def validate(body: ValueBody) -> dict[str, float]:
        return {"value": body.value}

    return app


class DomainErrorHandlerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.api = TestClient(_error_app(), base_url="http://127.0.0.1")

    def test_coded_domain_errors_include_code_and_status(self) -> None:
        cases = (
            ("/folder-missing", 404, "folder_not_found", "Folder not found"),
            (
                "/busy",
                409,
                "media_busy",
                "photo.png is being edited. Try again when it finishes.",
            ),
            ("/caption-conflict", 409, "caption_conflict", "Caption changed"),
            ("/job-undo", 409, "job_undo_unavailable", "Cannot undo"),
            ("/fill-unavailable", 409, "fill_unavailable", "Model missing"),
        )
        for path, status, code, detail in cases:
            with self.subTest(path=path):
                response = self.api.get(path)
                self.assertEqual(response.status_code, status)
                self.assertEqual(response.json(), {"detail": detail, "code": code})

    def test_uncoded_domain_errors_emit_detail_only(self) -> None:
        cases = (
            ("/invalid", 400, "Invalid folder name"),
            ("/not-found", 404, "Item missing"),
            ("/conflict", 409, "Folder already exists"),
            ("/unavailable", 503, "This folder can't be read right now."),
            ("/storage", 500, "Failed to delete folder"),
        )
        for path, status, detail in cases:
            with self.subTest(path=path):
                response = self.api.get(path)
                self.assertEqual(response.status_code, status)
                self.assertEqual(response.json(), {"detail": detail})
                self.assertNotIn("code", response.json())

    def test_headers_are_forwarded(self) -> None:
        response = self.api.get("/locked")
        self.assertEqual(response.status_code, 423)
        self.assertEqual(response.headers.get("x-retry"), "1")
        self.assertEqual(response.json(), {"detail": "File is locked"})


if __name__ == "__main__":
    unittest.main()
