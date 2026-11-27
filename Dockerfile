FROM rust:1.85-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*
COPY web-livebar-rs/Cargo.toml ./
COPY web-livebar-rs/src ./src
RUN cargo build --release

FROM debian:bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/tiktok-livebar-rs /app/tiktok-livebar-rs
COPY web-livebar-rs/public /app/public
COPY tiktok-live-bar/LiveAssets/DJ_GIF /app/LiveAssets/DJ_GIF
EXPOSE 3000
CMD ["/app/tiktok-livebar-rs"]
