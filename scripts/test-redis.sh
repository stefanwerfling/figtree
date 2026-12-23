#!/usr/bin/env bash
# Run the Redis integration tests (tests/integration/Redis) against a
# throw-away Redis container. Reuses an already running container with the
# same name and leaves it running in that case.
#
#   npm run test:redis
#   FIGTREE_TEST_REDIS_PORT=6391 npm run test:redis
set -u

NAME="figtree-test-redis"
PORT="${FIGTREE_TEST_REDIS_PORT:-6390}"
IMAGE="${FIGTREE_TEST_REDIS_IMAGE:-redis:7-alpine}"
STARTED=0

if [ -z "$(docker ps -q -f "name=^${NAME}$")" ]; then
    docker run -d --rm --name "$NAME" -p "127.0.0.1:${PORT}:6379" "$IMAGE" >/dev/null || exit 1
    STARTED=1
fi

for _ in $(seq 1 50); do
    if docker exec "$NAME" redis-cli ping >/dev/null 2>&1; then
        break
    fi
    sleep 0.1
done

FIGTREE_TEST_REDIS_URL="redis://127.0.0.1:${PORT}/15" npx vitest run tests/integration/Redis "$@"
STATUS=$?

if [ "$STARTED" -eq 1 ]; then
    docker stop "$NAME" >/dev/null
fi

exit $STATUS
