import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Modal, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Appbar,
  Button,
  Card,
  HelperText,
  List,
  SegmentedButtons,
  Snackbar,
  Text,
  TextInput,
} from 'react-native-paper';
import type { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import { WebView } from 'react-native-webview';

import { P2PAnalysisCard } from '@/components/P2PAnalysisCard';
import { S } from '@/constants/strings';
import { AppColors } from '@/constants/theme';
import type { P2pMarketSnapshot } from '@/db/schema';
import {
  BINANCE_LOGIN_URL,
  BINANCE_P2P_URL,
  P2PAd,
  P2PAnalysis,
  P2PPaymentFilter,
  P2PSide,
  analyzeMarket,
  deleteSnapshot,
  fetchPublicP2PAds,
  getRecentSnapshots,
  isBinanceUrl,
  normalizeAds,
  saveSnapshot,
} from '@/services/p2p';

// JS inyectado antes de cargar la página. Engancha fetch y XMLHttpRequest para capturar
// las respuestas de /c2c/adv/search sin depender de los selectores CSS de Binance.
const HOOK_JS = `
(function() {
  if (window.__p2pHook) return;
  window.__p2pHook = true;
  var post = function(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  var matches = function(u) { return typeof u === 'string' && u.indexOf('/c2c/adv/search') !== -1; };

  var origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url);
    var body = init && typeof init.body === 'string' ? init.body : null;
    var p = origFetch(input, init);
    p.then(function(res) {
      try {
        if (matches(url)) {
          res.clone().json().then(function(data) {
            post({ type: 'p2p_ads', url: url, requestBody: body, data: data });
          }).catch(function() {});
        }
      } catch (e) {}
    }).catch(function() {});
    return p;
  };

  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__p2pUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function(body) {
    var self = this;
    var u = this.__p2pUrl;
    var reqBody = typeof body === 'string' ? body : null;
    if (matches(u)) {
      this.addEventListener('load', function() {
        try {
          var data = JSON.parse(self.responseText);
          post({ type: 'p2p_ads', url: u, requestBody: reqBody, data: data });
        } catch (e) {}
      });
    }
    return origSend.apply(this, arguments);
  };

  post({ type: 'p2p_hook_ready' });
})(); true;
`;

export default function P2PScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [side, setSide] = useState<P2PSide>('SELL');
  const [amountText, setAmountText] = useState<string>('100');
  const [analysis, setAnalysis] = useState<P2PAnalysis | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<P2PPaymentFilter>('PagoMovil');
  const [fetching, setFetching] = useState(false);
  const [snapshots, setSnapshots] = useState<P2pMarketSnapshot[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [snack, setSnack] = useState<string | null>(null);

  const [webOpen, setWebOpen] = useState(false);
  const [webUrl, setWebUrl] = useState<string>(BINANCE_LOGIN_URL);
  const webRef = useRef<WebView<{}>>(null);
  const currentUrl = useRef<string>(BINANCE_LOGIN_URL);

  // Buffers de capturas: la última lista vista de cada lado. Se resetean al abrir el WebView.
  const capturedRef = useRef<{ SELL: P2PAd[]; BUY: P2PAd[] }>({ SELL: [], BUY: [] });
  const [captureCount, setCaptureCount] = useState<number>(0);

  const amountUsdt = Math.max(0, parseFloat(amountText.replace(',', '.')) || 0);

  const loadSnapshots = useCallback(async () => {
    setSnapshots(await getRecentSnapshots(10));
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadSnapshots();
    }, [loadSnapshots]),
  );

  const onOpenBinance = () => {
    if (amountUsdt <= 0) {
      Alert.alert('Monto inválido', 'Escribe un monto en USDT mayor a 0.');
      return;
    }
    capturedRef.current = { SELL: [], BUY: [] };
    setCaptureCount(0);
    setWebUrl(BINANCE_LOGIN_URL);
    setWebOpen(true);
  };

  const onGoToP2P = () => {
    webRef.current?.injectJavaScript(
      `window.location.href = ${JSON.stringify(BINANCE_P2P_URL)}; true;`,
    );
  };

  const onWebNav = (nav: WebViewNavigation) => {
    currentUrl.current = nav.url;
    if (!isBinanceUrl(nav.url)) {
      webRef.current?.stopLoading();
      webRef.current?.goBack();
      Alert.alert('Bloqueado', 'La app solo permite navegar dentro de binance.com.');
    }
  };

  const onShouldStart = (nav: { url: string }) => isBinanceUrl(nav.url);

  const onWebMessage = (ev: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(ev.nativeEvent.data);
      if (msg?.type === 'p2p_ads') {
        const ads = normalizeAds(msg.data);
        for (const detected of ['BUY', 'SELL'] as const) {
          const matching = ads.filter(ad => ad.tradeType === detected);
          if (matching.length === 0) continue;
          capturedRef.current[detected] = matching;
          setCaptureCount((c) => c + 1);
        }
      }
    } catch {
      // ignoramos
    }
  };

  const onAnalyzePublic = async () => {
    if (fetching) return;
    if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) {
      Alert.alert('Monto inválido', 'Escribe un monto en USDT mayor a 0.');
      return;
    }
    setAnalysis(null);
    setFetching(true);
    try {
      const opposite = side === 'SELL' ? 'BUY' : 'SELL';
      const [sameSideAds, oppositeSideAds] = await Promise.all([
        fetchPublicP2PAds(side, paymentFilter),
        fetchPublicP2PAds(opposite, paymentFilter),
      ]);
      const result = analyzeMarket({ side, amountUsdt, sameSideAds, oppositeSideAds });
      if (result.viableSameSide.length === 0) {
        Alert.alert('Sin anuncios compatibles', 'No encontramos anuncios compatibles con el monto y método seleccionados entre los primeros 20 resultados. Prueba otro monto o método.');
        return;
      }
      result.warnings.unshift('Referencia de los primeros 20 anuncios por lado. Los precios pueden cambiar y no incluyen comisiones.');
      setAnalysis(result);
    } catch (e: any) {
      Alert.alert('No se pudo consultar Binance', e?.message ?? 'Comprueba tu conexión e inténtalo de nuevo.');
    } finally { setFetching(false); }
  };

  const onUseCaptures = () => {
    const matchesPayment = (ad: P2PAd) => paymentFilter === 'all' || ad.payTypes.includes(paymentFilter);
    const sameSide = capturedRef.current[side].filter(matchesPayment);
    const oppositeSide = capturedRef.current[side === 'SELL' ? 'BUY' : 'SELL'].filter(matchesPayment);
    if (!sameSide.some((ad) => ad.tradeType === side)) {
      Alert.alert(
        'Sin datos',
        `No capturamos anuncios del lado ${side === 'SELL' ? 'vender' : 'comprar'}. Aplica los filtros en Binance (Pago Móvil, monto) y vuelve a tocar "Usar estos datos".`,
      );
      return;
    }
    const result = analyzeMarket({
      side,
      amountUsdt,
      sameSideAds: sameSide,
      oppositeSideAds: oppositeSide,
    });
    if (result.viableSameSide.length === 0) {
      Alert.alert(
        'Sin anuncios compatibles',
        'No se puede sugerir un precio para ese monto. Revisa el monto y los filtros en Binance y vuelve a capturar los anuncios.',
      );
      return;
    }
    setAnalysis(result);
    setWebOpen(false);
  };

  const onSave = async () => {
    if (!analysis) return;
    await saveSnapshot(analysis);
    await loadSnapshots();
    setSnack('Análisis guardado');
  };

  const onDeleteSnapshot = (id: number) => {
    Alert.alert('Borrar análisis', '¿Seguro que quieres borrar este análisis guardado?', [
      { text: S.comun.cancelar, style: 'cancel' },
      {
        text: S.comun.eliminar,
        style: 'destructive',
        onPress: async () => {
          await deleteSnapshot(id);
          await loadSnapshots();
        },
      },
    ]);
  };

  return (
    <>
      <Stack.Screen options={{ title: S.p2p.titulo }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: AppColors.fondo }}
        contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadSnapshots();
            }}
          />
        }>
        <Card>
          <Card.Content style={{ gap: 10 }}>
            <Text variant="titleMedium">{S.p2p.subtitulo}</Text>
            <Text style={{ color: '#666', fontSize: 13 }}>{S.p2p.vacio}</Text>

            <Text style={{ color: '#666', fontSize: 12 }}>{S.p2p.lado}</Text>
            <SegmentedButtons
              value={side}
              onValueChange={(v) => { setSide(v as P2PSide); setAnalysis(null); }}
              buttons={[
                { value: 'SELL', label: S.p2p.vender, icon: 'arrow-up-bold', disabled: fetching },
                { value: 'BUY', label: S.p2p.comprar, icon: 'arrow-down-bold', disabled: fetching },
              ]}
            />
            <View style={{ backgroundColor: '#EEF4FA', borderRadius: 8, padding: 12, gap: 4 }}>
              <Text variant="titleSmall">{side === 'BUY' ? 'Quieres comprar USDT' : 'Quieres vender USDT'}</Text>
              <Text style={{ color: '#444', fontSize: 13 }}>
                {side === 'BUY'
                  ? 'Entregas bolívares y recibes USDT. La app compara anuncios de otras personas que también quieren comprar y sugiere un precio para tu propio anuncio de compra.'
                  : 'Entregas USDT y recibes bolívares. La app compara anuncios de otras personas que también quieren vender y sugiere un precio para tu propio anuncio de venta.'}
              </Text>
              <Text style={{ color: '#444', fontSize: 13 }}>Este análisis no publica anuncios ni realiza operaciones.</Text>
            </View>

            <TextInput
              label={S.p2p.monto}
              value={amountText}
              onChangeText={(v) => { setAmountText(v); setAnalysis(null); }}
              keyboardType="decimal-pad"
              disabled={fetching}
              mode="outlined"
              right={<TextInput.Affix text="USDT" />}
            />

            <Text style={{ color: '#666', fontSize: 12 }}>Método de pago</Text>
            <SegmentedButtons value={paymentFilter} onValueChange={v => { setPaymentFilter(v as P2PPaymentFilter); setAnalysis(null); }} buttons={[
              { value: 'PagoMovil', label: 'Pago Móvil', disabled: fetching },
              { value: 'all', label: 'Todos', disabled: fetching },
            ]} />
            <Button mode="contained" icon="chart-line" onPress={() => void onAnalyzePublic()} loading={fetching} disabled={fetching}>
              Analizar anuncios
            </Button>
            <Button mode="outlined" icon="web" onPress={onOpenBinance} disabled={fetching}>Abrir Binance</Button>
          </Card.Content>
        </Card>

        {analysis && (
          <>
            <P2PAnalysisCard analysis={analysis} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button mode="contained" icon="content-save" onPress={onSave} style={{ flex: 1 }}>
                {S.p2p.guardar}
              </Button>
              <Button mode="outlined" icon="refresh" onPress={() => void onAnalyzePublic()} disabled={fetching} style={{ flex: 1 }}>
                {S.p2p.otraVez}
              </Button>
            </View>
          </>
        )}

        {snapshots.length > 0 && (
          <Card>
            <Card.Content style={{ gap: 4 }}>
              <Text variant="titleMedium">{S.p2p.historial}</Text>
              {snapshots.map((s) => (
                <List.Item
                  key={s.id}
                  title={`${s.side === 'SELL' ? S.p2p.vender : S.p2p.comprar} · ${s.amountUsdt} USDT`}
                  description={`Agresivo ${s.aggressivePrice} · Conservador ${s.conservativePrice} · ${new Date(s.capturedAt).toLocaleString('es-VE')}`}
                  right={(p) => (
                    <List.Icon
                      {...p}
                      icon="trash-can-outline"
                      color={AppColors.gasto}
                      style={{ marginRight: 0 }}
                    />
                  )}
                  onPress={() => onDeleteSnapshot(s.id)}
                />
              ))}
              <HelperText type="info" visible style={{ padding: 0 }}>
                Toca uno para borrarlo.
              </HelperText>
            </Card.Content>
          </Card>
        )}
      </ScrollView>

      <Modal visible={webOpen} onRequestClose={() => setWebOpen(false)} animationType="slide">
        <View style={{ flex: 1, backgroundColor: '#fff' }}>
          <Appbar.Header>
            <Appbar.BackAction onPress={() => setWebOpen(false)} />
            <Appbar.Content title="Binance P2P" subtitle={`Capturas: ${captureCount}`} />
            <Appbar.Action
              icon="swap-horizontal"
              accessibilityLabel="Ir a la pestaña P2P"
              onPress={onGoToP2P}
            />
            <Appbar.Action icon="refresh" onPress={() => webRef.current?.reload()} />
          </Appbar.Header>
          <View style={{ padding: 12, backgroundColor: '#EEF', gap: 4 }}>
            <Text style={{ fontSize: 13 }}>
              Inicia sesión y aplica tus filtros (Pago Móvil, monto). Cambia entre "Comprar" y
              "Vender" para capturar ambos lados. Luego toca "{S.p2p.usarEstos}".
            </Text>
          </View>
          <WebView<{}>
            ref={webRef}
            source={{ uri: webUrl }}
            originWhitelist={['https://*.binance.com', 'https://binance.com']}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            injectedJavaScriptBeforeContentLoaded={HOOK_JS}
            onMessage={onWebMessage}
            onNavigationStateChange={onWebNav}
            onShouldStartLoadWithRequest={onShouldStart}
          />
          <View style={{ padding: 12 }}>
            <Button
              mode="contained"
              icon="check"
              disabled={captureCount === 0}
              onPress={onUseCaptures}>
              {S.p2p.usarEstos} ({captureCount})
            </Button>
          </View>
        </View>
      </Modal>

      <Snackbar visible={!!snack} onDismiss={() => setSnack(null)} duration={2500}>
        {snack ?? ''}
      </Snackbar>
    </>
  );
}
