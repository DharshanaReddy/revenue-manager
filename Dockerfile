# One image for both the web app and the worker. Tested with Docker Desktop 27 (web, worker and Postgres via compose).
#   docker build -t stowly .
#   web:    docker run --env-file .env -p 3000:3000 stowly
#   worker: docker run --env-file .env stowly npm run worker
# Both need DATABASE_URL (Postgres 15+). Migrations run when either starts.
# The whole repository is kept in the image on purpose: migrations and prompts are found by walking up
# from the working directory, and the worker runs TypeScript through tsx.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages ./packages
RUN npm ci
COPY . .
# Build-time placeholders only; real values come from the environment when the container runs.
RUN AUTH_SECRET=build-only-placeholder-0123456789abcdef APP_URL=http://localhost:3000 npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["npm", "start", "-w", "@stowly/web", "--", "-p", "3000"]
