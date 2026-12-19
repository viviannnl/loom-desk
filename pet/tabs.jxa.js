// Where each Terminal tab is on screen, and which terminal device it runs on.
// Run with: osascript -l JavaScript tabs.jxa.js   (prints one JSON object)
function run() {
  const out = { wins: [], term: [] };
  try {
    const T = Application('Terminal');
    if (!T.running()) return JSON.stringify(out);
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
  return JSON.stringify(out);
}
