"""Allow browser uploads to the R2 bucket from PUBLIC_APP_URL (CORS), through the S3 API.

Run via `make r2-cors` (loads .env.production). The R2 token is scoped to object read/write on one bucket,
so PutBucketCors may be refused; then this prints the JSON to paste in Cloudflare instead (R2 → bucket →
Settings → CORS policy). Nothing secret is printed.
"""
import json
import os
import sys

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError


def rules(origins: list[str]) -> list[dict]:
    # PUT: direct uploads (the browser sends Content-Type). GET/HEAD: thumbnails and downloads.
    return [{
        "AllowedOrigins": origins,
        "AllowedMethods": ["PUT", "GET", "HEAD"],
        "AllowedHeaders": ["content-type"],
        "ExposeHeaders": ["ETag"],
        "MaxAgeSeconds": 3600,
    }]


def main() -> int:
    origins = [o.strip().rstrip("/") for o in os.environ["PUBLIC_APP_URL"].split(",") if o.strip()]
    s3 = boto3.client(
        "s3", endpoint_url=os.environ["S3_ENDPOINT"], region_name=os.environ.get("S3_REGION", "auto"),
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"], aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )
    try:
        s3.put_bucket_cors(Bucket=os.environ["S3_BUCKET"], CORSConfiguration={"CORSRules": rules(origins)})
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "?")
        print(f"PutBucketCors refused ({code}); the token can't change bucket settings.", file=sys.stderr)
        print("Paste this in Cloudflare: R2 → your bucket → Settings → CORS policy → Edit:", file=sys.stderr)
        # The origin is written as a placeholder so no .env.production value is printed.
        print(json.dumps(rules(["<PUBLIC_APP_URL>"]), indent=2))
        return 1
    print(f"CORS set for {len(origins)} origin(s) from PUBLIC_APP_URL")
    return 0


if __name__ == "__main__":
    sys.exit(main())
