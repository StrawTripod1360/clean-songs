// Adds up the progress of several model files into one percentage.
export function downloadReporter(label) {
  const files = new Map();
  return p => {
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, p);
    let got = 0, all = 0;
    for (const f of files.values()) { got += f.loaded; all += f.total; }
    if (all > 5e6) self.postMessage({ type: 'status', text: `${label} (first time only): ${Math.floor(got / all * 100)}%` });
  };
}
