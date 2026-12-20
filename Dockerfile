FROM node:24-trixie-slim AS web
WORKDIR /build
RUN npm install -g pnpm@12.29.0
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ .
COPY backend/openapi.json /backend/openapi.json
COPY docs/assets/knowtrace.png /docs/assets/knowtrace.png
RUN pnpm build

FROM rust:1.100.1-trixie AS server
ARG TARGETARCH
ARG KNOWTRACE_BUILD_COMMIT
ARG KNOWTRACE_REPOSITORY_URL=""
WORKDIR /build
COPY backend/build.rs backend/Cargo.toml backend/Cargo.lock backend/openapi.json ./
COPY backend/migrations/*.sql migrations/
COPY backend/src/ src/
COPY backend/notices/ notices/
COPY LICENSE NOTICE /
COPY --from=web /build/dist /frontend/dist
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,id=knowtrace-${TARGETARCH},target=/build/target \
    cargo build --release --locked && cp target/release/knowtrace /knowtrace

FROM debian:trixie-slim
WORKDIR /app
COPY --from=server /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV KNOWTRACE_DATA=/data KNOWTRACE_BIND=0.0.0.0:8000
RUN useradd -m -u 10001 knowtrace && install -d -m 750 -o knowtrace -g knowtrace /data && command -v setpriv
COPY --from=server /knowtrace /usr/local/bin/
COPY LICENSE NOTICE /usr/share/doc/knowtrace/
COPY --chmod=755 backend/entrypoint.sh /usr/local/bin/
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
EXPOSE 8000
CMD ["knowtrace"]
