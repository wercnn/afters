"""The only module that talks to object storage (S3 API: local Supabase or Cloudflare R2)."""
import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.config import env


def client():
    return boto3.client(
        "s3",
        endpoint_url=env("S3_ENDPOINT"),
        region_name=env("S3_REGION", "auto"),
        aws_access_key_id=env("S3_ACCESS_KEY_ID"),
        aws_secret_access_key=env("S3_SECRET_ACCESS_KEY"),
        # Checksums only when the API requires them: newer boto3 adds them by default, and S3-compatible
        # stores such as R2 don't accept every algorithm (the web side does the same, web/lib/storage.ts).
        config=Config(
            signature_version="s3v4", s3={"addressing_style": "path"},
            request_checksum_calculation="when_required", response_checksum_validation="when_required",
        ),
    )


def bucket() -> str:
    return env("S3_BUCKET")


def ensure_bucket() -> None:
    """Create the bucket if missing (local dev only; R2 buckets are made in the dashboard)."""
    c = client()
    names = {b["Name"] for b in c.list_buckets().get("Buckets", [])}
    if bucket() not in names:
        c.create_bucket(Bucket=bucket())


def put_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
    client().put_object(Bucket=bucket(), Key=key, Body=data, ContentType=content_type)


def get_bytes(key: str) -> bytes:
    return client().get_object(Bucket=bucket(), Key=key)["Body"].read()


def exists(key: str) -> bool:
    try:
        client().head_object(Bucket=bucket(), Key=key)
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise
    return True


def delete(key: str) -> None:
    client().delete_object(Bucket=bucket(), Key=key)


def delete_keys(keys: list[str]) -> None:
    """Delete many objects, one request each. (Batch DeleteObjects is refused by the local Supabase S3 endpoint.)"""
    for key in keys:
        delete(key)


def put_file(key: str, path: str, content_type: str = "application/octet-stream") -> None:
    """Upload a file from disk. boto3's upload_file switches to multipart for big files."""
    client().upload_file(path, bucket(), key, ExtraArgs={"ContentType": content_type})


def list_keys(prefix: str) -> list[str]:
    keys: list[str] = []
    for page in client().get_paginator("list_objects_v2").paginate(Bucket=bucket(), Prefix=prefix):
        keys.extend(o["Key"] for o in page.get("Contents", []))
    return keys
