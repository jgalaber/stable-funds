# syntax=docker/dockerfile:1
FROM node:26.15.0-bookworm-slim AS web-build
WORKDIR /app
RUN npm install --global pnpm@12.28.0
COPY . .
RUN pnpm install --frozen-lockfile \
    && pnpm --filter @stable-funds/web build

FROM nginx:1.28-alpine AS web
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=web-build /app/apps/web/dist/web/browser /usr/share/nginx/html
USER nginx
EXPOSE 8080
STOPSIGNAL SIGQUIT
CMD ["nginx", "-g", "daemon off;"]
