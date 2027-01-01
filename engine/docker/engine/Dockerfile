# The image of the ProvEx Engine as an agent of the platform (#114, design/ADR-C07 D5). Build it
# with `just engine-image`, from the root of the repository. The final image holds the engine's
# binary and the CA certificates only: no shell, no package manager, no toolchain. Project code runs
# in the step images, never here (ADR-C05). #119 adds the Engine API and the health check.
FROM rust:1.97-alpine3.23@sha256:c4a364ddbf684fe038e6fa6a4f25b30c8dc85247423e0e660676ece0d17be4a2 AS build

# C and C++ for the tree-sitter grammars and aws-lc. The binary is static (musl).
RUN apk add --no-cache ca-certificates cmake g++ make musl-dev perl

WORKDIR /src
COPY . .
# The checked queries come from .sqlx, not from a database.
ENV SQLX_OFFLINE=true
# Parallel compiler processes: a small Docker machine runs out of memory with one per CPU.
ARG CARGO_BUILD_JOBS=4
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p aegis-cli --bin aegis-local \
 && install -D -m 0755 target/release/aegis-local /out/aegis-local

FROM scratch
# The version of the Cargo workspace; engine/scripts/build-engine-image.sh reads it there.
ARG ENGINE_VERSION
LABEL sdlc.agent.adapter="provex-engine" \
      sdlc.agent.version="${ENGINE_VERSION}"
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/aegis-local /usr/local/bin/aegis-local
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/aegis-local"]
