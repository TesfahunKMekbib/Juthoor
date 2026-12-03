# "minio-tools": the MinIO server image (it has bash) plus the static `mc` client binary from the MinIO client image
# (which has no shell). Used only by the one-shot `minio-users` service. Both bases are pinned by digest.
FROM chainguard/minio-client@sha256:c5a94c0cb2eab48679e17eeae0fd9aeb359cc96ca220d4d2b5c7e0c1e1ee3b1e AS mc
FROM chainguard/minio@sha256:8cde9032435b9e5c99e2b19a72307e42ee733c8f7e00c918752a146564acae0e
COPY --from=mc /usr/bin/mc /usr/bin/mc
USER 65532:65532
