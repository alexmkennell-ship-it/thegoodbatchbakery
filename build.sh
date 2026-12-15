#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
cp index.html script.js styles.css manage.html manage.js favicon.svg Bas.png dist/
