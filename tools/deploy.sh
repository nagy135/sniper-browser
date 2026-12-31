#!/bin/sh
# Tests, builds and publishes the game at https://html.infiniter.tech/sniper-browser
# The page is one file; everything it loads lives beside it in sniper-browser-files.
set -eu
cd "$(dirname "$0")/.."
name=sniper-browser
host=infiniter@91.99.204.136
web=/var/www/html-sharing
url=https://html.infiniter.tech/$name

npx tsc --noEmit
npx vitest run
npx vite build --base="/$name-files/"

# Files first, page last, so the live page never points at something missing. Old scripts stay for tabs that are open.
rsync -rc --chmod=D755,F644 --exclude=index.html --exclude=assets/weapon/dev dist/ "$host:$web/$name-files/"
scp -q dist/index.html "$host:$web/.$name.html.upload"
ssh -o BatchMode=yes "$host" "chmod 644 $web/.$name.html.upload && mv $web/.$name.html.upload $web/$name.html"

script=$(grep -o "/$name-files/assets/index-[^\"]*\.js" dist/index.html | head -1)
curl -fsS --max-time 30 "$url" | grep -qF "$script"
curl -fsS --max-time 30 -o /dev/null "https://html.infiniter.tech$script"
echo "live: $url"
