import type { FootballContext, FootballMatch } from './football';
import type { FootballResearch } from './deepseek-football';

async function generate(key: string, prompt: string, useSearch = false): Promise<{ text: string; citations: { title: string; url: string }[] }> {
  if (!key.trim()) throw new Error('Configura tu clave de Gemini.');
  const body: Record<string, unknown> = { contents: [{ parts: [{ text: prompt }] }] };
  if (useSearch) body.tools = [{ google_search: {} }];
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.trim() },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 400 || response.status === 401 || response.status === 403) throw new Error('Gemini rechazó la solicitud o la clave. Revisa la clave y el acceso a la API.');
    if (response.status === 429) throw new Error('Gemini alcanzó el límite de uso; intenta más tarde.');
    throw new Error(`No se pudo consultar Gemini (HTTP ${response.status}).`);
  }
  const result = await response.json();
  const candidate = result.candidates?.[0];
  const text = candidate?.content?.parts?.map((part: { text?: string }) => part.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini no devolvió un análisis de texto.');
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  const citations = (Array.isArray(chunks) ? chunks : []).flatMap((chunk: any) => {
    const web = chunk?.web;
    return typeof web?.uri === 'string' && /^https?:\/\//i.test(web.uri) ? [{ title: typeof web.title === 'string' ? web.title : web.uri, url: web.uri }] : [];
  });
  return { text, citations };
}

export function testGeminiConnection(key: string): Promise<{ text: string; citations: { title: string; url: string }[] }> {
  return generate(key, 'Responde solamente: Conexión con Gemini correcta.');
}

export async function researchFootballWithGemini(key: string, teams: string[]): Promise<FootballResearch> {
  const hoy = new Date().toISOString().slice(0, 10);
  const prompt = `Hoy es ${hoy}. Busca información reciente y verificable para el partido ${teams[0]} contra ${teams[1]}. Investiga y resume: forma reciente (últimos 5 partidos oficiales de cada equipo con resultado), promedio de goles por partido de cada equipo, goleador principal y sus goles recientes, promedio de córners por equipo, córners del último enfrentamiento directo con fecha (puede ser hace meses porque sólo se enfrentan cada varios meses — cita la fecha), promedio de tarjetas amarillas y rojas por equipo, y especialmente bajas, lesiones y sanciones vigentes de cada equipo.\n\nREGLAS: lesiones/alineaciones sólo últimos 7 días. Promedios/forma sólo últimos 5 partidos oficiales. H2H puede ser más viejo pero SIEMPRE cita la fecha. Cada dato debe venir con su fuente (URL) y fecha visible. Si algo no lo encuentras fresco, di 'sin información reciente de X'. No inventes.\n\nDevuelve texto llano agrupado por secciones: Forma, Goleadores, Córners, Tarjetas, H2H, Bajas. Nada de JSON.`;
  const { text, citations } = await generate(key, prompt, true);
  return { text, sources: citations, fetchedAt: new Date().toISOString() };
}

export function analyzeFootballMatch(key: string, match: FootballMatch, context: FootballContext): Promise<{ text: string; citations: { title: string; url: string }[] }> {
  const prompt = `Analiza este partido de fútbol en español claro usando exclusivamente los datos proporcionados. Son datos de Football-Data.org consultados en ${context.fetchedAt}. Distingue hechos de inferencias, indica información faltante y no presentes ninguna predicción como segura. No inventes cuotas ni mercados. Como todavía no hay cuotas verificadas, no propongas una apuesta concreta ni un monto.\nPartido: ${match.homeTeam.name} contra ${match.awayTeam.name}; inicio: ${match.utcDate}.\nPosiciones: ${JSON.stringify(context.standings)}. Resultados recientes: ${JSON.stringify(context.recent)}.`;
  return generate(key, prompt);
}
