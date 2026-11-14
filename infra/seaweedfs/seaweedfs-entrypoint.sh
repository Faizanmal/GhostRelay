#!/bin/sh
# Writes the S3 identity config from environment variables, then starts an all-in-one SeaweedFS
# server (master + volume + filer + S3 gateway). Development only.
set -eu
: "${S3_ACCESS_KEY:?S3_ACCESS_KEY is required}"
: "${S3_SECRET_KEY:?S3_SECRET_KEY is required}"
CONFIG=/tmp/s3.json
umask 077
cat > "$CONFIG" <<EOF
{
  "identities": [
    {
      "name": "ghostrelay-dev",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Admin", "Read", "List", "Tagging", "Write"]
    }
  ]
}
EOF
exec weed server \
  -dir=/data \
  -ip.bind=0.0.0.0 \
  -master.volumeSizeLimitMB=256 \
  -volume.max=20 \
  -s3 \
  -s3.port=8333 \
  -s3.config="$CONFIG"
