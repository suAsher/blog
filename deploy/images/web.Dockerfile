# The site shell from a verified release package. No articles, accounts or settings.
ARG BASE=public.ecr.aws/docker/library/nginx:1.30.6-alpine-slim
FROM ${BASE}
COPY nginx.conf /etc/nginx/nginx.conf
COPY dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
