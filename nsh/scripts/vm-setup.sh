#!/bin/zsh
# One-time setup of the Tart test VM: nsh (copied from the host's install
# under .shots/nsh-dist, since the VM cannot resolve github.com), Node and
# Rust, and the backend's node_modules at the path the checkout links to.
set -euo pipefail
export PATH=/opt/homebrew/bin:$HOME/.cargo/bin:$HOME/nsh/bin:$PATH
test -x $HOME/nsh/bin/nsh || { echo "copy the host nsh into ~/nsh first"; exit 1; }
command -v node >/dev/null || brew install node >/dev/null
if ! command -v cargo >/dev/null; then
  curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
fi
main=/Users/rongxin/Developer/oss/PDFMathReader
if [[ ! -e $main/node_modules ]]; then
  echo admin | sudo -S mkdir -p $main
  echo admin | sudo -S ln -sfn "/Volumes/My Shared Files/mainrepo/node_modules" $main/node_modules
fi
nsh --version
node --version
cargo --version
