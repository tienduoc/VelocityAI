#!/bin/sh
# Default check for a JavaScript/TypeScript repository: install dependencies
# from the lockfile, then run the "build" and "test" scripts if package.json
# has them. Set SANDBOX_COMMAND on the sandbox service to run something else.
set -eu

if [ ! -f package.json ]; then
  echo "No package.json at the repository root. Set SANDBOX_COMMAND to say how to build and test."
  exit 99
fi

if [ -f pnpm-lock.yaml ]; then
  pm="corepack pnpm"; install="corepack pnpm install --frozen-lockfile"
elif [ -f yarn.lock ]; then
  pm="corepack yarn"; install="corepack yarn install"
elif [ -f package-lock.json ]; then
  pm="npm"; install="npm ci"
else
  pm="npm"; install="npm install"
fi

has_script() {
  node -e 'const s=(require("./package.json").scripts||{});process.exit(s[process.argv[1]]?0:1)' "$1"
}

ran=0
echo "\$ $install"
$install
for script in build test; do
  if has_script "$script"; then
    echo "\$ $pm run $script"
    $pm run "$script"
    ran=1
  fi
done

if [ "$ran" -eq 0 ]; then
  echo "package.json has no build or test script."
  exit 99
fi
