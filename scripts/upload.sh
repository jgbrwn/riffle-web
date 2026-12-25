#!/bin/sh
# Uploads a build (scripts/build.sh) to R2. Nothing there ever changes: a file
# is under its version's name or its content's, and those already there are
# left alone. Prints the version last.
#   WRANGLER="npx wrangler" BUCKET=riffle-web scripts/upload.sh [--local|--remote]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(cat "$root/build/version")
bucket=${BUCKET:-riffle-web}
wr=${WRANGLER:-npx --prefix $root/worker wrangler}
where=${1:---remote}
export root bucket wr where
put() {
  for try in 1 2 3; do
    $wr r2 object put "$bucket/$1" --file "$root/build/out/$1" --content-type application/octet-stream "$where" >/dev/null 2>&1 && return 0
    sleep "$try"
  done
  echo "upload failed: $1" >&2
  return 1
}
# The page last: a version without it is not one.
cd "$root/build/out"
for dir in rt/*; do
  # A shared folder is complete once its own marker is there.
  if $wr r2 object get "$bucket/$dir/done" --file "$root/build/done" "$where" >/dev/null 2>&1; then continue; fi
  for f in $(find "$dir" -type f | sort); do put "$f"; done
  echo 'done' > "$root/build/out/$dir/done"
  put "$dir/done"
  rm "$root/build/out/$dir/done"
done
find "v/$version" -type f ! -name 'index.html*' | sort > "$root/build/files"
split -n r/4 "$root/build/files" "$root/build/files."
pids=
for part in "$root"/build/files.a?; do
  (while IFS= read -r f; do put "$f" || exit 1; done < "$part") &
  pids="$pids $!"
done
for p in $pids; do wait "$p"; done
rm -f "$root"/build/files*
put "v/$version/index.html"
echo "$version"
