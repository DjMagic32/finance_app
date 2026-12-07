export type GoogleFootballSnapshot = { header: string; statistics: string; fetchedAt: string; url: string };

// Runs only in the Google WebView. Reads the sports card, never the entire page.
export const GOOGLE_SPORTS_SCRIPT = `(function () {
  var post = function (message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); };
  var host = location.hostname;
  if (host !== 'google.com' && host !== 'www.google.com') return true;
  function pickBest(nodes) {
    var best = null; var bestLen = 0;
    nodes.forEach(function (node) {
      var text = node && node.innerText ? node.innerText.trim() : '';
      if (text.length > bestLen) { best = node; bestLen = text.length; }
    });
    return best;
  }
  var headerCandidates = Array.from(document.querySelectorAll('[data-attrid="SportsOsrpMatchHeader"], [data-attrid="SportsImmersiveMatchHeader"], [data-attrid*="MatchHeader"]'));
  var statsCandidates = Array.from(document.querySelectorAll('[data-attrid="SportsOsrpMatchStats"], [data-attrid="SportsImmersiveMatchStats"], [data-attrid*="MatchStats"]'));
  var header = pickBest(headerCandidates);
  var stats = pickBest(statsCandidates);
  var headerText = header && header.innerText ? header.innerText.trim() : '';
  var statsText = stats && stats.innerText ? stats.innerText.trim() : '';
  if (headerText.length >= 20) {
    post({ type:'google_sports', header:headerText.slice(0,2000), statistics:statsText.slice(0,12000), fetchedAt:new Date().toISOString(), url:location.origin + location.pathname });
    return true;
  }
  post({ type:'google_sports_debug', headerLen:headerText.length, statsLen:statsText.length, headerSample:headerText.slice(0,120), url:location.origin + location.pathname, candidates:{ headers:headerCandidates.length, stats:statsCandidates.length } });
  var detail = document.querySelector('[data-attrid="TLOsrpMatchHeader"]');
  if (detail) { detail.click(); return true; }
  if (header) {
    var tab = Array.from(document.querySelectorAll('a, [role="tab"], button')).find(function(el) { return (el.innerText || '').trim().toLowerCase() === 'estadísticas'; });
    if (tab) { tab.click(); return true; }
  }
  return true;
})(); true;`;

function tokens(name: string): string[] {
  const noise = new Set(['futbol', 'football', 'club']);
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !noise.has(word));
}

function mergedTokens(aliases: string[]): string[] {
  const seen = new Set<string>();
  for (const alias of aliases) for (const token of tokens(alias)) seen.add(token);
  return Array.from(seen);
}

export function googleSnapshotMatches(snapshot: GoogleFootballSnapshot, aliases: [string[], string[]]): boolean {
  if (aliases.length !== 2) return false;
  const header = snapshot.header.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const first = mergedTokens(aliases[0]); const second = mergedTokens(aliases[1]);
  const firstUnique = first.filter((word) => !second.includes(word));
  const secondUnique = second.filter((word) => !first.includes(word));
  return firstUnique.some((word) => header.includes(word)) && secondUnique.some((word) => header.includes(word));
}
