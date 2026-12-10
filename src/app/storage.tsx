import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {ChevronLeft, RefreshCw} from 'lucide-react-native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  formatByteSize,
  type StorageCategoryId,
  type StorageCategorySummary,
} from '@core/storage-stats';
import {AppIcon} from '@/components/AppIcon';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {
  clearAllCaches,
  clearCacheCategory,
  getStorageCategoryMeta,
  measureStorageOverview,
  type StorageOverviewReport,
} from '@/utils/cache-manager';

export default function StorageScreen() {
  const {palette, isDark} = useTheme();
  const router = useRouter();

  const [report, setReport] = useState<StorageOverviewReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [clearingCategory, setClearingCategory] = useState<StorageCategoryId | 'all' | null>(null);

  const measureSeqRef = useRef(0);

  const refreshMeasurement = useCallback(
    async (options?: {isPullToRefresh?: boolean; showSpinner?: boolean}) => {
      const seq = ++measureSeqRef.current;
      if (options?.isPullToRefresh) {
        setRefreshing(true);
      } else if (options?.showSpinner) {
        setLoading(true);
      }

      try {
        const nextReport = await measureStorageOverview(isDark);
        if (seq !== measureSeqRef.current) return;
        setReport(nextReport);
      } finally {
        if (seq === measureSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [isDark],
  );

  useEffect(() => {
    void refreshMeasurement({showSpinner: report === null});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark]);

  const handleManualRefresh = () => {
    if (clearingCategory !== null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void refreshMeasurement({showSpinner: true});
  };

  const handlePressCategory = (item: StorageCategorySummary) => {
    if (clearingCategory !== null) return;
    const isClearable = item.bytes > 0 || item.entryCount > 0 || !item.measured;
    if (!isClearable) return;

    void Haptics.selectionAsync();
    const meta = getStorageCategoryMeta(item.id);
    const sizeHint = item.measured ? `（当前约 ${formatByteSize(item.bytes)}）` : '';

    Alert.alert(meta.clearConfirmTitle, `${meta.clearConfirmMessage}${sizeHint}`, [
      {text: '取消', style: 'cancel'},
      {
        text: '确认清理',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setClearingCategory(item.id);
            try {
              await clearCacheCategory(item.id);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              await refreshMeasurement();
            } finally {
              setClearingCategory(null);
            }
          })();
        },
      },
    ]);
  };

  const handleClearAll = () => {
    if (clearingCategory !== null || !report?.hasClearableData) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);

    Alert.alert(
      '清理全部缓存',
      '将清空本机房间地形、地图缩略图、玩家徽章、玩家资料与快照回放缓存。不会退出登录，不会删除已保存的服务器档案、Auth Token 与外观设置。',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '全部清理',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setClearingCategory('all');
              try {
                await clearAllCaches();
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                await refreshMeasurement();
              } finally {
                setClearingCategory(null);
              }
            })();
          },
        },
      ],
    );
  };

  const isBusy = clearingCategory !== null;
  const canClearAll = Boolean(report?.hasClearableData) && !isBusy;

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={() => router.back()}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>返回</Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]}>存储空间</Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="重新计算缓存占用"
          disabled={loading || isBusy}
          onPress={handleManualRefresh}
          style={({pressed}) => [
            styles.navRightBtn,
            {backgroundColor: palette.bgMuted, opacity: pressed || isBusy ? 0.65 : 1},
          ]}>
          {loading ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <AppIcon
              sf="arrow.clockwise"
              size={15}
              weight="semibold"
              color={palette.accent}
              fallback={<RefreshCw size={15} color={palette.accent} />}
            />
          )}
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshMeasurement({isPullToRefresh: true})}
            tintColor={palette.accent}
          />
        }>
        {/* Top Hero Summary Card */}
        <View
          style={[
            styles.heroCard,
            {
              backgroundColor: palette.bgCard,
              borderColor: isDark ? palette.border : 'transparent',
              borderWidth: isDark ? StyleSheet.hairlineWidth : 0,
            },
          ]}>
          <Text style={[styles.heroLabel, {color: palette.textSecondary}]}>本机已用缓存</Text>
          <Text style={[styles.heroSize, {color: palette.textPrimary}]} numberOfLines={1}>
            {report ? formatByteSize(report.totalBytes) : '计算中…'}
          </Text>
          <Text style={[styles.heroSummary, {color: palette.textSecondary}]}>
            {report ? report.summaryText : '正在统计各模块缓存占用…'}
          </Text>

          {/* Multi-color Segmented Progress Capsule */}
          <View style={[styles.barTrack, {backgroundColor: palette.progressTrack}]}>
            {report && report.segments.length > 0 ? (
              <View style={styles.barSegmentsRow}>
                {report.segments.map((seg, idx) => (
                  <React.Fragment key={seg.id}>
                    {idx > 0 ? (
                      <View
                        style={[styles.barDivider, {backgroundColor: palette.bgCard}]}
                      />
                    ) : null}
                    <View
                      style={[
                        styles.barSegment,
                        {
                          flex: seg.percent,
                          backgroundColor: seg.color,
                        },
                      ]}
                    />
                  </React.Fragment>
                ))}
              </View>
            ) : null}
          </View>

          {/* Legend */}
          {report ? (
            <View style={styles.legendWrap}>
              {report.categories.map(cat => (
                <View key={cat.id} style={styles.legendItem}>
                  <View style={[styles.legendDot, {backgroundColor: cat.color}]} />
                  <Text style={[styles.legendLabel, {color: palette.textSecondary}]}>
                    {cat.label}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* Category Breakdown Card */}
        <View style={styles.breakdownSection}>
          <View
            style={[
              styles.breakdownCard,
              {
                backgroundColor: palette.bgCard,
                borderColor: isDark ? palette.border : 'transparent',
                borderWidth: isDark ? StyleSheet.hairlineWidth : 0,
              },
            ]}>
            {report ? (
              report.categories.map((item, idx) => {
                const isLast = idx === report.categories.length - 1;
                const isClearable = item.bytes > 0 || item.entryCount > 0 || !item.measured;
                const isClearingThis =
                  clearingCategory === item.id || clearingCategory === 'all';
                const rightLabel = item.measured ? formatByteSize(item.bytes) : '系统管理';

                return (
                  <View key={item.id}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${item.label} ${rightLabel}`}
                      accessibilityHint={isClearable ? '点击可清理该项缓存' : undefined}
                      disabled={!isClearable || isBusy}
                      onPress={() => handlePressCategory(item)}
                      style={({pressed}) => [
                        styles.categoryRow,
                        pressed && isClearable ? {backgroundColor: palette.bgPressed} : null,
                      ]}>
                      <View style={[styles.categoryDot, {backgroundColor: item.color}]} />
                      <View style={styles.categoryMeta}>
                        <Text
                          style={[styles.categoryTitle, {color: palette.textPrimary}]}
                          numberOfLines={1}>
                          {item.label}
                        </Text>
                        <Text
                          style={[styles.categorySubtitle, {color: palette.textSecondary}]}
                          numberOfLines={2}>
                          {item.subtitle}
                        </Text>
                      </View>
                      <View style={styles.categoryRight}>
                        {isClearingThis ? (
                          <ActivityIndicator size="small" color={palette.accent} />
                        ) : (
                          <Text
                            style={[
                              styles.categorySize,
                              {
                                color:
                                  item.measured && item.bytes === 0
                                    ? palette.textMuted
                                    : palette.textSecondary,
                              },
                            ]}
                            numberOfLines={1}>
                            {rightLabel}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                    {!isLast ? (
                      <View
                        style={[styles.rowSeparator, {backgroundColor: palette.separator}]}
                      />
                    ) : null}
                  </View>
                );
              })
            ) : (
              <View style={styles.loadingPlaceholder}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.loadingPlaceholderText, {color: palette.textSecondary}]}>
                  正在读取缓存明细…
                </Text>
              </View>
            )}
          </View>

          {/* Subtle Footer Explanation */}
          <Text style={[styles.footnoteText, {color: palette.textMuted}]}>
            仅统计本机缓存数据，不含应用本体、登录凭据与外观设置
            {report?.hasUnmeasuredCategory
              ? '。当前平台部分系统图片缓存目录不可直接读取体积，仍可点击清理。'
              : ''}
          </Text>
        </View>

        {/* Clear All Button Card */}
        <View style={styles.clearAllSection}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清理全部缓存"
            accessibilityState={{disabled: !canClearAll}}
            disabled={!canClearAll}
            onPress={handleClearAll}
            style={({pressed}) => [
              styles.clearAllCard,
              {
                backgroundColor: palette.bgCard,
                borderColor: isDark ? palette.border : 'transparent',
                borderWidth: isDark ? StyleSheet.hairlineWidth : 0,
                opacity: !canClearAll ? 0.45 : pressed ? 0.72 : 1,
              },
            ]}>
            {clearingCategory === 'all' ? (
              <View style={styles.clearAllInner}>
                <ActivityIndicator size="small" color={palette.danger} />
                <Text style={[styles.clearAllText, {color: palette.danger}]}>
                  正在清理全部缓存…
                </Text>
              </View>
            ) : (
              <Text
                style={[
                  styles.clearAllText,
                  {color: canClearAll ? palette.danger : palette.textMuted},
                ]}>
                清理全部缓存
              </Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  navBar: {
    height: 48,
    paddingHorizontal: SPACING.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 64,
    paddingVertical: 6,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
  },
  navRightBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: 44,
    gap: SPACING.xl,
  },
  heroCard: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.xl,
    paddingVertical: 22,
  },
  heroLabel: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 6,
  },
  heroSize: {
    fontSize: 40,
    fontWeight: '700',
    letterSpacing: -1,
    lineHeight: 46,
    fontVariant: ['tabular-nums'],
    marginBottom: 6,
  },
  heroSummary: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 18,
  },
  barTrack: {
    height: 12,
    borderRadius: 6,
    overflow: 'hidden',
    marginBottom: 14,
  },
  barSegmentsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  barSegment: {
    height: '100%',
  },
  barDivider: {
    width: 2,
    height: '100%',
  },
  legendWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontSize: 13,
    fontWeight: '400',
  },
  breakdownSection: {
    gap: 10,
  },
  breakdownCard: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    paddingVertical: 16,
    gap: 14,
  },
  categoryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  categoryMeta: {
    flex: 1,
    gap: 3,
  },
  categoryTitle: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
  },
  categorySubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  categoryRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 68,
  },
  categorySize: {
    fontSize: 15,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.xl + 10 + 14,
  },
  loadingPlaceholder: {
    paddingVertical: 32,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingPlaceholderText: {
    fontSize: 14,
  },
  footnoteText: {
    ...TYPOGRAPHY.footnote,
    paddingHorizontal: SPACING.sm,
    lineHeight: 19,
  },
  clearAllSection: {
    marginTop: 4,
  },
  clearAllCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
  },
  clearAllInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  clearAllText: {
    ...TYPOGRAPHY.body,
    fontWeight: '600',
  },
});
