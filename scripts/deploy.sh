#!/usr/bin/env sh
# Builds the game and publishes the dist folder to the gh-pages branch (served by GitHub Pages).
set -e
npx vite build
cd dist
touch .nojekyll
rm -rf .git
git init -q -b gh-pages
git config user.name "rubenhekkens"
git config user.email "110197506+rubenhekkens@users.noreply.github.com"
git add -A
git commit -q -m "Deploy"
git push -q -f https://github.com/rubenhekkens/kenracer.git gh-pages
rm -rf .git
echo "published"
