#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${SVC_TEST_PG_DSN:-}" ]]; then
  export SVC_PG_DSN="$SVC_TEST_PG_DSN"
  exec go test ${TEST_PKGS:-./...} -count=1 "$@"
fi
docker compose -f docker-compose.test.yml up -d --wait pg
trap 'docker compose -f docker-compose.test.yml down -v >/dev/null 2>&1 || true' EXIT
export SVC_PG_DSN="postgres://artex:demopass@127.0.0.1:55432/artex_test?sslmode=disable"
go test ${TEST_PKGS:-./...} -count=1 "$@"
