FROM debian:bookworm-slim AS tools
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates bzip2
FROM tools AS LTC
RUN curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 https://download.litecoin.org/litecoin-0.21.5.8/linux/litecoin-0.21.5.8-x86_64-linux-gnu.tar.gz -o /tmp/core && \
    echo '43200c9f9d65ebc126ea5833ca9429e144c4b3273da6bb9f4e89fd7450ab1be9  /tmp/core' | sha256sum -c - && \
    tar xzf /tmp/core --strip-components=2 -C /usr/local/bin litecoin-0.21.5.8/bin/litecoind
FROM tools AS XMR
RUN curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 https://downloads.getmonero.org/cli/monero-linux-x64-v0.18.5.5.tar.bz2 -o /tmp/monero && \
    echo '143522112e46ff2a878e96986302da732fa51a34411e4a3a75e75c3775f82978  /tmp/monero' | sha256sum -c - && \
    tar xjf /tmp/monero --strip-components=1 -C /usr/local/bin --wildcards '*/monero-wallet-rpc'
FROM python:3.12-slim-bookworm AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates age libatomic1 && rm -rf /var/lib/apt/lists/*
ENV HOME=/wallet
WORKDIR /wallet
COPY agent.py pool.py /opt/
ENTRYPOINT ["python3","-B","/opt/agent.py"]
FROM base AS litecoin
COPY --from=LTC /usr/local/bin/litecoind /usr/local/bin/
CMD ["LTC"]
FROM base AS monero
COPY --from=XMR /usr/local/bin/monero-wallet-rpc /usr/local/bin/
CMD ["XMR"]
