# Sandbox that runs a repository's build and tests for the coding agent.
# See docs/self-host.md, section 12.
FROM node:22-bookworm-slim
RUN useradd --create-home --uid 10001 sandbox \
  && mkdir -p /work && chown sandbox:sandbox /work
COPY run-checks.sh /usr/local/bin/run-checks.sh
COPY server.mjs /app/server.mjs
ENV SANDBOX_WORK_DIR=/work
USER sandbox
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "/app/server.mjs"]
