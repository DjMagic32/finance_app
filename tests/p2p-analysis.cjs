const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = ts.transpileModule(fs.readFileSync('services/p2p.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const moduleUnderTest = { exports: {} };
const requests = [];
const makeAd = (tradeType, price, min, max, stock, method = 'PagoMovil') => ({
  adv: { tradeType, asset: 'USDT', fiatUnit: 'VES', price: String(price), minSingleTransAmount: String(min), maxSingleTransAmount: String(max), surplusAmount: String(stock), tradeMethods: [{ identifier: method }] },
  advertiser: { nickName: 'Ejemplo', monthOrderCount: 500, monthFinishRate: 0.99 },
});
const fakeFetch = async (_url, options) => {
  const body = JSON.parse(options.body);
  requests.push(body);
  const side = body.tradeType === 'BUY' ? 'SELL' : 'BUY';
  return { ok: true, json: async () => ({ code: '000000', data: [makeAd(side, 100, 100, 10000, 100), makeAd(side, 101, 100, 10000, 100, 'BANK'), makeAd(side, 102, 100, 10000, 0)] }) };
};
vm.runInNewContext(source, { module: moduleUnderTest, exports: moduleUnderTest.exports, require: () => ({}), URL, fetch: fakeFetch });
const { fetchPublicP2PAds, analyzeMarket } = moduleUnderTest.exports;

(async () => {
  const sellAds = await fetchPublicP2PAds('SELL', 'PagoMovil');
  const buyAds = await fetchPublicP2PAds('BUY', 'PagoMovil');
  assert.equal(requests[0].tradeType, 'BUY');
  assert.equal(requests[1].tradeType, 'SELL');
  assert.deepEqual(requests[0].payTypes, ['PagoMovil']);
  assert.equal(sellAds.length, 2);
  assert.equal(buyAds.length, 2);
  const result = analyzeMarket({ side: 'SELL', amountUsdt: 10, sameSideAds: sellAds, oppositeSideAds: buyAds });
  assert.equal(result.viableSameSide.length, 1, 'No debe usar anuncios sin saldo');
  assert.equal(result.aggressivePrice, 99.99);
  assert.equal(result.oppositeSide.length, 1, 'La referencia también debe admitir el monto');
  assert.equal(result.coverPrice, 100);
  const noReference = analyzeMarket({ side: 'SELL', amountUsdt: 1000, sameSideAds: sellAds, oppositeSideAds: buyAds });
  assert.equal(noReference.viableSameSide.length, 0);
  assert.equal(noReference.coverPrice, null);
  console.log('P2P: lados, Pago Móvil, saldo y límites comprobados.');
})().catch(error => { console.error(error); process.exitCode = 1; });
