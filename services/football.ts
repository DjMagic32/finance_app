export const FOOTBALL_LEAGUES = [
  { code: 'PD', name: 'La Liga', country: 'España' },
  { code: 'FL1', name: 'Ligue 1', country: 'Francia' },
  { code: 'PL', name: 'Premier League', country: 'Inglaterra' },
  { code: 'BL1', name: 'Bundesliga', country: 'Alemania' },
] as const;

export type LeagueCode = (typeof FOOTBALL_LEAGUES)[number]['code'];
export type FootballMatch = {
  id: number;
  utcDate: string;
  status: string;
  homeTeam: { id: number; name: string; shortName?: string };
  awayTeam: { id: number; name: string; shortName?: string };
};

function normalizedTokens(name: string): string[] {
  const noise = new Set(['futbol', 'football', 'club']);
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((part) => part.length >= 4 && !noise.has(part)).map((part) => part === 'munchen' ? 'munich' : part);
}

export async function findCapturedMatch(teams: string[], token: string): Promise<{ league: LeagueCode; match: FootballMatch }> {
  if (teams.length !== 2 || teams.some((name) => normalizedTokens(name).length === 0)) throw new Error('No se pudieron identificar ambos equipos.');
  const results = await Promise.allSettled(FOOTBALL_LEAGUES.map((league) => getUpcomingMatches(league.code, token)));
  if (results.some((result) => result.status === 'rejected')) throw new Error('No se pudieron consultar todas las ligas; intenta de nuevo para identificar el partido.');
  function teamScore(captured: string, team: FootballMatch['homeTeam']): number {
    const capturedSet = new Set(normalizedTokens(captured));
    let best = 0;
    for (const candidate of [team.name, team.shortName]) {
      if (!candidate) continue;
      const overlap = normalizedTokens(candidate).filter((t) => capturedSet.has(t)).length;
      if (overlap > best) best = overlap;
    }
    return best;
  }
  const scored: { league: LeagueCode; match: FootballMatch; score: number }[] = [];
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    for (const match of result.value) {
      const homeScore = teamScore(teams[0], match.homeTeam);
      const awayScore = teamScore(teams[1], match.awayTeam);
      if (homeScore > 0 && awayScore > 0) scored.push({ league: FOOTBALL_LEAGUES[index].code, match, score: homeScore + awayScore });
    }
  });
  if (scored.length === 0) throw new Error('No se encontró el partido en las cuatro ligas. Puede estar en otra competición o los nombres difieren.');
  const maxScore = Math.max(...scored.map((c) => c.score));
  const top = scored.filter((c) => c.score === maxScore);
  if (top.length !== 1) throw new Error('Varios partidos coinciden con los nombres capturados; no se puede identificar sin ambigüedad.');
  return { league: top[0].league, match: top[0].match };
}

export type FootballContext = {
  standings: { teamId: number; position: number; played: number; points: number; goalsFor: number; goalsAgainst: number }[];
  recent: { id: number; utcDate: string; home: string; away: string; homeScore: number; awayScore: number }[];
  fetchedAt: string;
};

async function footballRequest(path: string, token: string) {
  if (!token.trim()) throw new Error('Configura la clave de Football-Data.org.');
  const response = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { 'X-Auth-Token': token.trim() },
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('Football-Data.org rechazó la clave o el acceso a esta liga.');
    if (response.status === 429) throw new Error('Se alcanzó el límite de consultas. Intenta de nuevo más tarde.');
    throw new Error(`No se pudieron consultar los datos (HTTP ${response.status}).`);
  }
  return response.json();
}

export async function getUpcomingMatches(code: LeagueCode, token: string): Promise<FootballMatch[]> {
  if (!FOOTBALL_LEAGUES.some((league) => league.code === code)) throw new Error('Liga no admitida.');
  const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const data = await footballRequest(`competitions/${code}/matches?dateFrom=${from}&dateTo=${to}`, token);
  if (!Array.isArray(data.matches)) throw new Error('La respuesta de Football-Data.org no contiene partidos válidos.');
  return data.matches.filter((match: FootballMatch) =>
    typeof match.id === 'number' && typeof match.utcDate === 'string' &&
    typeof match.homeTeam?.name === 'string' && typeof match.awayTeam?.name === 'string' &&
    Number.isFinite(Date.parse(match.utcDate)) &&
    (['IN_PLAY', 'PAUSED'].includes(match.status) || (['SCHEDULED', 'TIMED'].includes(match.status) && Date.parse(match.utcDate) >= Date.now()))
  ).sort((a: FootballMatch, b: FootballMatch) => Date.parse(a.utcDate) - Date.parse(b.utcDate));
}

export async function getMatchContext(code: LeagueCode, match: FootballMatch, token: string): Promise<FootballContext> {
  if (!FOOTBALL_LEAGUES.some((league) => league.code === code)) throw new Error('Liga no admitida.');
  if (!Number.isInteger(match.homeTeam.id) || !Number.isInteger(match.awayTeam.id)) throw new Error('No se pueden identificar los equipos de este partido.');
  const [table, results] = await Promise.all([
    footballRequest(`competitions/${code}/standings`, token),
    footballRequest(`competitions/${code}/matches?status=FINISHED`, token),
  ]);
  const rows = table.standings?.find((group: { type: string }) => group.type === 'TOTAL')?.table;
  if (!Array.isArray(rows) || !Array.isArray(results.matches)) throw new Error('No se recibieron posiciones o resultados válidos.');
  const teamIds = [match.homeTeam.id, match.awayTeam.id];
  const standings = rows.filter((row: any) => teamIds.includes(row.team?.id)).map((row: any) => ({
    teamId: row.team.id, position: row.position, played: row.playedGames, points: row.points,
    goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst,
  }));
  const allResults = results.matches.filter((item: any) =>
    (teamIds.includes(item.homeTeam?.id) || teamIds.includes(item.awayTeam?.id)) &&
    typeof item.homeTeam?.name === 'string' && typeof item.awayTeam?.name === 'string' &&
    typeof item.score?.fullTime?.home === 'number' && typeof item.score?.fullTime?.away === 'number' &&
    Number.isFinite(Date.parse(item.utcDate)) && Date.parse(item.utcDate) < Date.parse(match.utcDate)
  ).sort((a: any, b: any) => Date.parse(b.utcDate) - Date.parse(a.utcDate));
  const perTeam = new Map<number, number>();
  const recent = allResults.filter((item: any) => {
    const involved = teamIds.filter((id) => id === item.homeTeam.id || id === item.awayTeam.id);
    if (!involved.some((id) => (perTeam.get(id) ?? 0) < 5)) return false;
    involved.forEach((id) => perTeam.set(id, (perTeam.get(id) ?? 0) + 1));
    return true;
  }).map((item: any) => ({ id: item.id, utcDate: item.utcDate, home: item.homeTeam.name, away: item.awayTeam.name, homeScore: item.score.fullTime.home, awayScore: item.score.fullTime.away }));
  return { standings, recent, fetchedAt: new Date().toISOString() };
}
