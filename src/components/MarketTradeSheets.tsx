import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {Check, ChevronLeft, ChevronRight, Copy, Search, X} from 'lucide-react-native';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {marketCacheKey} from '@core/cache-keys';
import {formatNumber, resolveCompactNumberStyle} from '@core/format';
import {
  MARKET_MAX_ORDERS_PER_SHARD,
  calcMarketRoomsDistance,
  evaluateChangeOrderPrice,
  evaluateCreateMarketOrder,
  evaluateExtendOrder,
  evaluateMarketDeal,
  formatCompactCredits,
  formatExactCreditPrice,
  getMarketCategoryOptions,
  getMarketResourceInfo,
  getOfficialMarketCatalog,
  isAccountMarketResource,
  isSeasonShard,
  matchesMarketResourceSearch,
  tradable,
  type MarketOrderEntry,
  type MarketResourceCategory,
} from '@core/market';
import {
  applyAdditiveAmount,
  baseRawToScaledRaw,
  formatEditableNumberDisplay,
  formatScaledConversionHint,
  getNumericInputUnits,
  getNumericQuickPresets,
  reconcileScaledNumericInputChange,
  type NumericQuickStep,
} from '@core/market-number-input';
import {isSeasonServerConfig} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {ProgressBar} from '@/components/ProgressBar';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useMarketStore, type MarketClientParams} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {ResourceIcon} from './ResourceIcon';
import {SegmentedControl, type SegmentOption} from './SegmentedControl';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

type Sheet =
  | {kind: 'create'; resourceType?: string}
  | {kind: 'deal'; order: MarketOrderEntry}
  | {kind: 'manage'; order: MarketOrderEntry; readOnly?: boolean};

type SubmitTone = 'buy' | 'sell' | 'danger' | 'accent';

function formatPriceInput(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '';
  return String(Math.round(price * 1000) / 1000);
}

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
    sheet,
    notice,
    close,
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
  const {locale, t, compactNumberStylePreference} = useAppTranslation();
  return {
    t,
    locale,
    compactNumberStylePreference,
    cr: (value: number) => formatExactCreditPrice(value, locale) + ' Cr',
    compactCr: (value: number) =>
      formatCompactCredits(value, locale, compactNumberStylePreference) + ' Cr',
    balanceSubValue: (value: number) =>
      Math.round(Math.abs(value)) >= 10_000
        ? `≈ ${formatCompactCredits(value, locale, compactNumberStylePreference)} Cr`
        : undefined,
    qty: (value: number) => formatNumber(value, 'full', locale),
  };
}

export function NewOrderButton({onPress}: {onPress: () => void}) {
  const {t} = useAppTranslation();
  const {palette, isDark} = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [
        styles.newOrderBtn,
        {
          backgroundColor: palette.accentSoft,
          borderColor: isDark ? 'rgba(10, 132, 255, 0.28)' : 'rgba(0, 122, 255, 0.22)',
          opacity: pressed ? 0.72 : 1,
        },
      ]}>
      <Text style={[styles.newOrderBtnText, {color: palette.accent}]}>
        {t('components.marketTrade.new')}
      </Text>
    </Pressable>
  );
}

export function TradeNotice({
  mode,
  onClose,
}: {
  mode: MarketClientParams['mode'];
  onClose: () => void;
}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onClose}
      style={({pressed}) => [
        styles.noticeBar,
        {backgroundColor: palette.successSoft, opacity: pressed ? 0.8 : 1},
      ]}>
      <Text accessibilityLiveRegion="polite" style={[styles.small, {flex: 1, color: palette.success}]}>
        {t(mode === 'demo' ? 'components.marketTrade.demo' : 'components.marketTrade.sent')}
      </Text>
      <AppIcon
        sf="xmark"
        size={12}
        weight="semibold"
        color={palette.success}
        fallback={<X size={14} color={palette.success} />}
      />
    </Pressable>
  );
}

export function CopyOrderId({
  id,
  idleLabel,
  accessibilityLabel,
}: {
  id: string;
  idleLabel?: string;
  accessibilityLabel?: string;
}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const [status, setStatus] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  useEffect(() => {
    if (status === 'copy') return;
    const timer = setTimeout(() => setStatus('copy'), 1600);
    return () => clearTimeout(timer);
  }, [status]);
  const tint = status === 'copied' ? palette.success : palette.accent;
  const bg = status === 'copied' ? palette.successSoft : palette.accentSoft;
  const label =
    status === 'copy' && idleLabel ? idleLabel : t(`components.marketTrade.${status}`);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      style={({pressed}) => [styles.copyBtn, {backgroundColor: bg, opacity: pressed ? 0.72 : 1}]}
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
      <AppIcon
        sf={status === 'copied' ? 'checkmark' : 'doc.on.doc'}
        size={11}
        weight="semibold"
        color={tint}
        fallback={status === 'copied' ? <Check size={12} color={tint} /> : <Copy size={12} color={tint} />}
      />
      <Text style={[styles.copyBtnText, {color: tint}]}>{label}</Text>
    </Pressable>
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const {palette, isDark} = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.chipsRow}
      style={{flexGrow: 0}}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{selected: active}}
            onPress={() => {
              void Haptics.selectionAsync();
              onChange(option.value);
            }}
            style={({pressed}) => [
              styles.chip,
              {
                backgroundColor: active
                  ? palette.accentSoft
                  : isDark
                    ? 'rgba(118, 118, 128, 0.2)'
                    : 'rgba(118, 118, 128, 0.1)',
                borderColor: active
                  ? isDark
                    ? 'rgba(10, 132, 255, 0.36)'
                    : 'rgba(0, 122, 255, 0.28)'
                  : 'transparent',
                opacity: pressed ? 0.75 : 1,
              },
            ]}>
            <Text style={[styles.chipText, {color: active ? palette.accent : palette.textSecondary}]}>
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
  const rooms = useMemo(
    () => (overview?.rooms ?? []).filter(r => r.shard === shard),
    [overview?.rooms, shard],
  );
  const roomNames = useMemo(() => new Set(rooms.map(r => r.name)), [rooms]);
  const terminals = rooms.filter(r => r.terminal);
  const selected = terminals.find(r => r.name === preferred) ?? terminals[0];
  return {
    roomNames,
    terminals,
    selected,
    overview,
    shard,
    select(name: string) {
      useMarketStore.getState().clearTradeError();
      setRoom(shard, name);
    },
  };
}

export function TerminalPicker({
  terminal,
  resource,
  embedded = false,
}: {
  terminal: ReturnType<typeof useTerminal>;
  resource: string;
  embedded?: boolean;
}) {
  const {overview, selected, terminals, select, shard} = terminal;
  const {t, locale, compactCr, qty} = useLabels();
  const {palette, isDark} = useTheme();
  const data = selected?.terminal;
  const label = getMarketResourceInfo(resource, locale).shortName;
  const containerStyle = embedded
    ? styles.terminalEmbedded
    : [
        styles.groupCard,
        styles.terminalStandalone,
        {
          backgroundColor: isDark ? palette.bgTertiary : palette.bgCard,
          borderColor: palette.separator,
        },
      ];

  return (
    <View style={containerStyle}>
      {isAccountMarketResource(resource) ? (
        <View style={styles.terminalGlobalWrap}>
          <Text style={[styles.terminalHeading, {color: palette.textPrimary}]}>
            {t('components.marketTrade.globalTitle')}
          </Text>
          <Text
            style={[styles.terminalStockText, {color: palette.textSecondary}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}>
            {t('components.marketTrade.globalHoldings', {
              label,
              amount: qty(overview?.account.resources?.[resource] ?? 0),
              balance: compactCr(overview?.account.money ?? 0),
            })}
          </Text>
        </View>
      ) : data ? (
        <>
          <View style={styles.terminalHeaderRow}>
            <Text style={[styles.terminalHeading, {color: palette.textSecondary}]}>
              {t('components.marketTrade.terminalHeader', {shard})}
            </Text>
            {data.cooldownTicks > 0 ? (
              <View style={[styles.miniBadge, {backgroundColor: palette.warningSoft}]}>
                <Text style={[styles.miniBadgeText, {color: palette.warning}]}>
                  {t('components.marketTrade.cooldown', {ticks: data.cooldownTicks})}
                </Text>
              </View>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipsRow}
            style={{flexGrow: 0}}>
            {terminals.map(room => {
              const active = room.name === selected.name;
              return (
                <Pressable
                  key={room.name}
                  accessibilityRole="button"
                  accessibilityState={{selected: active}}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    select(room.name);
                  }}
                  style={({pressed}) => [
                    styles.roomChip,
                    {
                      backgroundColor: active
                        ? palette.accentSoft
                        : isDark
                          ? 'rgba(118, 118, 128, 0.22)'
                          : 'rgba(118, 118, 128, 0.1)',
                      borderColor: active
                        ? isDark
                          ? 'rgba(10, 132, 255, 0.36)'
                          : 'rgba(0, 122, 255, 0.28)'
                        : 'transparent',
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.roomChipText,
                      {color: active ? palette.accent : palette.textSecondary},
                    ]}>
                    {room.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Text style={[styles.terminalStockText, {color: palette.textSecondary}]} numberOfLines={1}>
            {resource === 'energy'
              ? t('components.marketTrade.energyStock', {
                  energy: qty(data.store.energy ?? 0),
                  free: qty(data.freeCapacity),
                })
              : t('components.marketTrade.stock', {
                  energy: qty(data.store.energy ?? 0),
                  label,
                  amount: qty(data.store[resource] ?? 0),
                  free: qty(data.freeCapacity),
                })}
          </Text>
        </>
      ) : (
        <Text style={[styles.small, {color: palette.textSecondary}]}>
          {t('components.marketTrade.noTerminal')}
        </Text>
      )}
    </View>
  );
}

function SheetCloseButton({onPress, disabled}: {onPress: () => void; disabled?: boolean}) {
  const {palette, isDark} = useTheme();
  const {t} = useAppTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('components.orderBook.closeA11y')}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({pressed}) => [
        styles.closeIconBtn,
        {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(60, 60, 67, 0.08)',
          opacity: disabled ? 0.4 : pressed ? 0.65 : 1,
        },
      ]}>
      <AppIcon
        sf="xmark"
        size={13}
        weight="semibold"
        color={palette.textSecondary}
        fallback={<X size={15} color={palette.textSecondary} />}
      />
    </Pressable>
  );
}

function GroupedFieldRow({
  label,
  value,
  onChange,
  suffix,
  price = false,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  price?: boolean;
  placeholder?: string;
}) {
  const {palette} = useTheme();
  const {t, locale, compactNumberStylePreference} = useLabels();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const compactStyle = resolveCompactNumberStyle(compactNumberStylePreference, locale);
  const unitOptions = getNumericInputUnits(compactStyle);
  const [unitPower, setUnitPower] = useState(0);
  const [draft, setDraft] = useState<{base: string; scaled: string} | null>(null);
  const lastEmittedBaseRef = useRef(value);

  useEffect(() => {
    if (value !== lastEmittedBaseRef.current) {
      lastEmittedBaseRef.current = value;
      setUnitPower(0);
      setDraft(null);
    }
  }, [value]);

  useEffect(() => {
    if (!unitOptions.some(option => option.power === unitPower)) {
      setUnitPower(0);
      setDraft(null);
    }
  }, [unitOptions, unitPower]);

  const activeUnit = unitOptions.find(option => option.power === unitPower) ?? unitOptions[0];
  const effectiveUnitPower = activeUnit.power;
  const scaledRaw =
    draft !== null && draft.base === value && effectiveUnitPower === unitPower
      ? draft.scaled
      : baseRawToScaledRaw(value, effectiveUnitPower, {
          allowDecimal: price,
          maxFractionDigits: 3,
        });
  const displayValue = formatEditableNumberDisplay(scaledRaw, price || effectiveUnitPower > 0);
  const displayedSuffix =
    effectiveUnitPower > 0
      ? suffix
        ? `${activeUnit.suffixPrefix} ${suffix}`
        : activeUnit.suffixPrefix
      : suffix;
  const resolvedPlaceholder = (() => {
    if (effectiveUnitPower === 0) {
      return placeholder ?? (price ? '0.000' : '0');
    }
    if (!placeholder) return '0';
    const cleaned = placeholder.replace(/,/g, '').trim();
    const scaledPlaceholder = baseRawToScaledRaw(cleaned, effectiveUnitPower, {
      allowDecimal: price,
      maxFractionDigits: 3,
    });
    return scaledPlaceholder ? formatEditableNumberDisplay(scaledPlaceholder, true) : '0';
  })();
  const conversionHint = formatScaledConversionHint(value, {
    unitPower: effectiveUnitPower,
    allowDecimal: price,
    locale,
    compactNumberStylePreference,
    suffix,
  });

  return (
    <Pressable
      accessibilityRole="none"
      onPress={() => inputRef.current?.focus()}
      style={styles.fieldRowWrap}>
      <View style={styles.fieldRow}>
        <Text style={[styles.fieldLabel, {color: palette.textSecondary}]}>{label}</Text>
        <View style={styles.fieldInputWrap}>
          <TextInput
            ref={inputRef}
            accessibilityLabel={label}
            keyboardType={price || effectiveUnitPower > 0 ? 'decimal-pad' : 'number-pad'}
            textContentType="none"
            autoComplete="off"
            importantForAutofill="no"
            autoCorrect={false}
            spellCheck={false}
            style={[styles.fieldInput, {color: palette.textPrimary}]}
            placeholder={resolvedPlaceholder}
            placeholderTextColor={palette.textMuted}
            value={displayValue}
            onChangeText={raw => {
              if (useMarketStore.getState().tradeError) useMarketStore.getState().clearTradeError();
              const next = reconcileScaledNumericInputChange(scaledRaw, raw, {
                unitPower: effectiveUnitPower,
                allowDecimal: price,
                maxFractionDigits: 3,
              });
              if (next !== null) {
                lastEmittedBaseRef.current = next.baseRaw;
                if (next.resetUnitToBase) {
                  setUnitPower(0);
                }
                setDraft({base: next.baseRaw, scaled: next.scaledRaw});
                onChange(next.baseRaw);
              }
            }}
          />
          {displayedSuffix ? (
            <Text
              style={[
                styles.fieldSuffix,
                {
                  color: effectiveUnitPower > 0 ? palette.accent : palette.textMuted,
                  fontWeight: effectiveUnitPower > 0 ? '700' : '600',
                },
              ]}
              numberOfLines={1}>
              {displayedSuffix}
            </Text>
          ) : null}
          {scaledRaw.length > 0 || value.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.marketTrade.clearInputA11y')}
              hitSlop={6}
              onPress={() => {
                void Haptics.selectionAsync();
                useMarketStore.getState().clearTradeError();
                lastEmittedBaseRef.current = '';
                setDraft({base: '', scaled: ''});
                onChange('');
              }}
              style={({pressed}) => [styles.fieldClearBtn, {opacity: pressed ? 0.6 : 1}]}>
              <AppIcon
                sf="xmark.circle.fill"
                size={16}
                color={palette.textMuted}
                fallback={<X size={15} color={palette.textMuted} />}
              />
            </Pressable>
          ) : null}
        </View>
      </View>
      <View style={styles.unitAssistRow}>
        <View style={[styles.unitSegTrack, {backgroundColor: palette.segmentedBg}]}>
          {unitOptions.map(option => {
            const active = option.power === effectiveUnitPower;
            return (
              <Pressable
                key={option.power}
                accessibilityRole="button"
                accessibilityLabel={t('components.marketTrade.inputUnitA11y', {
                  unit: option.label,
                })}
                accessibilityState={{selected: active}}
                hitSlop={4}
                onPress={() => {
                  if (option.power !== effectiveUnitPower) {
                    void Haptics.selectionAsync();
                    setUnitPower(option.power);
                    setDraft(null);
                  }
                }}
                style={({pressed}) => [
                  styles.unitSegItem,
                  active && [
                    styles.unitSegItemActive,
                    {backgroundColor: palette.segmentedActive},
                  ],
                  !active && pressed && {opacity: 0.7},
                ]}>
                <Text
                  style={[
                    styles.unitSegText,
                    {
                      color: active ? palette.accent : palette.textSecondary,
                      fontWeight: active ? '700' : '500',
                    },
                  ]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.unitHintCol}>
          {conversionHint ? (
            <Text
              style={[styles.conversionHint, {color: palette.accent}]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}>
              {conversionHint}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function PriceQuickBar({
  currentPrice,
  bestSell,
  bestBuy,
}: {
  currentPrice?: {label: string; onPress: () => void};
  bestSell?: {label: string; onPress: () => void};
  bestBuy?: {label: string; onPress: () => void};
}) {
  const {palette, isDark} = useTheme();
  if (!currentPrice && !bestSell && !bestBuy) return null;
  const sellTextTint = isDark ? palette.warning : '#C2610C';
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.quickPillRow}
      style={{flexGrow: 0}}>
      {currentPrice ? (
        <Pressable
          accessibilityRole="button"
          onPress={currentPrice.onPress}
          style={({pressed}) => [
            styles.quoteTag,
            {
              backgroundColor: palette.accentSoft,
              opacity: pressed ? 0.7 : 1,
            },
          ]}>
          <Text style={[styles.quoteTagText, {color: palette.accent}]}>{currentPrice.label}</Text>
        </Pressable>
      ) : null}
      {bestSell ? (
        <Pressable
          accessibilityRole="button"
          onPress={bestSell.onPress}
          style={({pressed}) => [
            styles.quoteTag,
            {
              backgroundColor: palette.warningSoft,
              opacity: pressed ? 0.7 : 1,
            },
          ]}>
          <Text style={[styles.quoteTagText, {color: sellTextTint}]}>{bestSell.label}</Text>
        </Pressable>
      ) : null}
      {bestBuy ? (
        <Pressable
          accessibilityRole="button"
          onPress={bestBuy.onPress}
          style={({pressed}) => [
            styles.quoteTag,
            {
              backgroundColor: palette.successSoft,
              opacity: pressed ? 0.7 : 1,
            },
          ]}>
          <Text style={[styles.quoteTagText, {color: palette.success}]}>{bestBuy.label}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function AmountQuickBar({
  stockPill,
  addSteps,
  onAdd,
  disabled = false,
}: {
  stockPill?: {label: string; onPress: () => void};
  addSteps: readonly NumericQuickStep[];
  onAdd: (delta: number) => void;
  disabled?: boolean;
}) {
  const {palette, isDark} = useTheme();
  const sellTextTint = isDark ? palette.warning : '#C2610C';
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.quickPillRow}
      style={{flexGrow: 0}}>
      {stockPill ? (
        <Pressable
          accessibilityRole="button"
          onPress={stockPill.onPress}
          style={({pressed}) => [
            styles.quoteTag,
            {
              backgroundColor: palette.warningSoft,
              opacity: pressed ? 0.7 : 1,
            },
          ]}>
          <Text style={[styles.quoteTagText, {color: sellTextTint}]}>{stockPill.label}</Text>
        </Pressable>
      ) : null}
      {addSteps.map(step => (
        <Pressable
          key={step.value}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => onAdd(step.value)}
          style={({pressed}) => [
            styles.quoteTag,
            {
              backgroundColor: palette.accentSoft,
              opacity: disabled ? 0.42 : pressed ? 0.7 : 1,
            },
          ]}>
          <Text style={[styles.quoteTagText, {color: palette.accent}]}>{step.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

interface DetailRowItem {
  label: string;
  value: string;
  subValue?: string;
  emphasis?: boolean;
  dividerBefore?: boolean;
  tone?: 'primary' | 'secondary' | 'success' | 'warning' | 'danger';
}

function DetailRows({items}: {items: DetailRowItem[]}) {
  const {palette, isDark} = useTheme();
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;
  return (
    <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
      {items.map((item, idx) => {
        const valueColor =
          item.tone === 'success'
            ? palette.success
            : item.tone === 'warning'
              ? isDark
                ? palette.warning
                : '#C2610C'
              : item.tone === 'danger'
                ? palette.danger
                : item.tone === 'secondary'
                  ? palette.textSecondary
                  : palette.textPrimary;
        return (
          <View key={idx}>
            {item.dividerBefore && idx > 0 ? (
              <View style={[styles.hairline, {backgroundColor: palette.separator}]} />
            ) : null}
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, {color: palette.textSecondary}]} numberOfLines={1}>
                {item.label}
              </Text>
              <View style={styles.detailValueCol}>
                <Text
                  style={[
                    item.emphasis ? styles.detailValueEmphasis : styles.detailValue,
                    {color: valueColor},
                  ]}
                  numberOfLines={1}>
                  {item.value}
                </Text>
                {item.subValue ? (
                  <Text style={[styles.detailSubValue, {color: palette.textMuted}]} numberOfLines={1}>
                    {item.subValue}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function SubmitBar({
  label,
  reason,
  disabled,
  send,
  onSuccess,
  tone,
  bottomInset,
}: {
  label: string;
  reason?: string | null;
  disabled?: boolean;
  send: () => Promise<boolean>;
  onSuccess: () => void;
  tone: SubmitTone;
  bottomInset: number;
}) {
  const {palette, isDark} = useTheme();
  const busy = useMarketStore(s => s.tradeSubmitting);
  const error = useMarketStore(s => s.tradeError);
  const blocked = !!reason || disabled || busy;
  const bgColor =
    tone === 'buy'
      ? palette.success
      : tone === 'sell'
        ? isDark
          ? '#D97706'
          : '#C2610C'
        : tone === 'danger'
          ? palette.danger
          : palette.accent;

  return (
    <View
      style={[
        styles.stickyFooter,
        {
          borderTopColor: palette.separator,
          backgroundColor: palette.bgElevated,
          paddingBottom: Platform.OS === 'android' ? bottomInset + SPACING.md : Math.max(bottomInset, SPACING.md),
        },
      ]}>
      {error || reason ? (
        <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
          <Text accessibilityLiveRegion="polite" style={[styles.errorBannerText, {color: palette.danger}]}>
            {error || reason}
          </Text>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={blocked}
        style={({pressed}) => [
          styles.submitBtn,
          {
            backgroundColor: bgColor,
            opacity: blocked ? 0.42 : pressed ? 0.85 : 1,
          },
        ]}
        onPress={async () => {
          if (useMarketStore.getState().tradeSubmitting) return;
          Keyboard.dismiss();
          if (await send()) onSuccess();
        }}>
        {busy ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.submitBtnText}>{label}</Text>
        )}
      </Pressable>
    </View>
  );
}

function OrderSummary({order, manage}: {order: MarketOrderEntry; manage?: boolean}) {
  const {t, cr, qty} = useLabels();
  const {palette, isDark} = useTheme();
  const isBuy = order.type === 'buy';
  const sideColor = isBuy ? palette.success : isDark ? palette.warning : '#C2610C';
  const sideSoft = isBuy ? palette.successSoft : palette.warningSoft;
  const total = Math.max(1, order.totalAmount || order.remainingAmount || 1);
  const remain = Math.max(0, order.remainingAmount);
  const remainPct = Math.min(100, (remain / total) * 100);
  const locationText = order.roomName
    ? `${order.shard} · ${order.roomName}`
    : isAccountMarketResource(order.resourceType)
      ? t('components.orderBook.globalMarket')
      : order.shard
        ? `${order.shard} · ${t('components.orderBook.unknownRoom')}`
        : t('components.orderBook.unknownRoom');
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
      <View style={styles.orderSummaryBody}>
        <View style={styles.orderSummaryTopRow}>
          <View style={styles.orderSummaryPriceWrap}>
            <View style={[styles.sideBadge, {backgroundColor: sideSoft}]}>
              <Text style={[styles.sideBadgeText, {color: sideColor}]}>
                {t(isBuy ? 'screens.market.buySide' : 'screens.market.sellSide')}
              </Text>
            </View>
            <Text style={[styles.orderSummaryPrice, {color: palette.textPrimary}]} numberOfLines={1}>
              {cr(order.price)}
            </Text>
          </View>
          <Text style={[styles.orderSummaryLocation, {color: palette.textSecondary}]} numberOfLines={1}>
            {locationText}
          </Text>
        </View>

        <ProgressBar percent={remainPct} color={sideColor} height={2.5} />

        <Text style={[styles.small, {color: palette.textSecondary}]} numberOfLines={1}>
          {manage
            ? `${t('components.marketTrade.remaining', {
                left: qty(order.remainingAmount),
                total: qty(order.totalAmount),
              })} · ${t('components.marketTrade.available', {amount: qty(order.amount)})}`
            : t('components.marketTrade.available', {amount: qty(tradable(order))})}
        </Text>
      </View>

      <View style={[styles.hairline, {backgroundColor: palette.separator}]} />

      <View style={styles.orderIdRow}>
        <Text
          selectable
          style={[styles.orderIdText, {color: palette.textMuted}]}
          numberOfLines={1}
          ellipsizeMode="middle">
          {order.id}
        </Text>
        <CopyOrderId id={order.id} />
      </View>
    </View>
  );
}

type FormProps = {params: MarketClientParams; shard: string; onSuccess: () => void};

type SheetChildProps = FormProps & {
  onClose: () => void;
  bottomInset: number;
  busy: boolean;
};

function Deal({order, params, shard, onSuccess, onClose, bottomInset, busy}: SheetChildProps & {
  order: MarketOrderEntry;
}) {
  const {t, cr, balanceSubValue, qty, locale, compactNumberStylePreference} = useLabels();
  const {palette, isDark} = useTheme();
  const [amount, setAmount] = useState('');
  const compactStyle = resolveCompactNumberStyle(compactNumberStylePreference, locale);
  const presets = getNumericQuickPresets(compactStyle);
  const selection = useTerminal(shard);
  const {selected, overview} = selection;
  const worldSize = useWorldMapStore(s => s.worldSizeByShard[shard]);
  const availableCredits = overview?.account.money ?? 0;
  const terminal = selected?.terminal ? {...selected.terminal, roomName: selected.name} : null;
  const input = {
    order,
    availableCredits,
    accountResources: overview?.account.resources ?? {},
    terminal,
    worldSize,
  };
  const result = evaluateMarketDeal({...input, amount: Number(amount)});
  const {maxFeasibleAmount: max, isAccountItem} = result;
  const buying = order.type === 'sell';
  const reason = amount
    ? result.blockingReason
    : max
      ? null
      : evaluateMarketDeal({...input, amount: 1}).blockingReason;
  const distance = calcMarketRoomsDistance(selected?.name, order.roomName, worldSize);
  const info = getMarketResourceInfo(order.resourceType, locale);
  const title = t(buying ? 'components.marketTrade.buy' : 'components.marketTrade.sell', {
    label: info.shortName,
  });
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <>
      <View style={styles.sheetHeader}>
        <ResourceIcon resourceType={order.resourceType} size={30} />
        <Text style={[styles.sheetTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {title}
        </Text>
        <SheetCloseButton onPress={onClose} disabled={busy} />
      </View>

      <ScrollView
        style={styles.scrollArea}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={busy ? 'none' : 'auto'}
        contentContainerStyle={styles.scrollBody}>
        <OrderSummary order={order} />

        <TerminalPicker terminal={selection} resource={order.resourceType} />

        <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
          <GroupedFieldRow
            label={t('components.marketTrade.amount')}
            value={amount}
            onChange={setAmount}
            suffix={info.shortName}
          />
          <AmountQuickBar
            addSteps={presets.addSteps}
            disabled={!max || Number(amount) >= max}
            onAdd={delta => {
              void Haptics.selectionAsync();
              useMarketStore.getState().clearTradeError();
              setAmount(prev => applyAdditiveAmount(prev, delta, {max}));
            }}
          />
          <View style={[styles.hairline, {backgroundColor: palette.separator}]} />
          <View style={styles.quickAmountRow}>
            {[25, 50, 100].map(percent => (
              <Pressable
                key={percent}
                accessibilityRole="button"
                disabled={!max}
                onPress={() => {
                  void Haptics.selectionAsync();
                  useMarketStore.getState().clearTradeError();
                  setAmount(String(Math.max(1, Math.floor((max * percent) / 100))));
                }}
                style={({pressed}) => [
                  styles.quickBtn,
                  {
                    flex: percent === 100 ? 1.8 : 1,
                    opacity: !max ? 0.42 : pressed ? 0.72 : 1,
                    backgroundColor: palette.accentSoft,
                  },
                ]}>
                <Text style={[styles.quickBtnText, {color: palette.accent}]} numberOfLines={1}>
                  {percent === 100 ? `MAX · ${qty(max)}` : `${percent}%`}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <DetailRows
          items={[
            {
              label: t(buying ? 'components.marketTrade.cost' : 'components.marketTrade.proceeds'),
              value: cr(result.creditsTotal),
              emphasis: true,
            },
            {
              label: t('components.marketTrade.freightLabel'),
              value: isAccountItem
                ? t('components.marketTrade.freightFreeValue')
                : t('components.marketTrade.freightValue', {cost: qty(result.energyCost)}),
              subValue: isAccountItem
                ? undefined
                : t('components.marketTrade.freightMeta', {
                    distance: distance ?? '—',
                    energy: qty(terminal?.store.energy ?? 0),
                  }),
              tone: 'secondary',
            },
            {
              label: t('components.marketTrade.balance'),
              value: cr(availableCredits),
              subValue: balanceSubValue(availableCredits),
              dividerBefore: true,
              tone: 'secondary',
            },
          ]}
        />
      </ScrollView>

      <SubmitBar
        tone={buying ? 'buy' : 'sell'}
        disabled={!result.canSubmit}
        onSuccess={onSuccess}
        bottomInset={bottomInset}
        label={title}
        reason={
          reason === 'insufficient_energy' && !buying && order.resourceType === 'energy'
            ? t('components.marketTrade.sendingEnergy')
            : reason && t(`components.marketTrade.${reason}`)
        }
        send={() =>
          useMarketStore.getState().dealOrder(params, {
            orderId: order.id,
            orderShard: order.shard,
            amount: result.normalizedAmount,
            targetRoomName: isAccountItem ? undefined : selected?.name,
            resourceType: order.resourceType,
          })
        }
      />
    </>
  );
}

function ResourcePickerView({
  selectedCode,
  shard,
  season,
  onSelect,
  onBack,
  onClose,
  bottomInset,
}: {
  selectedCode: string;
  shard: string;
  season: boolean;
  onSelect: (code: string) => void;
  onBack: () => void;
  onClose: () => void;
  bottomInset: number;
}) {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<MarketResourceCategory>('all');

  const categories = useMemo(
    () => getMarketCategoryOptions(locale).filter(c => !season || c.value !== 'account'),
    [locale, season],
  );

  const items = useMemo(
    () =>
      getOfficialMarketCatalog(shard)
        .filter(code => !season || !isAccountMarketResource(code))
        .map(code => getMarketResourceInfo(code, locale)),
    [locale, season, shard],
  );

  const matches = useMemo(() => {
    return items.filter(
      item =>
        (category === 'all' || item.category === category) &&
        matchesMarketResourceSearch(item.code, query, locale),
    );
  }, [category, items, locale, query]);

  return (
    <View style={styles.pickerRoot}>
      <View style={styles.sheetHeader}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            Keyboard.dismiss();
            void Haptics.selectionAsync();
            onBack();
          }}
          hitSlop={6}
          style={({pressed}) => [styles.backBtn, {opacity: pressed ? 0.65 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={14}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={18} color={palette.accent} />}
          />
          <Text style={[styles.backBtnText, {color: palette.accent}]}>
            {t('components.marketTrade.back')}
          </Text>
        </Pressable>

        <Text style={[styles.pickerTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('components.marketTrade.selectResource')}
        </Text>

        <SheetCloseButton onPress={onClose} />
      </View>

      <View style={styles.pickerControls}>
        <View style={[styles.pickerSearchBox, {backgroundColor: palette.bgInput}]}>
          <AppIcon
            sf="magnifyingglass"
            size={14}
            color={palette.textMuted}
            fallback={<Search size={14} color={palette.textMuted} />}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            placeholder={t('screens.market.searchPlaceholder')}
            placeholderTextColor={palette.textMuted}
            style={[styles.pickerSearchInput, {color: palette.textPrimary}]}
          />
          {query.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.market.clearSearchA11y')}
              onPress={() => setQuery('')}
              hitSlop={8}>
              <AppIcon
                sf="xmark.circle.fill"
                size={15}
                color={palette.textMuted}
                fallback={<X size={15} color={palette.textMuted} />}
              />
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.pickerCatBar, {borderBottomColor: palette.separator}]}>
          {categories.map(cat => {
            const active = category === cat.value;
            return (
              <Pressable
                key={cat.value}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                onPress={() => {
                  if (category !== cat.value) {
                    void Haptics.selectionAsync();
                    setCategory(cat.value);
                  }
                }}
                style={({pressed}) => [styles.pickerCatTab, pressed && {opacity: 0.7}]}>
                <Text
                  style={[
                    styles.pickerCatText,
                    {
                      color: active ? palette.accent : palette.textSecondary,
                      fontWeight: active ? '600' : '500',
                    },
                  ]}
                  numberOfLines={1}>
                  {cat.label}
                </Text>
                <View
                  style={[
                    styles.pickerCatIndicator,
                    {backgroundColor: active ? palette.accent : 'transparent'},
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      <FlatList
        data={matches}
        keyExtractor={item => item.code}
        style={styles.pickerList}
        contentContainerStyle={{
          paddingBottom: Platform.OS === 'android' ? bottomInset + SPACING.lg : Math.max(bottomInset, SPACING.lg),
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ItemSeparatorComponent={() => (
          <View style={[styles.pickerSeparator, {backgroundColor: palette.separator}]} />
        )}
        ListEmptyComponent={
          <View style={styles.pickerEmpty}>
            <Text style={[styles.small, {color: palette.textMuted}]}>
              {t('components.orderBook.noMatch')}
            </Text>
          </View>
        }
        renderItem={({item}) => {
          const isSelected = item.code === selectedCode;
          const showCode = item.shortName.toLowerCase() !== item.code.toLowerCase();
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{selected: isSelected}}
              onPress={() => {
                Keyboard.dismiss();
                void Haptics.selectionAsync();
                onSelect(item.code);
              }}
              style={({pressed}) => [
                styles.pickerRow,
                pressed && {backgroundColor: palette.bgPressed},
              ]}>
              <ResourceIcon resourceType={item.code} size={30} />
              <View style={styles.pickerRowTextCol}>
                <View style={styles.pickerRowTitleLine}>
                  <Text style={[styles.pickerRowName, {color: palette.textPrimary}]} numberOfLines={1}>
                    {item.shortName}
                  </Text>
                  {showCode ? (
                    <Text style={[styles.pickerRowCode, {color: palette.textMuted}]} numberOfLines={1}>
                      {item.code}
                    </Text>
                  ) : null}
                </View>
                {item.name !== item.shortName ? (
                  <Text style={[styles.pickerRowSub, {color: palette.textSecondary}]} numberOfLines={1}>
                    {item.name}
                  </Text>
                ) : null}
              </View>
              {isSelected ? (
                <AppIcon
                  sf="checkmark"
                  size={14}
                  weight="bold"
                  color={palette.accent}
                  fallback={<Check size={16} color={palette.accent} />}
                />
              ) : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

function Create({
  params,
  shard,
  onSuccess,
  initial,
  onClose,
  bottomInset,
  busy,
  onPickingChange,
}: SheetChildProps & {
  initial?: string;
  onPickingChange: (picking: boolean) => void;
}) {
  const {t, cr, balanceSubValue, locale, compactNumberStylePreference} = useLabels();
  const {palette, isDark} = useTheme();
  const [resourceType, setResource] = useState(initial ?? 'energy');
  const [type, setType] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [pickingResource, setPickingResource] = useState(false);

  useEffect(() => {
    onPickingChange(pickingResource);
  }, [onPickingChange, pickingResource]);

  const selection = useTerminal(shard);
  const availableCredits = selection.overview?.account.money ?? 0;
  const roomName = isAccountMarketResource(resourceType) ? undefined : selection.selected?.name;
  const count = useMarketStore(s =>
    s.myOrdersLoaded
      ? (s.myOrderGroups.find(group => group.shard === shard)?.orders.filter(o => o.active).length ?? 0)
      : 0,
  );
  const book = useMarketStore(s => s.orderBookByKey[marketCacheKey(params, shard, resourceType)]);
  const result = evaluateCreateMarketOrder({
    type,
    resourceType,
    price: Number(price),
    totalAmount: Number(amount),
    roomName,
    availableCredits,
    ownedTerminalRooms: selection.terminals.map(r => r.name),
    activeOrderCountForShard: count,
  });
  const season = isSeasonShard(shard) || isSeasonServerConfig({serverUrl: params.serverUrl});
  const reason = !result.blockingReason
    ? null
    : (result.blockingReason === 'invalid_price' && !price) ||
        (result.blockingReason === 'invalid_amount' && !amount)
      ? null
      : result.blockingReason;

  if (pickingResource) {
    return (
      <ResourcePickerView
        selectedCode={resourceType}
        shard={shard}
        season={season}
        bottomInset={bottomInset}
        onBack={() => setPickingResource(false)}
        onClose={onClose}
        onSelect={code => {
          setResource(code);
          setPrice('');
          setAmount('');
          useMarketStore.getState().clearTradeError();
          setPickingResource(false);
        }}
      />
    );
  }

  const info = getMarketResourceInfo(resourceType, locale);
  const showCodeInline = info.shortName.toLowerCase() !== resourceType.toLowerCase();
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;
  const sellTextTint = isDark ? palette.warning : '#C2610C';
  const compactStyle = resolveCompactNumberStyle(compactNumberStylePreference, locale);
  const presets = getNumericQuickPresets(compactStyle);
  const sellableStock =
    type === 'sell'
      ? Math.floor(
          isAccountMarketResource(resourceType)
            ? (selection.overview?.account.resources?.[resourceType] ?? 0)
            : (selection.selected?.terminal?.store[resourceType] ?? 0),
        )
      : 0;

  return (
    <>
      <View style={styles.sheetHeader}>
        <ResourceIcon resourceType={resourceType} size={28} />
        <Text style={[styles.sheetTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('components.marketTrade.create')}
        </Text>
        <SheetCloseButton onPress={onClose} disabled={busy} />
      </View>

      <ScrollView
        style={styles.scrollArea}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={busy ? 'none' : 'auto'}
        contentContainerStyle={styles.scrollBody}>
        {/* Segment 1: Direction & Target */}
        <View style={[styles.sideSwitchTrack, {backgroundColor: palette.segmentedBg}]}>
          {(['buy', 'sell'] as const).map(sideOption => {
            const active = type === sideOption;
            const isBuyOption = sideOption === 'buy';
            const activeBg = isBuyOption
              ? isDark
                ? 'rgba(48, 209, 88, 0.22)'
                : 'rgba(52, 199, 89, 0.16)'
              : isDark
                ? 'rgba(255, 159, 10, 0.22)'
                : 'rgba(194, 97, 12, 0.14)';
            const activeBorder = isBuyOption
              ? isDark
                ? 'rgba(48, 209, 88, 0.45)'
                : 'rgba(52, 199, 89, 0.42)'
              : isDark
                ? 'rgba(255, 159, 10, 0.45)'
                : 'rgba(194, 97, 12, 0.38)';
            const activeColor = isBuyOption ? palette.success : sellTextTint;
            return (
              <Pressable
                key={sideOption}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => {
                  if (type !== sideOption) {
                    void Haptics.selectionAsync();
                    useMarketStore.getState().clearTradeError();
                    setType(sideOption);
                  }
                }}
                style={[
                  styles.sideSwitchItem,
                  active && {
                    backgroundColor: activeBg,
                    borderColor: activeBorder,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                ]}>
                <Text
                  style={[
                    styles.sideSwitchText,
                    {
                      color: active ? activeColor : palette.textSecondary,
                      fontWeight: active ? '700' : '500',
                    },
                  ]}>
                  {t(isBuyOption ? 'components.marketTrade.placeBuy' : 'components.marketTrade.placeSell')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              Keyboard.dismiss();
              void Haptics.selectionAsync();
              setPickingResource(true);
            }}
            style={({pressed}) => [
              styles.resourceSelectRow,
              pressed && {backgroundColor: palette.bgPressed},
            ]}>
            <ResourceIcon resourceType={resourceType} size={32} />
            <View style={styles.resourceSelectInfo}>
              <Text style={[styles.resourceSelectName, {color: palette.textPrimary}]} numberOfLines={1}>
                {info.shortName}
              </Text>
              {showCodeInline ? (
                <Text style={[styles.resourceSelectCode, {color: palette.textMuted}]} numberOfLines={1}>
                  {resourceType}
                </Text>
              ) : null}
            </View>
            <View style={styles.resourceSelectAction}>
              <Text style={[styles.changeLinkText, {color: palette.accent}]}>
                {t('components.marketTrade.changeResource')}
              </Text>
              <AppIcon
                sf="chevron.right"
                size={12}
                weight="semibold"
                color={palette.textMuted}
                fallback={<ChevronRight size={15} color={palette.textMuted} />}
              />
            </View>
          </Pressable>

          <View style={[styles.hairline, {backgroundColor: palette.separator}]} />

          <TerminalPicker terminal={selection} resource={resourceType} embedded />
        </View>

        {/* Segment 2: Pricing & Quantity */}
        <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
          <GroupedFieldRow
            price
            label={t('components.marketTrade.unitPrice')}
            value={price}
            onChange={setPrice}
            suffix="Cr"
          />
          <PriceQuickBar
            bestSell={
              book?.bestSell !== null && book?.bestSell !== undefined
                ? {
                    label: t('components.marketTrade.bestAskTag', {
                      price: formatExactCreditPrice(book.bestSell, locale),
                    }),
                    onPress: () => {
                      void Haptics.selectionAsync();
                      useMarketStore.getState().clearTradeError();
                      setPrice(formatPriceInput(book.bestSell!));
                    },
                  }
                : undefined
            }
            bestBuy={
              book?.bestBuy !== null && book?.bestBuy !== undefined
                ? {
                    label: t('components.marketTrade.bestBidTag', {
                      price: formatExactCreditPrice(book.bestBuy, locale),
                    }),
                    onPress: () => {
                      void Haptics.selectionAsync();
                      useMarketStore.getState().clearTradeError();
                      setPrice(formatPriceInput(book.bestBuy!));
                    },
                  }
                : undefined
            }
          />

          <View style={[styles.hairline, {backgroundColor: palette.separator}]} />

          <GroupedFieldRow
            label={t('components.marketTrade.totalAmount')}
            value={amount}
            onChange={setAmount}
            suffix={info.shortName}
          />
          <AmountQuickBar
            stockPill={
              sellableStock > 0
                ? {
                    label: t('components.marketTrade.allStock', {
                      amount: formatNumber(
                        sellableStock,
                        'compact',
                        locale,
                        compactNumberStylePreference,
                      ),
                    }),
                    onPress: () => {
                      void Haptics.selectionAsync();
                      useMarketStore.getState().clearTradeError();
                      setAmount(String(sellableStock));
                    },
                  }
                : undefined
            }
            addSteps={presets.addSteps}
            onAdd={delta => {
              void Haptics.selectionAsync();
              useMarketStore.getState().clearTradeError();
              setAmount(prev => applyAdditiveAmount(prev, delta));
            }}
          />
        </View>

        {/* Segment 3: Fee & Quota Statement */}
        <DetailRows
          items={[
            {
              label: t('components.marketTrade.total'),
              value: cr(result.orderTotal),
            },
            {
              label: t('components.marketTrade.fee'),
              value: cr(result.fee),
              emphasis: true,
            },
            {
              label: t('components.marketTrade.balance'),
              value: cr(availableCredits),
              subValue: balanceSubValue(availableCredits),
              dividerBefore: true,
              tone: 'secondary',
            },
            {
              label: `${shard} · ${t('screens.market.activeOrdersLabel')}`,
              value: `${count} / ${MARKET_MAX_ORDERS_PER_SHARD}`,
              tone: count >= MARKET_MAX_ORDERS_PER_SHARD ? 'danger' : 'secondary',
            },
          ]}
        />
      </ScrollView>

      <SubmitBar
        tone={type === 'buy' ? 'buy' : 'sell'}
        disabled={!result.canSubmit}
        onSuccess={onSuccess}
        bottomInset={bottomInset}
        label={t(type === 'buy' ? 'components.marketTrade.placeBuy' : 'components.marketTrade.placeSell')}
        reason={reason && t(`components.marketTrade.${reason}`)}
        send={() =>
          useMarketStore.getState().createOrder(params, {
            type,
            resourceType,
            roomName,
            shard,
            price: result.normalizedPrice,
            totalAmount: result.normalizedAmount,
          })
        }
      />
    </>
  );
}

type Action = 'changePrice' | 'extend' | 'cancel';

function Manage({
  params,
  shard,
  order,
  readOnly,
  onSuccess,
  onViewBook,
  onClose,
  bottomInset,
  busy,
}: SheetChildProps & {
  order: MarketOrderEntry;
  readOnly?: boolean;
  onViewBook: () => void;
}) {
  const {t, cr, balanceSubValue, locale, compactNumberStylePreference} = useLabels();
  const {palette, isDark} = useTheme();
  const [action, setAction] = useState<Action>('changePrice');
  const [value, setValue] = useState('');
  const availableCredits = useOverviewStore(s => s.overview?.account.money ?? 0);
  const book = useMarketStore(
    s =>
      s.orderBookByKey[marketCacheKey(params, order.shard, order.resourceType)] ??
      s.orderBookByKey[marketCacheKey(params, shard, order.resourceType)],
  );
  const compactStyle = resolveCompactNumberStyle(compactNumberStylePreference, locale);
  const presets = getNumericQuickPresets(compactStyle);
  const changing = action === 'changePrice';
  const priceResult = changing
    ? evaluateChangeOrderPrice({
        oldPrice: order.price,
        newPrice: Number(value),
        remainingAmount: order.remainingAmount,
        availableCredits,
      })
    : null;
  const extendResult = !changing
    ? evaluateExtendOrder({price: order.price, addAmount: Number(value), availableCredits})
    : null;
  const result = priceResult ?? extendResult!;
  const reason =
    !result.blockingReason ||
    (!value && (result.blockingReason === 'invalid_price' || result.blockingReason === 'invalid_amount'))
      ? null
      : result.blockingReason;
  const input = {orderId: order.id, orderShard: order.shard};
  const info = getMarketResourceInfo(order.resourceType, locale);
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <>
      <View style={styles.sheetHeader}>
        <ResourceIcon resourceType={order.resourceType} size={30} />
        <Text style={[styles.sheetTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {info.shortName}
        </Text>
        <SheetCloseButton onPress={onClose} disabled={busy} />
      </View>

      <ScrollView
        style={styles.scrollArea}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={busy ? 'none' : 'auto'}
        contentContainerStyle={[
          styles.scrollBody,
          readOnly && {
            paddingBottom: Platform.OS === 'android' ? bottomInset + SPACING.lg : Math.max(bottomInset, SPACING.lg),
          },
        ]}>
        <OrderSummary order={order} manage />

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            onViewBook();
          }}
          style={({pressed}) => [
            styles.groupCard,
            styles.listActionRow,
            {
              backgroundColor: pressed ? palette.bgPressed : groupBg,
              borderColor: palette.separator,
            },
          ]}>
          <Text style={[styles.listActionText, {color: palette.accent}]}>
            {t('components.marketTrade.view')}
          </Text>
          <AppIcon
            sf="chevron.right"
            size={12}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={15} color={palette.textMuted} />}
          />
        </Pressable>

        {!readOnly ? (
          <>
            <SegmentedControl<Action>
              size="compact"
              value={action}
              onChange={next => {
                setAction(next);
                setValue('');
                useMarketStore.getState().clearTradeError();
              }}
              options={[
                {value: 'changePrice', label: t('components.marketTrade.changePrice')},
                {value: 'extend', label: t('components.marketTrade.extend')},
                {value: 'cancel', label: t('components.marketTrade.cancel')},
              ]}
            />

            {action === 'cancel' ? (
              <View
                style={[
                  styles.warningCard,
                  {
                    backgroundColor: palette.dangerSoft,
                    borderColor: isDark ? 'rgba(255, 69, 58, 0.35)' : 'rgba(255, 59, 48, 0.25)',
                  },
                ]}>
                <Text style={[styles.warningCardText, {color: palette.danger}]}>
                  {t('components.marketTrade.warning')}
                </Text>
              </View>
            ) : (
              <>
                <View style={[styles.groupCard, {backgroundColor: groupBg, borderColor: palette.separator}]}>
                  <GroupedFieldRow
                    key={action}
                    price={changing}
                    value={value}
                    onChange={setValue}
                    label={t(changing ? 'components.marketTrade.newPrice' : 'components.marketTrade.extra')}
                    suffix={changing ? 'Cr' : info.shortName}
                    placeholder={
                      changing ? formatEditableNumberDisplay(formatPriceInput(order.price), true) : '0'
                    }
                  />
                  {changing ? (
                    <PriceQuickBar
                      currentPrice={{
                        label: t('components.marketTrade.currentPriceTag', {
                          price: formatExactCreditPrice(order.price, locale),
                        }),
                        onPress: () => {
                          void Haptics.selectionAsync();
                          useMarketStore.getState().clearTradeError();
                          setValue(formatPriceInput(order.price));
                        },
                      }}
                      bestSell={
                        book?.bestSell !== null && book?.bestSell !== undefined
                          ? {
                              label: t('components.marketTrade.bestAskTag', {
                                price: formatExactCreditPrice(book.bestSell, locale),
                              }),
                              onPress: () => {
                                void Haptics.selectionAsync();
                                useMarketStore.getState().clearTradeError();
                                setValue(formatPriceInput(book.bestSell!));
                              },
                            }
                          : undefined
                      }
                      bestBuy={
                        book?.bestBuy !== null && book?.bestBuy !== undefined
                          ? {
                              label: t('components.marketTrade.bestBidTag', {
                                price: formatExactCreditPrice(book.bestBuy, locale),
                              }),
                              onPress: () => {
                                void Haptics.selectionAsync();
                                useMarketStore.getState().clearTradeError();
                                setValue(formatPriceInput(book.bestBuy!));
                              },
                            }
                          : undefined
                      }
                    />
                  ) : (
                    <AmountQuickBar
                      addSteps={presets.addSteps}
                      onAdd={delta => {
                        void Haptics.selectionAsync();
                        useMarketStore.getState().clearTradeError();
                        setValue(prev => applyAdditiveAmount(prev, delta));
                      }}
                    />
                  )}
                </View>

                <DetailRows
                  items={[
                    {
                      label: t(
                        changing
                          ? 'components.marketTrade.difference'
                          : 'components.marketTrade.extraFee',
                      ),
                      value: cr(result.fee),
                      emphasis: true,
                    },
                    {
                      label: t('components.marketTrade.balance'),
                      value: cr(availableCredits),
                      subValue: balanceSubValue(availableCredits),
                      dividerBefore: true,
                      tone: 'secondary',
                    },
                  ]}
                />
              </>
            )}
          </>
        ) : null}
      </ScrollView>

      {!readOnly ? (
        action === 'cancel' ? (
          <SubmitBar
            tone="danger"
            label={t('components.marketTrade.confirm')}
            onSuccess={onSuccess}
            bottomInset={bottomInset}
            send={() => useMarketStore.getState().cancelOrder(params, input)}
          />
        ) : (
          <SubmitBar
            tone="accent"
            label={t(`components.marketTrade.${action}`)}
            onSuccess={onSuccess}
            bottomInset={bottomInset}
            reason={reason && t(`components.marketTrade.${reason}`)}
            disabled={!result.canSubmit}
            send={() =>
              priceResult
                ? useMarketStore
                    .getState()
                    .changeOrderPrice(params, {...input, newPrice: priceResult.normalizedPrice})
                : useMarketStore
                    .getState()
                    .extendOrder(params, {...input, addAmount: Math.trunc(Number(value))})
            }
          />
        )
      ) : null}
    </>
  );
}

export function MarketTradeSheet({
  sheet,
  onClose,
  onViewBook,
  ...props
}: FormProps & {
  sheet: Sheet;
  onClose: () => void;
  onViewBook: () => void;
}) {
  const {palette} = useTheme();
  const {bottom} = useSafeAreaInsets();
  const offset = useRef(new Animated.Value(160)).current;
  const busy = useMarketStore(s => s.tradeSubmitting);
  const [pickingResource, setPickingResource] = useState(false);

  useEffect(() => {
    Animated.timing(offset, {toValue: 0, duration: 220, useNativeDriver: true}).start();
  }, [offset]);

  useEffect(() => {
    if (sheet.kind !== 'create') setPickingResource(false);
  }, [sheet.kind]);

  return (
    <KeyboardAvoidingView
      style={styles.overlay}
      accessibilityViewIsModal
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable disabled={busy} style={StyleSheet.absoluteFill} onPress={onClose} />
      <Animated.View
        style={[
          styles.sheet,
          pickingResource && styles.sheetExpanded,
          {
            backgroundColor: palette.bgElevated,
            transform: [{translateY: offset}],
          },
        ]}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        {sheet.kind === 'create' ? (
          <Create
            {...props}
            initial={sheet.resourceType}
            onClose={onClose}
            bottomInset={bottom}
            busy={busy}
            onPickingChange={setPickingResource}
          />
        ) : sheet.kind === 'deal' ? (
          <Deal
            {...props}
            order={sheet.order}
            onClose={onClose}
            bottomInset={bottom}
            busy={busy}
          />
        ) : (
          <Manage
            {...props}
            order={sheet.order}
            readOnly={sheet.readOnly}
            onViewBook={onViewBook}
            onClose={onClose}
            bottomInset={bottom}
            busy={busy}
          />
        )}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.44)',
  },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  sheetExpanded: {
    height: '86%',
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingTop: 4,
    paddingBottom: SPACING.md,
    gap: 10,
  },
  sheetTitle: {
    flex: 1,
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  closeIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flexShrink: 1,
  },
  scrollBody: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  groupCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  newOrderBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newOrderBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  noticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  copyBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chip: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  terminalStandalone: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  terminalEmbedded: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  terminalGlobalWrap: {
    gap: 3,
  },
  terminalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  terminalHeading: {
    fontSize: 12.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  miniBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderCurve: 'continuous',
  },
  miniBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  roomChip: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  terminalStockText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  small: {
    ...TYPOGRAPHY.footnote,
    fontVariant: ['tabular-nums'],
  },
  sideSwitchTrack: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 10,
    borderCurve: 'continuous',
    gap: 3,
  },
  sideSwitchItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  sideSwitchText: {
    fontSize: 13.5,
  },
  resourceSelectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 11,
  },
  resourceSelectInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  resourceSelectName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  resourceSelectCode: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  resourceSelectAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  changeLinkText: {
    fontSize: 13,
    fontWeight: '600',
  },
  fieldRowWrap: {
    flexDirection: 'column',
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 12,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 0,
  },
  fieldInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  fieldInput: {
    flex: 1,
    textAlign: 'right',
    fontSize: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    paddingVertical: 4,
  },
  fieldSuffix: {
    fontSize: 13,
    fontWeight: '600',
    maxWidth: 108,
  },
  fieldClearBtn: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  unitAssistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 9,
  },
  unitSegTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: 8,
    borderCurve: 'continuous',
    gap: 2,
    flexShrink: 0,
  },
  unitSegItem: {
    minWidth: 30,
    minHeight: 26,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unitSegItemActive: {
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.08,
    shadowRadius: 2,
  },
  unitSegText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  unitHintCol: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  conversionHint: {
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  quickPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingBottom: 11,
  },
  quoteTag: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  quoteTagText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  quickAmountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  quickBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 12,
  },
  detailLabel: {
    fontSize: 13,
    flexShrink: 1,
  },
  detailValueCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
    maxWidth: '64%',
    gap: 2,
  },
  detailValue: {
    fontSize: 13.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  detailValueEmphasis: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  detailSubValue: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  orderSummaryBody: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  orderSummaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  orderSummaryPriceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  sideBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderCurve: 'continuous',
  },
  sideBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  orderSummaryPrice: {
    fontSize: 15.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  orderSummaryLocation: {
    fontSize: 12.5,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  orderIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  orderIdText: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  listActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingHorizontal: 14,
  },
  listActionText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  warningCard: {
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  warningCardText: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '500',
  },
  stickyFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: SPACING.sm,
  },
  errorBanner: {
    borderRadius: 8,
    borderCurve: 'continuous',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorBannerText: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 17,
  },
  submitBtn: {
    minHeight: 48,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  pickerRoot: {
    flex: 1,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 30,
    paddingRight: 4,
  },
  backBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  pickerTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  pickerControls: {
    paddingHorizontal: SPACING.lg,
    gap: 6,
  },
  pickerSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    minHeight: 38,
  },
  pickerSearchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 6,
  },
  pickerCatBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerCatTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 6,
    gap: 5,
  },
  pickerCatText: {
    fontSize: 13,
  },
  pickerCatIndicator: {
    width: 24,
    height: 2.5,
    borderRadius: 1.5,
  },
  pickerList: {
    flex: 1,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 9,
    gap: 12,
  },
  pickerRowTextCol: {
    flex: 1,
    gap: 1,
  },
  pickerRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  pickerRowName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  pickerRowCode: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  pickerRowSub: {
    fontSize: 12,
  },
  pickerSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 58,
  },
  pickerEmpty: {
    paddingVertical: 32,
    alignItems: 'center',
  },
});
