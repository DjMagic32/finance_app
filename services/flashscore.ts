import type { LeagueCode } from './football';

const LEAGUE_FLASHSCORE_PATH: Record<LeagueCode, string> = {
  PD: 'futbol/espana/laliga',
  FL1: 'futbol/francia/ligue-1',
  PL: 'futbol/inglaterra/premier-league',
  BL1: 'futbol/alemania/bundesliga',
};

const FLASHSCORE_HOST = 'www.flashscore.com.ve';

export function flashscoreCalendarUrl(code: LeagueCode | null): string {
  if (code && LEAGUE_FLASHSCORE_PATH[code]) return `https://${FLASHSCORE_HOST}/${LEAGUE_FLASHSCORE_PATH[code]}/calendario/`;
  return `https://${FLASHSCORE_HOST}/`;
}

export function flashscoreMatchUrl(matchId: string): string {
  return `https://${FLASHSCORE_HOST}/partido/${matchId}/`;
}

function isFlashscoreHost(host: string): boolean {
  return /(^|\.)flashscore\./i.test(host);
}

export type FlashscoreMatchFound = { id: string; home: string; away: string };

export type FlashscoreResearch = {
  matchUrl: string;
  body: string;
  fetchedAt: string;
};

function tokens(name: string): string[] {
  const noise = new Set(['futbol', 'football', 'club']);
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !noise.has(word));
}

function mergedTokens(aliases: string[]): string[] {
  const seen = new Set<string>();
  for (const alias of aliases) for (const token of tokens(alias)) seen.add(token);
  return Array.from(seen);
}

// Phase 1: on the league calendar page, find the match row for the two teams and extract its ID.
export function buildFlashscoreFindScript(aliases: [string[], string[]]): string {
  const payload = JSON.stringify({ t1: mergedTokens(aliases[0]), t2: mergedTokens(aliases[1]) });
  return `(function () {
    var post = function (msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); };
    try {
      if (!/(^|\\.)flashscore\\./i.test(location.hostname)) return true;
      if (location.pathname.indexOf('/partido/') !== -1) { post({ type: 'flashscore_skip', script: 'find', pathname: location.pathname }); return true; }
      var tokens = ${payload};
      var consent = document.querySelector('#onetrust-accept-btn-handler, button[aria-label*="Aceptar"], button[aria-label*="Accept"], [class*="consent"] button');
      if (consent) try { consent.click(); } catch (_) {}
      function norm(s) { return s.normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase(); }
      var rows = Array.from(document.querySelectorAll('.event__match, [class*="event__match"]'));
      var found = null;
      rows.forEach(function (row) {
        if (found) return;
        var homeEl = row.querySelector('.event__participant--home, .event__homeParticipant, [class*="homeParticipant"]');
        var awayEl = row.querySelector('.event__participant--away, .event__awayParticipant, [class*="awayParticipant"]');
        if (!homeEl || !awayEl) return;
        var home = norm(homeEl.textContent.trim());
        var away = norm(awayEl.textContent.trim());
        var hit1 = tokens.t1.some(function (tk) { return home.indexOf(tk) !== -1; });
        var hit2 = tokens.t2.some(function (tk) { return away.indexOf(tk) !== -1; });
        if (hit1 && hit2) {
          var idMatch = (row.id || '').match(/g_\\d+_([a-zA-Z0-9]+)/);
          if (idMatch) found = { id: idMatch[1], home: homeEl.textContent.trim(), away: awayEl.textContent.trim() };
        }
      });
      if (found) {
        post({ type: 'flashscore_match_found', id: found.id, home: found.home, away: found.away, rows: rows.length });
      } else {
        post({ type: 'flashscore_match_debug', rows: rows.length, sampleIds: rows.slice(0, 5).map(function (r) { return r.id || '(no-id)'; }), sampleText: rows.slice(0, 3).map(function (r) { return (r.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 100); }) });
      }
    } catch (e) { post({ type: 'flashscore_error', message: String(e && e.message || e) }); }
    true;
  })(); true;`;
}

// Phase 2: on the match page, scrape what is visible: header, summary tab, and H2H if listed.
export const FLASHSCORE_MATCH_PAGE_SCRIPT = `(function () {
  var post = function (msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); };
  try {
    if (!/(^|\\.)flashscore\\./i.test(location.hostname)) return true;
    if (location.pathname.indexOf('/partido/') === -1) { post({ type: 'flashscore_skip', script: 'page', pathname: location.pathname }); return true; }
    var consent = document.querySelector('#onetrust-accept-btn-handler, button[aria-label*="Aceptar"], button[aria-label*="Accept"], [class*="consent"] button');
    if (consent) try { consent.click(); } catch (_) {}
    var raw = (document.body && document.body.innerText) ? document.body.innerText : '';
    var filterOut = /^(anuncio|¡click|click y gana|streaming en vivo|mostrar más|cookies|política|privacidad|descargar app|iniciar sesión|regístrate|instalar|subir al inicio|canal tv|disney\\+|espn|vix|flashscore noticias|comentar|comentarios|siguiendo)$/i;
    var body = raw.split('\\n').map(function (l) { return l.replace(/\\s+/g, ' ').trim(); }).filter(function (l) {
      if (!l) return false;
      if (filterOut.test(l)) return false;
      if (l.length === 1) return false;
      return true;
    }).join('\\n');
    if (body.length < 500) {
      post({ type: 'flashscore_page_debug', bodyLen: body.length, sample: body.slice(0, 400) });
      return true;
    }
    post({ type: 'flashscore_match_page', body: body.slice(0, 16000), url: location.origin + location.pathname, fetchedAt: new Date().toISOString() });
  } catch (e) { post({ type: 'flashscore_error', message: String(e && e.message || e) }); }
  true;
})(); true;`;
