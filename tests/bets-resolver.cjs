const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = ts.transpileModule(fs.readFileSync('services/bets-resolver.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const moduleUnderTest = { exports: {} };
vm.runInNewContext(source, {
  module: moduleUnderTest,
  exports: moduleUnderTest.exports,
  require: () => ({}),
  fetch: () => { throw new Error('no network'); },
  setTimeout,
});
const { resolveBet } = moduleUnderTest.exports;

const baseBet = {
  id: 1, captureId: 'opt-1', matchId: 10, matchUtcDate: '2026-01-01T00:00:00Z',
  league: 'PD', homeTeam: 'Real Madrid CF', awayTeam: 'Athletic Club',
  market: '', selection: '', odd: 2.0, confianza: 'media', profile: 'conservador',
  status: 'pendiente', createdAt: '2026-01-01T00:00:00Z', resolvedAt: null,
};
const score = (fh, fa, hh = null, ha = null) => ({ matchId: 10, status: 'FINISHED', fullTimeHome: fh, fullTimeAway: fa, halfTimeHome: hh, halfTimeAway: ha });

function run(name, fn) {
  try { fn(); console.log('ok', name); }
  catch (e) { console.error('fail', name, e.message); process.exitCode = 1; }
}

run('1X2 Local gana', () => {
  const r = resolveBet({ ...baseBet, market: 'Resultado final', selection: 'Local' }, score(2, 1));
  assert.equal(r.status, 'ganada');
});
run('1X2 Empate pierde con victoria local', () => {
  const r = resolveBet({ ...baseBet, market: 'Ganador del partido', selection: 'Empate' }, score(2, 1));
  assert.equal(r.status, 'perdida');
});
run('1X2 por nombre de equipo (home)', () => {
  const r = resolveBet({ ...baseBet, market: '1X2', selection: 'Real Madrid' }, score(3, 0));
  assert.equal(r.status, 'ganada');
});
run('1X2 por nombre de equipo (away) pierde', () => {
  const r = resolveBet({ ...baseBet, market: '1X2', selection: 'Athletic' }, score(3, 0));
  assert.equal(r.status, 'perdida');
});
run('Doble oportunidad 1X con empate gana', () => {
  const r = resolveBet({ ...baseBet, market: 'Doble oportunidad', selection: '1X' }, score(1, 1));
  assert.equal(r.status, 'ganada');
});
run('Doble oportunidad X2 con victoria local pierde', () => {
  const r = resolveBet({ ...baseBet, market: 'Doble oportunidad', selection: 'X2' }, score(2, 0));
  assert.equal(r.status, 'perdida');
});
run('Ambos marcan Sí con 0-0 pierde', () => {
  const r = resolveBet({ ...baseBet, market: 'Ambos equipos marcan', selection: 'Sí' }, score(0, 0));
  assert.equal(r.status, 'perdida');
});
run('Ambos marcan No con 0-0 gana', () => {
  const r = resolveBet({ ...baseBet, market: 'Ambos equipos marcan', selection: 'No' }, score(0, 0));
  assert.equal(r.status, 'ganada');
});
run('Más de 2.5 con 3 goles gana', () => {
  const r = resolveBet({ ...baseBet, market: 'Total de goles', selection: 'Más de 2.5' }, score(2, 1));
  assert.equal(r.status, 'ganada');
});
run('Menos de 2.5 con 3 goles pierde', () => {
  const r = resolveBet({ ...baseBet, market: 'Total de goles', selection: 'Menos de 2.5' }, score(2, 1));
  assert.equal(r.status, 'perdida');
});
run('Total goles exactamente en línea 3.0 es void', () => {
  const r = resolveBet({ ...baseBet, market: 'Total de goles', selection: 'Más de 3' }, score(2, 1));
  assert.equal(r.status, 'void');
});
run('Descanso Local con 1-0 al descanso gana', () => {
  const r = resolveBet({ ...baseBet, market: 'Resultado al descanso', selection: 'Local' }, score(2, 1, 1, 0));
  assert.equal(r.status, 'ganada');
});
run('Descanso sin half-time disponible devuelve null', () => {
  const r = resolveBet({ ...baseBet, market: 'Medio tiempo', selection: 'Local' }, score(2, 1));
  assert.equal(r.status, null);
});
run('Mercado desconocido devuelve null', () => {
  const r = resolveBet({ ...baseBet, market: 'Corner del partido', selection: 'Más de 9.5' }, score(2, 1));
  assert.equal(r.status, null);
});
