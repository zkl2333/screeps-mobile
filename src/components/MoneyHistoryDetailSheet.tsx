import * as Haptics from 'expo-haptics';
import {
  BookOpen,
  ChevronRight,
  MapPin,
  Minus,
  Percent,
  Plus,
  RotateCcw,
  TrendingUp,
  User,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {formatNumber} from '@core/format';
import {
  formatMoneyHistoryDetailResourceName,
  formatMoneyHistoryUnitPrice,
  getMarketResourceInfo,
  shouldShowMarketCodeInline,
  type MoneyHistoryEntry,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {CopyOrderId} from '@/components/MarketTradeSheets';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ResourceIcon} from '@/components/ResourceIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {useResolvedUserDirectoryEntry} from '@/utils/market-counterparty-cache';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const DISMISS_FALLBACK_MS = 450;

export interface MoneyHistoryDetailSheetProps {
  visible: boolean;
  item: MoneyHistoryEntry | null;
  fallbackShard: string;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  profileId?: string | null;
  onClose: () => void;
  onDismiss?: () => void;
  onOpenPlayer: (userId: string) => void;
  onOpenRoom: (roomName: string, shard: string) => void;
  onOpenOrderBook: (resourceType: string, shard: string) => void;
  onOpenResourceGuide: (resourceType: string, shard: string) => void;
}

function formatFullDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

export function MoneyHistoryDetailSheet({
  visible,
  item,
  fallbackShard,
  serverUrl,
  token,
  mode,
  profileId,
  onClose,
  onDismiss,
  onOpenPlayer,
  onOpenRoom,
  onOpenOrderBook,
  onOpenResourceGuide,
}: MoneyHistoryDetailSheetProps) {
  const {palette, isDark} = useTheme();
  const {t, locale} = useAppTranslation();
  const insets = useSafeAreaInsets();

  const slideAnim = useRef(new Animated.Value(120)).current;
  const [retainedItem, setRetainedItem] = useState<MoneyHistoryEntry | null>(null);
  const dismissSeqRef = useRef(0);
  const dismissFiredSeqRef = useRef(-1);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const finalizeDismiss = useCallback(
    (expectedSeq?: number) => {
      if (expectedSeq !== undefined && expectedSeq !== dismissSeqRef.current) {
        return;
      }
      if (dismissFiredSeqRef.current === dismissSeqRef.current) {
        return;
      }
      dismissFiredSeqRef.current = dismissSeqRef.current;
      clearFallbackTimer();
      setRetainedItem(null);
      onDismissRef.current?.();
    },
    [clearFallbackTimer],
  );

  useEffect(() => {
    if (visible && item) {
      clearFallbackTimer();
      dismissSeqRef.current += 1;
      dismissFiredSeqRef.current = -1;
      setRetainedItem(item);
      slideAnim.setValue(120);
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 210,
        useNativeDriver: true,
      }).start();
      return;
    }

    if (!visible) {
      if (Platform.OS !== 'ios') {
        clearFallbackTimer();
        setRetainedItem(null);
      } else if (retainedItem && !fallbackTimerRef.current) {
        const seq = dismissSeqRef.current;
        fallbackTimerRef.current = setTimeout(() => {
          fallbackTimerRef.current = null;
          finalizeDismiss(seq);
        }, DISMISS_FALLBACK_MS);
      }
    }
  }, [clearFallbackTimer, finalizeDismiss, item, retainedItem, slideAnim, visible]);

  useEffect(() => {
    return () => {
      clearFallbackTimer();
    };
  }, [clearFallbackTimer]);

  const activeItem = visible && item ? item : Platform.OS === 'ios' ? retainedItem : null;
  const sellTint = isDark ? palette.warning : '#C2610C';
  const groupBg = isDark ? palette.bgTertiary : palette.bgCard;

  if (!activeItem) {
    return null;
  }

  const isIn = activeItem.direction === 'in';
  const isOut = activeItem.direction === 'out';
  const isRefund = activeItem.feeKind === 'refund';
  const isFee = activeItem.type === 'market.fee' || (activeItem.feeKind !== null && !isRefund);
  const deltaColor = isIn ? palette.success : isOut ? palette.danger : palette.textSecondary;
  const resourceInfo = activeItem.resourceType
    ? getMarketResourceInfo(activeItem.resourceType, locale)
    : null;
  const effectiveShard = activeItem.shard ?? fallbackShard;

  let badge: {label: string; color: string; bg: string} | null = null;
  if (isRefund) {
    badge = {
      label: t('screens.market.historyTags.refund'),
      color: palette.success,
      bg: palette.successSoft,
    };
  } else if (activeItem.type === 'market.sell') {
    badge = {
      label: t('screens.market.historyTags.sell'),
      color: palette.success,
      bg: palette.successSoft,
    };
  } else if (activeItem.type === 'market.buy') {
    badge = {
      label: t('screens.market.historyTags.buy'),
      color: palette.danger,
      bg: palette.dangerSoft,
    };
  } else if (isFee) {
    badge = {
      label: t('screens.market.historyTags.fee'),
      color: sellTint,
      bg: palette.warningSoft,
    };
  } else if (activeItem.type === 'market' && activeItem.resourceType) {
    badge = {
      label: t('screens.market.historyTags.trade'),
      color: deltaColor,
      bg: isIn ? palette.successSoft : isOut ? palette.dangerSoft : palette.bgMuted,
    };
  }

  let primaryTitle: string;
  if (resourceInfo) {
    const amountSuffix =
      activeItem.amount !== null ? ` × ${formatNumber(activeItem.amount, 'full', locale)}` : '';
    primaryTitle = `${resourceInfo.shortName}${amountSuffix}`;
  } else if (activeItem.feeKind === 'refund') {
    primaryTitle = t('market.moneyFeeActions.refund');
  } else if (activeItem.feeKind === 'extend') {
    primaryTitle =
      activeItem.amount !== null
        ? t('market.moneyFeeActions.extendWithAmount', {
            amount: formatNumber(activeItem.amount, 'full', locale),
          })
        : t('market.moneyFeeActions.extend');
  } else if (activeItem.feeKind === 'change_price') {
    primaryTitle = t('market.moneyFeeActions.change_price');
  } else if (activeItem.feeKind === 'create') {
    primaryTitle = t('market.moneyFeeActions.create');
  } else {
    primaryTitle = activeItem.typeLabel;
  }

  const feeActionLabel = activeItem.feeKind
    ? t(`market.moneyFeeActions.${activeItem.feeKind}`)
    : null;

  const fallbackIconBg = isRefund
    ? palette.successSoft
    : isFee
      ? palette.warningSoft
      : isIn
        ? palette.successSoft
        : isOut
          ? palette.dangerSoft
          : palette.bgMuted;

  const hasOrderInfo = Boolean(
    activeItem.resourceType ||
      activeItem.orderSide ||
      activeItem.amount !== null ||
      activeItem.price !== null ||
      activeItem.oldPrice !== null,
  );

  const ownerIsNpc = activeItem.npc && !activeItem.owner;
  const dealerIsNpc = activeItem.npc && Boolean(activeItem.owner) && !activeItem.dealer;
  const showOwnerBlock = Boolean(activeItem.owner || activeItem.roomName || ownerIsNpc);
  const showDealerBlock = Boolean(activeItem.dealer || activeItem.targetRoomName || dealerIsNpc);
  const hasParties = showOwnerBlock || showDealerBlock;

  const showResourceCodeInline = Boolean(
    activeItem.resourceType &&
      resourceInfo &&
      shouldShowMarketCodeInline(resourceInfo.shortName, activeItem.resourceType),
  );

  const handleClose = () => {
    void Haptics.selectionAsync();
    onClose();
  };

  return (
    <Modal
      transparent
      animationType="fade"
      visible={visible}
      onDismiss={() => finalizeDismiss()}
      onRequestClose={handleClose}>
      <View style={styles.overlay} accessibilityViewIsModal>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.bgElevated,
              transform: [{translateY: slideAnim}],
            },
          ]}>
          <View style={styles.grabberRow}>
            <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
          </View>

          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, {color: palette.textPrimary}]} numberOfLines={1}>
              {t('components.moneyHistoryDetail.title')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.moneyHistoryDetail.closeA11y')}
              onPress={handleClose}
              hitSlop={8}
              style={({pressed}) => [
                styles.closeIconBtn,
                {
                  backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}>
              <AppIcon
                sf="xmark"
                size={14}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={16} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={[
              styles.scrollBody,
              {paddingBottom: Math.max(insets.bottom, SPACING.lg)},
            ]}
            showsVerticalScrollIndicator={false}>
            {/* Hero Summary */}
            <View
              style={[
                styles.heroCard,
                {backgroundColor: groupBg, borderColor: palette.separator},
              ]}>
              <View style={styles.heroTop}>
                {activeItem.resourceType ? (
                  <ResourceIcon resourceType={activeItem.resourceType} size={42} />
                ) : (
                  <View style={[styles.heroFallbackIcon, {backgroundColor: fallbackIconBg}]}>
                    {isRefund ? (
                      <AppIcon
                        sf="arrow.uturn.backward"
                        size={18}
                        weight="bold"
                        color={palette.success}
                        fallback={<RotateCcw size={18} strokeWidth={2.4} color={palette.success} />}
                      />
                    ) : isFee ? (
                      <AppIcon
                        sf="percent"
                        size={18}
                        weight="bold"
                        color={sellTint}
                        fallback={<Percent size={18} strokeWidth={2.4} color={sellTint} />}
                      />
                    ) : isIn ? (
                      <AppIcon
                        sf="plus"
                        size={18}
                        weight="bold"
                        color={palette.success}
                        fallback={<Plus size={20} strokeWidth={2.6} color={palette.success} />}
                      />
                    ) : isOut ? (
                      <AppIcon
                        sf="minus"
                        size={18}
                        weight="bold"
                        color={palette.danger}
                        fallback={<Minus size={20} strokeWidth={2.6} color={palette.danger} />}
                      />
                    ) : (
                      <View
                        style={[styles.neutralDotInner, {backgroundColor: palette.textMuted}]}
                      />
                    )}
                  </View>
                )}

                <View style={styles.heroMeta}>
                  <View style={styles.badgeRow}>
                    {badge ? (
                      <View style={[styles.tag, {backgroundColor: badge.bg}]}>
                        <Text style={[styles.tagText, {color: badge.color}]}>{badge.label}</Text>
                      </View>
                    ) : null}
                    {activeItem.npc ? (
                      <View
                        style={[
                          styles.tag,
                          {
                            backgroundColor: isDark
                              ? 'rgba(255, 255, 255, 0.1)'
                              : 'rgba(60, 60, 67, 0.08)',
                          },
                        ]}>
                        <Text style={[styles.tagText, {color: palette.textSecondary}]}>
                          {t('market.npc')}
                        </Text>
                      </View>
                    ) : null}
                    {activeItem.shard ? (
                      <View style={[styles.tag, {backgroundColor: palette.accentSoft}]}>
                        <Text style={[styles.tagText, styles.monoText, {color: palette.accent}]}>
                          {activeItem.shard}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <Text
                    selectable
                    style={[styles.heroTitle, {color: palette.textPrimary}]}>
                    {primaryTitle}
                  </Text>
                  {showResourceCodeInline ? (
                    <Text
                      selectable
                      style={[styles.heroCode, {color: palette.textMuted}]}>
                      {activeItem.resourceType}
                    </Text>
                  ) : null}
                </View>
              </View>

              <View style={[styles.heroDivider, {backgroundColor: palette.separator}]} />

              <View style={styles.heroAmountRow}>
                <Text style={[styles.heroAmountLabel, {color: palette.textSecondary}]}>
                  {t('components.moneyHistoryDetail.changeLabel')}
                </Text>
                <Text selectable style={[styles.heroDelta, {color: deltaColor}]}>
                  {activeItem.formattedChange}
                  <Text style={[styles.heroUnit, {color: palette.textMuted}]}> Cr</Text>
                </Text>
              </View>
            </View>

            {/* Ledger Section */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.sectionHeader, {color: palette.textMuted}]}>
                {t('components.moneyHistoryDetail.sectionSummary')}
              </Text>
              <View
                style={[
                  styles.groupCard,
                  {backgroundColor: groupBg, borderColor: palette.separator},
                ]}>
                <DetailRow
                  label={t('components.moneyHistoryDetail.balanceAfterLabel')}
                  value={`${activeItem.formattedBalance} Cr`}
                  mono
                  emphasis
                  separator={false}
                />
                <DetailRow
                  label={t('components.moneyHistoryDetail.typeLabel')}
                  value={activeItem.typeLabel}
                  separator
                />
                {feeActionLabel ? (
                  <DetailRow
                    label={t('components.moneyHistoryDetail.actionLabel')}
                    value={feeActionLabel}
                    separator
                  />
                ) : null}
                {activeItem.shard ? (
                  <DetailRow
                    label={t('components.moneyHistoryDetail.shardLabel')}
                    value={activeItem.shard}
                    mono
                    separator
                  />
                ) : null}
                <DetailRow
                  label={t('components.moneyHistoryDetail.timeLabel')}
                  value={formatFullDateTime(activeItem.date)}
                  mono
                  separator
                />
                {activeItem.tick !== null ? (
                  <DetailRow
                    label={t('components.moneyHistoryDetail.tickLabel')}
                    value={formatNumber(activeItem.tick, 'full', locale)}
                    mono
                    separator
                  />
                ) : null}
              </View>
            </View>

            {/* Order Info Section */}
            {hasOrderInfo ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeader, {color: palette.textMuted}]}>
                  {t('components.moneyHistoryDetail.sectionOrder')}
                </Text>
                <View
                  style={[
                    styles.groupCard,
                    {backgroundColor: groupBg, borderColor: palette.separator},
                  ]}>
                  {resourceInfo ? (
                    <DetailRow
                      label={t('components.moneyHistoryDetail.resourceLabel')}
                      value={formatMoneyHistoryDetailResourceName(
                        resourceInfo,
                        showResourceCodeInline,
                      )}
                      separator={false}
                    />
                  ) : null}
                  {activeItem.orderSide ? (
                    <DetailRow
                      label={t('components.moneyHistoryDetail.orderSideLabel')}
                      value={t(`market.orderSides.${activeItem.orderSide}`)}
                      separator={Boolean(resourceInfo)}
                    />
                  ) : null}
                  {activeItem.amount !== null ? (
                    <DetailRow
                      label={
                        activeItem.feeKind === 'extend'
                          ? t('components.moneyHistoryDetail.addAmountLabel')
                          : t('components.moneyHistoryDetail.quantityLabel')
                      }
                      value={`${activeItem.feeKind === 'extend' ? '+' : ''}${formatNumber(
                        activeItem.amount,
                        'full',
                        locale,
                      )}`}
                      mono
                      separator={Boolean(resourceInfo || activeItem.orderSide)}
                    />
                  ) : null}
                  {activeItem.feeKind === 'change_price' &&
                  activeItem.oldPrice !== null &&
                  activeItem.price !== null ? (
                    <DetailRow
                      label={t('components.moneyHistoryDetail.priceChangeLabel')}
                      value={`${formatMoneyHistoryUnitPrice(
                        activeItem.oldPrice,
                        locale,
                      )} → ${formatMoneyHistoryUnitPrice(activeItem.price, locale)} Cr`}
                      mono
                      separator={Boolean(
                        resourceInfo || activeItem.orderSide || activeItem.amount !== null,
                      )}
                    />
                  ) : activeItem.price !== null ? (
                    <DetailRow
                      label={t('components.moneyHistoryDetail.unitPriceLabel')}
                      value={`${formatMoneyHistoryUnitPrice(activeItem.price, locale)} Cr`}
                      mono
                      separator={Boolean(
                        resourceInfo || activeItem.orderSide || activeItem.amount !== null,
                      )}
                    />
                  ) : null}
                </View>

                {activeItem.resourceType ? (
                  <View style={styles.resourceActionRow}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenOrderBook(activeItem.resourceType!, effectiveShard);
                      }}
                      style={({pressed}) => [
                        styles.resourceActionBtn,
                        {
                          backgroundColor: palette.accentSoft,
                          opacity: pressed ? 0.72 : 1,
                        },
                      ]}>
                      <AppIcon
                        sf="chart.bar.xaxis"
                        size={14}
                        weight="semibold"
                        color={palette.accent}
                        fallback={<TrendingUp size={15} color={palette.accent} />}
                      />
                      <Text
                        style={[styles.resourceActionBtnText, {color: palette.accent}]}
                        numberOfLines={1}>
                        {t('components.moneyHistoryDetail.viewOrderBook')}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenResourceGuide(activeItem.resourceType!, effectiveShard);
                      }}
                      style={({pressed}) => [
                        styles.resourceActionBtn,
                        {
                          backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted,
                          opacity: pressed ? 0.72 : 1,
                        },
                      ]}>
                      <AppIcon
                        sf="book"
                        size={14}
                        weight="semibold"
                        color={palette.textPrimary}
                        fallback={<BookOpen size={15} color={palette.textPrimary} />}
                      />
                      <Text
                        style={[styles.resourceActionBtnText, {color: palette.textPrimary}]}
                        numberOfLines={1}>
                        {t('components.moneyHistoryDetail.viewResourceGuide')}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Counterparties Section */}
            {hasParties ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeader, {color: palette.textMuted}]}>
                  {t('components.moneyHistoryDetail.sectionParties')}
                </Text>
                <View
                  style={[
                    styles.groupCard,
                    {backgroundColor: groupBg, borderColor: palette.separator},
                  ]}>
                  {showOwnerBlock ? (
                    <PartySection
                      roleLabel={t('components.moneyHistoryDetail.ownerLabel')}
                      userId={activeItem.owner}
                      isNpc={ownerIsNpc}
                      roomName={activeItem.roomName}
                      shard={effectiveShard}
                      serverUrl={serverUrl}
                      token={token}
                      mode={mode}
                      profileId={profileId}
                      fetchOnDemand={visible}
                      separator={false}
                      onOpenPlayer={onOpenPlayer}
                      onOpenRoom={onOpenRoom}
                    />
                  ) : null}
                  {showDealerBlock ? (
                    <PartySection
                      roleLabel={t('components.moneyHistoryDetail.dealerLabel')}
                      userId={activeItem.dealer}
                      isNpc={dealerIsNpc}
                      roomName={activeItem.targetRoomName}
                      shard={effectiveShard}
                      serverUrl={serverUrl}
                      token={token}
                      mode={mode}
                      profileId={profileId}
                      fetchOnDemand={visible}
                      separator={showOwnerBlock}
                      onOpenPlayer={onOpenPlayer}
                      onOpenRoom={onOpenRoom}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Identifiers Section */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.sectionHeader, {color: palette.textMuted}]}>
                {t('components.moneyHistoryDetail.sectionIds')}
              </Text>
              <View
                style={[
                  styles.groupCard,
                  {backgroundColor: groupBg, borderColor: palette.separator},
                ]}>
                {activeItem.orderId ? (
                  <>
                    <IdCopyRow
                      label={t('components.moneyHistoryDetail.orderIdLabel')}
                      id={activeItem.orderId}
                    />
                    <View style={[styles.hairline, {backgroundColor: palette.separator}]} />
                  </>
                ) : null}
                <IdCopyRow
                  label={t('components.moneyHistoryDetail.recordIdLabel')}
                  id={activeItem.id}
                />
              </View>
            </View>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

function DetailRow({
  label,
  value,
  mono = false,
  emphasis = false,
  separator,
}: {
  label: string;
  value: string;
  mono?: boolean;
  emphasis?: boolean;
  separator: boolean;
}) {
  const {palette} = useTheme();
  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      <View style={styles.detailRow}>
        <Text style={[styles.detailLabel, {color: palette.textSecondary}]}>{label}</Text>
        <Text
          selectable
          style={[
            styles.detailValue,
            mono && styles.monoText,
            emphasis && styles.detailValueEmphasis,
            {color: palette.textPrimary},
          ]}>
          {value}
        </Text>
      </View>
    </>
  );
}

function PartySection({
  roleLabel,
  userId,
  isNpc,
  roomName,
  shard,
  serverUrl,
  token,
  mode,
  profileId,
  fetchOnDemand,
  separator,
  onOpenPlayer,
  onOpenRoom,
}: {
  roleLabel: string;
  userId: string | null;
  isNpc: boolean;
  roomName: string | null;
  shard: string;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  profileId?: string | null;
  fetchOnDemand: boolean;
  separator: boolean;
  onOpenPlayer: (userId: string) => void;
  onOpenRoom: (roomName: string, shard: string) => void;
}) {
  const {palette, isDark} = useTheme();
  const {t} = useAppTranslation();
  const hasActorRow = Boolean(userId || isNpc);
  const resolvedUser = useResolvedUserDirectoryEntry({
    serverUrl,
    token,
    mode,
    profileId,
    userId,
    fetchOnDemand: Boolean(fetchOnDemand && userId),
  });
  const hasUsername = Boolean(resolvedUser?.username);

  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      {userId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.moneyHistoryDetail.viewProfileA11y', {
            role: roleLabel,
          })}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenPlayer(userId);
          }}
          style={({pressed}) => [
            styles.partyRow,
            pressed && {backgroundColor: palette.bgPressed},
          ]}>
          <View style={styles.partyIconWrap}>
            {hasUsername && resolvedUser ? (
              <PlayerBadge
                username={resolvedUser.username}
                badge={resolvedUser.badge}
                serverUrl={serverUrl}
                token={token}
                mode={mode}
                size={20}
              />
            ) : (
              <AppIcon
                sf="person.crop.circle"
                size={16}
                color={palette.accent}
                fallback={<User size={16} color={palette.accent} />}
              />
            )}
          </View>
          <View style={styles.partyContent}>
            <View style={styles.partyTopLine}>
              <Text style={[styles.partyRole, {color: palette.textSecondary}]}>{roleLabel}</Text>
              <Text style={[styles.partyActionHint, {color: palette.accent}]}>
                {t('components.moneyHistoryDetail.viewProfileHint')}
              </Text>
            </View>
            {hasUsername && resolvedUser ? (
              <>
                <Text
                  selectable
                  style={[styles.partyUsernameText, {color: palette.textPrimary}]}
                  numberOfLines={1}>
                  {resolvedUser.username}
                </Text>
                <Text
                  selectable
                  style={[styles.partyIdSubText, {color: palette.textMuted}]}
                  numberOfLines={1}>
                  {userId}
                </Text>
              </>
            ) : (
              <Text selectable style={[styles.partyIdText, {color: palette.textPrimary}]}>
                {userId}
              </Text>
            )}
          </View>
          <AppIcon
            sf="chevron.right"
            size={12}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={15} color={palette.textMuted} />}
          />
        </Pressable>
      ) : isNpc ? (
        <View style={styles.partyRow}>
          <View style={styles.partyIconWrap}>
            <AppIcon
              sf="person.crop.circle"
              size={16}
              color={palette.textMuted}
              fallback={<User size={16} color={palette.textMuted} />}
            />
          </View>
          <View style={styles.partyContent}>
            <Text style={[styles.partyRole, {color: palette.textSecondary}]}>{roleLabel}</Text>
          </View>
          <View
            style={[
              styles.tag,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.1)'
                  : 'rgba(60, 60, 67, 0.08)',
              },
            ]}>
            <Text style={[styles.tagText, {color: palette.textSecondary}]}>
              {t('components.moneyHistoryDetail.npcLabel')}
            </Text>
          </View>
        </View>
      ) : null}

      {roomName ? (
        <>
          {hasActorRow ? (
            <View style={[styles.subHairline, {backgroundColor: palette.separator}]} />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.moneyHistoryDetail.viewRoomA11y', {
              roomName,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenRoom(roomName, shard);
            }}
            style={({pressed}) => [
              styles.roomRow,
              pressed && {backgroundColor: palette.bgPressed},
            ]}>
            <View style={styles.partyIconWrap}>
              <AppIcon
                sf="mappin.and.ellipse"
                size={15}
                color={palette.accent}
                fallback={<MapPin size={15} color={palette.accent} />}
              />
            </View>
            <View style={styles.roomTextWrap}>
              <Text style={[styles.partyRole, {color: palette.textSecondary}]}>
                {hasActorRow
                  ? t('components.moneyHistoryDetail.roomLabel')
                  : `${roleLabel} · ${t('components.moneyHistoryDetail.roomLabel')}`}
              </Text>
              <Text selectable style={[styles.roomNameText, {color: palette.accent}]}>
                {roomName}
              </Text>
            </View>
            <AppIcon
              sf="chevron.right"
              size={12}
              weight="semibold"
              color={palette.textMuted}
              fallback={<ChevronRight size={15} color={palette.textMuted} />}
            />
          </Pressable>
        </>
      ) : null}
    </>
  );
}

function IdCopyRow({label, id}: {label: string; id: string}) {
  const {palette} = useTheme();
  return (
    <View style={styles.idBlock}>
      <View style={styles.idTopLine}>
        <Text style={[styles.detailLabel, {color: palette.textSecondary}]}>{label}</Text>
        <CopyOrderId id={id} />
      </View>
      <Text selectable style={[styles.idFullText, {color: palette.textPrimary}]}>
        {id}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.44)',
  },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderCurve: 'continuous',
    overflow: 'hidden',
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
    gap: SPACING.md,
  },
  heroCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  heroFallbackIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  neutralDotInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  heroMeta: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  tag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderCurve: 'continuous',
  },
  tagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  heroTitle: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 22,
  },
  heroCode: {
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  heroDivider: {
    height: StyleSheet.hairlineWidth,
  },
  heroAmountRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroAmountLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: '500',
  },
  heroDelta: {
    fontSize: 21,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  heroUnit: {
    fontSize: 13,
    fontWeight: '600',
  },
  sectionBlock: {
    gap: 6,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 4,
  },
  groupCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  subHairline: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 40,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 10,
  },
  detailLabel: {
    fontSize: 13,
    flexShrink: 0,
  },
  detailValue: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  detailValueEmphasis: {
    fontSize: 14,
    fontWeight: '700',
  },
  monoText: {
    fontFamily: MONO_FONT,
  },
  resourceActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  resourceActionBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    gap: 6,
  },
  resourceActionBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  partyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  partyIconWrap: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  partyContent: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  partyTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  partyRole: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  partyActionHint: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  partyUsernameText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  partyIdText: {
    fontSize: 12.5,
    fontFamily: MONO_FONT,
    lineHeight: 17,
  },
  partyIdSubText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    lineHeight: 15,
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 10,
  },
  roomTextWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minWidth: 0,
  },
  roomNameText: {
    fontSize: 13.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  idBlock: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
  },
  idTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  idFullText: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    lineHeight: 17,
  },
});
