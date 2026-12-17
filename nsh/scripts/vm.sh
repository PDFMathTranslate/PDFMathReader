#!/bin/zsh
# Runs a command inside the Tart test VM, in a VM-local copy of this checkout's
# nsh/ directory. GUI tests and screenshots run there, never on the host.
#   nsh/scripts/vm.sh 'nsh test . --filter reader'
#   nsh/scripts/vm.sh 'nsh test App.tsx --target macos < .shots/steps.txt'
# The checkout is copied in with rsync before each run (the shared folder
# serves stale contents of changed files); nsh/.shots/ is copied back after.
# PMR_VM_DIR picks a separate VM-side copy (default work/PDFMathReader) so that
# parallel callers do not overwrite each other. A new copy is cloned from the
# default one to reuse its build cache. Commands that contain --target take a
# host-side lock so only one GUI session runs in the VM at a time.
# Both copies are retried: with several callers the VM's sshd drops some new
# connections, which used to lose the copy-back without a word. A copy-back
# that still fails is reported and turns a passing run's exit code into 1.
# The VM's address comes from its DHCP lease, or from the ARP table once that lease has run out
# in the host's records while the VM keeps running.
set -uo pipefail
export TART_HOME=${TART_HOME:-$HOME/.tart-local}
VM=${PMR_VM:-pmr-nsh-test}
IP=$(tart ip "$VM" 2>/dev/null || tart ip "$VM" --resolver arp 2>/dev/null || tart ip "$VM" --wait 120) || exit 1
root=${0:A:h:h:h}
ssh_cmd=(sshpass -p admin ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ServerAliveInterval=30)
remote=${PMR_VM_DIR:-work/PDFMathReader}
if [[ $remote != work/PDFMathReader ]]; then
  "${ssh_cmd[@]}" "admin@$IP" \
    "mkdir -p ~/${remote:h}; [ -e ~/$remote ] || cp -cR ~/work/PDFMathReader ~/$remote 2>/dev/null || mkdir -p ~/$remote"
fi
lock=$TART_HOME/gui.lock
if [[ "$*" == *--target* ]]; then
  until mkdir "$lock" 2>/dev/null; do sleep 3; done
  trap 'rmdir "$lock" 2>/dev/null' EXIT INT TERM
fi
retry() {
  local attempt
  for attempt in 1 2 3 4 5; do
    "$@" 2>/tmp/vm-sh-rsync.$$ && { rm -f /tmp/vm-sh-rsync.$$; return 0; }
    sleep $(( attempt * 3 ))
  done
  cat /tmp/vm-sh-rsync.$$ >&2
  rm -f /tmp/vm-sh-rsync.$$
  return 1
}
retry rsync -a -l -e "${ssh_cmd[*]}" \
  --exclude .git --exclude node_modules --exclude dist --exclude dist-pages --exclude release \
  --exclude .cache --exclude target --exclude '.nsh/' --exclude '.shots/nsh-dist' --exclude '.shots/nshdocs' \
  "$root/" "admin@$IP:$remote/"
if (( $? )); then
  print -u2 "vm.sh: upload to the VM failed; nothing was run."
  exit 1
fi
"${ssh_cmd[@]}" "admin@$IP" \
  "export PATH=/opt/homebrew/bin:\$HOME/.cargo/bin:\$HOME/nsh/bin:/usr/local/bin:\$PATH; \
   ln -sfn /Users/rongxin/Developer/oss/PDFMathReader/node_modules ~/$remote/node_modules; \
   cd ~/$remote/nsh && $*"
code=$?
if ! retry rsync -a --update -e "${ssh_cmd[*]}" --exclude nsh-dist --exclude nshdocs --exclude ref \
  "admin@$IP:$remote/nsh/.shots/" "$root/nsh/.shots/"; then
  print -u2 "vm.sh: copying nsh/.shots back from the VM failed; screenshots stay in ~/$remote/nsh/.shots."
  (( code )) || code=1
fi
exit $code
