from __future__ import annotations

from fastapi.testclient import TestClient

from testing_fixtures import create_test_app, get_test_context, isolate_test_database

isolate_test_database()

context = get_test_context()
app = create_test_app(context)
# The request guard refuses TestClient's "testserver" host.
client = TestClient(app, base_url="http://127.0.0.1")
