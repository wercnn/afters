import os
import uuid

import pytest
from botocore.exceptions import EndpointConnectionError

from app import storage


def test_put_get_roundtrip():
    try:
        storage.ensure_bucket()
    except EndpointConnectionError as e:
        # Skip only when S3 is unreachable, and never in CI.
        if os.environ.get("CI"):
            raise
        pytest.skip(f"local S3 unreachable: {e}")
    key = f"test/{uuid.uuid4()}.bin"
    storage.put_bytes(key, b"abc")
    try:
        assert storage.get_bytes(key) == b"abc"
    finally:
        storage.delete(key)
