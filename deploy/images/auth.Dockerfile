# The document and session service from a verified release package. Mount the
# verifier at /run/auth/config.json and the persistent data at /data/content.
ARG BASE=public.ecr.aws/docker/library/nginx:1.30.6-alpine-slim
FROM ${BASE}
COPY auth-service /app/auth-service
ENV AUTH_DATA_DIR=/data/content GOMEMLIMIT=96MiB GOMAXPROCS=1
USER 101:101
EXPOSE 9090
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:9090/healthz || exit 1
ENTRYPOINT ["/app/auth-service"]
CMD []
