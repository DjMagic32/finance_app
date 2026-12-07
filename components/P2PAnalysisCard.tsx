import { View } from 'react-native';
import { Card, Chip, DataTable, Divider, HelperText, Text } from 'react-native-paper';

import { AppColors } from '@/constants/theme';
import { S } from '@/constants/strings';
import type { P2PAd, P2PAnalysis } from '@/services/p2p';

function fmtBs(n: number): string {
  return n.toLocaleString('es-VE', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
}

function fmtPct(n: number | null): string {
  if (n == null) return '—';
  return `${(n * 100).toLocaleString('es-VE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}%`;
}

function fmtInt(n: number): string {
  return n.toLocaleString('es-VE', { maximumFractionDigits: 0 });
}

function PriceBlock({
  title,
  price,
  marginPct,
  profitVes,
  amountUsdt,
}: {
  title: string;
  price: number;
  marginPct: number | null;
  profitVes: number | null;
  amountUsdt: number;
}) {
  const marginColor =
    marginPct == null ? '#666' : marginPct < 0 ? AppColors.gasto : AppColors.ingreso;
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: '#666', fontSize: 12 }}>{title}</Text>
      <Text variant="headlineSmall" style={{ fontWeight: '700' }}>
        {fmtBs(price)} <Text style={{ fontSize: 12, fontWeight: '400', color: '#666' }}>Bs</Text>
      </Text>
      <Text style={{ color: marginColor, fontWeight: '600' }}>
        {S.p2p.margen}: {fmtPct(marginPct)}
      </Text>
      <Text style={{ color: '#666', fontSize: 12 }}>
        {S.p2p.ganancia}: {profitVes != null ? `${fmtBs(profitVes)} Bs` : '—'} por {amountUsdt} USDT
      </Text>
    </View>
  );
}

function AdRow({ ad, rank }: { ad: P2PAd; rank: number }) {
  return (
    <DataTable.Row>
      <DataTable.Cell style={{ flex: 0.3 }}>{rank}</DataTable.Cell>
      <DataTable.Cell style={{ flex: 2 }}>
        <View style={{ gap: 1 }}>
          <Text numberOfLines={1} style={{ fontSize: 13 }}>
            {ad.advertiserName}
          </Text>
          <Text style={{ fontSize: 11, color: '#666' }}>
            {fmtInt(ad.advertiserOrders)} órd ·{' '}
            {ad.advertiserCompletionRate != null
              ? `${Math.round(ad.advertiserCompletionRate * 100)}%`
              : '—'}
          </Text>
        </View>
      </DataTable.Cell>
      <DataTable.Cell numeric style={{ flex: 1 }}>
        {fmtBs(ad.price)}
      </DataTable.Cell>
      <DataTable.Cell numeric style={{ flex: 1.3 }}>
        <Text style={{ fontSize: 11, color: '#666' }}>
          {fmtInt(ad.minAmountVes)}–{fmtInt(ad.maxAmountVes)}
        </Text>
      </DataTable.Cell>
    </DataTable.Row>
  );
}

export function P2PAnalysisCard({ analysis }: { analysis: P2PAnalysis }) {
  const sideLabel = analysis.side === 'SELL' ? S.p2p.vender : S.p2p.comprar;
  return (
    <Card>
      <Card.Content style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="titleMedium" style={{ flex: 1 }}>
            {sideLabel} — {analysis.amountUsdt} USDT
          </Text>
          <Chip
            compact
            style={{
              backgroundColor: analysis.side === 'SELL' ? '#E8F5E9' : '#E3F2FD',
            }}>
            {analysis.side}
          </Chip>
        </View>

        {analysis.warnings.map((w, i) => (
          <HelperText key={i} type="info" visible style={{ padding: 0 }}>
            {w}
          </HelperText>
        ))}
        <Text style={{ color: '#666', fontSize: 12 }}>La diferencia compara anuncios, no calcula tu ganancia real ni incluye comisiones o costo de adquisición.</Text>
        <Text style={{ color: '#444', fontSize: 13 }}>
          {analysis.side === 'BUY'
            ? 'Comprar: el precio indica cuántos bolívares pagarías por cada USDT en tu anuncio. Un precio más alto puede hacerlo más competitivo.'
            : 'Vender: el precio indica cuántos bolívares recibirías por cada USDT en tu anuncio. Un precio más bajo puede hacerlo más competitivo.'}
        </Text>
        <Text style={{ color: '#444', fontSize: 13 }}>El precio agresivo busca destacar frente al mejor anuncio observado; el conservador se basa en otro anuncio de la lista y no garantiza una posición.</Text>

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <PriceBlock
            title={S.p2p.agresivo}
            price={analysis.aggressivePrice}
            marginPct={analysis.aggressiveMarginPct}
            profitVes={analysis.aggressiveProfitVes}
            amountUsdt={analysis.amountUsdt}
          />
          <PriceBlock
            title={S.p2p.conservador}
            price={analysis.conservativePrice}
            marginPct={analysis.conservativeMarginPct}
            profitVes={analysis.conservativeProfitVes}
            amountUsdt={analysis.amountUsdt}
          />
        </View>

        <Divider />

        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: '#666', fontSize: 13 }}>{S.p2p.cover}</Text>
          <Text style={{ fontWeight: '600' }}>
            {analysis.coverPrice != null ? `${fmtBs(analysis.coverPrice)} Bs` : '—'}
          </Text>
        </View>

        {analysis.viableSameSide.length > 0 && (
          <>
            <Divider />
            <Text variant="titleSmall">{S.p2p.competidores}</Text>
            <DataTable>
              <DataTable.Header>
                <DataTable.Title style={{ flex: 0.3 }}>#</DataTable.Title>
                <DataTable.Title style={{ flex: 2 }}>Trader</DataTable.Title>
                <DataTable.Title numeric style={{ flex: 1 }}>
                  Precio
                </DataTable.Title>
                <DataTable.Title numeric style={{ flex: 1.3 }}>
                  Rango (Bs)
                </DataTable.Title>
              </DataTable.Header>
              {analysis.viableSameSide.map((ad, i) => (
                <AdRow key={`${ad.advertiserName}-${i}`} ad={ad} rank={i + 1} />
              ))}
            </DataTable>
          </>
        )}
      </Card.Content>
    </Card>
  );
}
