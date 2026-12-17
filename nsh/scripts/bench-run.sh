#!/bin/zsh
# Measures one app configuration in the Tart VM, never on the host:
#   nsh/scripts/bench-run.sh <label> electron|nsh default|liquid-glass
# Both apps open ~/bench-abadie.pdf in original (untranslated) mode. After a
# warm-up launch, bench-sample.py records the app's process tree for 130 s:
# 0-25 s launch and load, 25-55 s idle, 55-85 s scrolling down at 600 pt/s,
# 85-100 s scrolling up at 1200 pt/s, 100-130 s idle. bench-scroll.py posts
# the same pixel scroll events to both apps inside the VM, so nothing reaches
# the host's desktop. Results go to nsh/.shots/bench/<label>.csv with
# the phase marks in <label>.marks.
set -uo pipefail
export TART_HOME=${TART_HOME:-$HOME/.tart-local}
label=$1 app=$2 style=$3
root=${0:A:h:h:h}
out=$root/nsh/.shots/bench
mkdir -p $out
IP=$(tart ip ${PMR_VM:-pmr-nsh-test})
ssh_cmd=(sshpass -p admin ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null admin@$IP)
vnc() { ~/.codex/tools-venv/vnc/bin/vncdo -s $IP::5900 -u admin -p admin "$@"; }
lock=$TART_HOME/gui.lock
until mkdir $lock 2>/dev/null; do sleep 3; done
trap 'rmdir $lock 2>/dev/null' EXIT INT TERM
sshpass -p admin scp -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  $root/nsh/scripts/bench-sample.py $root/nsh/scripts/bench-scroll.py admin@$IP:

if [[ $app == electron ]]; then
  bundle="/Users/admin/Applications/PDFMathReader.app" needle="PDFMathReader.app/Contents/MacOS/PDFMathReader"
  configure="python3 - <<'EOF'
import json, os
d = os.path.expanduser('~/Library/Application Support/PDFMathReader')
p = os.path.join(d, 'reader-preferences.json')
prefs = json.load(open(p))
prefs.update(documentOpenMode='original', interfaceStyle='$style', restoreDocuments=False)
json.dump(prefs, open(p, 'w'))
json.dump({'documents': []}, open(os.path.join(d, 'document-session.json'), 'w'))
EOF"
else
  bundle="/Users/admin/Applications/PDFMathReader NSH.app" needle="PDFMathReader NSH.app/Contents/MacOS/PDFMathReaderNSH"
  configure="python3 - <<'EOF'
import json, os
d = os.path.expanduser('~/Library/Application Support/com.pdfmathtranslate.pdfmathreader.nsh')
prefs = json.dumps({'documentOpenMode': 'original', 'interfaceStyle': '$style'})
with open(os.path.join(d, 'storage.log'), 'a') as log:
    log.write(json.dumps(['set', 'preferences', prefs]) + '\n')
EOF"
fi

stop_all() {
  $ssh_cmd 'pattern="PDFMathReader.app/Contents|PDFMathReader NSH.app/Contents|backend/serve.mjs"
    pkill -f "$pattern"
    for _ in $(seq 20); do pgrep -f "$pattern" >/dev/null || break; sleep 0.5; done
    pkill -9 -f "$pattern"; sleep 2' 2>/dev/null
}
launch() {
  $ssh_cmd "open -a \"$bundle\" --env PATH=/opt/homebrew/bin:/usr/bin:/bin ~/bench-abadie.pdf"
}
wheel() {
  $ssh_cmd "python3 bench-scroll.py 650 450 $1 30 $2"
}
mark() { print "$1 $($ssh_cmd 'python3 -c "import time; print(round(time.time(), 2))"')" >> $out/$label.marks; }

stop_all
$ssh_cmd "$configure"
launch; sleep 25; stop_all
: > $out/$label.marks
$ssh_cmd "nohup python3 bench-sample.py '$needle' bench-$label.csv 140 </dev/null >/dev/null 2>&1 &"
sleep 1
mark launch; launch
sleep 24; vnc capture $out/$label-loaded.png
mark idle; sleep 30
mark scroll_down; wheel -20 30
vnc capture $out/$label-bottom.png
mark scroll_up; wheel 40 15
vnc capture $out/$label-scrolled.png
mark idle_after; sleep 28
mark end
sleep 4
sshpass -p admin scp -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  admin@$IP:bench-$label.csv $out/$label.csv
stop_all
print "wrote $out/$label.csv"
