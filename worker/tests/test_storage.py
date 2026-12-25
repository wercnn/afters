import uuid

import pytest

from app import storage


def test_put_get_roundtrip():
    try:
        storage.ensure_bucket()
    except Exception as e:  # S3 unreachable or not configured
        pytest.skip(f"local S3 unavailable: {e}")
    key = f"test/{uuid.uuid4()}.bin"
    storage.put_bytes(key, b"abc")
    try:
        assert storage.get_bytes(key) == b"abc"
    finally:
        storage.delete(key)
