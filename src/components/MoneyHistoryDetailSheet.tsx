import * as Haptics from 'expo-haptics';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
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
  buildMoneyHistoryMoreInfoRows,
  formatMoneyHistoryDetailMeta,
  formatMoneyHistoryFullDateTime,
  formatMoneyHistoryShortId,
  formatMoneyHistoryUnitPrice,
  getMarketResourceInfo,
  resolveMoneyHistoryDetailParties,
  resolveMoneyHistoryRoomShard,
  type MoneyHistoryDetailCounterparty,
  type MoneyHistoryEntry,
  type MoneyHistoryMoreInfoRow,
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
  hasMultipleShards?: boolean;
  currentUserId?: string | null;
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

export function MoneyHistoryDetailSheet({
  visible,
  item,
  fallbackShard,
  hasMultipleShards = false,
  currentUserId,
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
  const [moreExpanded, setMoreExpanded] = useState(false);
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
    setMoreExpanded(false);
  }, [item?.id, visible]);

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
  const deltaColor = isFee
    ? sellTint
    : isIn
      ? palette.success
      : isOut
        ? palette.danger
        : palette.textSecondary;
  const resourceInfo = activeItem.resourceType
    ? getMarketResourceInfo(activeItem.resourceType, locale)
    : null;
  const roomShard = resolveMoneyHistoryRoomShard(activeItem.shard, {
    fallbackShard,
    hasMultipleShards: Boolean(hasMultipleShards),
  });
  const orderBookShard = activeItem.shard ?? fallbackShard;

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

  const fallbackIconBg = isRefund
    ? palette.successSoft
    : isFee
      ? palette.warningSoft
      : isIn
        ? palette.successSoft
        : isOut
          ? palette.dangerSoft
          : palette.bgMuted;

  const heroMeta = formatMoneyHistoryDetailMeta(activeItem, locale);

  const feeActionLabel = activeItem.feeKind
    ? t(`market.moneyFeeActions.${activeItem.feeKind}`)
    : null;
  const orderSideLabel = activeItem.orderSide
    ? t(`market.orderSides.${activeItem.orderSide}`)
    : null;
  // Avoid duplicating the hero title when a non-resource fee entry already shows feeActionLabel there.
  const actionRowValue =
    feeActionLabel && activeItem.resourceType
      ? [feeActionLabel, orderSideLabel].filter(Boolean).join(' · ')
      : null;
  const standaloneOrderSide = !actionRowValue ? orderSideLabel : null;

  const isPriceChange =
    activeItem.feeKind === 'change_price' &&
    activeItem.oldPrice !== null &&
    activeItem.price !== null;
  const hasUnitPrice = !isPriceChange && activeItem.price !== null;
  const hasPriceRow = isPriceChange || hasUnitPrice;

  const {counterparties, myRoomName, myRoomRole} = resolveMoneyHistoryDetailParties(
    activeItem,
    currentUserId,
  );
  const hasAnyRoom = Boolean(
    myRoomName || counterparties.some(party => Boolean(party.roomName)),
  );
  const showShardRow = Boolean(activeItem.shard) || hasAnyRoom;
  const hasPartiesCard = counterparties.length > 0 || Boolean(myRoomName);

  const handleClose = () => {
    void Haptics.selectionAsync();
    onClose();
  };

  let transactionRowCount = 0;
  const nextSeparator = () => {
    const show = transactionRowCount > 0;
    transactionRowCount += 1;
    return show;
  };

  return (
    <Modal
      transparent
      animationType="fade"
      visible={visible}
      statusBarTranslucent
      navigationBarTranslucent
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
              {paddingBottom: Math.max(insets.bottom + SPACING.sm, SPACING.lg)},
            ]}
            showsVerticalScrollIndicator={false}>
            {/* Hero Summary */}
            <View style={styles.hero}>
              {activeItem.resourceType ? (
                <ResourceIcon resourceType={activeItem.resourceType} size={60} />
              ) : (
                <View style={[styles.heroFallbackIcon, {backgroundColor: fallbackIconBg}]}>
                  {isRefund ? (
                    <AppIcon
                      sf="arrow.uturn.backward"
                      size={20}
                      weight="bold"
                      color={palette.success}
                      fallback={<RotateCcw size={20} strokeWidth={2.4} color={palette.success} />}
                    />
                  ) : isFee ? (
                    <AppIcon
                      sf="percent"
                      size={20}
                      weight="bold"
                      color={sellTint}
                      fallback={<Percent size={20} strokeWidth={2.4} color={sellTint} />}
                    />
                  ) : isIn ? (
                    <AppIcon
                      sf="plus"
                      size={20}
                      weight="bold"
                      color={palette.success}
                      fallback={<Plus size={22} strokeWidth={2.6} color={palette.success} />}
                    />
                  ) : isOut ? (
                    <AppIcon
                      sf="minus"
                      size={20}
                      weight="bold"
                      color={palette.danger}
                      fallback={<Minus size={22} strokeWidth={2.6} color={palette.danger} />}
                    />
                  ) : (
                    <View
                      style={[styles.neutralDotInner, {backgroundColor: palette.textMuted}]}
                    />
                  )}
                </View>
              )}

              <Text selectable style={[styles.heroTitle, {color: palette.textPrimary}]}>
                {primaryTitle}
              </Text>

              <Text selectable style={[styles.heroAmount, {color: deltaColor}]}>
                {activeItem.formattedChange}
                <Text style={[styles.heroAmountUnit, {color: palette.textSecondary}]}> Cr</Text>
              </Text>

              {heroMeta ? (
                <Text selectable style={[styles.heroMeta, {color: palette.textSecondary}]}>
                  {heroMeta}
                </Text>
              ) : null}
            </View>

            {/* Transaction Card */}
            <View
              style={[
                styles.groupCard,
                styles.transactionCard,
                {backgroundColor: groupBg, borderColor: palette.separator},
              ]}>
              {actionRowValue ? (
                <DetailRow
                  label={t('components.moneyHistoryDetail.actionLabel')}
                  value={actionRowValue}
                  separator={nextSeparator()}
                />
              ) : null}

              {standaloneOrderSide ? (
                <DetailRow
                  label={t('components.moneyHistoryDetail.orderSideLabel')}
                  value={standaloneOrderSide}
                  separator={nextSeparator()}
                />
              ) : null}

              {hasPriceRow ? (
                <DetailRow
                  label={
                    isPriceChange
                      ? t('components.moneyHistoryDetail.priceChangeLabel')
                      : t('components.moneyHistoryDetail.unitPriceLabel')
                  }
                  separator={nextSeparator()}>
                  {isPriceChange ? (
                    <Text selectable style={[styles.detailValue, {color: palette.textPrimary}]}>
                      {`${formatMoneyHistoryUnitPrice(
                        activeItem.oldPrice,
                        locale,
                      )} → ${formatMoneyHistoryUnitPrice(activeItem.price, locale)} Cr`}
                    </Text>
                  ) : (
                    <Text selectable style={[styles.detailValue, {color: palette.textPrimary}]}>
                      {`${formatMoneyHistoryUnitPrice(activeItem.price, locale)} Cr`}
                      <Text style={{color: palette.textSecondary}}>
                        {t('components.moneyHistoryDetail.perUnitSuffix')}
                      </Text>
                    </Text>
                  )}
                </DetailRow>
              ) : null}

              <DetailRow
                label={t('components.moneyHistoryDetail.balanceAfterLabel')}
                value={`${activeItem.formattedBalance} Cr`}
                separator={nextSeparator()}
              />

              {showShardRow ? (
                <DetailRow
                  label={t('components.moneyHistoryDetail.shardLabel')}
                  separator={nextSeparator()}>
                  <Text
                    selectable
                    style={[
                      styles.detailValue,
                      {color: roomShard ? palette.textPrimary : palette.textMuted},
                    ]}>
                    {roomShard ?? t('components.moneyHistoryDetail.shardUnknown')}
                  </Text>
                </DetailRow>
              ) : null}

              <DetailRow
                label={t('components.moneyHistoryDetail.timeLabel')}
                separator={nextSeparator()}
                alignTop={activeItem.tick !== null}>
                <View style={styles.timeValueWrap}>
                  <Text selectable style={[styles.detailValue, {color: palette.textPrimary}]}>
                    {formatMoneyHistoryFullDateTime(activeItem)}
                  </Text>
                  {activeItem.tick !== null ? (
                    <Text selectable style={[styles.tickSubText, {color: palette.textMuted}]}>
                      {`Tick ${formatNumber(activeItem.tick, 'full', locale)}`}
                    </Text>
                  ) : null}
                </View>
              </DetailRow>
            </View>

            {/* Counterparty Card */}
            {hasPartiesCard ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.sectionHeader, {color: palette.textSecondary}]}>
                  {t('components.moneyHistoryDetail.sectionParties')}
                </Text>
                <View
                  style={[
                    styles.groupCard,
                    {backgroundColor: groupBg, borderColor: palette.separator},
                  ]}>
                  {counterparties.map((party, index) => (
                    <CounterpartyRow
                      key={
                        party.kind === 'player'
                          ? `player:${party.role}:${party.userId}`
                          : party.kind === 'npc'
                            ? `npc:${party.role}`
                            : `room:${party.role}:${party.roomName}`
                      }
                      party={party}
                      shard={roomShard}
                      serverUrl={serverUrl}
                      token={token}
                      mode={mode}
                      profileId={profileId}
                      fetchOnDemand={visible}
                      separator={index > 0}
                      onOpenPlayer={onOpenPlayer}
                      onOpenRoom={onOpenRoom}
                    />
                  ))}

                  {myRoomName ? (
                    <MyRoomRow
                      roomName={myRoomName}
                      shard={roomShard}
                      role={myRoomRole}
                      separator={counterparties.length > 0}
                      onOpenRoom={onOpenRoom}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Equal Secondary Resource Actions */}
            {activeItem.resourceType ? (
              <View style={styles.resourceActionRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenOrderBook(activeItem.resourceType!, orderBookShard);
                  }}
                  style={({pressed}) => [
                    styles.resourceActionBtn,
                    {
                      backgroundColor: groupBg,
                      borderColor: palette.separator,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}>
                  <AppIcon
                    sf="chart.bar.xaxis"
                    size={15}
                    weight="semibold"
                    color={palette.textPrimary}
                    fallback={<TrendingUp size={15} color={palette.textPrimary} />}
                  />
                  <Text
                    style={[styles.resourceActionBtnText, {color: palette.textPrimary}]}
                    numberOfLines={1}>
                    {t('components.moneyHistoryDetail.viewOrderBook')}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenResourceGuide(activeItem.resourceType!, orderBookShard);
                  }}
                  style={({pressed}) => [
                    styles.resourceActionBtn,
                    {
                      backgroundColor: groupBg,
                      borderColor: palette.separator,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}>
                  <AppIcon
                    sf="book"
                    size={15}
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

            {/* Collapsible More Info Card */}
            <View
              style={[
                styles.groupCard,
                {backgroundColor: groupBg, borderColor: palette.separator},
              ]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{expanded: moreExpanded}}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMoreExpanded(prev => !prev);
                }}
                style={({pressed}) => [
                  styles.moreHeaderRow,
                  pressed && {backgroundColor: palette.bgPressed},
                ]}>
                <Text style={[styles.moreHeaderLabel, {color: palette.textPrimary}]}>
                  {t('components.moneyHistoryDetail.moreInfoTitle')}
                </Text>
                <AppIcon
                  sf={moreExpanded ? 'chevron.up' : 'chevron.down'}
                  size={13}
                  weight="semibold"
                  color={palette.textMuted}
                  fallback={
                    moreExpanded ? (
                      <ChevronUp size={16} color={palette.textMuted} />
                    ) : (
                      <ChevronDown size={16} color={palette.textMuted} />
                    )
                  }
                />
              </Pressable>

              {moreExpanded ? (
                <MoreInfoRows
                  item={activeItem}
                  serverUrl={serverUrl}
                  token={token}
                  mode={mode}
                  profileId={profileId}
                  fetchOnDemand={visible && moreExpanded}
                />
              ) : null}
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
  separator,
  alignTop = false,
  children,
}: {
  label: string;
  value?: string;
  separator: boolean;
  alignTop?: boolean;
  children?: React.ReactNode;
}) {
  const {palette} = useTheme();
  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      <View style={[styles.detailRow, alignTop && styles.detailRowTop]}>
        <Text style={[styles.detailLabel, {color: palette.textSecondary}]}>{label}</Text>
        {children ?? (
          <Text selectable style={[styles.detailValue, {color: palette.textPrimary}]}>
            {value}
          </Text>
        )}
      </View>
    </>
  );
}

function RoomChip({
  roomName,
  shard,
  onPress,
}: {
  roomName: string;
  shard?: string | null;
  onPress?: () => void;
}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  if (!onPress) {
    return (
      <View style={[styles.roomChip, {backgroundColor: palette.accentSoft}]}>
        <Text style={[styles.roomChipText, {color: palette.accent}]} numberOfLines={1}>
          {roomName}
        </Text>
      </View>
    );
  }
  const accessibilityLabel = shard
    ? t('components.moneyHistoryDetail.viewRoomWithShardA11y', {shard, roomName})
    : t('components.moneyHistoryDetail.viewRoomA11y', {roomName});
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      onPress={event => {
        event.stopPropagation();
        void Haptics.selectionAsync();
        onPress();
      }}
      style={({pressed}) => [
        styles.roomChip,
        {backgroundColor: palette.accentSoft, opacity: pressed ? 0.7 : 1},
      ]}>
      <Text style={[styles.roomChipText, {color: palette.accent}]} numberOfLines={1}>
        {roomName}
      </Text>
    </Pressable>
  );
}

function CounterpartyRow({
  party,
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
  party: MoneyHistoryDetailCounterparty;
  shard: string | null;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  profileId?: string | null;
  fetchOnDemand: boolean;
  separator: boolean;
  onOpenPlayer: (userId: string) => void;
  onOpenRoom: (roomName: string, shard: string) => void;
}) {
  if (party.kind === 'player') {
    return (
      <PlayerPartyRow
        role={party.role}
        userId={party.userId}
        roomName={party.roomName}
        shard={shard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        profileId={profileId}
        fetchOnDemand={fetchOnDemand}
        separator={separator}
        onOpenPlayer={onOpenPlayer}
        onOpenRoom={onOpenRoom}
      />
    );
  }
  if (party.kind === 'npc') {
    return (
      <NpcPartyRow
        roomName={party.roomName}
        shard={shard}
        separator={separator}
        onOpenRoom={onOpenRoom}
      />
    );
  }
  return (
    <UnattributedRoomRow
      role={party.role}
      roomName={party.roomName}
      shard={shard}
      separator={separator}
      onOpenRoom={onOpenRoom}
    />
  );
}

function PlayerPartyRow({
  role,
  userId,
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
  role: 'Owner' | 'Dealer';
  userId: string;
  roomName: string | null;
  shard: string | null;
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
  const roleLabel =
    role === 'Owner'
      ? t('components.moneyHistoryDetail.ownerLabel')
      : t('components.moneyHistoryDetail.dealerLabel');
  const resolvedUser = useResolvedUserDirectoryEntry({
    serverUrl,
    token,
    mode,
    profileId,
    userId,
    fetchOnDemand,
  });
  const hasUsername = Boolean(resolvedUser?.username);
  const displayName =
    hasUsername && resolvedUser
      ? resolvedUser.username
      : formatMoneyHistoryShortId(userId) ?? userId;

  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.moneyHistoryDetail.viewProfileA11y', {
          role: roleLabel,
        })}
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenPlayer(userId);
        }}
        style={({pressed}) => [styles.partyRow, pressed && {backgroundColor: palette.bgPressed}]}>
        <View style={styles.partyAvatarWrap}>
          {hasUsername && resolvedUser ? (
            <PlayerBadge
              username={resolvedUser.username}
              badge={resolvedUser.badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={30}
            />
          ) : (
            <View
              style={[
                styles.partyAvatarCircle,
                {backgroundColor: isDark ? palette.bgMuted : palette.accentSoft},
              ]}>
              <AppIcon
                sf="person.fill"
                size={14}
                color={isDark ? palette.textSecondary : palette.accent}
                fallback={
                  <User size={15} color={isDark ? palette.textSecondary : palette.accent} />
                }
              />
            </View>
          )}
        </View>

        <View style={styles.partyContent}>
          <Text
            style={[styles.partyName, {color: palette.textPrimary}]}
            numberOfLines={1}
            ellipsizeMode="tail">
            {displayName}
          </Text>
          <Text style={[styles.partySub, {color: palette.textSecondary}]} numberOfLines={1}>
            {`${t('components.moneyHistoryDetail.counterpartyLabel')} · ${roleLabel}`}
          </Text>
        </View>

        {roomName ? (
          <RoomChip
            roomName={roomName}
            shard={shard}
            onPress={shard ? () => onOpenRoom(roomName, shard) : undefined}
          />
        ) : null}

        <View style={styles.trailingSlot}>
          <AppIcon
            sf="chevron.right"
            size={13}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={16} color={palette.textMuted} />}
          />
        </View>
      </Pressable>
    </>
  );
}

function NpcPartyRow({
  roomName,
  shard,
  separator,
  onOpenRoom,
}: {
  roomName: string | null;
  shard: string | null;
  separator: boolean;
  onOpenRoom: (roomName: string, shard: string) => void;
}) {
  const {palette, isDark} = useTheme();
  const {t} = useAppTranslation();
  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      <View style={styles.partyRow}>
        <View
          style={[
            styles.partyAvatarCircle,
            {
              backgroundColor: isDark
                ? 'rgba(255, 255, 255, 0.12)'
                : 'rgba(60, 60, 67, 0.1)',
            },
          ]}>
          <Text style={[styles.npcAvatarText, {color: palette.textSecondary}]}>
            {t('market.npc')}
          </Text>
        </View>

        <View style={styles.partyContent}>
          <Text style={[styles.partyName, {color: palette.textPrimary}]} numberOfLines={1}>
            {t('components.moneyHistoryDetail.npcTerminalTitle')}
          </Text>
          <Text style={[styles.partySub, {color: palette.textSecondary}]} numberOfLines={1}>
            {t('components.moneyHistoryDetail.npcTerminalSubtitle')}
          </Text>
        </View>

        {roomName ? (
          <RoomChip
            roomName={roomName}
            shard={shard}
            onPress={shard ? () => onOpenRoom(roomName, shard) : undefined}
          />
        ) : null}
        <View style={styles.trailingSlot} />
      </View>
    </>
  );
}

function UnattributedRoomRow({
  role,
  roomName,
  shard,
  separator,
  onOpenRoom,
}: {
  role: 'Owner' | 'Dealer';
  roomName: string;
  shard: string | null;
  separator: boolean;
  onOpenRoom: (roomName: string, shard: string) => void;
}) {
  const {palette, isDark} = useTheme();
  const {t} = useAppTranslation();
  const roleLabel =
    role === 'Owner'
      ? t('components.moneyHistoryDetail.ownerLabel')
      : t('components.moneyHistoryDetail.dealerLabel');
  const content = (
    <>
      <View
        style={[
          styles.partyAvatarCircle,
          {backgroundColor: isDark ? palette.bgMuted : palette.bgMuted},
        ]}>
        <AppIcon
          sf="mappin.and.ellipse"
          size={14}
          color={palette.textSecondary}
          fallback={<MapPin size={15} color={palette.textSecondary} />}
        />
      </View>

      <View style={styles.partyContent}>
        <Text style={[styles.partyName, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('components.moneyHistoryDetail.otherRoomTitle')}
        </Text>
        <Text style={[styles.partySub, {color: palette.textSecondary}]} numberOfLines={1}>
          {roleLabel}
        </Text>
      </View>

      <RoomChip roomName={roomName} />
      <View style={styles.trailingSlot} />
    </>
  );
  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      {shard ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.moneyHistoryDetail.viewRoomWithShardA11y', {
            shard,
            roomName,
          })}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenRoom(roomName, shard);
          }}
          style={({pressed}) => [styles.partyRow, pressed && {backgroundColor: palette.bgPressed}]}>
          {content}
        </Pressable>
      ) : (
        <View style={styles.partyRow}>{content}</View>
      )}
    </>
  );
}

function MyRoomRow({
  roomName,
  shard,
  role,
  separator,
  onOpenRoom,
}: {
  roomName: string;
  shard: string | null;
  role: 'trade' | 'fee' | 'refund';
  separator: boolean;
  onOpenRoom: (roomName: string, shard: string) => void;
}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const subtitle =
    role === 'refund'
      ? t('components.moneyHistoryDetail.myRoomRefundSubtitle')
      : role === 'fee'
        ? t('components.moneyHistoryDetail.myRoomFeeSubtitle')
        : t('components.moneyHistoryDetail.myRoomTradeSubtitle');

  const content = (
    <>
      <View style={[styles.partyAvatarCircle, {backgroundColor: palette.accentSoft}]}>
        <AppIcon
          sf="mappin.and.ellipse"
          size={15}
          color={palette.accent}
          fallback={<MapPin size={15} color={palette.accent} />}
        />
      </View>

      <View style={styles.partyContent}>
        <Text style={[styles.partyName, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('components.moneyHistoryDetail.myRoomTitle')}
        </Text>
        <Text style={[styles.partySub, {color: palette.textSecondary}]} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>

      <RoomChip roomName={roomName} />
      <View style={styles.trailingSlot} />
    </>
  );

  return (
    <>
      {separator ? <View style={[styles.hairline, {backgroundColor: palette.separator}]} /> : null}
      {shard ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.moneyHistoryDetail.viewRoomWithShardA11y', {
            shard,
            roomName,
          })}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenRoom(roomName, shard);
          }}
          style={({pressed}) => [styles.partyRow, pressed && {backgroundColor: palette.bgPressed}]}>
          {content}
        </Pressable>
      ) : (
        <View style={styles.partyRow}>{content}</View>
      )}
    </>
  );
}

function getMoreInfoRowLabel(
  key: MoneyHistoryMoreInfoRow['key'],
  t: (key: string) => string,
): string {
  switch (key) {
    case 'recordId':
      return t('components.moneyHistoryDetail.recordIdLabel');
    case 'orderId':
      return t('components.moneyHistoryDetail.orderIdLabel');
    case 'owner':
      return t('components.moneyHistoryDetail.ownerLabel');
    case 'dealer':
      return t('components.moneyHistoryDetail.dealerLabel');
    case 'resourceCode':
      return t('components.moneyHistoryDetail.resourceCodeLabel');
  }
}

function MoreInfoRows({
  item,
  serverUrl,
  token,
  mode,
  profileId,
  fetchOnDemand,
}: {
  item: MoneyHistoryEntry;
  serverUrl?: string;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  profileId?: string | null;
  fetchOnDemand: boolean;
}) {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const resolvedOwner = useResolvedUserDirectoryEntry({
    serverUrl,
    token,
    mode,
    profileId,
    userId: item.owner,
    fetchOnDemand: Boolean(fetchOnDemand && item.owner),
  });
  const resolvedDealer = useResolvedUserDirectoryEntry({
    serverUrl,
    token,
    mode,
    profileId,
    userId: item.dealer,
    fetchOnDemand: Boolean(fetchOnDemand && item.dealer),
  });

  const rows = buildMoneyHistoryMoreInfoRows(item, {
    ownerUsername: resolvedOwner?.username ?? null,
    dealerUsername: resolvedDealer?.username ?? null,
  });

  const copyIdleLabel = t('components.moneyHistoryDetail.copy');

  return (
    <>
      {rows.map(row => {
        const label = getMoreInfoRowLabel(row.key, key =>
          t(key as 'components.moneyHistoryDetail.recordIdLabel'),
        );
        return (
          <React.Fragment key={row.key}>
            <View style={[styles.hairline, {backgroundColor: palette.separator}]} />
            <View style={styles.moreRow}>
              <View style={styles.moreRowContent}>
                <Text style={[styles.moreRowLabel, {color: palette.textSecondary}]}>{label}</Text>
                <Text
                  selectable
                  style={[
                    styles.moreRowValue,
                    row.mono && styles.monoText,
                    {color: palette.textSecondary},
                  ]}>
                  {row.value}
                </Text>
              </View>
              <CopyOrderId
                id={row.copyValue}
                idleLabel={copyIdleLabel}
                accessibilityLabel={t('components.moneyHistoryDetail.copyValueA11y', {label})}
              />
            </View>
          </React.Fragment>
        );
      })}
    </>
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
    paddingBottom: SPACING.sm,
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
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flexShrink: 1,
  },
  scrollBody: {
    paddingHorizontal: SPACING.lg,
    gap: 14,
  },
  hero: {
    alignItems: 'center',
    paddingTop: 6,
    paddingBottom: 2,
  },
  heroFallbackIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  neutralDotInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  heroTitle: {
    marginTop: 10,
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 22,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  heroAmount: {
    marginTop: 2,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 40,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  heroAmountUnit: {
    fontSize: 15,
    fontWeight: '500',
  },
  heroMeta: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  transactionCard: {
    marginTop: 2,
  },
  sectionBlock: {
    gap: 6,
  },
  sectionHeader: {
    fontSize: 12.5,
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
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  detailRowTop: {
    alignItems: 'flex-start',
  },
  detailLabel: {
    fontSize: 15,
    flexShrink: 0,
  },
  detailValue: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  timeValueWrap: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-end',
    gap: 2,
  },
  tickSubText: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  partyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 11,
  },
  partyAvatarWrap: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  partyAvatarCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  npcAvatarText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  partyContent: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  partyName: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  partySub: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  trailingSlot: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: 'continuous',
    flexShrink: 0,
  },
  roomChipText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  resourceActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  resourceActionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    gap: 6,
  },
  resourceActionBtnText: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  moreHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  moreHeaderLabel: {
    fontSize: 15,
  },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  moreRowContent: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  moreRowLabel: {
    fontSize: 13,
    lineHeight: 17,
  },
  moreRowValue: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  monoText: {
    fontFamily: MONO_FONT,
  },
});
