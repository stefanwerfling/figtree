#!/usr/bin/env bash
# Run the MariaDB integration tests (tests/integration/MariaDb) against a
# throw-away MariaDB container. Reuses an already running container with the
# same name and leaves it running in that case.
#
#   npm run test:mariadb
#   FIGTREE_TEST_MARIADB_PORT=3391 npm run test:mariadb
set -u

NAME="figtree-test-mariadb"
PORT="${FIGTREE_TEST_MARIADB_PORT:-3390}"
IMAGE="${FIGTREE_TEST_MARIADB_IMAGE:-mariadb:11.8}"
STARTED=0

if [ -z "$(docker ps -q -f "name=^${NAME}$")" ]; then
    docker run -d --rm --name "$NAME" -e MARIADB_ROOT_PASSWORD=figtree -e MARIADB_DATABASE=figtree_test \
        -p "127.0.0.1:${PORT}:3306" "$IMAGE" >/dev/null || exit 1
    STARTED=1
fi

for _ in $(seq 1 120); do
    if docker exec "$NAME" mariadb -uroot -pfigtree -e "SELECT 1" >/dev/null 2>&1; then
        break
    fi
    sleep 0.5
done

FIGTREE_TEST_MARIADB_URL="mysql://root:figtree@127.0.0.1:${PORT}/figtree_test" npx vitest run tests/integration/MariaDb "$@"
STATUS=$?

if [ "$STARTED" -eq 1 ]; then
    docker stop "$NAME" >/dev/null
fi

exit $STATUS
