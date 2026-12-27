#!/usr/bin/env bash
# Appends today's price summary to history/ and commits it to the branch being scanned.
# Run from the repository root by the scan workflow:
#
#   scripts/record-history.sh <scan output dir> <branch>
#
# Exits 0 when there was nothing new to record or the commit was pushed, 1 when the push
# kept failing (the next scan retries, because its fresh checkout still lacks today's line).
set -euo pipefail

data_dir="${1:?usage: record-history.sh <scan output dir> <branch>}"
branch="${2:?usage: record-history.sh <scan output dir> <branch>}"

# Commit as the Actions bot without touching the repository's own git identity.
bot_git() {
  git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" "$@"
}

npm run --silent history -- --data "$data_dir" --out history

if [ -z "$(git status --porcelain -- history)" ]; then
  echo "No new daily summary to commit"
  exit 0
fi

git add history
bot_git commit --quiet -m "Daily price summary $(date -u +%F)" -- history

for attempt in 1 2 3; do
  if git push --quiet origin "HEAD:refs/heads/$branch"; then
    echo "Daily summary committed and pushed to $branch"
    exit 0
  fi
  echo "Push was rejected (attempt $attempt); rebasing onto the latest $branch"
  if ! bot_git pull --quiet --rebase origin "$branch"; then
    git rebase --abort 2>/dev/null || true
  fi
  sleep $((attempt * 3))
done

echo "Could not push the daily summary; the next scan will try again" >&2
exit 1
