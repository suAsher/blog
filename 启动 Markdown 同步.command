#!/bin/zsh
set -eu
cd -- "${0:A:h}"
exec /usr/bin/env python3 -IB scripts/sync-markdown.py --setup
