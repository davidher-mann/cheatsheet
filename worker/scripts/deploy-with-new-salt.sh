#!/usr/bin/env bash
# Creates a new random SESSION_HASH_SALT and deploys the Worker with it. The value goes into a
# temporary file outside the repository, is uploaded by `cf deploy --secrets-file`, and the file
# is deleted. It is never printed and no copy is kept. For the first deploy and for rotation.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
trap 'exit 130' INT TERM
salt=$(openssl rand -hex 32)
[[ "$salt" =~ ^[0-9a-f]{64}$ ]] || { echo "Could not generate the salt." >&2; exit 1; }
printf 'SESSION_HASH_SALT=%s\n' "$salt" > "$dir/secrets.env"
unset salt
env -u SESSION_HASH_SALT npx cf deploy --secrets-file "$dir/secrets.env" "$@"
