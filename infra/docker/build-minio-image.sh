#!/usr/bin/env bash
# Build the local MinIO image used by the local compose stack.
#
# The community edition has no published image to pull, so the image is compiled from source once
# and reused. The build is skipped when the image already exists; pass --force to rebuild.
set -euo pipefail

IMAGE="${GREENTEST_MINIO_LOCAL_IMAGE:-greentest-minio:local}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Buildx records its activity state under $HOME, which is read-only on some locked-down hosts.
mkdir -p "${HOME}/.docker/buildx/activity" 2>/dev/null || true
if [ -z "${BUILDX_CONFIG:-}" ] && [ ! -w "${HOME}/.docker/buildx/activity" ]; then
    BUILDX_CONFIG="$(mktemp -d)"
    export BUILDX_CONFIG
    echo "Buildx state is not writable under \$HOME, using ${BUILDX_CONFIG}"
fi

if [ "${1:-}" != "--force" ] && docker image inspect "${IMAGE}" >/dev/null 2>&1; then
    echo "MinIO image ${IMAGE} is already built"
    exit 0
fi

echo "Building MinIO image ${IMAGE} from source (this compiles MinIO and takes a few minutes)"
docker build --file "${SCRIPT_DIR}/Dockerfile.minio" --tag "${IMAGE}" "${SCRIPT_DIR}"
echo "Built ${IMAGE}"
