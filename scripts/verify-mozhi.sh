#!/bin/sh
# Verify the MZ Editor Mozhi core with the real Mozhi toolchain.
#
# Usage:
#   ./scripts/verify-mozhi.sh            # skip gracefully when mz/mozhi is absent
#   MZ_STRICT=1 ./scripts/verify-mozhi.sh  # fail when the compiler is absent (release machines)
set -eu

MZ_BIN=""
if command -v mz >/dev/null 2>&1; then MZ_BIN="mz";
elif command -v mozhi >/dev/null 2>&1; then MZ_BIN="mozhi";
fi

if [ -z "$MZ_BIN" ]; then
  echo "verify-mozhi: no mz/mozhi interpreter found on PATH."
  echo "Install: https://github.com/crossberry-in/mz-docs (releases crossberry-in/mz-docs)"
  if [ "${MZ_STRICT:-}" = "1" ]; then
    echo "verify-mozhi: MZ_STRICT=1 — failing because no compiler is available."
    echo "No Mozhi verification is claimed without the real toolchain."
    exit 1
  fi
  echo "verify-mozhi: skipping (set MZ_STRICT=1 on release machines to require it)."
  exit 0
fi

echo "==> $($MZ_BIN --version 2>/dev/null | head -n 1)"
echo "==> Running Mozhi core smoke tests"
"$MZ_BIN" tests/mozhi/core_test.mz

echo "==> Validating root package (source build)"
"$MZ_BIN" pkg build --format source .

echo "==> Validating mz-editor-core package (source build)"
"$MZ_BIN" pkg build --format source packages/mz-editor-core

for artifact in packages/mz-editor-core/build/*.mzx; do
  [ -e "$artifact" ] || continue
  echo "==> Verifying $artifact"
  "$MZ_BIN" pkg verify "$artifact"
  "$MZ_BIN" pkg inspect "$artifact"
done

echo "verify-mozhi: OK"
