// Where each Terminal tab is on screen, and which terminal device it runs on.
//   osascript -l JavaScript tabs.jxa.js          prints one JSON line
//   osascript -l JavaScript tabs.jxa.js watch    prints one JSON line every 1.5 s, until stopped
// Staying alive in watch mode is much cheaper than starting osascript for every look.
ObjC.import('Foundation');
function look() {
  const out = { wins: [], term: [] };
  try {
    const T = Application('Terminal');
    if (!T.running()) return out;          // never start Terminal just to look at it
    T.windows().forEach(w => { try { out.term.push({ id: w.id(), name: w.name(), tty: w.selectedTab().tty() }); } catch (e) {} });
  } catch (e) { out.termError = String(e); }
  try {
    const proc = Application('System Events').processes.byName('Terminal');
    proc.windows().forEach(w => {
      const o = { title: w.title(), pos: w.position(), size: w.size(), tabs: [] };
      try { o.tabs = w.tabGroups[0].radioButtons().map(b => ({ title: b.title(), pos: b.position(), size: b.size(), sel: !!b.value() })); } catch (e) {}
      out.wins.push(o);
    });
  } catch (e) { out.axError = String(e); }
  return out;
}
function run(argv) {
  if (argv[0] !== 'watch') return JSON.stringify(look());
  const stdout = $.NSFileHandle.fileHandleWithStandardOutput;
  for (;;) {
    stdout.writeData($(JSON.stringify(look()) + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
    delay(1.5);
  }
}
