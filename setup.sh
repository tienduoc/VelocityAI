#!/bin/bash

if [[ -f ".env" ]]; then
  echo ".env file exists. ✅"
else
  echo ".env file does not exist."
  cp .env.example .env
  # The self-hosted Inngest server and the app share a hex signing key.
  key=$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))")
  sed "s/^INNGEST_SIGNING_KEY=.*/INNGEST_SIGNING_KEY=$key/" .env > .env.tmp && mv .env.tmp .env
  echo "Generated INNGEST_SIGNING_KEY for the local Inngest server."
fi

for dir in apps/* packages/*; do
  if [[ -d "$dir" ]]; then
    target="$dir/.env"
    # Only link if target does not exist or is not already a symlink to the right location.
    if [[ ( ! -L "$target" || "$(readlink -- "$target")" != "$(realpath .env)" ) && ! -e "$target" ]]; then
      ln -s "$(realpath .env)" "$target"
    fi
  fi
done
