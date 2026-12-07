import { Stack } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, ScrollView, View } from 'react-native';
import { ActivityIndicator, Button, Card, Checkbox, Chip, Text, TextInput } from 'react-native-paper';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { FOOTBALL_LEAGUES, FootballContext, FootballMatch, findCapturedMatch, getMatchContext, getUpcomingMatches, LeagueCode } from '@/services/football';
import { analyzeFootballMatch, BETTING_PROFILES, BettingProfile, combinedOdd, Confianza, FootballResearch, MatchAnalysis, ProposalPick, testDeepSeekConnection } from '@/services/deepseek-football';

const CONFIANZA_COLOR: Record<Confianza, string> = { alta: '#1b5e20', media: '#ef6c00', baja: '#b00020' };
import { buildMarkScript, CAPTURE_TRIUNFO_SCRIPT, TriunfoCapture, TriunfoSelection } from '@/services/triunfo-capture';
import { GOOGLE_SPORTS_SCRIPT, GoogleFootballSnapshot, googleSnapshotMatches } from '@/services/google-football';
import { researchFootballWithGemini, testGeminiConnection } from '@/services/gemini-football';
import { buildFlashscoreFindScript, FLASHSCORE_MATCH_PAGE_SCRIPT, flashscoreCalendarUrl, flashscoreMatchUrl, FlashscoreResearch } from '@/services/flashscore';
import { insertBet } from '@/services/bets';
import { computeBetStats, formatHistoryBlock } from '@/services/bets-stats';

const KEY = 'football_data_api_key_v1';
const DEEPSEEK_KEY = 'football_deepseek_api_key_v1';
const GEMINI_KEY = 'football_gemini_api_key_v1';

export default function FutbolScreen() {
  const [key, setKey] = useState('');
  const [configured, setConfigured] = useState(false);
  const [leagues, setLeagues] = useState<LeagueCode[]>(FOOTBALL_LEAGUES.map((item) => item.code));
  const [matches, setMatches] = useState<{ league: LeagueCode; match: FootballMatch }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState<Date | null>(null);
  const [details, setDetails] = useState<{ match: FootballMatch; context: FootballContext; league: LeagueCode | null } | null>(null);
  const [deepseekKey, setDeepSeekKey] = useState('');
  const [deepseekConfigured, setDeepSeekConfigured] = useState(false);
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [geminiTest, setGeminiTest] = useState('');
  const [analysis, setAnalysis] = useState<MatchAnalysis | null>(null);
  const [profile, setProfile] = useState<BettingProfile>('conservador');
  const [deepseekTest, setDeepSeekTest] = useState('');
  const [showTriunfo, setShowTriunfo] = useState(false);
  const [triunfoCapture, setTriunfoCapture] = useState<TriunfoCapture | null>(null);
  const [triunfoError, setTriunfoError] = useState('');
  const [showConfig, setShowConfig] = useState(false);
  const [linkedMatchId, setLinkedMatchId] = useState<number | null>(null);
  const [research, setResearch] = useState<FootballResearch | null>(null);
  const [stage, setStage] = useState('');
  const [sheet, setSheet] = useState(false);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [markResult, setMarkResult] = useState('');
  const webRef = useRef<WebView<{}>>(null);
  const runningRef = useRef(false);
  const googleRef = useRef<WebView<{}>>(null);
  const googleResolve = useRef<((snapshot: GoogleFootballSnapshot | null) => void) | null>(null);
  const [googleUri, setGoogleUri] = useState<string | null>(null);
  const [googleStatus, setGoogleStatus] = useState('');
  const flashscoreRef = useRef<WebView<{}>>(null);
  const flashscoreResolve = useRef<((research: FlashscoreResearch | null) => void) | null>(null);
  const flashscoreTeamsRef = useRef<[string[], string[]]>([[], []]);
  const [flashscoreUri, setFlashscoreUri] = useState<string | null>(null);
  const [flashscoreStatus, setFlashscoreStatus] = useState('');

  useEffect(() => {
    if (!googleUri) return;
    const timer = setInterval(() => googleRef.current?.injectJavaScript(GOOGLE_SPORTS_SCRIPT), 3000);
    return () => clearInterval(timer);
  }, [googleUri]);

  useEffect(() => {
    if (!flashscoreUri) return;
    const isMatch = flashscoreUri.includes('/partido/');
    console.log(`[Flashscore] effect setup uri=${flashscoreUri} script=${isMatch ? 'PAGE' : 'FIND'}`);
    const timer = setInterval(() => {
      const script = isMatch ? FLASHSCORE_MATCH_PAGE_SCRIPT : buildFlashscoreFindScript(flashscoreTeamsRef.current);
      flashscoreRef.current?.injectJavaScript(script);
    }, 3500);
    return () => clearInterval(timer);
  }, [flashscoreUri]);

  function researchFlashscore(aliases: [string[], string[]], leagueCode: LeagueCode | null): Promise<FlashscoreResearch | null> {
    return new Promise((resolve) => {
      flashscoreTeamsRef.current = aliases;
      const label = `${aliases[0][0]} vs ${aliases[1][0]}`;
      const timeout = setTimeout(() => { console.log('[Flashscore] timeout sin datos para', label); finish(null); }, 35000);
      function finish(research: FlashscoreResearch | null) {
        if (!flashscoreResolve.current) return;
        clearTimeout(timeout); flashscoreResolve.current = null; setFlashscoreUri(null);
        console.log('[Flashscore] result=' + (research ? 'ok' : 'null'));
        resolve(research);
      }
      flashscoreResolve.current = finish;
      const url = flashscoreCalendarUrl(leagueCode);
      console.log('[Flashscore] cargando calendario', url);
      setFlashscoreUri(url);
    });
  }

  function onFlashscoreMessage(event: WebViewMessageEvent) {
    try {
      const host = new URL(event.nativeEvent.url).hostname;
      if (!/(^|\.)flashscore\./i.test(host)) return;
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'flashscore_match_debug') {
        console.log(`[Flashscore] no se encontró el partido en el calendario (filas=${data.rows}, ids=${JSON.stringify(data.sampleIds)}, muestra=${JSON.stringify(data.sampleText)})`);
        return;
      }
      if (data.type === 'flashscore_skip') {
        console.log(`[Flashscore] skip script=${data.script} pathname=${data.pathname}`);
        return;
      }
      if (data.type === 'flashscore_match_found' && typeof data.id === 'string') {
        console.log(`[Flashscore] partido encontrado id=${data.id} ${data.home} vs ${data.away}`);
        setFlashscoreUri(flashscoreMatchUrl(data.id));
        return;
      }
      if (data.type === 'flashscore_page_debug') {
        console.log(`[Flashscore] página sin header reconocible (headerLen=${data.headerLen}, bodyLen=${data.bodyLen}, muestra="${data.bodySample}")`);
        return;
      }
      if (data.type === 'flashscore_match_page' && typeof data.body === 'string' && typeof data.fetchedAt === 'string' && typeof data.url === 'string') {
        console.log(`[Flashscore] body length=${data.body.length} preview=${data.body.slice(0, 300).replace(/\n/g, ' | ')}`);
        const research: FlashscoreResearch = { matchUrl: data.url, body: data.body, fetchedAt: data.fetchedAt };
        flashscoreResolve.current?.(research);
        return;
      }
      if (data.type === 'flashscore_error') {
        console.log(`[Flashscore] error del script: ${data.message}`);
      }
    } catch { /* Un mensaje suelto no es fatal. */ }
  }

  function readGoogle(aliases: [string[], string[]]): Promise<GoogleFootballSnapshot | null> {
    return new Promise((resolve) => {
      const query = `${aliases[0][0]} vs ${aliases[1][0]}`;
      const timeout = setTimeout(() => { console.log('[Google] timeout sin ficha para', query); finish(null); }, 22000);
      function finish(snapshot: GoogleFootballSnapshot | null) {
        if (!googleResolve.current) return;
        clearTimeout(timeout); googleResolve.current = null; setGoogleUri(null);
        const matches = snapshot ? googleSnapshotMatches(snapshot, aliases) : false;
        console.log('[Google] snapshot=' + (snapshot ? 'sí' : 'no') + ' coincide=' + matches + ' header=' + (snapshot?.header.slice(0, 80) ?? ''));
        resolve(snapshot && matches ? snapshot : null);
      }
      googleResolve.current = finish;
      console.log('[Google] buscando', query);
      setGoogleUri(`https://www.google.com/search?hl=es&q=${encodeURIComponent(query)}`);
    });
  }

  function onGoogleMessage(event: WebViewMessageEvent) {
    try {
      const host = new URL(event.nativeEvent.url).hostname;
      if (host !== 'google.com' && host !== 'www.google.com') return;
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'google_sports_debug') {
        console.log(`[Google] debug headers=${data.candidates?.headers} stats=${data.candidates?.stats} headerLen=${data.headerLen} statsLen=${data.statsLen} sample="${data.headerSample}" url=${data.url}`);
        return;
      }
      if (data.type !== 'google_sports' || typeof data.header !== 'string' || typeof data.statistics !== 'string' || typeof data.fetchedAt !== 'string' || typeof data.url !== 'string') return;
      googleResolve.current?.({ header: data.header, statistics: data.statistics, fetchedAt: data.fetchedAt, url: data.url });
    } catch { /* La búsqueda puede no contener una ficha deportiva. */ }
  }

  function onTriunfoMessage(event: WebViewMessageEvent) {
    try {
      const host = new URL(event.nativeEvent.url).hostname;
      if (host !== 'triunfobet.com' && !host.endsWith('.triunfobet.com')) return;
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'triunfo_error') { setTriunfoError(typeof data.message === 'string' ? data.message : 'No se pudieron leer las cuotas de esta pantalla.'); return; }
      if (data.type === 'triunfo_mark') {
        const marked = Array.isArray(data.marked) ? data.marked.length : 0;
        const missing = Array.isArray(data.missing) ? data.missing as string[] : [];
        setMarkResult(missing.length
          ? `Marcadas ${marked}/${data.total ?? marked + missing.length}. Faltaron: ${missing.join('; ')}.`
          : `Marcadas ${marked} selecciones en el cupón. Revisa y confirma en Triunfo Bet.`);
        return;
      }
      if (data.type === 'triunfo_mark_error') { setMarkResult(typeof data.message === 'string' ? data.message : 'No se pudo marcar el cupón.'); return; }
      if (data.type !== 'triunfo_capture' || !Array.isArray(data.teams) || !Array.isArray(data.markets)) return;
      const validMarkets = data.markets.every((market: any) => typeof market.name === 'string' && Array.isArray(market.options) && market.options.every((option: any) => typeof option.name === 'string' && typeof option.value === 'string' && typeof option.captureId === 'string'));
      if (data.teams.length !== 2 || !data.teams.every((team: unknown) => typeof team === 'string' && team.length > 0) || data.markets.length === 0 || !Number.isFinite(Date.parse(data.capturedAt)) || !validMarkets) {
        setTriunfoError(`No se pudieron reconocer los equipos o mercados (equipos: ${data.teams.length}, mercados: ${data.markets.length}, paneles: ${Number(data.diagnostics?.roots) || 0}).`);
        return;
      }
      const capture: TriunfoCapture = {
        teams: data.teams,
        markets: data.markets,
        capturedAt: data.capturedAt,
        betBuilderActive: Boolean(data.betBuilderActive),
        betBuilderTried: Boolean(data.betBuilderTried),
      };
      setTriunfoCapture(capture);
      setLinkedMatchId(null); setAnalysis(null); setResearch(null); setDetails(null);
      setTriunfoError(''); setMarkResult(''); setPicks(new Set()); setSheet(true);
      void analyzeCapturedMatch(capture);
    } catch { setTriunfoError('No se pudo interpretar la captura.'); }
  }

  useEffect(() => { SecureStore.getItemAsync(KEY).then((value) => setConfigured(Boolean(value))).catch(() => setError('No se pudo leer la configuración segura.')); }, []);
  useEffect(() => { SecureStore.getItemAsync(DEEPSEEK_KEY).then((value) => setDeepSeekConfigured(Boolean(value))).catch(() => setError('No se pudo leer la configuración de DeepSeek.')); }, []);
  useEffect(() => { SecureStore.getItemAsync(GEMINI_KEY).then((value) => setGeminiConfigured(Boolean(value))).catch(() => { /* Gemini es opcional. */ }); }, []);

  async function saveDeepSeekKey() {
    if (!deepseekKey.trim()) { setError('Introduce tu clave de DeepSeek.'); return; }
    try { await SecureStore.setItemAsync(DEEPSEEK_KEY, deepseekKey.trim()); setDeepSeekKey(''); setDeepSeekConfigured(true); setError(''); }
    catch { setError('No se pudo guardar la clave de DeepSeek.'); }
  }

  async function removeDeepSeekKey() {
    try { await SecureStore.deleteItemAsync(DEEPSEEK_KEY); setDeepSeekConfigured(false); setAnalysis(null); setDeepSeekTest(''); }
    catch { setError('No se pudo borrar la clave de DeepSeek.'); }
  }

  async function testDeepSeek() {
    setBusy(true); setError(''); setDeepSeekTest('');
    try { await testDeepSeekConnection((await SecureStore.getItemAsync(DEEPSEEK_KEY)) ?? ''); setDeepSeekTest('DeepSeek respondió correctamente.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo conectar con DeepSeek.'); }
    finally { setBusy(false); }
  }

  async function saveGeminiKey() {
    if (!geminiKey.trim()) { setError('Introduce tu clave de Gemini.'); return; }
    try { await SecureStore.setItemAsync(GEMINI_KEY, geminiKey.trim()); setGeminiKey(''); setGeminiConfigured(true); setError(''); }
    catch { setError('No se pudo guardar la clave de Gemini.'); }
  }

  async function removeGeminiKey() {
    try { await SecureStore.deleteItemAsync(GEMINI_KEY); setGeminiConfigured(false); setGeminiTest(''); }
    catch { setError('No se pudo borrar la clave de Gemini.'); }
  }

  async function testGemini() {
    setBusy(true); setError(''); setGeminiTest('');
    try { await testGeminiConnection((await SecureStore.getItemAsync(GEMINI_KEY)) ?? ''); setGeminiTest('Gemini respondió correctamente.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo conectar con Gemini.'); }
    finally { setBusy(false); }
  }

  async function analyzeCapturedMatch(capture: TriunfoCapture) {
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true); setError(''); setAnalysis(null); setDetails(null); setResearch(null);
    try {
      if (Date.now() - Date.parse(capture.capturedAt) > 5 * 60_000) throw new Error('Las cuotas tienen más de cinco minutos. Captúralas de nuevo.');
      const footballKey = (await SecureStore.getItemAsync(KEY)) ?? '';
      const deepseekKey = (await SecureStore.getItemAsync(DEEPSEEK_KEY)) ?? '';
      if (!deepseekKey) throw new Error('Configura la clave de DeepSeek en Configuración de fútbol.');
      const geminiStoredKey = geminiConfigured ? ((await SecureStore.getItemAsync(GEMINI_KEY)) ?? '') : '';
      setStage('Identificando el encuentro en las cuatro ligas…');
      let match: FootballMatch;
      let context: FootballContext;
      let leagueCode: LeagueCode | null = null;
      try {
        const found = await findCapturedMatch(capture.teams, footballKey);
        match = found.match;
        leagueCode = found.league;
        setStage('Consultando resultados y posiciones + fuentes web en paralelo…');
        context = await getMatchContext(found.league, found.match, footballKey);
      } catch {
        match = { id: 0, utcDate: '', status: 'UNKNOWN', homeTeam: { id: 0, name: capture.teams[0] }, awayTeam: { id: 0, name: capture.teams[1] } };
        context = { standings: [], recent: [], fetchedAt: new Date().toISOString() };
      }
      setGoogleStatus('');
      setFlashscoreStatus('');
      const homeAliases = [capture.teams[0]];
      if (match.homeTeam.name && !homeAliases.includes(match.homeTeam.name)) homeAliases.push(match.homeTeam.name);
      if (match.homeTeam.shortName && !homeAliases.includes(match.homeTeam.shortName)) homeAliases.push(match.homeTeam.shortName);
      const awayAliases = [capture.teams[1]];
      if (match.awayTeam.name && !awayAliases.includes(match.awayTeam.name)) awayAliases.push(match.awayTeam.name);
      if (match.awayTeam.shortName && !awayAliases.includes(match.awayTeam.shortName)) awayAliases.push(match.awayTeam.shortName);
      const aliases: [string[], string[]] = [homeAliases, awayAliases];
      setStage(geminiStoredKey ? 'Consultando Google, Gemini y Flashscore en paralelo…' : 'Consultando Google y Flashscore en paralelo…');
      const [googleOutcome, geminiOutcome, flashscoreOutcome] = await Promise.allSettled([
        readGoogle(aliases),
        geminiStoredKey ? researchFootballWithGemini(geminiStoredKey, capture.teams) : Promise.resolve(null),
        researchFlashscore(aliases, leagueCode),
      ]);
      const google = googleOutcome.status === 'fulfilled' ? googleOutcome.value : null;
      const gemini = geminiOutcome.status === 'fulfilled' ? geminiOutcome.value : null;
      const flashscore = flashscoreOutcome.status === 'fulfilled' ? flashscoreOutcome.value : null;
      const geminiError = geminiOutcome.status === 'rejected' ? (geminiOutcome.reason instanceof Error ? geminiOutcome.reason.message : 'Gemini no respondió.') : '';
      const statusParts: string[] = [];
      statusParts.push(google ? `Ficha de Google: ${new Date(google.fetchedAt).toLocaleString()}.` : 'Google no entregó una ficha coincidente.');
      if (geminiStoredKey) statusParts.push(gemini ? `Gemini: ${new Date(gemini.fetchedAt).toLocaleString()}.` : `Gemini no entregó datos${geminiError ? ` (${geminiError})` : ''}.`);
      setGoogleStatus(statusParts.join(' '));
      setFlashscoreStatus(flashscore ? `Flashscore: ficha del partido en ${new Date(flashscore.fetchedAt).toLocaleString()}.` : 'Flashscore no entregó datos del partido.');
      setDetails({ match, context, league: leagueCode });
      const sections: string[] = [];
      const sources: { title: string; url: string }[] = [];
      if (google) {
        sections.push(`FICHA DE GOOGLE (consultada ${google.fetchedAt}):\n${google.header}\n${google.statistics}`);
        sources.push({ title: 'Google: ficha deportiva', url: google.url });
      }
      if (gemini) {
        sections.push(`INVESTIGACIÓN DE GEMINI (consultada ${gemini.fetchedAt}):\n${gemini.text}`);
        sources.push(...gemini.sources);
      }
      if (flashscore) {
        sections.push(`FLASHSCORE ficha completa del partido (consultada ${flashscore.fetchedAt}). Este bloque contiene: bajas con tipo de lesión, máximos goleadores de la temporada y sus goles, promedio de goles por partido (global y local/visitante), clasificación de la liga para ambos equipos, últimos 5 partidos de cada equipo con resultado, enfrentamientos H2H recientes, racha WWDLL, árbitro, estadio, entrenadores, y cuando aparecen, alineaciones previstas con rating promedio:\n${flashscore.body}`);
        sources.push({ title: 'Flashscore: ficha del partido', url: flashscore.matchUrl });
      }
      const webResearch: FootballResearch | undefined = sections.length
        ? { text: sections.join('\n\n'), sources, fetchedAt: new Date().toISOString() }
        : undefined;
      if (webResearch) setResearch(webResearch); else setResearch(null);
      if (Date.now() - Date.parse(capture.capturedAt) > 5 * 60_000) throw new Error('Las cuotas vencieron durante la búsqueda. Captúralas de nuevo.');
      setStage('Analizando estadísticas y cuotas…');
      let history = '';
      try { history = formatHistoryBlock(await computeBetStats()); }
      catch { history = ''; }
      const result = await analyzeFootballMatch(deepseekKey, match, context, profile, capture, webResearch, history || undefined);
      if (Date.now() - Date.parse(capture.capturedAt) > 5 * 60_000) throw new Error('Las cuotas vencieron durante el análisis. Captúralas de nuevo.');
      setAnalysis(result);
      setPicks(new Set(result.proposals.map((proposal) => proposal.captureId)));
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar el análisis.'); }
    finally { runningRef.current = false; setStage(''); setBusy(false); }
  }

  function togglePick(captureId: string) {
    setPicks((prev) => {
      const next = new Set(prev);
      if (next.has(captureId)) next.delete(captureId);
      else {
        const profileConfig = BETTING_PROFILES.find((item) => item.id === profile);
        if (profileConfig && next.size >= profileConfig.maxSelections) return prev;
        next.add(captureId);
      }
      return next;
    });
  }

  async function markCoupon() {
    if (!analysis || !triunfoCapture) return;
    const chosen = analysis.proposals.filter((proposal) => picks.has(proposal.captureId));
    const selections: TriunfoSelection[] = chosen.map((proposal) => ({ captureId: proposal.captureId, marketName: proposal.market, optionName: proposal.option }));
    if (!selections.length) { setMarkResult('Selecciona al menos una propuesta para marcar en el cupón.'); return; }
    if (Date.now() - Date.parse(triunfoCapture.capturedAt) > 5 * 60_000) { setMarkResult('Las cuotas tienen más de cinco minutos. Captúralas de nuevo antes de marcar.'); return; }
    setMarkResult('');
    try {
      await Promise.all(chosen.map((proposal) => insertBet({
        captureId: proposal.captureId,
        matchId: details?.match.id ?? 0,
        matchUtcDate: details?.match.utcDate || null,
        league: details?.league ?? null,
        homeTeam: details?.match.homeTeam.name || triunfoCapture.teams[0],
        awayTeam: details?.match.awayTeam.name || triunfoCapture.teams[1],
        market: proposal.market,
        selection: proposal.option,
        odd: Number(proposal.odd) || 0,
        confianza: proposal.confianza,
        profile,
      })));
    } catch (e) {
      setMarkResult(`No se pudo guardar la apuesta localmente: ${e instanceof Error ? e.message : 'error desconocido'}.`);
      return;
    }
    webRef.current?.injectJavaScript(buildMarkScript(selections));
    setSheet(false);
  }

  async function saveKey() {
    if (!key.trim()) { setError('Introduce la clave de Football-Data.org.'); return; }
    try {
      await SecureStore.setItemAsync(KEY, key.trim());
      setKey(''); setConfigured(true); setError('');
    } catch { setError('No se pudo guardar la clave en el dispositivo.'); }
  }

  async function load() {
    setBusy(true); setError(''); setLoaded(false); setMatches([]); setUpdated(null); setDetails(null); setAnalysis(null);
    try {
      const token = await SecureStore.getItemAsync(KEY);
      const results = await Promise.allSettled(leagues.map((code) => getUpcomingMatches(code, token ?? '')));
      const found: { league: LeagueCode; match: FootballMatch }[] = [];
      const failures: string[] = [];
      results.forEach((result, index) => {
        const code = leagues[index];
        if (result.status === 'fulfilled') found.push(...result.value.map((match) => ({ league: code, match })));
        else failures.push(`${FOOTBALL_LEAGUES.find((item) => item.code === code)?.name}: ${result.reason instanceof Error ? result.reason.message : 'Error de consulta.'}`);
      });
      found.sort((a, b) => Date.parse(a.match.utcDate) - Date.parse(b.match.utcDate));
      setMatches(found); setUpdated(new Date()); setLoaded(true);
      if (failures.length) setError(failures.join('\n'));
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron consultar los partidos.'); }
    finally { setBusy(false); }
  }

  async function removeKey() {
    try { await SecureStore.deleteItemAsync(KEY); setConfigured(false); setMatches([]); setLoaded(false); setUpdated(null); setError(''); }
    catch { setError('No se pudo borrar la clave.'); }
  }

  const profileConfig = BETTING_PROFILES.find((item) => item.id === profile);
  const selectedProposals: ProposalPick[] = analysis ? analysis.proposals.filter((proposal) => picks.has(proposal.captureId)) : [];
  const totalOdd = combinedOdd(selectedProposals);

  return <>
    <Stack.Screen options={{ title: 'Fútbol' }} />
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Text variant="titleMedium">Partidos de las cuatro ligas</Text>
      <Button icon="cog" onPress={() => setShowConfig(true)}>Configuración de fútbol</Button>
      <Text>Consulta partidos y estadísticas con Football-Data.org y pide un análisis inicial a DeepSeek. Captura cuotas de Triunfo Bet (intentará abrir Crear apuesta) y la app podrá marcarlas en el cupón para que tú confirmes.</Text>
      <Button mode="outlined" disabled={busy || !deepseekConfigured} onPress={() => { setTriunfoError(''); setMarkResult(''); setShowTriunfo(true); }}>Abrir Triunfo Bet</Button>
      {triunfoCapture && <Card><Card.Content>
        <Text variant="titleSmall">{triunfoCapture.teams.join(' vs. ')}</Text>
        <Text>{triunfoCapture.markets.length} mercados · {new Date(triunfoCapture.capturedAt).toLocaleString()}</Text>
        <Text>{triunfoCapture.betBuilderActive ? 'Captura en modo Crear apuesta.' : triunfoCapture.betBuilderTried ? 'Se encontró el botón Crear apuesta pero no se activó; captura sobre los mercados visibles.' : 'No se detectó el botón Crear apuesta en esta pantalla.'}</Text>
        <Text>Las cuotas pueden cambiar; vuelve a capturarlas si transcurren cinco minutos.</Text>
      </Card.Content></Card>}
      {!!markResult && <Text>{markResult}</Text>}
      {!deepseekConfigured && <Text>Configura la clave de DeepSeek desde Configuración de fútbol.</Text>}
      <Text variant="titleSmall">Perfil de análisis</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {BETTING_PROFILES.map((item) => <Chip key={item.id} selected={profile === item.id} disabled={busy} onPress={() => { setProfile(item.id); setAnalysis(null); setPicks(new Set()); }}>{item.label}</Chip>)}
      </View>
      <Text>{profileConfig?.description} Elige el perfil antes de capturar. El perfil no garantiza resultados.</Text>
      <Text>La app intentará leer la ficha deportiva de Google y complementarla con Football-Data.org. El análisis de DeepSeek consume tokens de tu cuenta.</Text>
      {busy && <><ActivityIndicator /><Text>{stage}</Text></>}
      {!!googleStatus && <Text>{googleStatus}</Text>}
      {!!flashscoreStatus && <Text>{flashscoreStatus}</Text>}
      {!!error && <Text style={{ color: '#b00020' }}>{error}</Text>}
      {details && <Text>{details.match.status === 'UNKNOWN' ? `No se pudo verificar la fecha y la liga de ${details.match.homeTeam.name} vs. ${details.match.awayTeam.name} en la fuente estructurada.` : `Encuentro identificado: ${details.match.homeTeam.name} vs. ${details.match.awayTeam.name} · ${new Date(details.match.utcDate).toLocaleString()}. Verifica que corresponda al encuentro capturado.`}</Text>}
      {research && <Card><Card.Content>
        <Text variant="titleMedium">Información encontrada</Text><Text>{research.text}</Text>
        <Text variant="titleSmall">Fuentes · {new Date(research.fetchedAt).toLocaleString()}</Text>
        {research.sources.map((source, index) => <Text key={`${source.url}-${index}`} onPress={() => Linking.openURL(source.url)} style={{ color: '#1769aa' }}>{source.title}</Text>)}
      </Card.Content></Card>}
      {analysis && <Card><Card.Content>
        <AnalysisSections analysis={analysis} />
        {analysis.proposals.length === 0 && <Text>DeepSeek no propuso selecciones con los datos disponibles.</Text>}
        {analysis.proposals.length > 0 && <Button mode="outlined" onPress={() => setSheet(true)}>Ver propuestas ({analysis.proposals.length})</Button>}
      </Card.Content></Card>}
    </ScrollView>
    {googleUri && <WebView<{}> ref={googleRef} source={{ uri: googleUri }} javaScriptEnabled domStorageEnabled onMessage={onGoogleMessage} onLoadEnd={() => { setTimeout(() => googleRef.current?.injectJavaScript(GOOGLE_SPORTS_SCRIPT), 1800); }} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />}
    {flashscoreUri && <WebView<{}> key={flashscoreUri} ref={flashscoreRef} source={{ uri: flashscoreUri }} javaScriptEnabled domStorageEnabled onMessage={onFlashscoreMessage} onLoadEnd={() => { const isMatch = flashscoreUri.includes('/partido/'); console.log(`[Flashscore] onLoadEnd uri=${flashscoreUri} script=${isMatch ? 'PAGE' : 'FIND'}`); const script = isMatch ? FLASHSCORE_MATCH_PAGE_SCRIPT : buildFlashscoreFindScript(flashscoreTeamsRef.current); setTimeout(() => flashscoreRef.current?.injectJavaScript(script), 2200); }} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />}
    <Modal visible={showConfig} animationType="slide" onRequestClose={() => setShowConfig(false)}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} keyboardShouldPersistTaps="handled">
        <Text variant="headlineSmall">Configuración de fútbol</Text>
        <Text>Las claves se guardan en este dispositivo.</Text>
        <Button onPress={() => Linking.openURL('https://www.football-data.org/client/register')}>Crear clave de Football-Data.org</Button>
        <TextInput label={configured ? 'Cambiar clave de Football-Data.org' : 'Clave de Football-Data.org'} value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false} />
        <Button mode="outlined" onPress={saveKey}>Guardar clave de Football-Data.org</Button>
        {configured && <Button onPress={removeKey}>Eliminar clave de Football-Data.org</Button>}
        <TextInput label={deepseekConfigured ? 'Cambiar clave de DeepSeek' : 'Clave de DeepSeek'} value={deepseekKey} onChangeText={setDeepSeekKey} secureTextEntry autoCapitalize="none" autoCorrect={false} />
        <Button mode="outlined" onPress={saveDeepSeekKey}>Guardar clave de DeepSeek</Button>
        {deepseekConfigured && <Button disabled={busy} onPress={testDeepSeek}>Probar conexión con DeepSeek</Button>}
        {!!deepseekTest && <Text>{deepseekTest}</Text>}
        {deepseekConfigured && <Button onPress={removeDeepSeekKey}>Eliminar clave de DeepSeek</Button>}
        <Text variant="titleSmall">Gemini (opcional)</Text>
        <Text>Si configuras una clave de Gemini, se consulta en paralelo con Google para enriquecer la información que recibe DeepSeek. Si falla o no la configuras, el análisis continúa con lo que haya.</Text>
        <Button onPress={() => Linking.openURL('https://aistudio.google.com/app/apikey')}>Crear clave de Gemini</Button>
        <TextInput label={geminiConfigured ? 'Cambiar clave de Gemini' : 'Clave de Gemini'} value={geminiKey} onChangeText={setGeminiKey} secureTextEntry autoCapitalize="none" autoCorrect={false} />
        <Button mode="outlined" onPress={saveGeminiKey}>Guardar clave de Gemini</Button>
        {geminiConfigured && <Button disabled={busy} onPress={testGemini}>Probar conexión con Gemini</Button>}
        {!!geminiTest && <Text>{geminiTest}</Text>}
        {geminiConfigured && <Button onPress={removeGeminiKey}>Eliminar clave de Gemini</Button>}
        {!!error && <Text style={{ color: '#b00020' }}>{error}</Text>}
        <Button onPress={() => { setError(''); setShowConfig(false); }}>Volver a fútbol</Button>
      </ScrollView>
    </Modal>
    <Modal visible={showTriunfo} animationType="slide" onRequestClose={() => setShowTriunfo(false)}>
      <View style={{ flex: 1 }}>
        <Text style={{ padding: 12 }}>Abre un partido y sus mercados. Inicia sesión y resuelve el captcha si el sitio lo solicita. Al capturar, la app intentará abrir Crear apuesta para permitir combinadas.</Text>
        {!!triunfoError && <Text style={{ color: '#b00020', paddingHorizontal: 12 }}>{triunfoError}</Text>}
        <WebView<{}> ref={webRef} source={{ uri: 'https://triunfobet.com/altenar' }} javaScriptEnabled domStorageEnabled onMessage={onTriunfoMessage} style={{ flex: 1 }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', padding: 8 }}>
          <Button onPress={() => setShowTriunfo(false)}>Cerrar</Button>
          {analysis && analysis.proposals.length > 0 && !sheet && <Button onPress={() => setSheet(true)}>Ver propuestas ({analysis.proposals.length})</Button>}
          <Button mode="contained" disabled={busy} onPress={() => { setTriunfoError(''); setMarkResult(''); webRef.current?.injectJavaScript(CAPTURE_TRIUNFO_SCRIPT); }}>Capturar y analizar</Button>
        </View>
        {sheet && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '75%', backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#ccc', elevation: 8 }}>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
            <Text variant="titleMedium">Propuestas de DeepSeek</Text>
            {busy && <><ActivityIndicator /><Text>{stage}</Text></>}
            {!!error && <Text style={{ color: '#b00020' }}>{error}</Text>}
            {analysis && <>
              <AnalysisSections analysis={analysis} />
              {analysis.proposals.length === 0 && <Text>DeepSeek no propuso selecciones con los datos disponibles.</Text>}
              {analysis.proposals.length > 0 && <Text variant="titleSmall" style={{ marginTop: 6 }}>Marca las propuestas que quieras enviar al cupón</Text>}
              {analysis.proposals.map((proposal) => <Card key={proposal.captureId}><Card.Content>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Checkbox status={picks.has(proposal.captureId) ? 'checked' : 'unchecked'} onPress={() => togglePick(proposal.captureId)} />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text variant="titleSmall" style={{ flex: 1 }}>{proposal.market}</Text>
                      <Chip compact style={{ backgroundColor: CONFIANZA_COLOR[proposal.confianza] }} textStyle={{ color: '#fff' }}>Confianza {proposal.confianza}</Chip>
                    </View>
                    <Text>{proposal.option} · cuota {proposal.odd}</Text>
                    {!!proposal.rationale && <Text style={{ color: '#555' }}>{proposal.rationale}</Text>}
                  </View>
                </View>
              </Card.Content></Card>)}
              {analysis.proposals.length > 0 && <Text>Seleccionadas: {selectedProposals.length}/{profileConfig?.maxSelections ?? 1}{totalOdd !== null ? ` · cuota combinada ${totalOdd.toFixed(2)}` : ''}</Text>}
              {selectedProposals.length === 6 && <Text>Has alcanzado el máximo de 6 selecciones permitido por Crear apuesta.</Text>}
            </>}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Button onPress={() => setSheet(false)}>Volver al cupón</Button>
              <Button mode="contained" disabled={busy || !analysis || selectedProposals.length === 0} onPress={markCoupon}>Marcar en cupón</Button>
            </View>
            {!!markResult && <Text>{markResult}</Text>}
          </ScrollView>
        </View>}
      </View>
    </Modal>
  </>;
}

function AnalysisSections({ analysis }: { analysis: MatchAnalysis }) {
  return <View style={{ gap: 10 }}>
    <Text>{analysis.resumen}</Text>
    {analysis.datos_usados.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {analysis.datos_usados.map((dato, index) => <Chip key={`${dato}-${index}`} compact>{dato}</Chip>)}
    </View>}
    {!!analysis.analisis.forma && <View>
      <Text variant="titleSmall">Forma reciente</Text>
      <Text>{analysis.analisis.forma}</Text>
    </View>}
    {!!analysis.analisis.h2h && <View>
      <Text variant="titleSmall">Enfrentamientos directos</Text>
      <Text>{analysis.analisis.h2h}</Text>
    </View>}
    {!!analysis.analisis.lesiones_clave && <View>
      <Text variant="titleSmall">Lesiones clave</Text>
      <Text>{analysis.analisis.lesiones_clave}</Text>
    </View>}
    {!!analysis.bajas && <View style={{ padding: 8, backgroundColor: '#fff3e0', borderRadius: 4 }}>
      <Text variant="titleSmall">Bajas</Text>
      <Text>{analysis.bajas}</Text>
    </View>}
    {analysis.advertencias.length > 0 && <View style={{ padding: 8, backgroundColor: '#fff8e1', borderRadius: 4 }}>
      <Text variant="titleSmall">Advertencias</Text>
      {analysis.advertencias.map((adv, index) => <Text key={`${index}-${adv.slice(0, 20)}`}>• {adv}</Text>)}
    </View>}
    {analysis.fuentes.length > 0 && <View>
      <Text variant="titleSmall">Fuentes</Text>
      {analysis.fuentes.map((fuente, index) => <Text key={`${fuente.url}-${index}`} onPress={() => Linking.openURL(fuente.url)} style={{ color: '#1769aa' }}>• {fuente.title}</Text>)}
    </View>}
  </View>;
}
