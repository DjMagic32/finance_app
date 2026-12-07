import { Stack, useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Button, Card, Chip, SegmentedButtons, Text } from 'react-native-paper';

import type { Bet } from '@/db/schema';
import { type BetStatus, deleteBet, listBets, updateBetStatus } from '@/services/bets';
import { autoResolvePendingBets } from '@/services/bets-resolver';

const FOOTBALL_KEY = 'football_data_api_key_v1';

const STATUS_LABEL: Record<BetStatus, string> = {
  pendiente: 'Pendientes',
  ganada: 'Ganadas',
  perdida: 'Perdidas',
  void: 'Anuladas',
};

const CONFIANZA_COLOR: Record<'alta' | 'media' | 'baja', string> = { alta: '#1b5e20', media: '#ef6c00', baja: '#b00020' };

export default function MisApuestasScreen() {
  const [filter, setFilter] = useState<BetStatus>('pendiente');
  const [rows, setRows] = useState<Bet[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resolveBusy, setResolveBusy] = useState(false);
  const [resolveResult, setResolveResult] = useState('');

  const load = useCallback(async (status: BetStatus) => {
    setBusy(true); setError('');
    try { setRows(await listBets(status)); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron leer las apuestas.'); }
    finally { setBusy(false); }
  }, []);

  useFocusEffect(useCallback(() => { void load(filter); }, [filter, load]));

  async function runAutoResolve() {
    setResolveBusy(true); setResolveResult(''); setError('');
    try {
      const token = (await SecureStore.getItemAsync(FOOTBALL_KEY)) ?? '';
      if (!token) { setResolveResult('Configura la clave de Football-Data.org en Fútbol → Configuración.'); return; }
      const result = await autoResolvePendingBets(token);
      const parts = [`Resueltas ${result.resolved}`, `sin resolver ${result.unresolved}`];
      if (result.noData) parts.push(`sin marcador ${result.noData}`);
      if (result.errors.length) parts.push(`errores: ${result.errors.join('; ')}`);
      setResolveResult(parts.join(' · '));
      await load(filter);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo auto-resolver.'); }
    finally { setResolveBusy(false); }
  }

  async function changeStatus(id: number, status: BetStatus) {
    try { await updateBetStatus(id, status); await load(filter); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo actualizar la apuesta.'); }
  }

  function confirmDelete(id: number) {
    Alert.alert('Borrar apuesta', '¿Seguro que quieres borrarla? No se podrá recuperar.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: async () => {
        try { await deleteBet(id); await load(filter); }
        catch (e) { setError(e instanceof Error ? e.message : 'No se pudo borrar la apuesta.'); }
      } },
    ]);
  }

  return <>
    <Stack.Screen options={{ title: 'Mis apuestas' }} />
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
      <Text>Las apuestas se guardan cuando marcas en el cupón. Márcalas como ganadas, perdidas o anuladas para que el sistema aprenda con el tiempo.</Text>
      <Button mode="outlined" icon="auto-fix" loading={resolveBusy} disabled={resolveBusy} onPress={runAutoResolve}>
        Auto-resolver mercados estándar
      </Button>
      <Text style={{ color: '#555' }}>Consulta el marcador final en Football-Data.org (≥2h después del inicio) y resuelve 1X2, doble oportunidad, ambos marcan, total de goles y resultado al descanso. Otros mercados siguen siendo manuales.</Text>
      {!!resolveResult && <Text>{resolveResult}</Text>}
      <SegmentedButtons
        value={filter}
        onValueChange={(value) => setFilter(value as BetStatus)}
        buttons={(Object.keys(STATUS_LABEL) as BetStatus[]).map((status) => ({ value: status, label: STATUS_LABEL[status] }))}
      />
      {busy && <Text>Cargando…</Text>}
      {!!error && <Text style={{ color: '#b00020' }}>{error}</Text>}
      {!busy && rows.length === 0 && <Text>Todavía no hay apuestas con este estado.</Text>}
      {rows.map((bet) => <Card key={bet.id}><Card.Content>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="titleSmall" style={{ flex: 1 }}>{bet.homeTeam} vs. {bet.awayTeam}</Text>
          <Chip compact style={{ backgroundColor: CONFIANZA_COLOR[bet.confianza as 'alta' | 'media' | 'baja'] }} textStyle={{ color: '#fff' }}>{bet.confianza}</Chip>
        </View>
        <Text>{bet.market} · {bet.selection} · cuota {bet.odd.toFixed(2)}</Text>
        <Text style={{ color: '#555' }}>Perfil {bet.profile} · {bet.league ?? 'liga sin identificar'}{bet.matchUtcDate ? ` · ${new Date(bet.matchUtcDate).toLocaleString()}` : ''}</Text>
        <Text style={{ color: '#555' }}>Guardada {new Date(bet.createdAt).toLocaleString()}{bet.resolvedAt ? ` · resuelta ${new Date(bet.resolvedAt).toLocaleString()}` : ''}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {bet.status !== 'ganada' && <Button mode="contained-tonal" compact onPress={() => changeStatus(bet.id, 'ganada')}>Ganada</Button>}
          {bet.status !== 'perdida' && <Button mode="contained-tonal" compact onPress={() => changeStatus(bet.id, 'perdida')}>Perdida</Button>}
          {bet.status !== 'void' && <Button mode="contained-tonal" compact onPress={() => changeStatus(bet.id, 'void')}>Anular</Button>}
          {bet.status !== 'pendiente' && <Button mode="outlined" compact onPress={() => changeStatus(bet.id, 'pendiente')}>Pendiente</Button>}
          <Button mode="text" compact textColor="#b00020" onPress={() => confirmDelete(bet.id)}>Borrar</Button>
        </View>
      </Card.Content></Card>)}
    </ScrollView>
  </>;
}
