#!/usr/bin/env bash
# Scans the stack's images for HIGH/CRITICAL vulnerabilities (plan arch-microservices section 5.4, T9/T11).
# Socket-free: each image is exported with `docker save` to a temp .tar, and a digest-pinned Trivy container reads that
# tar from a read-only bind mount. The Docker socket is never mounted into any container. Trivy downloads its
# vulnerability database over the network (cached in the temp folder, deleted at the end). The scanner runs as YOUR
# uid, so everything it writes can be deleted by you. Needs about 2x the largest image in free space under /tmp. Run from backend/:
#   bash scripts/scan-images.sh                  scans the juthoor/*:local images (build them first) and every image pinned by digest in compose.yml
#   bash scripts/scan-images.sh IMAGE...         scans exactly these images
#   UNFIXED=0 bash scripts/scan-images.sh        hide findings that have no fixed version yet
#   SHOW=1 bash scripts/scan-images.sh           also print the full findings tables (package, CVE, fixed version)
# Exit code 1 if any image has a HIGH or CRITICAL finding (so CI can gate on it), 0 otherwise.
set -euo pipefail

TRIVY='aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36'
cd "$(dirname "$0")/.."

if [ "$#" -gt 0 ]; then
  IMAGES=("$@")
else
  IMAGES=(juthoor/api-gateway:local juthoor/activity-service:local juthoor/verification-service:local juthoor/kafka:local juthoor/minio-tools:local juthoor/mongo:local)
  while IFS= read -r ref; do IMAGES+=("$ref"); done < <(grep -ohE '[a-z0-9./_-]+@sha256:[0-9a-f]{64}' compose.yml | sort -u)
fi

WORK="$(mktemp -d /tmp/juthoor-scan.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/cache"
IGNORE=()
[ "${UNFIXED:-1}" = 0 ] && IGNORE=(--ignore-unfixed)
FAILED=0

for image in "${IMAGES[@]}"; do
  name="$(printf '%s' "$image" | tr -c 'a-zA-Z0-9\n' '_' | cut -c1-60)"
  docker save "$image" -o "$WORK/$name.tar"
  ok=0
  for attempt in 1 2 3; do # the vulnerability and Java databases are downloaded; the network may hiccup
    if docker run --rm --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
      -v "$WORK/$name.tar:/scan/image.tar:ro" -v "$WORK/cache:/cache" -e TRIVY_CACHE_DIR=/cache \
      "$TRIVY" image --quiet --input /scan/image.tar --severity HIGH,CRITICAL --scanners vuln --timeout 20m \
      "${IGNORE[@]}" --format table >"$WORK/$name.txt" 2>"$WORK/$name.err"; then ok=1; break; fi
  done
  if [ "$ok" != 1 ]; then echo "scan failed for $image" >&2; cat "$WORK/$name.err" >&2; exit 2; fi
  rm -f "$WORK/$name.tar"
  echo "=== $image"
  # One "Total:" line per scanned target (OS packages, each Go binary, ...): add them up.
  summary="$(awk '/Total:/ { gsub(/[(),]/, ""); h += $4; c += $6 } END { printf "HIGH=%d CRITICAL=%d", h, c }' "$WORK/$name.txt")"
  echo "$summary"
  if [ "$summary" != "HIGH=0 CRITICAL=0" ]; then
    FAILED=1
    if [ "${SHOW:-0}" = 1 ]; then cat "$WORK/$name.txt"; fi
  fi
done
exit "$FAILED"
