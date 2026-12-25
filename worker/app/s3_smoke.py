"""Put and get one object in the configured S3 store. Run: uv run python -m app.s3_smoke"""
import uuid

from app import storage


def main() -> None:
    storage.ensure_bucket()
    key = f"smoke/{uuid.uuid4()}.txt"
    payload = b"hello afters"
    storage.put_bytes(key, payload, "text/plain")
    got = storage.get_bytes(key)
    storage.delete(key)
    assert got == payload, "round-trip mismatch"
    print(f"ok: put/get {key} on {storage.bucket()}")


if __name__ == "__main__":
    main()
