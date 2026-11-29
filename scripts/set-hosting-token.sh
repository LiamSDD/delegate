#!/bin/sh
# Stores the token of Delegate's dedicated hosting account as DELEGATE_HOSTING_TOKEN (and,
# optionally, DELEGATE_HOSTING_TEAM_ID) on the delegate Vercel project, production only.
# The hosting account is a separate Vercel account used only for visitors' hosted apps; it is
# never linked to a personal account or to the trydelegate.app project. Create its token at
# https://vercel.com/account/settings/tokens while signed in to that hosting account.
# Input is hidden and the token is never echoed, logged or written to disk.
set -eu

PATH="$HOME/.local/node/bin:$PATH"
scope="freshsumm-7743"
project="delegate"

restore_echo() { stty echo 2>/dev/null || true; }
trap restore_echo EXIT INT TERM

if ! command -v vercel >/dev/null 2>&1; then
  echo "The Vercel CLI is not installed. Run: npm i -g vercel, then vercel login." >&2
  exit 1
fi

printf 'Paste the hosting account token (input is hidden), then press Enter: '
stty -echo 2>/dev/null || true
IFS= read -r token
restore_echo
printf '\n'

if [ -z "$token" ]; then
  echo "Nothing entered; nothing changed." >&2
  exit 1
fi

printf 'Paste the hosting team id, or press Enter if the token is for a personal account (input is hidden): '
stty -echo 2>/dev/null || true
IFS= read -r team
restore_echo
printf '\n'

vercel env rm DELEGATE_HOSTING_TOKEN production --yes --scope "$scope" --project "$project" >/dev/null 2>&1 || true
printf '%s' "$token" | vercel env add DELEGATE_HOSTING_TOKEN production --sensitive --scope "$scope" --project "$project" >/dev/null
token=""
echo "Saved DELEGATE_HOSTING_TOKEN on the $project project (production, sensitive; value not shown)."

if [ -n "$team" ]; then
  vercel env rm DELEGATE_HOSTING_TEAM_ID production --yes --scope "$scope" --project "$project" >/dev/null 2>&1 || true
  printf '%s' "$team" | vercel env add DELEGATE_HOSTING_TEAM_ID production --sensitive --scope "$scope" --project "$project" >/dev/null
  team=""
  echo "Saved DELEGATE_HOSTING_TEAM_ID on the $project project (production, sensitive; value not shown)."
fi

echo "Redeploy production so the new values take effect: vercel deploy --prod --scope $scope, or redeploy the latest deployment in the dashboard."
