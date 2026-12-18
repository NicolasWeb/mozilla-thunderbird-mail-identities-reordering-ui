#!/usr/bin/env bash
# Apply the identities-reordering patch series to a thunderbird git clone.
# Usage: scripts/apply-to-clone.sh /path/to/thunderbird-checkout
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
dest=${1:?usage: apply-to-clone.sh /path/to/thunderbird-checkout}
cd "$dest"
if ! git rev-parse --git-dir >/dev/null 2>&1; then
  echo "not a git repository: $dest" >&2
  exit 1
fi
git am -3 "$here"/patches/*.patch
echo "VERDICT applied identities-reordering patches to $dest (branch $(git rev-parse --abbrev-ref HEAD))"
