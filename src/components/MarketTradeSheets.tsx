import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator, Animated, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {marketCacheKey} from '@core/cache-keys';
import {formatNumber} from '@core/format';
import {
  MARKET_MAX_ORDERS_PER_SHARD, calcMarketRoomsDistance, evaluateChangeOrderPrice,
  evaluateCreateMarketOrder, evaluateExtendOrder, evaluateMarketDeal, formatExactCreditPrice,
  getMarketCategoryOptions, getMarketResourceInfo, getOfficialMarketCatalog,
  isAccountMarketResource, isSeasonShard, tradable,
  type MarketOrderEntry, type MarketResourceCategory,
} from '@core/market';
import {isSeasonServerConfig} from '@core/screeps-routing';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useMarketStore, type MarketClientParams} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {ResourceIcon} from './ResourceIcon';
import {SegmentedControl, type SegmentOption} from './SegmentedControl';

type Sheet =
  | {kind: 'create'; resourceType?: string}
  | {kind: 'deal'; order: MarketOrderEntry}
  | {kind: 'manage'; order: MarketOrderEntry; readOnly?: boolean};

export function useTradePanel() {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [notice, setNotice] = useState(false);
  const clear = useMarketStore(s => s.clearTradeError);
  function close() {
    if (useMarketStore.getState().tradeSubmitting) return;
    clear();
    setSheet(null);
  }
  return {
    sheet, notice, close,
    open(next: Sheet) {
      Keyboard.dismiss();
      void Haptics.selectionAsync();
      clear();
      setNotice(false);
      setSheet(next);
    },
    success() {
      close();
      setNotice(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    dismiss: () => setNotice(false),
  };
}

function useLabels() {
  const {locale, t} = useAppTranslation();
  return {
    t, locale,
    cr: (value: number) => formatExactCreditPrice(value, locale) + ' Cr',
    qty: (value: number) => formatNumber(value, 'full', locale),
  };
}

export function NewOrderButton({onPress}: {onPress: () => void}) {
  const {t} = useAppTranslation();
  const {palette} = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={[styles.chip, {backgroundColor: palette.accentSoft}]}>
      <Text style={[styles.bold, {color: palette.accent}]}>{t('components.marketTrade.new')}</Text>
    </Pressable>
  );
}

export function TradeNotice({mode, onClose}: {mode: MarketClientParams['mode']; onClose: () => void}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  return (
    <Pressable accessibilityRole="button" onPress={onClose}
      style={[styles.row, styles.card, {backgroundColor: palette.successSoft}]}>
      <Text accessibilityLiveRegion="polite" style={[styles.small, {flex: 1, color: palette.success}]}>
        {t(mode === 'demo' ? 'components.marketTrade.demo' : 'components.marketTrade.sent')}
      </Text>
      <Text style={{color: palette.success}}>✕</Text>
    </Pressable>
  );
}

export function CopyOrderId({id}: {id: string}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const [status, setStatus] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  useEffect(() => {
    if (status === 'copy') return;
    const timer = setTimeout(() => setStatus('copy'), 1600);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <Pressable accessibilityRole="button" hitSlop={4} style={styles.chip}
      onPress={async event => {
        event.stopPropagation();
        try {
          const ok = await Clipboard.setStringAsync(id);
          setStatus(ok ? 'copied' : 'copyFailed');
          if (ok) void Haptics.selectionAsync();
        } catch {
          setStatus('copyFailed');
        }
      }}>
      <Text style={[styles.bold, {color: palette.accent}]}>{t(`components.marketTrade.${status}`)}</Text>
    </Pressable>
  );
}

export function Chips<T extends string>({options, value, onChange}: {
  options: SegmentOption<T>[]; value: T; onChange: (value: T) => void;
}) {
  const {palette} = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.row} style={{flexGrow: 0}}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable key={option.value} accessibilityRole="button" accessibilityState={{selected: active}}
            onPress={() => {void Haptics.selectionAsync(); onChange(option.value);}}
            style={[styles.chip, {backgroundColor: active ? palette.accentSoft : palette.bgMuted}]}>
            <Text style={[styles.bold, {color: active ? palette.accent : palette.textSecondary}]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function useTerminal(shard: string) {
  const overview = useOverviewStore(s => s.overview);
  const preferred = useMarketStore(s => s.preferredTerminalRoomByShard[shard]);
  const setRoom = useMarketStore(s => s.setPreferredTerminalRoom);
  const rooms = useMemo(() => (overview?.rooms ?? []).filter(r => r.shard === shard),
    [overview?.rooms, shard]);
  const roomNames = useMemo(() => new Set(rooms.map(r => r.name)), [rooms]);
  const terminals = rooms.filter(r => r.terminal);
  const selected = terminals.find(r => r.name === preferred) ?? terminals[0];
  return {
    roomNames, terminals, selected, overview, shard,
    select(name: string) {
      useMarketStore.getState().clearTradeError();
      setRoom(shard, name);
    },
  };
}

export function TerminalPicker({terminal, resource}: {
  terminal: ReturnType<typeof useTerminal>; resource: string;
}) {
  const {overview, selected, terminals, select, shard} = terminal;
  const {t, locale, cr, qty} = useLabels();
  const {palette} = useTheme();
  const data = selected?.terminal;
  const label = getMarketResourceInfo(resource, locale).shortName;
  const text = [styles.small, {color: palette.textSecondary}];
  return (
    <View style={[styles.card, {backgroundColor: palette.bgMuted}]}>
      {isAccountMarketResource(resource) ? (
        <Text style={text}>
          {t('components.marketTrade.global', {label, amount: qty(overview?.account.resources?.[resource] ?? 0)})}
          {' · '}{cr(overview?.account.money ?? 0)}
        </Text>
      ) : data ? (
        <>
          <Text style={text}>Terminal · {shard}</Text>
          <Chips options={terminals.map(r => ({value: r.name, label: r.name}))}
            value={selected.name} onChange={select} />
          <Text style={text}>
            {resource === 'energy' ? t('components.marketTrade.energyStock', {
              energy: qty(data.store.energy ?? 0), free: qty(data.freeCapacity),
            }) : t('components.marketTrade.stock', {
              energy: qty(data.store.energy ?? 0), label, amount: qty(data.store[resource] ?? 0),
              free: qty(data.freeCapacity),
            })}
          </Text>
          {data.cooldownTicks > 0 && (
            <Text style={[styles.bold, {color: palette.warning}]}>
              {t('components.marketTrade.cooldown', {ticks: data.cooldownTicks})}
            </Text>
          )}
        </>
      ) : <Text style={text}>{t('components.marketTrade.noTerminal')}</Text>}
    </View>
  );
}

function Field({label, value, onChange, price = false}: {
  label: string; value: string; onChange: (v: string) => void; price?: boolean;
}) {
  const {palette} = useTheme();
  return (
    <View style={styles.row}>
      <Text style={[styles.bold, {color: palette.textSecondary}]}>{label}</Text>
      <TextInput accessibilityLabel={label} keyboardType={price ? 'decimal-pad' : 'number-pad'}
        style={[styles.input, {flex: 1, textAlign: 'right', color: palette.textPrimary, backgroundColor: palette.bgInput}]}
        placeholder={price ? '0.000' : '0'} placeholderTextColor={palette.textMuted}
        value={value} onChangeText={raw => {
          if (useMarketStore.getState().tradeError) useMarketStore.getState().clearTradeError();
          const next = raw.replace(',', '.');
          if ((price ? /^\d*(?:\.\d{0,3})?$/ : /^\d*$/).test(next)) onChange(next);
        }} />
    </View>
  );
}

type FormProps = {params: MarketClientParams; shard: string; onSuccess: () => void};

function Submit({label, reason, disabled, send, onSuccess, danger}: {
  label: string; reason?: string | null; disabled?: boolean; send: () => Promise<boolean>;
  onSuccess: () => void; danger?: boolean;
}) {
  const {palette} = useTheme();
  const busy = useMarketStore(s => s.tradeSubmitting);
  const error = useMarketStore(s => s.tradeError);
  const blocked = !!reason || disabled || busy;
  return (
    <>
      {(error || reason) && (
        <Text accessibilityLiveRegion="polite" style={[styles.card, styles.small, {
          color: palette.danger, backgroundColor: palette.dangerSoft,
        }]}>{error || reason}</Text>
      )}
      <Pressable accessibilityRole="button" disabled={blocked}
        style={[styles.submit, {opacity: blocked ? 0.45 : 1, backgroundColor: danger ? palette.danger : palette.accent}]}
        onPress={async () => {
          if (useMarketStore.getState().tradeSubmitting) return;
          Keyboard.dismiss();
          if (await send()) onSuccess();
        }}>
        {busy ? <ActivityIndicator color={palette.accentText} /> :
          <Text style={[styles.bold, {color: palette.accentText}]}>{label}</Text>}
      </Pressable>
    </>
  );
}

function Summary({lines}: {lines: string[]}) {
  const {palette} = useTheme();
  return (
    <View style={[styles.card, {backgroundColor: palette.bgMuted}]}>
      {lines.map((line, i) => (
        <Text key={i} style={[styles.small, {color: palette.textPrimary}]}>{line}</Text>
      ))}
    </View>
  );
}

function OrderSummary({order, manage}: {order: MarketOrderEntry; manage?: boolean}) {
  const {t, cr, qty} = useLabels();
  const {palette} = useTheme();
  return (
    <View style={[styles.card, {backgroundColor: palette.bgMuted}]}>
      <Text style={[styles.bold, {color: palette.textPrimary}]}>
        {t(order.type === 'buy' ? 'screens.market.buySide' : 'screens.market.sellSide')}
        {' · '}{cr(order.price)}{' · '}{order.roomName ? order.shard + ' · ' + order.roomName : t('components.orderBook.globalMarket')}
      </Text>
      <Text style={[styles.small, {color: palette.textSecondary}]}>
        {manage && t('components.marketTrade.remaining', {
          left: qty(order.remainingAmount), total: qty(order.totalAmount),
        }) + ' · '}
        {t('components.marketTrade.available', {amount: qty(manage ? order.amount : tradable(order))})}
      </Text>
      <View style={styles.row}>
        <Text selectable style={[styles.small, {flex: 1, color: palette.textSecondary}]}>{order.id}</Text>
        <CopyOrderId id={order.id} />
      </View>
    </View>
  );
}

function Deal({order, params, shard, onSuccess}: FormProps & {order: MarketOrderEntry}) {
  const {t, cr, qty, locale} = useLabels();
  const {palette} = useTheme();
  const [amount, setAmount] = useState('');
  const selection = useTerminal(shard);
  const {selected, overview} = selection;
  const worldSize = useWorldMapStore(s => s.worldSizeByShard[shard]);
  const availableCredits = overview?.account.money ?? 0;
  const terminal = selected?.terminal ? {...selected.terminal, roomName: selected.name} : null;
  const input = {order, availableCredits, accountResources: overview?.account.resources ?? {}, terminal, worldSize};
  const result = evaluateMarketDeal({...input, amount: Number(amount)});
  const {maxFeasibleAmount: max, isAccountItem} = result;
  const buying = order.type === 'sell';
  const reason = amount ? result.blockingReason : max ? null :
    evaluateMarketDeal({...input, amount: 1}).blockingReason;
  const distance = calcMarketRoomsDistance(selected?.name, order.roomName, worldSize);
  return (
    <>
      <OrderSummary order={order} />
      <TerminalPicker terminal={selection} resource={order.resourceType} />
      <Field label={t('components.marketTrade.amount')} value={amount} onChange={setAmount} />
      <View style={styles.row}>
        {[25, 50, 100].map(percent => (
          <Pressable key={percent} accessibilityRole="button" disabled={!max}
            onPress={() => setAmount(String(Math.max(1, Math.floor(max * percent / 100))))}
            style={[styles.chip, {flex: percent === 100 ? 2 : 1, opacity: max ? 1 : 0.45, backgroundColor: palette.accentSoft}]}>
            <Text style={[styles.bold, {color: palette.accent}]}>
              {percent === 100 ? 'MAX · ' + qty(max) : percent + '%'}
            </Text>
          </Pressable>
        ))}
      </View>
      <Summary lines={[
        t(buying ? 'components.marketTrade.cost' : 'components.marketTrade.proceeds') + ' · ' + cr(result.creditsTotal),
        t('components.marketTrade.balance') + ' · ' + cr(availableCredits),
        isAccountItem ? t('components.marketTrade.free') : t('components.marketTrade.freight', {
          cost: qty(result.energyCost), distance: distance ?? '—', energy: qty(terminal?.store.energy ?? 0),
        }),
      ]} />
      <Submit disabled={!result.canSubmit} onSuccess={onSuccess}
        label={t(buying ? 'components.marketTrade.buy' : 'components.marketTrade.sell', {
          label: getMarketResourceInfo(order.resourceType, locale).shortName,
        })}
        reason={reason === 'insufficient_energy' && !buying && order.resourceType === 'energy'
          ? t('components.marketTrade.sendingEnergy') : reason && t(`components.marketTrade.${reason}`)}
        send={() => useMarketStore.getState().dealOrder(params, {
          orderId: order.id, orderShard: order.shard, amount: result.normalizedAmount,
          targetRoomName: isAccountItem ? undefined : selected?.name, resourceType: order.resourceType,
        })} />
    </>
  );
}

function ResourcePicker({resource, onSelect, shard, season, initialOpen}: {
  resource: string; onSelect: (v: string) => void; shard: string; season: boolean; initialOpen: boolean;
}) {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const [expanded, setExpanded] = useState(initialOpen);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<MarketResourceCategory>('all');
  const items = useMemo(() => getOfficialMarketCatalog(shard)
    .filter(code => !season || !isAccountMarketResource(code))
    .map(code => getMarketResourceInfo(code, locale)), [locale, season, shard]);
  const matches = items.filter(item => (category === 'all' || item.category === category) &&
    [item.code, item.name, item.shortName].some(v => v.toLowerCase().includes(query.trim().toLowerCase())));
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityState={{expanded}}
        style={styles.row} onPress={() => setExpanded(!expanded)}>
        <ResourceIcon resourceType={resource} size={28} />
        <Text style={[styles.bold, {flex: 1, color: palette.accent}]}>
          {getMarketResourceInfo(resource, locale).name} · {resource}
        </Text>
        <Text style={{color: palette.accent}}>{expanded ? '−' : '＋'}</Text>
      </Pressable>
      {expanded && (
        <>
          <TextInput value={query} onChangeText={setQuery} autoCorrect={false}
            placeholder={t('screens.market.searchPlaceholder')} placeholderTextColor={palette.textMuted}
            style={[styles.input, {color: palette.textPrimary, backgroundColor: palette.bgInput}]} />
          <Chips options={getMarketCategoryOptions(locale).filter(c => !season || c.value !== 'account')}
            value={category} onChange={setCategory} />
          <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.row}>
            {matches.map(item => (
              <Pressable key={item.code} accessibilityRole="button"
                style={[styles.chip, {backgroundColor: palette.bgMuted}]}
                onPress={() => {
                  Keyboard.dismiss();
                  onSelect(item.code);
                  setExpanded(false);
                }}>
                <ResourceIcon resourceType={item.code} size={22} />
                <Text style={[styles.small, {color: palette.textPrimary}]}>{item.shortName}</Text>
              </Pressable>
            ))}
            {!matches.length && <Text style={{color: palette.textMuted}}>{t('components.orderBook.noMatch')}</Text>}
          </ScrollView>
        </>
      )}
    </>
  );
}

function Create({params, shard, onSuccess, initial}: FormProps & {initial?: string}) {
  const {t, cr, locale} = useLabels();
  const [resourceType, setResource] = useState(initial ?? 'energy');
  const [type, setType] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const selection = useTerminal(shard);
  const availableCredits = selection.overview?.account.money ?? 0;
  const roomName = isAccountMarketResource(resourceType) ? undefined : selection.selected?.name;
  const count = useMarketStore(s => s.myOrdersLoaded
    ? s.myOrderGroups.find(group => group.shard === shard)?.orders.filter(o => o.active).length ?? 0 : 0);
  const book = useMarketStore(s => s.orderBookByKey[marketCacheKey(params, shard, resourceType)]);
  const result = evaluateCreateMarketOrder({
    type, resourceType, price: Number(price), totalAmount: Number(amount), roomName, availableCredits,
    ownedTerminalRooms: selection.terminals.map(r => r.name), activeOrderCountForShard: count,
  });
  const season = isSeasonShard(shard) || isSeasonServerConfig({serverUrl: params.serverUrl});
  const reason = !result.blockingReason
    ? null
    : (result.blockingReason === 'invalid_price' && !price) || (result.blockingReason === 'invalid_amount' && !amount)
      ? null
      : result.blockingReason;
  return (
    <>
      <SegmentedControl<'buy' | 'sell'> value={type} size="compact" onChange={next => {
        useMarketStore.getState().clearTradeError();
        setType(next);
      }} options={[
        {value: 'buy', label: t('components.marketTrade.placeBuy')},
        {value: 'sell', label: t('components.marketTrade.placeSell')},
      ]} />
      <ResourcePicker resource={resourceType} shard={shard} season={season}
        initialOpen={!initial} onSelect={code => {
          setResource(code);
          setPrice('');
          setAmount('');
          useMarketStore.getState().clearTradeError();
        }} />
      <TerminalPicker terminal={selection} resource={resourceType} />
      {book && (book.bestSell !== null || book.bestBuy !== null) && (
        <Summary lines={[t('components.marketTrade.quotes', {
          sell: formatExactCreditPrice(book.bestSell, locale), buy: formatExactCreditPrice(book.bestBuy, locale),
        })]} />
      )}
      <Field price label={t('components.orderBook.colPrice')} value={price} onChange={setPrice} />
      <Field label={t('components.marketTrade.totalAmount')} value={amount} onChange={setAmount} />
      <Summary lines={[
        t('components.marketTrade.total') + ' · ' + cr(result.orderTotal),
        t('components.marketTrade.fee') + ' · ' + cr(result.fee),
        t('components.marketTrade.balance') + ' · ' + cr(availableCredits),
        shard + ' · ' + t('screens.market.activeOrdersLabel') + ' ' + count + ' / ' + MARKET_MAX_ORDERS_PER_SHARD,
      ]} />
      <Submit disabled={!result.canSubmit} onSuccess={onSuccess}
        label={t(type === 'buy' ? 'components.marketTrade.placeBuy' : 'components.marketTrade.placeSell')}
        reason={reason && t(`components.marketTrade.${reason}`)}
        send={() => useMarketStore.getState().createOrder(params, {
          type, resourceType, roomName, shard, price: result.normalizedPrice, totalAmount: result.normalizedAmount,
        })} />
    </>
  );
}

type Action = 'changePrice' | 'extend' | 'cancel';

function Manage({params, order, readOnly, onSuccess, onViewBook}: FormProps & {
  order: MarketOrderEntry; readOnly?: boolean; onViewBook: () => void;
}) {
  const {t, cr} = useLabels();
  const {palette} = useTheme();
  const [action, setAction] = useState<Action>('changePrice');
  const [value, setValue] = useState('');
  const availableCredits = useOverviewStore(s => s.overview?.account.money ?? 0);
  const changing = action === 'changePrice';
  const priceResult = changing
    ? evaluateChangeOrderPrice({oldPrice: order.price, newPrice: Number(value),
        remainingAmount: order.remainingAmount, availableCredits})
    : null;
  const extendResult = !changing
    ? evaluateExtendOrder({price: order.price, addAmount: Number(value), availableCredits})
    : null;
  const result = priceResult ?? extendResult!;
  const reason = !result.blockingReason || (!value && (result.blockingReason === 'invalid_price' || result.blockingReason === 'invalid_amount'))
    ? null
    : result.blockingReason;
  const input = {orderId: order.id, orderShard: order.shard};
  return (
    <>
      <OrderSummary order={order} manage />
      <Pressable accessibilityRole="button" style={styles.chip} onPress={onViewBook}>
        <Text style={[styles.bold, {color: palette.accent}]}>{t('components.marketTrade.view')}</Text>
      </Pressable>
      {!readOnly && (
        <>
          <SegmentedControl<Action> size="compact" value={action} onChange={next => {
            setAction(next);
            setValue('');
            useMarketStore.getState().clearTradeError();
          }} options={[
            {value: 'changePrice', label: t('components.marketTrade.changePrice')},
            {value: 'extend', label: t('components.marketTrade.extend')},
            {value: 'cancel', label: t('components.marketTrade.cancel')},
          ]} />
          {action === 'cancel' ? (
            <>
              <Text style={[styles.small, {color: palette.danger}]}>{t('components.marketTrade.warning')}</Text>
              <Submit danger label={t('components.marketTrade.confirm')} onSuccess={onSuccess}
                send={() => useMarketStore.getState().cancelOrder(params, input)} />
            </>
          ) : (
            <>
              <Field price={changing} value={value} onChange={setValue}
                label={t(changing ? 'components.marketTrade.newPrice' : 'components.marketTrade.extra')} />
              <Summary lines={[
                t(changing ? 'components.marketTrade.difference' : 'components.marketTrade.extraFee') + ' · ' + cr(result.fee),
                t('components.marketTrade.balance') + ' · ' + cr(availableCredits),
              ]} />
              <Submit label={t(`components.marketTrade.${action}`)} onSuccess={onSuccess}
                reason={reason && t(`components.marketTrade.${reason}`)}
                disabled={!result.canSubmit}
                send={() => priceResult
                  ? useMarketStore.getState().changeOrderPrice(params, {...input, newPrice: priceResult.normalizedPrice})
                  : useMarketStore.getState().extendOrder(params, {...input, addAmount: Math.trunc(Number(value))})} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function MarketTradeSheet({sheet, onClose, onViewBook, ...props}: FormProps & {
  sheet: Sheet; onClose: () => void; onViewBook: () => void;
}) {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const {bottom} = useSafeAreaInsets();
  const offset = useRef(new Animated.Value(160)).current;
  const busy = useMarketStore(s => s.tradeSubmitting);
  useEffect(() => {
    Animated.timing(offset, {toValue: 0, duration: 220, useNativeDriver: true}).start();
  }, [offset]);
  const resource = sheet.kind === 'create' ? undefined : sheet.order.resourceType;
  const label = resource && getMarketResourceInfo(resource, locale).shortName;
  const title = sheet.kind === 'create' ? t('components.marketTrade.create') :
    sheet.kind === 'manage' ? label :
      t(sheet.order.type === 'sell' ? 'components.marketTrade.buy' : 'components.marketTrade.sell', {label});
  return (
    <KeyboardAvoidingView style={styles.overlay} accessibilityViewIsModal
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable disabled={busy} style={StyleSheet.absoluteFill} onPress={onClose} />
      <Animated.View style={[styles.sheet, {
        backgroundColor: palette.bgElevated, paddingBottom: Math.max(bottom, SPACING.lg),
        transform: [{translateY: offset}],
      }]}>
        <View style={styles.row}>
          {resource && <ResourceIcon resourceType={resource} size={32} />}
          <Text style={[styles.title, {color: palette.textPrimary}]}>{title}</Text>
          <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.chip}>
            <Text style={{color: palette.accent}}>{t('components.orderBook.closeA11y')}</Text>
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          pointerEvents={busy ? 'none' : 'auto'} contentContainerStyle={styles.body}>
          {sheet.kind === 'create' ? <Create {...props} initial={sheet.resourceType} /> :
            sheet.kind === 'deal' ? <Deal {...props} order={sheet.order} /> :
              <Manage {...props} order={sheet.order} readOnly={sheet.readOnly} onViewBook={onViewBook} />}
        </ScrollView>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: {...StyleSheet.absoluteFill, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)'},
  sheet: {
    maxHeight: '93%', borderTopLeftRadius: RADIUS.lg, borderTopRightRadius: RADIUS.lg,
    padding: SPACING.lg, gap: SPACING.md,
  },
  title: {flex: 1, fontSize: 20, fontWeight: '700'},
  row: {flexDirection: 'row', alignItems: 'center', gap: SPACING.sm},
  body: {gap: SPACING.md, paddingBottom: SPACING.sm},
  card: {padding: SPACING.md, gap: SPACING.sm, borderRadius: RADIUS.md},
  small: {...TYPOGRAPHY.footnote, fontVariant: ['tabular-nums']},
  bold: {fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums']},
  chip: {
    minHeight: 36, borderRadius: RADIUS.pill, paddingHorizontal: 10, paddingVertical: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  submit: {minHeight: 48, borderRadius: RADIUS.md, alignItems: 'center', justifyContent: 'center'},
  input: {borderRadius: RADIUS.md, padding: SPACING.md, fontSize: 16, fontVariant: ['tabular-nums']},
});
