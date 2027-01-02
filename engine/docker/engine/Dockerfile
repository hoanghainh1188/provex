# The image of the ProvEx Engine as an agent of the platform (design/ADR-C05 D1, ADR-C07 D5). Build it
# with `just engine-image`, from the root of the repository: that also builds the step images and
# names them here. The final image holds the engine, the ACI, git, the CA certificates and the list
# of the step images: no shell, no package manager, no toolchain. Project code runs in the step
# images, never here.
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
    cargo build --release --locked -p aegis-cli --bin aegis-local -p aegis-aci --bin aegis-aci \
 && install -D -m 0755 -t /out/usr/local/bin target/release/aegis-local target/release/aegis-aci

# git with the libraries it needs and nothing else: no script of a package runs, so none needs a
# shell. The package database stays, for the scanners that look for known vulnerabilities.
RUN mkdir -p /out/etc/apk \
 && cp -r /etc/apk/keys /etc/apk/repositories /out/etc/apk/ \
 && apk add --root /out --initdb --no-cache --no-scripts ca-certificates-bundle git

# Docker copies the owner of these folders into the empty volumes of a run.
RUN install -d -o 10001 -g 10001 /out/workspace /out/state

# For the engine, which cannot read the label of its own image.
ARG STEP_IMAGES
RUN test -n "$STEP_IMAGES" \
 && install -d /out/etc/provex \
 && printf '%s' "$STEP_IMAGES" > /out/etc/provex/step-images.json

FROM scratch
# The version of the Cargo workspace; engine/scripts/build-engine-image.sh reads it there.
ARG ENGINE_VERSION
# The step images by digest (ADR-C05 D2), from the same script. For the runner.
ARG STEP_IMAGES
LABEL sdlc.agent.adapter="provex-engine" \
      sdlc.agent.version="${ENGINE_VERSION}" \
      dev.provex.step-images="${STEP_IMAGES}"
COPY --from=build /out/ /
ENV PATH=/usr/local/bin:/usr/bin \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=2s --timeout=3s --start-period=5s --retries=60 \
  CMD ["/usr/local/bin/aegis-local", "health"]
# The runner sets no command.
ENTRYPOINT ["/usr/local/bin/aegis-local"]
CMD ["serve", "--mode", "governed"]
