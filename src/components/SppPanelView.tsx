import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Info,
  Settings,
  TriangleAlert,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';

import {resolveAccountBucketKey} from '@core/account-buckets';
import {formatNumber, type CompactNumberStylePreference} from '@core/format';
import {isValidRoomName} from '@core/screeps-routing';
import {
  buildShardColorMap,
  compareShardName,
  getShardColor,
  getShardSoftColor,
} from '@core/shard-palette';
import {
  aggregateSppShards,
  collectAvailableSppShards,
  formatSppShardTag,
  planSppAllStatGrid,
  type SppAggregatedAlert,
  type SppAggregatedBlock,
  type SppAggregatedCard,
  type SppAggregatedListBlock,
  type SppAggregatedListItem,
  type SppAggregatedResult,
  type SppAggregatedStatBlock,
  type SppAggregatedStatItem,
  type SppAggregatedSys,
  type SppAggregatedTableBlock,
  type SppShardSnapshotInput,
} from '@core/spp-aggregate';
import {
  computeSppBarRatio,
  computeSppStaleness,
  formatSppValue,
  planSppStatGrid,
  SPP_HARD_LIMIT_CHARS,
  type SppAgg,
  type SppAlert,
  type SppBarBlock,
  type SppBlock,
  type SppCard,
  type SppListBlock,
  type SppParseStatus,
  type SppPayload,
  type SppStaleness,
  type SppStatBlock,
  type SppSys,
  type SppTableBlock,
  type SppTableCell,
  type SppTextBlock,
  type SppTone,
} from '@core/spp-panel';
import {AppIcon} from '@/components/AppIcon';
import {ProgressBar} from '@/components/ProgressBar';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {setSharedActiveShard} from '@/stores/activeShard';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {
  buildSppSnapshotKey,
  useSppPanelStore,
} from '@/stores/useSppPanelStore';
import {RADIUS, SPACING, TYPOGRAPHY, type ThemePalette} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type TFunction = ReturnType<typeof useAppTranslation>['t'];
type SupportedLocale = ReturnType<typeof useAppTranslation>['locale'];

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const MIN_TABLE_COL_WIDTH = 56;
const TABLE_HEADER_TINT_DARK = 'rgba(255, 255, 255, 0.04)';
const TABLE_HEADER_TINT_LIGHT = 'rgba(0, 0, 0, 0.03)';

function toneColor(tone: SppTone, palette: ThemePalette): string {
  switch (tone) {
    case 'ok':
      return palette.success;
    case 'warn':
      return palette.warning;
    case 'err':
      return palette.danger;
    case 'info':
    default:
      return palette.accent;
  }
}

function statValueColor(tone: SppTone | undefined, palette: ThemePalette): string {
  if (tone === 'err') return palette.danger;
  if (tone === 'warn') return palette.warning;
  return palette.textPrimary;
}

function listValueColor(tone: SppTone | undefined, palette: ThemePalette): string {
  if (tone === 'err') return palette.danger;
  if (tone === 'warn') return palette.warning;
  if (tone === 'ok') return palette.success;
  return palette.textPrimary;
}

function formatSysMetric(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

function displaySppCell(value: SppTableCell, locale: SupportedLocale): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? '✓' : '—';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? formatNumber(value, 'full', locale) : '—';
  }
  return value;
}

function estimateSppTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    width += code > 0x2e7f ? fontSize : fontSize * 0.58;
  }
  return width;
}

interface SppTableLayout {
  widths: number[];
  totalWidth: number;
  overflow: boolean;
  numericCols: boolean[];
}

function analyzeSppTable(
  block: SppTableBlock,
  locale: SupportedLocale,
  availableWidth: number,
): SppTableLayout {
  const numericCols = block.cols.map((_, c) => {
    let numeric = 0;
    let count = 0;
    for (const row of block.rows) {
      const raw = row[c];
      if (raw === null || raw === undefined) continue;
      count += 1;
      if (typeof raw === 'number') numeric += 1;
    }
    return count > 0 && numeric === count;
  });

  const widths = block.cols.map((col, c) => {
    let contentWidth = estimateSppTextWidth(col, 11);
    for (const row of block.rows) {
      contentWidth = Math.max(
        contentWidth,
        estimateSppTextWidth(displaySppCell(row[c], locale), 13),
      );
    }
    const isFirst = c === 0;
    const isLast = c === block.cols.length - 1;
    const horizontalPadding = (isFirst ? 16 : 8) + (isLast ? 16 : 8);
    return Math.min(
      200,
      Math.max(MIN_TABLE_COL_WIDTH, Math.ceil(contentWidth + horizontalPadding)),
    );
  });
  const naturalTotal = widths.reduce((sum, width) => sum + width, 0);
  const usable = Math.max(220, availableWidth);

  if (naturalTotal <= usable) {
    const extra = usable - naturalTotal;
    let used = 0;
    const expanded = widths.map((width, index) => {
      if (index === widths.length - 1) {
        return Math.max(40, Math.round(usable - used));
      }
      const next = Math.round(width + (extra * width) / naturalTotal);
      used += next;
      return next;
    });
    return {widths: expanded, totalWidth: usable, overflow: false, numericCols};
  }

  return {
    widths,
    totalWidth: naturalTotal,
    overflow: true,
    numericCols,
  };
}

function describePanelStatus(
  status: SppParseStatus,
  segment: number,
  shard: string,
  t: TFunction,
): {title: string; desc: string} {
  switch (status) {
    case 'empty':
      return {
        title: t('spp.panel.emptyTitle'),
        desc: t('spp.panel.emptyDesc', {segment, shard}),
      };
    case 'too_large':
      return {
        title: t('spp.panel.tooLargeTitle'),
        desc: t('spp.panel.tooLargeDesc', {
          segment,
          shard,
          limit: SPP_HARD_LIMIT_CHARS,
        }),
      };
    case 'invalid_json':
      return {
        title: t('spp.panel.invalidJsonTitle'),
        desc: t('spp.panel.invalidDesc', {segment, shard}),
      };
    case 'unsupported_version':
      return {
        title: t('spp.panel.unsupportedVersionTitle'),
        desc: t('spp.panel.invalidDesc', {segment, shard}),
      };
    case 'invalid_payload':
      return {
        title: t('spp.panel.invalidPayloadTitle'),
        desc: t('spp.panel.invalidDesc', {segment, shard}),
      };
    case 'not_spp':
    default:
      return {
        title: t('spp.panel.invalidTitle'),
        desc: t('spp.panel.invalidDesc', {segment, shard}),
      };
  }
}

function PanelNotice({
  title,
  desc,
  actionLabel,
  onAction,
  palette,
  children,
}: {
  title: string;
  desc?: string;
  actionLabel?: string;
  onAction?: () => void;
  palette: ThemePalette;
  children?: React.ReactNode;
}) {
  return (
    <View style={[styles.noticeCard, {backgroundColor: palette.bgCard}]}>
      <View style={styles.noticeBody}>
        <Text style={[styles.noticeTitle, {color: palette.textPrimary}]}>{title}</Text>
        {desc ? (
          <Text style={[styles.noticeDesc, {color: palette.textSecondary}]}>{desc}</Text>
        ) : null}
        {children}
        {actionLabel && onAction ? (
          <Pressable
            accessibilityRole="button"
            onPress={onAction}
            style={({pressed}) => [
              styles.noticeBtn,
              {backgroundColor: palette.accentSoft, opacity: pressed ? 0.7 : 1},
            ]}>
            <Text style={[styles.noticeBtnText, {color: palette.accent}]}>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function AlertIcon({
  tone,
  color,
  size = 15,
}: {
  tone: SppTone;
  color: string;
  size?: number;
}) {
  switch (tone) {
    case 'err':
      return (
        <AppIcon
          sf="exclamationmark.triangle.fill"
          size={size}
          weight="semibold"
          color={color}
          fallback={<TriangleAlert size={size} color={color} />}
        />
      );
    case 'warn':
      return (
        <AppIcon
          sf="exclamationmark.circle.fill"
          size={size}
          weight="semibold"
          color={color}
          fallback={<CircleAlert size={size} color={color} />}
        />
      );
    case 'ok':
      return (
        <AppIcon
          sf="checkmark.circle.fill"
          size={size}
          weight="semibold"
          color={color}
          fallback={<CircleCheck size={size} color={color} />}
        />
      );
    case 'info':
    default:
      return (
        <AppIcon
          sf="info.circle.fill"
          size={size}
          weight="semibold"
          color={color}
          fallback={<Info size={size} color={color} />}
        />
      );
  }
}

function SectionHeader({
  title,
  tone,
  meta,
  trailing,
  palette,
}: {
  title: string;
  tone?: SppTone;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
  palette: ThemePalette;
}) {
  return (
    <View style={styles.sectionHeaderRow}>
      <View style={styles.sectionHeaderLeft}>
        {tone ? (
          <View style={[styles.sectionToneDot, {backgroundColor: toneColor(tone, palette)}]} />
        ) : null}
        <Text
          style={[styles.sectionHeaderText, {color: palette.textSecondary}]}
          numberOfLines={1}>
          {title}
        </Text>
      </View>
      {meta || trailing ? (
        <View style={styles.sectionHeaderRight}>
          {meta}
          {trailing}
        </View>
      ) : null}
    </View>
  );
}

function PanelMeta({
  payload,
  staleness,
  cached,
  palette,
  t,
}: {
  payload: SppPayload | null;
  staleness: SppStaleness | null;
  cached: boolean;
  palette: ThemePalette;
  t: TFunction;
}) {
  const statusColor = staleness?.stale ? palette.warning : palette.success;
  return (
    <View style={styles.metaInline}>
      <Text style={[styles.metaText, {color: palette.textMuted}]} numberOfLines={1}>
        {payload ? t('spp.panel.tick', {tick: payload.t}) : t('spp.panel.tickUnknown')}
      </Text>
      {staleness ? (
        <>
          <Text style={[styles.metaSeparator, {color: palette.textMuted}]}>·</Text>
          <View style={styles.metaStatus}>
            <View style={[styles.metaDot, {backgroundColor: statusColor}]} />
            <Text style={[styles.metaStatusText, {color: statusColor}]} numberOfLines={1}>
              {staleness.stale
                ? t('spp.panel.stale', {age: staleness.ageTicks})
                : staleness.ageTicks > 0
                  ? t('spp.panel.ageTicks', {age: staleness.ageTicks})
                  : t('spp.panel.fresh')}
            </Text>
          </View>
        </>
      ) : null}
      {cached ? (
        <>
          <Text style={[styles.metaSeparator, {color: palette.textMuted}]}>·</Text>
          <Text style={[styles.metaStatusText, {color: palette.warning}]} numberOfLines={1}>
            {t('spp.panel.cached')}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function SysSection({
  sys,
  palette,
  locale,
  t,
  meta,
}: {
  sys: SppSys;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  meta?: React.ReactNode;
}) {
  const entries: Array<{
    key: string;
    label: string;
    value: string;
    unit?: string;
    valueColor: string;
  }> = [];

  if (sys.cpu !== undefined || sys.limit !== undefined) {
    const cpu = sys.cpu !== undefined ? formatSysMetric(sys.cpu) : '—';
    const unit = sys.limit !== undefined ? `/${formatSysMetric(sys.limit)}` : undefined;
    let valueColor = palette.textPrimary;
    if (sys.cpu !== undefined && sys.limit !== undefined && sys.limit > 0) {
      const ratio = sys.cpu / sys.limit;
      if (ratio > 0.85) valueColor = palette.danger;
      else if (ratio > 0.65) valueColor = palette.warning;
    }
    entries.push({key: 'cpu', label: t('spp.panel.sysCpu'), value: cpu, unit, valueColor});
  }
  if (sys.bucket !== undefined) {
    entries.push({
      key: 'bucket',
      label: t('spp.panel.sysBucket'),
      value: formatNumber(sys.bucket, 'full', locale),
      valueColor: palette.textPrimary,
    });
  }
  if (sys.gcl !== undefined) {
    entries.push({
      key: 'gcl',
      label: t('spp.panel.sysGcl'),
      value: formatSysMetric(sys.gcl),
      valueColor: palette.textPrimary,
    });
  }
  if (sys.gpl !== undefined) {
    entries.push({
      key: 'gpl',
      label: t('spp.panel.sysGpl'),
      value: formatSysMetric(sys.gpl),
      valueColor: palette.textPrimary,
    });
  }
  if (entries.length === 0) return null;

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={t('spp.panel.sectionTelemetry')}
        meta={meta}
        palette={palette}
      />
      <View style={[styles.groupCard, styles.sysCard, {backgroundColor: palette.bgCard}]}>
        {entries.map((entry, index) => (
          <React.Fragment key={entry.key}>
            {index > 0 ? (
              <View style={[styles.sysDivider, {backgroundColor: palette.separator}]} />
            ) : null}
            <View style={styles.sysCell}>
              <Text
                style={[styles.sysLabel, {color: palette.textSecondary}]}
                numberOfLines={1}>
                {entry.label}
              </Text>
              <View style={styles.sysValueRow}>
                <Text
                  style={[styles.sysValue, {color: entry.valueColor}]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}>
                  {entry.value}
                </Text>
                {entry.unit ? (
                  <Text
                    style={[styles.sysUnit, {color: palette.textSecondary}]}
                    numberOfLines={1}>
                    {entry.unit}
                  </Text>
                ) : null}
              </View>
            </View>
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

function AlertsSection({
  alerts,
  palette,
  t,
  meta,
  canNavigateRoom,
  onRoomPress,
}: {
  alerts: SppAlert[];
  palette: ThemePalette;
  t: TFunction;
  meta?: React.ReactNode;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={t('spp.panel.sectionAlerts')}
        meta={meta}
        trailing={
          <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
            {t('spp.panel.alertCount', {count: alerts.length})}
          </Text>
        }
        palette={palette}
      />
      <View style={[styles.groupCard, {backgroundColor: palette.bgCard}]}>
        {alerts.map((alert, index) => {
          const jump = Boolean(alert.room) && canNavigateRoom(alert.room);
          const rowContent = (
            <View style={styles.alertRowInner}>
              <View style={styles.alertIcon}>
                <AlertIcon tone={alert.tone} color={toneColor(alert.tone, palette)} />
              </View>
              <Text style={[styles.alertText, {color: palette.textPrimary}]}>
                {alert.text}
              </Text>
              {alert.room ? (
                <View style={styles.alertRoomWrap}>
                  <Text
                    style={[styles.alertRoom, {color: palette.accent}]}
                    numberOfLines={1}>
                    {alert.room}
                  </Text>
                  {jump ? (
                    <AppIcon
                      sf="chevron.right"
                      size={11}
                      weight="semibold"
                      color={palette.textMuted}
                      fallback={<ChevronRight size={13} color={palette.textMuted} />}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
          return (
            <React.Fragment key={index}>
              {index > 0 ? (
                <View
                  style={[
                    styles.insetSeparator,
                    styles.alertSeparator,
                    {backgroundColor: palette.separator},
                  ]}
                />
              ) : null}
              {jump ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('spp.panel.roomA11y', {room: alert.room ?? ''})}
                  onPress={() => onRoomPress(alert.room)}
                  style={({pressed}) => [
                    styles.alertRow,
                    pressed && {backgroundColor: palette.bgPressed},
                  ]}>
                  {rowContent}
                </Pressable>
              ) : (
                <View style={styles.alertRow}>{rowContent}</View>
              )}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

function StatBlock({
  block,
  palette,
  locale,
  compactStyle,
  t,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppStatBlock;
  palette: ThemePalette;
  locale: SupportedLocale;
  compactStyle: CompactNumberStylePreference;
  t: TFunction;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  const plan = planSppStatGrid(block.items.length);
  return (
    <View style={styles.statGrid}>
      {plan.rows.map((row, rowIndex) => (
        <View
          key={rowIndex}
          style={[
            styles.statRow,
            rowIndex > 0 && {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: palette.separator,
            },
          ]}>
          {row.map((itemIndex, colIndex) => {
            const borderStyle =
              colIndex > 0
                ? {
                    borderLeftWidth: StyleSheet.hairlineWidth,
                    borderLeftColor: palette.separator,
                  }
                : null;
            if (itemIndex === null) {
              return (
                <View
                  key={`blank-${colIndex}`}
                  style={[styles.statGridCell, borderStyle]}
                />
              );
            }
            const item = block.items[itemIndex];
            const jump = canNavigateRoom(item.room);
            const valueText = formatSppValue(
              item.value,
              item.fmt,
              locale,
              compactStyle,
            );
            const deltaColor = item.tone
              ? toneColor(item.tone, palette)
              : palette.textMuted;
            const cellContent = (
              <View style={styles.statCellInner}>
                <Text
                  style={[styles.statLabel, {color: palette.textSecondary}]}
                  numberOfLines={1}>
                  {item.label}
                </Text>
                <Text
                  style={[
                    styles.statValue,
                    {color: statValueColor(item.tone, palette)},
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}>
                  {valueText}
                </Text>
                {item.delta || item.room ? (
                  <View style={styles.statFootRow}>
                    {item.delta ? (
                      <Text
                        style={[styles.statDelta, {color: deltaColor}]}
                        numberOfLines={1}>
                        {item.delta}
                      </Text>
                    ) : (
                      <View />
                    )}
                    {item.room ? (
                      <View style={styles.statRoomWrap}>
                        <Text
                          style={[
                            styles.statRoom,
                            {color: jump ? palette.accent : palette.textSecondary},
                          ]}
                          numberOfLines={1}>
                          {item.room}
                        </Text>
                        {jump ? (
                          <AppIcon
                            sf="chevron.right"
                            size={9}
                            weight="semibold"
                            color={palette.accent}
                            fallback={<ChevronRight size={11} color={palette.accent} />}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
            return (
              <View key={itemIndex} style={[styles.statGridCell, borderStyle]}>
                {jump ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('spp.panel.roomA11y', {room: item.room ?? ''})}
                    onPress={() => onRoomPress(item.room)}
                    style={({pressed}) => [
                      styles.statPressable,
                      pressed && {backgroundColor: palette.bgPressed},
                    ]}>
                    {cellContent}
                  </Pressable>
                ) : (
                  cellContent
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function BarBlock({
  block,
  palette,
  t,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppBarBlock;
  palette: ThemePalette;
  t: TFunction;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  const tone = toneColor(block.tone ?? 'info', palette);
  const ratio = computeSppBarRatio(block.value, block.max);
  const pct = Math.round(ratio * 100);
  const rightText = block.text ?? `${pct}%`;
  const jump = Boolean(block.room) && canNavigateRoom(block.room);
  const body = (
    <View style={styles.barBlock}>
      <View style={styles.barHeadRow}>
        <View style={styles.barLabelWrap}>
          <Text
            style={[styles.barLabel, {color: palette.textPrimary}]}
            numberOfLines={1}>
            {block.label}
          </Text>
          {block.room ? (
            <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
              <Text
                style={[styles.roomTagText, {color: palette.accent}]}
                numberOfLines={1}>
                {block.room}
              </Text>
              {jump ? (
                <AppIcon
                  sf="chevron.right"
                  size={9}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={10} color={palette.accent} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
        <Text
          style={[styles.barRightText, {color: palette.textPrimary}]}
          numberOfLines={1}>
          {rightText}
        </Text>
      </View>
      <ProgressBar percent={ratio * 100} color={tone} height={5} />
    </View>
  );
  return jump ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('spp.panel.roomA11y', {room: block.room ?? ''})}
      onPress={() => onRoomPress(block.room)}
      style={({pressed}) => [pressed && {backgroundColor: palette.bgPressed}]}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

function ListBlock({
  block,
  palette,
  locale,
  compactStyle,
  t,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppListBlock;
  palette: ThemePalette;
  locale: SupportedLocale;
  compactStyle: CompactNumberStylePreference;
  t: TFunction;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  return (
    <View style={styles.listBlock}>
      {block.items.map((item, index) => {
        const jump = Boolean(item.room) && canNavigateRoom(item.room);
        const valueText = formatSppValue(
          item.value,
          item.fmt,
          locale,
          compactStyle,
        );
        const rowContent = (
          <View style={styles.listRowInner}>
            <Text
              style={[styles.listLabel, {color: palette.textPrimary}]}
              numberOfLines={1}>
              {item.label}
            </Text>
            <View style={styles.listRightWrap}>
              <Text
                style={[
                  styles.listValue,
                  {color: listValueColor(item.tone, palette)},
                ]}
                numberOfLines={1}>
                {valueText}
              </Text>
              {item.room ? (
                <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
                  <Text
                    style={[styles.roomTagText, {color: palette.accent}]}
                    numberOfLines={1}>
                    {item.room}
                  </Text>
                  {jump ? (
                    <AppIcon
                      sf="chevron.right"
                      size={9}
                      weight="semibold"
                      color={palette.accent}
                      fallback={<ChevronRight size={10} color={palette.accent} />}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        );
        return (
          <React.Fragment key={index}>
            {index > 0 ? (
              <View
                style={[
                  styles.insetSeparator,
                  styles.listSeparator,
                  {backgroundColor: palette.separator},
                ]}
              />
            ) : null}
            {jump ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('spp.panel.roomA11y', {room: item.room ?? ''})}
                onPress={() => onRoomPress(item.room)}
                style={({pressed}) => [
                  styles.listRow,
                  pressed && {backgroundColor: palette.bgPressed},
                ]}>
                {rowContent}
              </Pressable>
            ) : (
              <View style={styles.listRow}>{rowContent}</View>
            )}
          </React.Fragment>
        );
      })}
    </View>
  );
}

function TableBlock({
  block,
  palette,
  locale,
  t,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppTableBlock;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const layoutWidth = measuredWidth > 0 ? measuredWidth : Math.max(220, availableWidth);
  const layout = useMemo(
    () => analyzeSppTable(block, locale, layoutWidth),
    [block, layoutWidth, locale],
  );
  const headerBackground =
    palette.appearance === 'dark' ? TABLE_HEADER_TINT_DARK : TABLE_HEADER_TINT_LIGHT;

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) {
      setMeasuredWidth(prev => (Math.abs(prev - nextWidth) > 0.5 ? nextWidth : prev));
    }
  }, []);

  return (
    <View style={styles.tableBlock} onLayout={handleLayout}>
      <ScrollView
        horizontal
        scrollEnabled={layout.overflow}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        contentContainerStyle={{width: layout.totalWidth}}>
        <View style={{width: layout.totalWidth}}>
          <View
            style={[
              styles.tableHeaderRow,
              {
                backgroundColor: headerBackground,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: palette.separator,
              },
            ]}>
            {block.cols.map((col, c) => (
              <View
                key={c}
                style={[
                  styles.tableHeaderCell,
                  {width: layout.widths[c]},
                  c === 0 && styles.tableCellFirst,
                  c === block.cols.length - 1 && styles.tableCellLast,
                  layout.numericCols[c] && styles.tableCellRight,
                ]}>
                <Text
                  style={[
                    styles.tableHeaderText,
                    {color: palette.textMuted},
                    layout.numericCols[c] && styles.tableTextNumeric,
                  ]}
                  numberOfLines={1}>
                  {col}
                </Text>
              </View>
            ))}
          </View>
          {block.rows.map((row, r) => (
            <View
              key={r}
              style={[
                styles.tableRow,
                r > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: palette.separator,
                },
              ]}>
              {row.map((cell, c) => {
                const isRoomCol = block.roomCol === c;
                const roomValue = isRoomCol && typeof cell === 'string' ? cell : null;
                const jump = roomValue ? canNavigateRoom(roomValue) : false;
                const text = displaySppCell(cell, locale);
                const numeric = layout.numericCols[c] || typeof cell === 'number';
                const textEl = (
                  <Text
                    style={[
                      styles.tableCellText,
                      {color: jump ? palette.accent : palette.textPrimary},
                      numeric && styles.tableTextNumeric,
                    ]}
                    numberOfLines={1}>
                    {text}
                  </Text>
                );
                return (
                  <View
                    key={c}
                    style={[
                      styles.tableCell,
                      {width: layout.widths[c]},
                      c === 0 && styles.tableCellFirst,
                      c === block.cols.length - 1 && styles.tableCellLast,
                      numeric && styles.tableCellRight,
                    ]}>
                    {jump && roomValue ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('spp.panel.roomA11y', {room: roomValue})}
                        hitSlop={6}
                        onPress={() => onRoomPress(roomValue)}
                        style={({pressed}) => [pressed && {opacity: 0.6}]}>
                        {textEl}
                      </Pressable>
                    ) : (
                      textEl
                    )}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function TextBlock({
  block,
  palette,
  t,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppTextBlock;
  palette: ThemePalette;
  t: TFunction;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  const jump = canNavigateRoom(block.room);
  const showIcon = block.tone === 'warn' || block.tone === 'err';
  const body = (
    <View style={styles.textBlock}>
      <View style={styles.textRow}>
        {showIcon && block.tone ? (
          <View style={styles.textIcon}>
            <AlertIcon
              tone={block.tone}
              color={toneColor(block.tone, palette)}
              size={15}
            />
          </View>
        ) : null}
        <Text
          style={[
            styles.blockText,
            {color: showIcon ? palette.textPrimary : palette.textSecondary},
          ]}>
          {block.text}
        </Text>
      </View>
      {block.room ? (
        <View style={styles.textRoomRow}>
          <Text
            style={[
              styles.textRoom,
              {color: jump ? palette.accent : palette.textSecondary},
            ]}
            numberOfLines={1}>
            {block.room}
          </Text>
          {jump ? (
            <AppIcon
              sf="chevron.right"
              size={10}
              weight="semibold"
              color={palette.accent}
              fallback={<ChevronRight size={12} color={palette.accent} />}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
  return jump ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('spp.panel.roomA11y', {room: block.room ?? ''})}
      onPress={() => onRoomPress(block.room)}
      style={({pressed}) => [pressed && {backgroundColor: palette.bgPressed}]}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

function BlockView({
  block,
  palette,
  locale,
  compactStyle,
  t,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppBlock;
  palette: ThemePalette;
  locale: SupportedLocale;
  compactStyle: CompactNumberStylePreference;
  t: TFunction;
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
}) {
  switch (block.type) {
    case 'stat':
      return (
        <StatBlock
          block={block}
          palette={palette}
          locale={locale}
          compactStyle={compactStyle}
          t={t}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'bar':
      return (
        <BarBlock
          block={block}
          palette={palette}
          t={t}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'list':
      return (
        <ListBlock
          block={block}
          palette={palette}
          locale={locale}
          compactStyle={compactStyle}
          t={t}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'table':
      return (
        <TableBlock
          block={block}
          palette={palette}
          locale={locale}
          t={t}
          availableWidth={availableWidth}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'text':
      return (
        <TextBlock
          block={block}
          palette={palette}
          t={t}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    default:
      return null;
  }
}

function CardSection({
  card,
  palette,
  locale,
  compactStyle,
  t,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
  meta,
}: {
  card: SppCard;
  palette: ThemePalette;
  locale: SupportedLocale;
  compactStyle: CompactNumberStylePreference;
  t: TFunction;
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown) => void;
  meta?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={card.title}
        tone={card.tone}
        meta={meta}
        trailing={
          card.badge ? (
            <View style={[styles.cardBadge, {backgroundColor: palette.bgMuted}]}>
              <Text
                style={[styles.cardBadgeText, {color: palette.textSecondary}]}
                numberOfLines={1}>
                {card.badge}
              </Text>
            </View>
          ) : undefined
        }
        palette={palette}
      />
      <View style={[styles.groupCard, {backgroundColor: palette.bgCard}]}>
        {card.blocks.length === 0 ? (
          <Text style={[styles.emptyBlockText, {color: palette.textMuted}]}>—</Text>
        ) : (
          card.blocks.map((block, index) => (
            <React.Fragment key={index}>
              {index > 0 ? (
                <View
                  style={[styles.blockSeparator, {backgroundColor: palette.separator}]}
                />
              ) : null}
              <BlockView
                block={block}
                palette={palette}
                locale={locale}
                compactStyle={compactStyle}
                t={t}
                availableWidth={availableWidth}
                canNavigateRoom={canNavigateRoom}
                onRoomPress={onRoomPress}
              />
            </React.Fragment>
          ))
        )}
      </View>
    </View>
  );
}

function aggOperatorLabel(agg: SppAgg, t: TFunction): string {
  switch (agg) {
    case 'sum':
      return t('spp.panel.aggSumLabel');
    case 'avg':
      return t('spp.panel.aggAvgLabel');
    case 'min':
      return t('spp.panel.aggMinLabel');
    case 'max':
      return t('spp.panel.aggMaxLabel');
  }
}

function ShardTagBadge({
  shard,
  shardColorMap,
  allShards,
  palette,
}: {
  shard: string;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  palette: ThemePalette;
}) {
  const color = getShardColor(shard, palette.appearance, shardColorMap);
  const bg = getShardSoftColor(shard, palette.appearance, allShards);
  return (
    <View style={[styles.shardTagBadge, {backgroundColor: bg}]}>
      <Text style={[styles.shardTagText, {color}]} numberOfLines={1}>
        {formatSppShardTag(shard)}
      </Text>
    </View>
  );
}

function AllPanelMeta({
  aggregated,
  totalShards,
  palette,
  t,
}: {
  aggregated: SppAggregatedResult;
  totalShards: number;
  palette: ThemePalette;
  t: TFunction;
}) {
  const staleness = aggregated.staleness;
  const statusColor = staleness?.stale ? palette.warning : palette.success;
  return (
    <View style={styles.metaInline}>
      <Text style={[styles.metaText, {color: palette.textMuted}]} numberOfLines={1}>
        {t('spp.panel.allShardSummary', {
          active: aggregated.activeShards.length,
          total: totalShards,
        })}
      </Text>
      <Text style={[styles.metaSeparator, {color: palette.textMuted}]}>·</Text>
      <Text style={[styles.metaText, {color: palette.textMuted}]} numberOfLines={1}>
        {aggregated.latestTick !== null
          ? t('spp.panel.tick', {tick: aggregated.latestTick})
          : t('spp.panel.tickUnknown')}
      </Text>
      {staleness ? (
        <>
          <Text style={[styles.metaSeparator, {color: palette.textMuted}]}>·</Text>
          <View style={styles.metaStatus}>
            <View style={[styles.metaDot, {backgroundColor: statusColor}]} />
            <Text style={[styles.metaStatusText, {color: statusColor}]} numberOfLines={1}>
              {staleness.stale
                ? t('spp.panel.stale', {age: staleness.ageTicks})
                : staleness.ageTicks > 0
                  ? t('spp.panel.ageTicks', {age: staleness.ageTicks})
                  : t('spp.panel.fresh')}
            </Text>
          </View>
        </>
      ) : null}
      {aggregated.cachedShards.length > 0 ? (
        <>
          <Text style={[styles.metaSeparator, {color: palette.textMuted}]}>·</Text>
          <Text style={[styles.metaStatusText, {color: palette.warning}]} numberOfLines={1}>
            {t('spp.panel.cached')}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function AllSysSection({
  sys,
  palette,
  locale,
  t,
  shardColorMap,
  allShards,
  meta,
}: {
  sys: SppAggregatedSys;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  meta?: React.ReactNode;
}) {
  const entries: Array<{
    key: string;
    label: string;
    value: string;
    unit?: string;
    valueColor: string;
  }> = [];

  if (sys.cpu !== undefined || sys.limit !== undefined) {
    const cpu = sys.cpu !== undefined ? formatSysMetric(sys.cpu) : '—';
    const unit = sys.limit !== undefined ? `/${formatSysMetric(sys.limit)}` : undefined;
    let valueColor = palette.textPrimary;
    if (sys.cpu !== undefined && sys.limit !== undefined && sys.limit > 0) {
      const ratio = sys.cpu / sys.limit;
      if (ratio > 0.85) valueColor = palette.danger;
      else if (ratio > 0.65) valueColor = palette.warning;
    }
    entries.push({key: 'cpu', label: t('spp.panel.sysCpu'), value: cpu, unit, valueColor});
  }
  if (sys.minBucket !== undefined) {
    entries.push({
      key: 'bucket',
      label: t('spp.panel.sysBucket'),
      value: formatNumber(sys.minBucket, 'full', locale),
      valueColor: palette.textPrimary,
    });
  }
  if (sys.gcl !== undefined) {
    entries.push({
      key: 'gcl',
      label: t('spp.panel.sysGcl'),
      value: formatSysMetric(sys.gcl.value),
      valueColor: palette.textPrimary,
    });
  }
  if (sys.gpl !== undefined) {
    entries.push({
      key: 'gpl',
      label: t('spp.panel.sysGpl'),
      value: formatSysMetric(sys.gpl.value),
      valueColor: palette.textPrimary,
    });
  }

  const perShardTelemetry = useMemo(() => {
    const map = new Map<string, {cpu?: number; limit?: number; bucket?: number}>();
    for (const c of sys.cpuShards) {
      map.set(c.shard, {
        ...(c.cpu !== undefined ? {cpu: c.cpu} : {}),
        ...(c.limit !== undefined ? {limit: c.limit} : {}),
      });
    }
    for (const b of sys.buckets) {
      const prev = map.get(b.shard) ?? {};
      map.set(b.shard, {...prev, bucket: b.bucket});
    }
    return [...map.entries()]
      .sort(([a], [b]) => compareShardName(a, b))
      .map(([shard, values]) => ({shard, ...values}));
  }, [sys.buckets, sys.cpuShards]);

  if (entries.length === 0 && perShardTelemetry.length === 0) return null;

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={t('spp.panel.sectionTelemetry')}
        meta={meta}
        palette={palette}
      />
      <View style={[styles.groupCard, {backgroundColor: palette.bgCard}]}>
        {entries.length > 0 ? (
          <View style={styles.sysCard}>
            {entries.map((entry, index) => (
              <React.Fragment key={entry.key}>
                {index > 0 ? (
                  <View style={[styles.sysDivider, {backgroundColor: palette.separator}]} />
                ) : null}
                <View style={styles.sysCell}>
                  <Text
                    style={[styles.sysLabel, {color: palette.textSecondary}]}
                    numberOfLines={1}>
                    {entry.label}
                  </Text>
                  <View style={styles.sysValueRow}>
                    <Text
                      style={[styles.sysValue, {color: entry.valueColor}]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}>
                      {entry.value}
                    </Text>
                    {entry.unit ? (
                      <Text
                        style={[styles.sysUnit, {color: palette.textSecondary}]}
                        numberOfLines={1}>
                        {entry.unit}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        ) : null}
        {perShardTelemetry.length > 1 ? (
          <>
            {entries.length > 0 ? (
              <View style={[styles.blockSeparator, {backgroundColor: palette.separator}]} />
            ) : null}
            <View style={styles.sysShardRows}>
              {perShardTelemetry.map(chip => {
                const hasCpuOrLimit =
                  chip.cpu !== undefined || chip.limit !== undefined;
                const cpuPart = chip.cpu !== undefined ? formatSysMetric(chip.cpu) : '—';
                const limitPart =
                  chip.limit !== undefined ? `/${formatSysMetric(chip.limit)}` : undefined;
                let cpuColor = palette.textPrimary;
                if (
                  chip.cpu !== undefined &&
                  chip.limit !== undefined &&
                  chip.limit > 0
                ) {
                  const ratio = chip.cpu / chip.limit;
                  if (ratio > 0.85) cpuColor = palette.danger;
                  else if (ratio > 0.65) cpuColor = palette.warning;
                }
                return (
                  <View key={chip.shard} style={styles.sysShardRow}>
                    <View style={styles.sysShardBadgeSlot}>
                      <ShardTagBadge
                        shard={chip.shard}
                        shardColorMap={shardColorMap}
                        allShards={allShards}
                        palette={palette}
                      />
                    </View>
                    <View style={styles.sysShardCpuWrap}>
                      {hasCpuOrLimit ? (
                        <Text style={styles.sysShardCpuText} numberOfLines={1}>
                          <Text style={{color: cpuColor}}>{cpuPart}</Text>
                          {limitPart ? (
                            <Text style={{color: palette.textSecondary}}>{limitPart}</Text>
                          ) : null}
                        </Text>
                      ) : null}
                    </View>
                    {chip.bucket !== undefined ? (
                      <Text
                        style={[styles.sysShardBucketText, {color: palette.textSecondary}]}
                        numberOfLines={1}>
                        {`${t('spp.panel.sysBucket')} ${formatNumber(chip.bucket, 'full', locale)}`}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </>
        ) : null}
      </View>
    </View>
  );
}

function AllAlertsSection({
  alerts,
  palette,
  t,
  shardColorMap,
  allShards,
  meta,
  canNavigateRoom,
  onRoomPress,
}: {
  alerts: SppAggregatedAlert[];
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  meta?: React.ReactNode;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={t('spp.panel.sectionAlerts')}
        meta={meta}
        trailing={
          <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
            {t('spp.panel.alertCount', {count: alerts.length})}
          </Text>
        }
        palette={palette}
      />
      <View style={[styles.groupCard, {backgroundColor: palette.bgCard}]}>
        {alerts.map((alert, index) => {
          const jump = Boolean(alert.room) && canNavigateRoom(alert.room);
          const rowContent = (
            <View style={styles.alertRowInner}>
              <View style={styles.alertIcon}>
                <AlertIcon tone={alert.tone} color={toneColor(alert.tone, palette)} />
              </View>
              <Text style={[styles.alertText, {color: palette.textPrimary}]}>
                {alert.text}
              </Text>
              <ShardTagBadge
                shard={alert.shard}
                shardColorMap={shardColorMap}
                allShards={allShards}
                palette={palette}
              />
              {alert.room ? (
                <View style={styles.alertRoomWrap}>
                  <Text
                    style={[styles.alertRoom, {color: palette.accent}]}
                    numberOfLines={1}>
                    {alert.room}
                  </Text>
                  {jump ? (
                    <AppIcon
                      sf="chevron.right"
                      size={11}
                      weight="semibold"
                      color={palette.textMuted}
                      fallback={<ChevronRight size={13} color={palette.textMuted} />}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
          return (
            <React.Fragment key={`${alert.shard}-${index}`}>
              {index > 0 ? (
                <View
                  style={[
                    styles.insetSeparator,
                    styles.alertSeparator,
                    {backgroundColor: palette.separator},
                  ]}
                />
              ) : null}
              {jump ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('spp.panel.roomA11y', {room: alert.room ?? ''})}
                  onPress={() => onRoomPress(alert.room, alert.shard)}
                  style={({pressed}) => [
                    styles.alertRow,
                    pressed && {backgroundColor: palette.bgPressed},
                  ]}>
                  {rowContent}
                </Pressable>
              ) : (
                <View style={styles.alertRow}>{rowContent}</View>
              )}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

function AllStatCellContent({
  item,
  activeShardCount,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  item: SppAggregatedStatItem;
  activeShardCount: number;
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  if (item.mode === 'account' || item.mode === 'identical') {
    const targetShard = item.shard;
    const jump = canNavigateRoom(item.room);
    const deltaColor = item.tone ? toneColor(item.tone, palette) : palette.textMuted;
    const showPartialIdenticalBadges =
      item.mode === 'identical' &&
      item.shards.length > 0 &&
      item.shards.length < activeShardCount;
    const inner = (
      <View style={styles.statCellInner}>
        <Text style={[styles.statLabel, {color: palette.textSecondary}]} numberOfLines={1}>
          {item.label}
        </Text>
        <Text
          style={[styles.statValue, {color: statValueColor(item.tone, palette)}]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}>
          {item.formattedValue}
        </Text>
        {showPartialIdenticalBadges ? (
          <View style={styles.allIdenticalBadgeRow}>
            {item.shards.map(s => (
              <ShardTagBadge
                key={s}
                shard={s}
                shardColorMap={shardColorMap}
                allShards={allShards}
                palette={palette}
              />
            ))}
          </View>
        ) : null}
        {item.delta || item.room ? (
          <View style={styles.statFootRow}>
            {item.delta ? (
              <Text
                style={[styles.statDelta, styles.allStatFootDelta, {color: deltaColor}]}
                numberOfLines={1}>
                {item.delta}
              </Text>
            ) : (
              <View />
            )}
            {item.room ? (
              <View style={styles.statRoomWrap}>
                <Text
                  style={[
                    styles.statRoom,
                    {color: jump ? palette.accent : palette.textSecondary},
                  ]}
                  numberOfLines={1}>
                  {item.room}
                </Text>
                {jump ? (
                  <AppIcon
                    sf="chevron.right"
                    size={9}
                    weight="semibold"
                    color={palette.accent}
                    fallback={<ChevronRight size={11} color={palette.accent} />}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
    return jump ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('spp.panel.roomA11y', {room: item.room ?? ''})}
        onPress={() => onRoomPress(item.room, targetShard)}
        style={({pressed}) => [
          styles.statPressable,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        {inner}
      </Pressable>
    ) : (
      inner
    );
  }

  if (item.mode === 'aggregated') {
    return (
      <View style={styles.statCellInner}>
        <View style={styles.allStatLabelRow}>
          <Text
            style={[styles.statLabel, styles.allFlexLabel, {color: palette.textSecondary}]}
            numberOfLines={1}>
            {item.label}
          </Text>
          <View style={[styles.aggOpTag, {backgroundColor: palette.bgMuted}]}>
            <Text style={[styles.aggOpText, {color: palette.textMuted}]} numberOfLines={1}>
              {aggOperatorLabel(item.agg, t)}
            </Text>
          </View>
        </View>
        <Text
          style={[styles.statValue, {color: statValueColor(item.tone, palette)}]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}>
          {item.formattedValue}
        </Text>
        <View style={styles.allStatEntries}>
          {item.entries.map(entry => {
            const jump = Boolean(entry.room) && canNavigateRoom(entry.room);
            const row = (
              <View style={styles.allStatEntryRow}>
                <ShardTagBadge
                  shard={entry.shard}
                  shardColorMap={shardColorMap}
                  allShards={allShards}
                  palette={palette}
                />
                <Text
                  style={[styles.allStatEntryValueMuted, {color: palette.textSecondary}]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}>
                  {entry.formattedValue}
                </Text>
                {entry.room ? (
                  <View style={styles.allStatEntryRoomWrap}>
                    <Text
                      style={[
                        styles.statRoom,
                        {color: jump ? palette.accent : palette.textSecondary},
                      ]}
                      numberOfLines={1}>
                      {entry.room}
                    </Text>
                    {jump ? (
                      <AppIcon
                        sf="chevron.right"
                        size={9}
                        weight="semibold"
                        color={palette.accent}
                        fallback={<ChevronRight size={10} color={palette.accent} />}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
            return jump ? (
              <Pressable
                key={entry.shard}
                accessibilityRole="button"
                accessibilityLabel={t('spp.panel.roomA11y', {room: entry.room ?? ''})}
                hitSlop={4}
                onPress={() => onRoomPress(entry.room, entry.shard)}
                style={({pressed}) => [pressed && {opacity: 0.65}]}>
                {row}
              </Pressable>
            ) : (
              <View key={entry.shard}>{row}</View>
            );
          })}
        </View>
      </View>
    );
  }

  // 'per-shard': lossless per-Shard comparison
  return (
    <View style={styles.statCellInner}>
      <Text style={[styles.statLabel, {color: palette.textSecondary}]} numberOfLines={1}>
        {item.label}
      </Text>
      <View style={styles.allStatPerShardList}>
        {item.entries.map(entry => {
          const jump = Boolean(entry.room) && canNavigateRoom(entry.room);
          const deltaColor = entry.tone ? toneColor(entry.tone, palette) : palette.textMuted;
          const row = (
            <View style={styles.allStatPerShardEntry}>
              <View style={styles.allStatPerShardBadgeSlot}>
                <ShardTagBadge
                  shard={entry.shard}
                  shardColorMap={shardColorMap}
                  allShards={allShards}
                  palette={palette}
                />
              </View>
              <View style={styles.allStatPerShardBody}>
                <View style={styles.allStatPerShardTopRow}>
                  <Text
                    style={[
                      styles.allStatPerShardValue,
                      {color: statValueColor(entry.tone, palette)},
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}>
                    {entry.formattedValue}
                  </Text>
                  {entry.room ? (
                    <View style={styles.allStatEntryRoomWrap}>
                      <Text
                        style={[
                          styles.statRoom,
                          {color: jump ? palette.accent : palette.textSecondary},
                        ]}
                        numberOfLines={1}>
                        {entry.room}
                      </Text>
                      {jump ? (
                        <AppIcon
                          sf="chevron.right"
                          size={9}
                          weight="semibold"
                          color={palette.accent}
                          fallback={<ChevronRight size={10} color={palette.accent} />}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
                {entry.delta ? (
                  <Text
                    style={[styles.allStatPerShardDelta, {color: deltaColor}]}
                    numberOfLines={1}>
                    {entry.delta}
                  </Text>
                ) : null}
              </View>
            </View>
          );
          return jump ? (
            <Pressable
              key={entry.shard}
              accessibilityRole="button"
              accessibilityLabel={t('spp.panel.roomA11y', {room: entry.room ?? ''})}
              hitSlop={4}
              onPress={() => onRoomPress(entry.room, entry.shard)}
              style={({pressed}) => [pressed && {opacity: 0.65}]}>
              {row}
            </Pressable>
          ) : (
            <View key={entry.shard}>{row}</View>
          );
        })}
      </View>
    </View>
  );
}

function AllStatBlock({
  block,
  activeShardCount,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppAggregatedStatBlock;
  activeShardCount: number;
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  const plan = planSppAllStatGrid(block.items);
  return (
    <View style={styles.statGrid}>
      {plan.rows.map((row, rowIndex) => (
        <View
          key={rowIndex}
          style={[
            styles.statRow,
            rowIndex > 0 && {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: palette.separator,
            },
          ]}>
          {row.map((itemIndex, colIndex) => {
            const borderStyle =
              colIndex > 0
                ? {
                    borderLeftWidth: StyleSheet.hairlineWidth,
                    borderLeftColor: palette.separator,
                  }
                : null;
            if (itemIndex === null) {
              return (
                <View
                  key={`blank-${colIndex}`}
                  style={[styles.statGridCell, borderStyle]}
                />
              );
            }
            const item = block.items[itemIndex];
            return (
              <View key={itemIndex} style={[styles.statGridCell, borderStyle]}>
                <AllStatCellContent
                  item={item}
                  activeShardCount={activeShardCount}
                  palette={palette}
                  t={t}
                  shardColorMap={shardColorMap}
                  allShards={allShards}
                  canNavigateRoom={canNavigateRoom}
                  onRoomPress={onRoomPress}
                />
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function AllListRowItem({
  item,
  activeShardCount,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  item: SppAggregatedListItem;
  activeShardCount: number;
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  if (item.mode === 'account') {
    const jump = Boolean(item.room) && canNavigateRoom(item.room);
    const rowContent = (
      <View style={styles.listRowInner}>
        <Text style={[styles.listLabel, {color: palette.textPrimary}]} numberOfLines={1}>
          {item.label}
        </Text>
        <View style={styles.listRightWrap}>
          <Text
            style={[styles.listValue, {color: listValueColor(item.tone, palette)}]}
            numberOfLines={1}>
            {item.formattedValue}
          </Text>
          {item.room ? (
            <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.roomTagText, {color: palette.accent}]} numberOfLines={1}>
                {item.room}
              </Text>
              {jump ? (
                <AppIcon
                  sf="chevron.right"
                  size={9}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={10} color={palette.accent} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
    return jump ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('spp.panel.roomA11y', {room: item.room ?? ''})}
        onPress={() => onRoomPress(item.room, item.shard)}
        style={({pressed}) => [
          styles.listRow,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        {rowContent}
      </Pressable>
    ) : (
      <View style={styles.listRow}>{rowContent}</View>
    );
  }

  if (item.mode === 'identical') {
    const jump = Boolean(item.room) && canNavigateRoom(item.room);
    const showPartialBadges =
      item.shards.length > 0 && item.shards.length < activeShardCount;
    const rowContent = (
      <View style={styles.listRowInner}>
        <View style={styles.allListLeftWrap}>
          <Text
            style={[styles.allListLeftLabel, {color: palette.textPrimary}]}
            numberOfLines={1}>
            {item.label}
          </Text>
          {showPartialBadges ? (
            <View style={styles.allBadgeStrip}>
              {item.shards.map(s => (
                <ShardTagBadge
                  key={s}
                  shard={s}
                  shardColorMap={shardColorMap}
                  allShards={allShards}
                  palette={palette}
                />
              ))}
            </View>
          ) : null}
        </View>
        <View style={styles.listRightWrap}>
          <Text
            style={[styles.listValue, {color: listValueColor(item.tone, palette)}]}
            numberOfLines={1}>
            {item.formattedValue}
          </Text>
          {item.room ? (
            <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.roomTagText, {color: palette.accent}]} numberOfLines={1}>
                {item.room}
              </Text>
              {jump ? (
                <AppIcon
                  sf="chevron.right"
                  size={9}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={10} color={palette.accent} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
    return jump ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('spp.panel.roomA11y', {room: item.room ?? ''})}
        onPress={() => onRoomPress(item.room, item.shard)}
        style={({pressed}) => [
          styles.listRow,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        {rowContent}
      </Pressable>
    ) : (
      <View style={styles.listRow}>{rowContent}</View>
    );
  }

  if (item.mode === 'aggregated') {
    return (
      <View style={styles.listRow}>
        <View style={styles.listRowInner}>
          <Text style={[styles.listLabel, {color: palette.textPrimary}]} numberOfLines={1}>
            {item.label}
          </Text>
          <View style={styles.listRightWrap}>
            <View style={[styles.aggOpTag, {backgroundColor: palette.bgMuted}]}>
              <Text style={[styles.aggOpText, {color: palette.textMuted}]} numberOfLines={1}>
                {aggOperatorLabel(item.agg, t)}
              </Text>
            </View>
            <Text
              style={[styles.listValue, {color: listValueColor(item.tone, palette)}]}
              numberOfLines={1}>
              {item.formattedValue}
            </Text>
          </View>
        </View>
        {item.entries.length > 0 ? (
          <View style={styles.allListSubStrip}>
            {item.entries.map(entry => {
              const jump = Boolean(entry.room) && canNavigateRoom(entry.room);
              const chip = (
                <View style={[styles.allListSubChip, {backgroundColor: palette.bgMuted}]}>
                  <ShardTagBadge
                    shard={entry.shard}
                    shardColorMap={shardColorMap}
                    allShards={allShards}
                    palette={palette}
                  />
                  <Text
                    style={[styles.allListSubText, {color: palette.textSecondary}]}
                    numberOfLines={1}>
                    {entry.formattedValue}
                  </Text>
                  {entry.room ? (
                    <Text
                      style={[
                        styles.allListSubRoom,
                        {color: jump ? palette.accent : palette.textMuted},
                      ]}
                      numberOfLines={1}>
                      {entry.room}
                    </Text>
                  ) : null}
                </View>
              );
              return jump ? (
                <Pressable
                  key={entry.shard}
                  accessibilityRole="button"
                  accessibilityLabel={t('spp.panel.roomA11y', {room: entry.room ?? ''})}
                  hitSlop={4}
                  onPress={() => onRoomPress(entry.room, entry.shard)}
                  style={({pressed}) => [pressed && {opacity: 0.65}]}>
                  {chip}
                </Pressable>
              ) : (
                <View key={entry.shard}>{chip}</View>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  }

  // 'per-shard'
  if (item.entries.length === 1) {
    const entry = item.entries[0];
    const jump = Boolean(entry.room) && canNavigateRoom(entry.room);
    const rowContent = (
      <View style={styles.listRowInner}>
        <Text style={[styles.listLabel, {color: palette.textPrimary}]} numberOfLines={1}>
          {item.label}
        </Text>
        <View style={styles.listRightWrap}>
          <ShardTagBadge
            shard={entry.shard}
            shardColorMap={shardColorMap}
            allShards={allShards}
            palette={palette}
          />
          <Text
            style={[styles.listValue, {color: listValueColor(entry.tone, palette)}]}
            numberOfLines={1}>
            {entry.formattedValue}
          </Text>
          {entry.room ? (
            <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.roomTagText, {color: palette.accent}]} numberOfLines={1}>
                {entry.room}
              </Text>
              {jump ? (
                <AppIcon
                  sf="chevron.right"
                  size={9}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={10} color={palette.accent} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
    return jump ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('spp.panel.roomA11y', {room: entry.room ?? ''})}
        onPress={() => onRoomPress(entry.room, entry.shard)}
        style={({pressed}) => [
          styles.listRow,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        {rowContent}
      </Pressable>
    ) : (
      <View style={styles.listRow}>{rowContent}</View>
    );
  }

  return (
    <View style={styles.listRow}>
      <Text style={[styles.allListGroupLabel, {color: palette.textSecondary}]} numberOfLines={1}>
        {item.label}
      </Text>
      <View style={styles.allListMultiRows}>
        {item.entries.map(entry => {
          const jump = Boolean(entry.room) && canNavigateRoom(entry.room);
          const line = (
            <View style={styles.allListMultiRow}>
              <ShardTagBadge
                shard={entry.shard}
                shardColorMap={shardColorMap}
                allShards={allShards}
                palette={palette}
              />
              <View style={styles.allListMultiRight}>
                <Text
                  style={[
                    styles.listValue,
                    styles.allListMultiValue,
                    {color: listValueColor(entry.tone, palette)},
                  ]}
                  numberOfLines={1}>
                  {entry.formattedValue}
                </Text>
                {entry.room ? (
                  <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
                    <Text style={[styles.roomTagText, {color: palette.accent}]} numberOfLines={1}>
                      {entry.room}
                    </Text>
                    {jump ? (
                      <AppIcon
                        sf="chevron.right"
                        size={9}
                        weight="semibold"
                        color={palette.accent}
                        fallback={<ChevronRight size={10} color={palette.accent} />}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          );
          return jump ? (
            <Pressable
              key={entry.shard}
              accessibilityRole="button"
              accessibilityLabel={t('spp.panel.roomA11y', {room: entry.room ?? ''})}
              hitSlop={4}
              onPress={() => onRoomPress(entry.room, entry.shard)}
              style={({pressed}) => [pressed && {opacity: 0.65}]}>
              {line}
            </Pressable>
          ) : (
            <View key={entry.shard}>{line}</View>
          );
        })}
      </View>
    </View>
  );
}

function AllListBlock({
  block,
  activeShardCount,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppAggregatedListBlock;
  activeShardCount: number;
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  return (
    <View style={styles.listBlock}>
      {block.items.map((item, index) => (
        <React.Fragment key={index}>
          {index > 0 ? (
            <View
              style={[
                styles.insetSeparator,
                styles.listSeparator,
                {backgroundColor: palette.separator},
              ]}
            />
          ) : null}
          <AllListRowItem
            item={item}
            activeShardCount={activeShardCount}
            palette={palette}
            t={t}
            shardColorMap={shardColorMap}
            allShards={allShards}
            canNavigateRoom={canNavigateRoom}
            onRoomPress={onRoomPress}
          />
        </React.Fragment>
      ))}
    </View>
  );
}

function analyzeAllSppTable(
  block: SppAggregatedTableBlock,
  embedShardInFirstCol: boolean,
  displayCols: string[],
  locale: SupportedLocale,
  availableWidth: number,
  shardColLabel: string,
): SppTableLayout {
  const numericCols = displayCols.map((_, dc) => {
    if (!embedShardInFirstCol && dc === 0) return false;
    const dataCol = embedShardInFirstCol ? dc : dc - 1;
    let numeric = 0;
    let count = 0;
    for (const row of block.rows) {
      const raw = row.cells[dataCol];
      if (raw === null || raw === undefined) continue;
      count += 1;
      if (typeof raw === 'number') numeric += 1;
    }
    return count > 0 && numeric === count;
  });

  const widths = displayCols.map((col, dc) => {
    const isFirst = dc === 0;
    const isLast = dc === displayCols.length - 1;
    const horizontalPadding = (isFirst ? 16 : 8) + (isLast ? 16 : 8);

    if (!embedShardInFirstCol && dc === 0) {
      let tagWidth = estimateSppTextWidth(shardColLabel, 11);
      for (const row of block.rows) {
        tagWidth = Math.max(
          tagWidth,
          estimateSppTextWidth(formatSppShardTag(row.shard), 10) + 12,
        );
      }
      return Math.min(100, Math.max(48, Math.ceil(tagWidth + horizontalPadding)));
    }

    const dataCol = embedShardInFirstCol ? dc : dc - 1;
    let contentWidth = estimateSppTextWidth(col, 11);
    const inlineBadgeExtra = embedShardInFirstCol && dc === 0 ? 32 : 0;
    for (const row of block.rows) {
      const tagExtra =
        embedShardInFirstCol && dc === 0
          ? Math.max(24, estimateSppTextWidth(formatSppShardTag(row.shard), 10) + 14)
          : 0;
      contentWidth = Math.max(
        contentWidth,
        estimateSppTextWidth(displaySppCell(row.cells[dataCol], locale), 13) +
          Math.max(inlineBadgeExtra, tagExtra),
      );
    }
    return Math.min(
      210,
      Math.max(MIN_TABLE_COL_WIDTH, Math.ceil(contentWidth + horizontalPadding)),
    );
  });

  const naturalTotal = widths.reduce((sum, width) => sum + width, 0);
  const usable = Math.max(220, availableWidth);

  if (naturalTotal <= usable) {
    const extra = usable - naturalTotal;
    let used = 0;
    const expanded = widths.map((width, index) => {
      if (index === widths.length - 1) {
        return Math.max(40, Math.round(usable - used));
      }
      const next = Math.round(width + (extra * width) / naturalTotal);
      used += next;
      return next;
    });
    return {widths: expanded, totalWidth: usable, overflow: false, numericCols};
  }

  return {
    widths,
    totalWidth: naturalTotal,
    overflow: true,
    numericCols,
  };
}

function AllTableBlock({
  block,
  showSourceHeader,
  palette,
  locale,
  t,
  shardColorMap,
  allShards,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppAggregatedTableBlock;
  showSourceHeader: boolean;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const embedShardInFirstCol = block.roomCol === 0 && block.cols.length > 0;
  const shardColLabel = t('spp.panel.shardCol');
  const displayCols = useMemo(
    () => (embedShardInFirstCol ? block.cols : [shardColLabel, ...block.cols]),
    [block.cols, embedShardInFirstCol, shardColLabel],
  );
  const layoutWidth = measuredWidth > 0 ? measuredWidth : Math.max(220, availableWidth);
  const layout = useMemo(
    () =>
      analyzeAllSppTable(
        block,
        embedShardInFirstCol,
        displayCols,
        locale,
        layoutWidth,
        shardColLabel,
      ),
    [block, displayCols, embedShardInFirstCol, layoutWidth, locale, shardColLabel],
  );
  const headerBackground =
    palette.appearance === 'dark' ? TABLE_HEADER_TINT_DARK : TABLE_HEADER_TINT_LIGHT;

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) {
      setMeasuredWidth(prev => (Math.abs(prev - nextWidth) > 0.5 ? nextWidth : prev));
    }
  }, []);

  return (
    <View style={styles.tableBlock} onLayout={handleLayout}>
      {showSourceHeader && block.sourceShards.length > 0 ? (
        <View
          style={[
            styles.tableSourceStrip,
            {
              backgroundColor: headerBackground,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: palette.separator,
            },
          ]}>
          {block.sourceShards.map(s => (
            <ShardTagBadge
              key={s}
              shard={s}
              shardColorMap={shardColorMap}
              allShards={allShards}
              palette={palette}
            />
          ))}
        </View>
      ) : null}
      <ScrollView
        horizontal
        scrollEnabled={layout.overflow}
        showsHorizontalScrollIndicator={false}
        bounces={false}
        contentContainerStyle={{width: layout.totalWidth}}>
        <View style={{width: layout.totalWidth}}>
          <View
            style={[
              styles.tableHeaderRow,
              {
                backgroundColor: headerBackground,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: palette.separator,
              },
            ]}>
            {displayCols.map((col, dc) => (
              <View
                key={dc}
                style={[
                  styles.tableHeaderCell,
                  {width: layout.widths[dc]},
                  dc === 0 && styles.tableCellFirst,
                  dc === displayCols.length - 1 && styles.tableCellLast,
                  layout.numericCols[dc] && styles.tableCellRight,
                ]}>
                <Text
                  style={[
                    styles.tableHeaderText,
                    {color: palette.textMuted},
                    layout.numericCols[dc] && styles.tableTextNumeric,
                  ]}
                  numberOfLines={1}>
                  {col}
                </Text>
              </View>
            ))}
          </View>
          {block.rows.map((row, r) => (
            <View
              key={`${row.shard}-${r}`}
              style={[
                styles.tableRow,
                r > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: palette.separator,
                },
              ]}>
              {displayCols.map((_, dc) => {
                if (!embedShardInFirstCol && dc === 0) {
                  return (
                    <View
                      key={dc}
                      style={[
                        styles.tableCell,
                        styles.tableCellFirst,
                        {width: layout.widths[0], alignItems: 'flex-start'},
                      ]}>
                      <ShardTagBadge
                        shard={row.shard}
                        shardColorMap={shardColorMap}
                        allShards={allShards}
                        palette={palette}
                      />
                    </View>
                  );
                }

                const dataCol = embedShardInFirstCol ? dc : dc - 1;
                const cell = row.cells[dataCol];
                const effectiveRoomCol = row.roomCol ?? block.roomCol;
                const isRoomCol = effectiveRoomCol === dataCol;
                const roomValue = isRoomCol && typeof cell === 'string' ? cell : null;
                const jump = roomValue ? canNavigateRoom(roomValue) : false;
                const text = displaySppCell(cell, locale);
                const numeric = layout.numericCols[dc] || typeof cell === 'number';
                const textEl = (
                  <Text
                    style={[
                      styles.tableCellText,
                      embedShardInFirstCol && dc === 0 && styles.allFlexValue,
                      {color: jump ? palette.accent : palette.textPrimary},
                      numeric && styles.tableTextNumeric,
                    ]}
                    numberOfLines={1}>
                    {text}
                  </Text>
                );
                const cellContent =
                  embedShardInFirstCol && dc === 0 ? (
                    <View style={styles.tableEmbeddedFirstCell}>
                      <ShardTagBadge
                        shard={row.shard}
                        shardColorMap={shardColorMap}
                        allShards={allShards}
                        palette={palette}
                      />
                      {textEl}
                    </View>
                  ) : (
                    textEl
                  );

                return (
                  <View
                    key={dc}
                    style={[
                      styles.tableCell,
                      {width: layout.widths[dc]},
                      dc === 0 && styles.tableCellFirst,
                      dc === displayCols.length - 1 && styles.tableCellLast,
                      numeric && styles.tableCellRight,
                    ]}>
                    {jump && roomValue ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('spp.panel.roomA11y', {room: roomValue})}
                        hitSlop={6}
                        onPress={() => onRoomPress(roomValue, row.shard)}
                        style={({pressed}) => [pressed && {opacity: 0.6}]}>
                        {cellContent}
                      </Pressable>
                    ) : (
                      cellContent
                    )}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function AllBarBlock({
  block,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppBarBlock & {shard: string};
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  const tone = toneColor(block.tone ?? 'info', palette);
  const ratio = computeSppBarRatio(block.value, block.max);
  const pct = Math.round(ratio * 100);
  const rightText = block.text ?? `${pct}%`;
  const jump = Boolean(block.room) && canNavigateRoom(block.room);
  const body = (
    <View style={styles.barBlock}>
      <View style={styles.barHeadRow}>
        <View style={styles.barLabelWrap}>
          <ShardTagBadge
            shard={block.shard}
            shardColorMap={shardColorMap}
            allShards={allShards}
            palette={palette}
          />
          <Text style={[styles.barLabel, {color: palette.textPrimary}]} numberOfLines={1}>
            {block.label}
          </Text>
          {block.room ? (
            <View style={[styles.roomTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.roomTagText, {color: palette.accent}]} numberOfLines={1}>
                {block.room}
              </Text>
              {jump ? (
                <AppIcon
                  sf="chevron.right"
                  size={9}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={10} color={palette.accent} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
        <Text style={[styles.barRightText, {color: palette.textPrimary}]} numberOfLines={1}>
          {rightText}
        </Text>
      </View>
      <ProgressBar percent={ratio * 100} color={tone} height={5} />
    </View>
  );
  return jump ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('spp.panel.roomA11y', {room: block.room ?? ''})}
      onPress={() => onRoomPress(block.room, block.shard)}
      style={({pressed}) => [pressed && {backgroundColor: palette.bgPressed}]}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

function AllTextBlock({
  block,
  palette,
  t,
  shardColorMap,
  allShards,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppTextBlock & {shard: string};
  palette: ThemePalette;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  const jump = canNavigateRoom(block.room);
  const showIcon = block.tone === 'warn' || block.tone === 'err';
  const body = (
    <View style={styles.textBlock}>
      <View style={styles.textRow}>
        <View style={styles.textShardWrap}>
          <ShardTagBadge
            shard={block.shard}
            shardColorMap={shardColorMap}
            allShards={allShards}
            palette={palette}
          />
        </View>
        {showIcon && block.tone ? (
          <View style={styles.textIcon}>
            <AlertIcon
              tone={block.tone}
              color={toneColor(block.tone, palette)}
              size={15}
            />
          </View>
        ) : null}
        <Text
          style={[
            styles.blockText,
            {color: showIcon ? palette.textPrimary : palette.textSecondary},
          ]}>
          {block.text}
        </Text>
      </View>
      {block.room ? (
        <View style={styles.textRoomRow}>
          <Text
            style={[
              styles.textRoom,
              {color: jump ? palette.accent : palette.textSecondary},
            ]}
            numberOfLines={1}>
            {block.room}
          </Text>
          {jump ? (
            <AppIcon
              sf="chevron.right"
              size={10}
              weight="semibold"
              color={palette.accent}
              fallback={<ChevronRight size={12} color={palette.accent} />}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
  return jump ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('spp.panel.roomA11y', {room: block.room ?? ''})}
      onPress={() => onRoomPress(block.room, block.shard)}
      style={({pressed}) => [pressed && {backgroundColor: palette.bgPressed}]}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

function AllBlockView({
  block,
  activeShardCount,
  showTableSourceHeader,
  palette,
  locale,
  t,
  shardColorMap,
  allShards,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
}: {
  block: SppAggregatedBlock;
  activeShardCount: number;
  showTableSourceHeader: boolean;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
}) {
  switch (block.type) {
    case 'stat':
      return (
        <AllStatBlock
          block={block}
          activeShardCount={activeShardCount}
          palette={palette}
          t={t}
          shardColorMap={shardColorMap}
          allShards={allShards}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'list':
      return (
        <AllListBlock
          block={block}
          activeShardCount={activeShardCount}
          palette={palette}
          t={t}
          shardColorMap={shardColorMap}
          allShards={allShards}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'table':
      return (
        <AllTableBlock
          block={block}
          showSourceHeader={showTableSourceHeader}
          palette={palette}
          locale={locale}
          t={t}
          shardColorMap={shardColorMap}
          allShards={allShards}
          availableWidth={availableWidth}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'bar':
      return (
        <AllBarBlock
          block={block}
          palette={palette}
          t={t}
          shardColorMap={shardColorMap}
          allShards={allShards}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
    case 'text':
      return (
        <AllTextBlock
          block={block}
          palette={palette}
          t={t}
          shardColorMap={shardColorMap}
          allShards={allShards}
          canNavigateRoom={canNavigateRoom}
          onRoomPress={onRoomPress}
        />
      );
  }
}

function AllCardSection({
  card,
  activeShardCount,
  palette,
  locale,
  t,
  shardColorMap,
  allShards,
  availableWidth,
  canNavigateRoom,
  onRoomPress,
  meta,
}: {
  card: SppAggregatedCard;
  activeShardCount: number;
  palette: ThemePalette;
  locale: SupportedLocale;
  t: TFunction;
  shardColorMap: Record<string, string>;
  allShards: readonly string[];
  availableWidth: number;
  canNavigateRoom: (room: unknown) => boolean;
  onRoomPress: (room: unknown, shard?: string) => void;
  meta?: React.ReactNode;
}) {
  const tableCount = useMemo(
    () => card.blocks.filter(b => b.type === 'table').length,
    [card.blocks],
  );
  const trailing = (
    <View style={styles.allCardTrailingRow}>
      {card.scope === 'account' ? (
        <View style={[styles.scopeBadge, {backgroundColor: palette.accentSoft}]}>
          <Text style={[styles.scopeBadgeText, {color: palette.accent}]} numberOfLines={1}>
            {t('spp.panel.scopeAccount')}
          </Text>
        </View>
      ) : card.sourceShards.length === 1 ? (
        <ShardTagBadge
          shard={card.sourceShards[0]}
          shardColorMap={shardColorMap}
          allShards={allShards}
          palette={palette}
        />
      ) : null}
      {card.badge ? (
        <View style={[styles.cardBadge, {backgroundColor: palette.bgMuted}]}>
          <Text
            style={[styles.cardBadgeText, {color: palette.textSecondary}]}
            numberOfLines={1}>
            {card.badge}
          </Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.sectionBlock}>
      <SectionHeader
        title={card.title}
        tone={card.tone}
        meta={meta}
        trailing={trailing}
        palette={palette}
      />
      <View style={[styles.groupCard, {backgroundColor: palette.bgCard}]}>
        {card.blocks.length === 0 ? (
          <Text style={[styles.emptyBlockText, {color: palette.textMuted}]}>—</Text>
        ) : (
          card.blocks.map((block, index) => (
            <React.Fragment key={index}>
              {index > 0 ? (
                <View
                  style={[styles.blockSeparator, {backgroundColor: palette.separator}]}
                />
              ) : null}
              <AllBlockView
                block={block}
                activeShardCount={activeShardCount}
                showTableSourceHeader={tableCount > 1}
                palette={palette}
                locale={locale}
                t={t}
                shardColorMap={shardColorMap}
                allShards={allShards}
                availableWidth={availableWidth}
                canNavigateRoom={canNavigateRoom}
                onRoomPress={onRoomPress}
              />
            </React.Fragment>
          ))
        )}
      </View>
    </View>
  );
}

export function SppPanelView() {
  const {palette} = useTheme();
  const {t, locale, compactNumberStylePreference: compactStyle} = useAppTranslation();
  const router = useRouter();
  const {width: screenWidth} = useWindowDimensions();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const enabled = useSppPanelStore(s => s.enabled);
  const segment = useSppPanelStore(s => s.segment);
  const viewMode = useSppPanelStore(s => s.viewMode);
  const setViewMode = useSppPanelStore(s => s.setViewMode);
  const snapshots = useSppPanelStore(s => s.snapshots);
  const loadingKeys = useSppPanelStore(s => s.loadingKeys);
  const allBatchLoading = useSppPanelStore(s => s.allBatchLoading);
  const allBatchRateLimited = useSppPanelStore(s => s.allBatchRateLimited);
  const allBatchError = useSppPanelStore(s => s.allBatchError);

  const overview = useOverviewStore(s => s.overview);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const sharedShard = useMarketStore(s => s.selectedShard);

  const accountKey = resolveAccountBucketKey(mode, activeProfileId);
  const currentShard = sharedShard?.trim() || defaultShard || 'shard0';

  const availableShards = useMemo(
    () =>
      collectAvailableSppShards({
        overview,
        shardLiveStates,
        defaultShard,
        extraShards: [currentShard],
      }),
    [currentShard, defaultShard, overview, shardLiveStates],
  );
  const availableShardsKey = availableShards.join('|');
  const availableShardsRef = useRef(availableShards);
  availableShardsRef.current = availableShards;

  const isAllMode = availableShards.length >= 2 && viewMode === 'all';

  const shardColorMap = useMemo(
    () => buildShardColorMap(availableShards, palette.appearance),
    [availableShards, palette.appearance],
  );

  // Order pills cleanly when multiple Shards exist: active SPP Shards first,
  // unprobed/errored Shards next, known empty/non-SPP Shards last.
  const orderedPillShards = useMemo(() => {
    if (availableShards.length < 2) return availableShards;
    const rankOf = (shard: string) => {
      const snap = snapshots[buildSppSnapshotKey(serverUrl, shard, segment)];
      if (snap?.parse?.status === 'ok' && snap.parse.payload !== null) return 0;
      if (snap?.parse && snap.parse.status !== 'ok') return 2;
      return 1;
    };
    return [...availableShards].sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      return compareShardName(a, b);
    });
  }, [availableShards, segment, serverUrl, snapshots]);

  const currentTick = useMemo(() => {
    const fromOverview = overview?.shardTimes?.[currentShard];
    if (typeof fromOverview === 'number' && Number.isFinite(fromOverview)) {
      return fromOverview;
    }
    const live = shardLiveStates.find(state => state.shard === currentShard);
    return typeof live?.gameTick === 'number' && Number.isFinite(live.gameTick)
      ? live.gameTick
      : null;
  }, [currentShard, overview?.shardTimes, shardLiveStates]);

  const shardTicks = useMemo(() => {
    const map: Record<string, number> = {};
    for (const live of shardLiveStates) {
      if (typeof live.gameTick === 'number' && Number.isFinite(live.gameTick)) {
        map[live.shard] = live.gameTick;
      }
    }
    if (overview?.shardTimes) {
      for (const [shard, tick] of Object.entries(overview.shardTimes)) {
        if (typeof tick === 'number' && Number.isFinite(tick)) {
          map[shard] = tick;
        }
      }
    }
    return map;
  }, [overview?.shardTimes, shardLiveStates]);

  const currentTickRef = useRef<number | null>(currentTick);
  currentTickRef.current = currentTick;
  const shardTicksRef = useRef<Record<string, number>>(shardTicks);
  shardTicksRef.current = shardTicks;

  const localeRef = useRef(locale);
  localeRef.current = locale;
  const demoLocaleRef = useRef(locale);

  // Keep request identity independent of live tick pushes and locale so the
  // fetch effect only runs on mount / shard / viewMode / segment / account changes.
  const requestParams = useMemo(
    () => ({
      mode,
      profileId: activeProfileId,
      serverUrl,
      token: token ?? null,
      defaultShard,
    }),
    [activeProfileId, defaultShard, mode, serverUrl, token],
  );

  const snapshotKey = buildSppSnapshotKey(serverUrl, currentShard, segment);
  const snapshot = snapshots[snapshotKey];

  useEffect(() => {
    if (!enabled || mode === 'unauthenticated') return;
    const store = useSppPanelStore.getState();
    if (isAllMode) {
      void store.fetchAllShards(
        {
          ...requestParams,
          demoShardTicks: shardTicksRef.current,
          demoLocale: localeRef.current,
        },
        availableShardsRef.current,
        {force: mode === 'demo'},
      );
      return;
    }
    void store.fetchSegment(
      {
        ...requestParams,
        demoTick: currentTickRef.current,
        demoLocale: localeRef.current,
      },
      {shard: currentShard, force: mode === 'demo'},
    );
  }, [availableShardsKey, currentShard, enabled, isAllMode, mode, requestParams, segment]);

  // Demo Mode only: rebuild local snapshot(s) immediately when locale changes.
  // Live mode never refetches over HTTP for a locale switch.
  useEffect(() => {
    const prevLocale = demoLocaleRef.current;
    demoLocaleRef.current = locale;
    if (prevLocale === locale) return;
    if (!enabled || mode !== 'demo') return;
    const store = useSppPanelStore.getState();
    if (isAllMode) {
      void store.fetchAllShards(
        {
          ...requestParams,
          demoShardTicks: shardTicksRef.current,
          demoLocale: locale,
        },
        availableShardsRef.current,
        {force: true},
      );
      return;
    }
    void store.fetchSegment(
      {
        ...requestParams,
        demoTick: currentTickRef.current,
        demoLocale: locale,
      },
      {shard: currentShard, force: true},
    );
  }, [availableShardsKey, currentShard, enabled, isAllMode, locale, mode, requestParams, segment]);

  const handleSelectAll = useCallback(() => {
    if (viewMode === 'all') return;
    void Haptics.selectionAsync();
    // Never mutate sharedShard when returning to All view.
    setViewMode('all');
  }, [setViewMode, viewMode]);

  const handleSelectShard = useCallback(
    (shard: string) => {
      if (!accountKey) return;
      if (!isAllMode && shard === currentShard) return;
      void Haptics.selectionAsync();
      if (isAllMode) {
        setViewMode('shard');
      }
      if (shard !== currentShard) {
        setSharedActiveShard(accountKey, shard, {manual: true});
      }
    },
    [accountKey, currentShard, isAllMode, setViewMode],
  );

  const handleOpenSettings = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/bot-panel-settings');
  }, [router]);

  const navigateToRoom = useCallback(
    (room: unknown, targetShard?: string) => {
      const auth = useAuthStore.getState();
      if (auth.mode === 'unauthenticated') return;
      const normalized = String(room ?? '').trim().toUpperCase();
      if (!isValidRoomName(normalized)) return;
      const resolvedShard = targetShard?.trim() || currentShard;
      void Haptics.selectionAsync();
      router.push({
        pathname: '/room/[roomName]',
        params: {roomName: normalized, shard: resolvedShard},
      });
    },
    [currentShard, router],
  );

  const canNavigateRoom = useCallback(
    (room: unknown) => {
      if (mode === 'unauthenticated') return false;
      const normalized = String(room ?? '').trim().toUpperCase();
      return isValidRoomName(normalized);
    },
    [mode],
  );

  const allSnapshotInputs = useMemo<SppShardSnapshotInput[]>(
    () =>
      availableShards.map(shard => {
        const snap = snapshots[buildSppSnapshotKey(serverUrl, shard, segment)];
        return {
          shard,
          parse: snap?.parse ?? null,
          fetchedAt: snap?.fetchedAt ?? null,
          error: snap?.error ?? null,
          errorStatus: snap?.errorStatus ?? null,
          errorAt: snap?.errorAt ?? null,
        };
      }),
    [availableShards, segment, serverUrl, snapshots],
  );

  const aggregated = useMemo(
    () =>
      isAllMode
        ? aggregateSppShards(allSnapshotInputs, {
            locale,
            compactStyle,
            shardTicks,
          })
        : null,
    [allSnapshotInputs, compactStyle, isAllMode, locale, shardTicks],
  );

  if (!enabled) return null;

  const availableWidth = Math.max(0, screenWidth - SPACING.lg * 2);

  let banner: React.ReactNode = null;
  let content: React.ReactNode = null;

  if (isAllMode && aggregated) {
    const anyLoading =
      allBatchLoading ||
      availableShards.some(s => loadingKeys[buildSppSnapshotKey(serverUrl, s, segment)]);
    const anyProbed = availableShards.some(
      s => Boolean(snapshots[buildSppSnapshotKey(serverUrl, s, segment)]),
    );

    if (allBatchRateLimited && aggregated.activeShards.length > 0) {
      banner = (
        <View style={[styles.errorStrip, {backgroundColor: palette.warningSoft}]}>
          <Text style={[styles.errorStripText, {color: palette.warning}]}>
            {t('spp.panel.allRateLimitedBanner')}
          </Text>
        </View>
      );
    } else if (
      (allBatchError || aggregated.failedShards.length > 0 || aggregated.cachedShards.length > 0) &&
      aggregated.activeShards.length > 0
    ) {
      const failedCount =
        new Set([
          ...aggregated.failedShards.map(s => s.shard),
          ...aggregated.cachedShards.map(s => s.shard),
        ]).size || 1;
      banner = (
        <View style={[styles.errorStrip, {backgroundColor: palette.warningSoft}]}>
          <Text style={[styles.errorStripText, {color: palette.warning}]}>
            {t('spp.panel.allPartialErrorBanner', {count: failedCount})}
          </Text>
        </View>
      );
    }

    if (aggregated.activeShards.length === 0) {
      const hasConfirmedInactive = aggregated.inactiveShards.some(
        s => s.status !== 'pending',
      );
      if (anyLoading || !anyProbed) {
        content = (
          <View style={[styles.loadingCard, {backgroundColor: palette.bgCard}]}>
            <ActivityIndicator size="small" color={palette.accent} />
            <Text style={[styles.noticeDesc, {color: palette.textSecondary}]}>
              {t('spp.panel.loading')}
            </Text>
          </View>
        );
      } else if (
        (aggregated.failedShards.length > 0 || allBatchRateLimited) &&
        !hasConfirmedInactive
      ) {
        const has429 =
          allBatchRateLimited ||
          aggregated.failedShards.some(f => f.errorStatus === 429);
        content = (
          <PanelNotice
            title={
              has429 ? t('spp.settings.statusRateLimited') : t('spp.panel.allAllFailedTitle')
            }
            desc={allBatchError ?? aggregated.failedShards[0]?.error ?? undefined}
            actionLabel={t('spp.panel.goSettings')}
            onAction={handleOpenSettings}
            palette={palette}
          />
        );
      } else {
        content = (
          <PanelNotice
            title={t('spp.panel.allEmptyTitle')}
            desc={t('spp.panel.allEmptyDesc', {segment})}
            actionLabel={t('spp.panel.goSettings')}
            onAction={handleOpenSettings}
            palette={palette}
          />
        );
      }
    } else {
      const hasAllSys = aggregated.sys !== null;
      const hasAllAlerts = aggregated.alerts.length > 0;
      const hasAllCards = aggregated.cards.length > 0;
      const hasAllContent = hasAllSys || hasAllAlerts || hasAllCards;
      const allFirstSection: 'sys' | 'alerts' | 'cards' | null = hasAllSys
        ? 'sys'
        : hasAllAlerts
          ? 'alerts'
          : hasAllCards
            ? 'cards'
            : null;
      const allMeta = (
        <AllPanelMeta
          aggregated={aggregated}
          totalShards={availableShards.length}
          palette={palette}
          t={t}
        />
      );
      content = (
        <View style={styles.panelSections}>
          {hasAllSys && aggregated.sys ? (
            <AllSysSection
              sys={aggregated.sys}
              palette={palette}
              locale={locale}
              t={t}
              shardColorMap={shardColorMap}
              allShards={availableShards}
              meta={allFirstSection === 'sys' ? allMeta : undefined}
            />
          ) : null}
          {hasAllAlerts ? (
            <AllAlertsSection
              alerts={aggregated.alerts}
              palette={palette}
              t={t}
              shardColorMap={shardColorMap}
              allShards={availableShards}
              meta={allFirstSection === 'alerts' ? allMeta : undefined}
              canNavigateRoom={canNavigateRoom}
              onRoomPress={navigateToRoom}
            />
          ) : null}
          {hasAllCards
            ? aggregated.cards.map((card, cardIndex) => (
                <AllCardSection
                  key={card.key}
                  card={card}
                  activeShardCount={aggregated.activeShards.length}
                  palette={palette}
                  locale={locale}
                  t={t}
                  shardColorMap={shardColorMap}
                  allShards={availableShards}
                  availableWidth={availableWidth}
                  canNavigateRoom={canNavigateRoom}
                  onRoomPress={navigateToRoom}
                  meta={allFirstSection === 'cards' && cardIndex === 0 ? allMeta : undefined}
                />
              ))
            : null}
          {!hasAllContent ? (
            <>
              <View style={styles.standaloneMetaRow}>{allMeta}</View>
              <PanelNotice
                title={t('spp.panel.noAlertsOrCards')}
                actionLabel={t('spp.panel.goSettings')}
                onAction={handleOpenSettings}
                palette={palette}
              />
            </>
          ) : null}
        </View>
      );
    }
  } else {
    const parse = snapshot?.parse ?? null;
    const payload: SppPayload | null = parse?.status === 'ok' ? parse.payload : null;
    const staleness = payload ? computeSppStaleness(payload.t, currentTick) : null;
    const cachedError = snapshot?.error ?? null;
    const hasAlertItems = (payload?.alerts?.length ?? 0) > 0;
    const hasCards = (payload?.cards?.length ?? 0) > 0;
    const hasSys = Boolean(payload?.sys);
    const hasContent = hasSys || hasAlertItems || hasCards;
    const firstSection: 'sys' | 'alerts' | 'cards' | null = payload
      ? hasSys
        ? 'sys'
        : hasAlertItems
          ? 'alerts'
          : hasCards
            ? 'cards'
            : null
      : null;
    const meta = payload ? (
      <PanelMeta
        payload={payload}
        staleness={staleness}
        cached={Boolean(cachedError)}
        palette={palette}
        t={t}
      />
    ) : null;

    if (cachedError && snapshot?.parse) {
      banner = (
        <View style={[styles.errorStrip, {backgroundColor: palette.warningSoft}]}>
          <Text style={[styles.errorStripText, {color: palette.warning}]}>
            {t('spp.panel.refreshFailed', {message: cachedError})}
          </Text>
        </View>
      );
    }

    if (!snapshot) {
      content = (
        <View style={[styles.loadingCard, {backgroundColor: palette.bgCard}]}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text style={[styles.noticeDesc, {color: palette.textSecondary}]}>
            {t('spp.panel.loading')}
          </Text>
        </View>
      );
    } else if (snapshot.error && !snapshot.parse) {
      const statusLabel =
        snapshot.errorStatus === 429
          ? t('spp.settings.statusRateLimited')
          : t('spp.settings.statusNetworkFailed');
      content = (
        <PanelNotice
          title={statusLabel}
          desc={snapshot.error}
          actionLabel={t('spp.panel.goSettings')}
          onAction={handleOpenSettings}
          palette={palette}
        />
      );
    } else if (parse && parse.status === 'ok' && payload) {
      content = (
        <View style={styles.panelSections}>
          {payload.sys ? (
            <SysSection
              sys={payload.sys}
              palette={palette}
              locale={locale}
              t={t}
              meta={firstSection === 'sys' ? meta : undefined}
            />
          ) : null}
          {hasAlertItems && payload.alerts ? (
            <AlertsSection
              alerts={payload.alerts}
              palette={palette}
              t={t}
              meta={firstSection === 'alerts' ? meta : undefined}
              canNavigateRoom={canNavigateRoom}
              onRoomPress={room => navigateToRoom(room, currentShard)}
            />
          ) : null}
          {hasCards && payload.cards
            ? payload.cards.map((card, cardIndex) => (
                <CardSection
                  key={card.id ?? `spp-card-${cardIndex}`}
                  card={card}
                  palette={palette}
                  locale={locale}
                  compactStyle={compactStyle}
                  t={t}
                  availableWidth={availableWidth}
                  canNavigateRoom={canNavigateRoom}
                  onRoomPress={room => navigateToRoom(room, currentShard)}
                  meta={firstSection === 'cards' && cardIndex === 0 ? meta : undefined}
                />
              ))
            : null}
          {!hasContent ? (
            <>
              <View style={styles.standaloneMetaRow}>{meta}</View>
              <PanelNotice
                title={t('spp.panel.noCards')}
                actionLabel={t('spp.panel.goSettings')}
                onAction={handleOpenSettings}
                palette={palette}
              />
            </>
          ) : null}
        </View>
      );
    } else if (parse) {
      const info = describePanelStatus(parse.status, segment, currentShard, t);
      content = (
        <PanelNotice
          title={info.title}
          desc={info.desc}
          actionLabel={t('spp.panel.goSettings')}
          onAction={handleOpenSettings}
          palette={palette}
        />
      );
    }
  }

  return (
    <View style={styles.root}>
      <View style={styles.controlBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.shardScroll}
          contentContainerStyle={styles.shardPills}>
          {availableShards.length >= 2 ? (
            <Pressable
              key="__all__"
              accessibilityRole="button"
              accessibilityState={{selected: isAllMode}}
              accessibilityLabel={t('spp.panel.allSwitcherA11y')}
              hitSlop={4}
              onPress={handleSelectAll}
              style={({pressed}) => [
                styles.shardPill,
                {
                  backgroundColor: isAllMode ? palette.accentSoft : palette.bgMuted,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}>
              <Text
                style={[
                  styles.shardPillText,
                  {color: isAllMode ? palette.accent : palette.textSecondary},
                  isAllMode && styles.shardPillTextActive,
                ]}
                numberOfLines={1}>
                {t('spp.panel.allShards')}
              </Text>
            </Pressable>
          ) : null}
          {orderedPillShards.map(shard => {
            const active = !isAllMode && shard === currentShard;
            const snap = snapshots[buildSppSnapshotKey(serverUrl, shard, segment)];
            const hasValidPayload =
              snap?.parse?.status === 'ok' && snap.parse.payload !== null;
            const knownInactive =
              availableShards.length >= 2 &&
              Boolean(snap?.parse) &&
              snap?.parse?.status !== 'ok';
            const activeColor = getShardColor(shard, palette.appearance, shardColorMap);
            const activeSoft = getShardSoftColor(
              shard,
              palette.appearance,
              availableShards,
            );
            return (
              <Pressable
                key={shard}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                accessibilityLabel={t('spp.panel.shardSwitcherA11y', {shard})}
                hitSlop={4}
                onPress={() => handleSelectShard(shard)}
                style={({pressed}) => [
                  styles.shardPill,
                  {
                    backgroundColor: active ? activeSoft : palette.bgMuted,
                    opacity: pressed ? 0.65 : knownInactive && !active ? 0.58 : 1,
                  },
                ]}>
                {availableShards.length >= 2 && hasValidPayload ? (
                  <View
                    style={[
                      styles.shardPillDot,
                      {backgroundColor: activeColor},
                    ]}
                  />
                ) : null}
                <Text
                  style={[
                    styles.shardPillText,
                    {
                      color: active
                        ? activeColor
                        : knownInactive
                          ? palette.textMuted
                          : palette.textSecondary,
                    },
                    active && styles.shardPillTextActive,
                  ]}
                  numberOfLines={1}>
                  {shard}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={[styles.controlDivider, {backgroundColor: palette.separator}]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('spp.panel.settingsA11y')}
          hitSlop={6}
          onPress={handleOpenSettings}
          style={({pressed}) => [styles.settingsEntry, {opacity: pressed ? 0.55 : 1}]}>
          <Text
            style={[styles.settingsEntryText, {color: palette.textSecondary}]}
            numberOfLines={1}>
            {t('spp.panel.segmentEntry', {segment})}
          </Text>
          <AppIcon
            sf="gearshape"
            size={14}
            weight="semibold"
            color={palette.accent}
            fallback={<Settings size={15} color={palette.accent} />}
          />
        </Pressable>
      </View>

      {banner}

      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 14,
    paddingBottom: SPACING.lg,
  },
  controlBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 30,
  },
  shardScroll: {
    flex: 1,
  },
  shardPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 2,
  },
  shardPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  shardPillDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    flexShrink: 0,
  },
  shardPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  shardPillTextActive: {
    fontWeight: '700',
  },
  controlDivider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
  },
  settingsEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    flexShrink: 0,
  },
  settingsEntryText: {
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  errorStrip: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  errorStripText: {
    ...TYPOGRAPHY.footnote,
  },
  panelSections: {
    gap: 18,
  },
  sectionBlock: {
    gap: SPACING.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xs,
    gap: SPACING.sm,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  sectionHeaderText: {
    ...TYPOGRAPHY.sectionHeader,
    flexShrink: 1,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  sectionToneDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  sectionHeaderMeta: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  metaInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  metaText: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  metaSeparator: {
    ...TYPOGRAPHY.caption,
  },
  metaStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  metaDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  metaStatusText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  standaloneMetaRow: {
    paddingHorizontal: SPACING.xs,
  },
  groupCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  cardBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  cardBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  blockSeparator: {
    height: StyleSheet.hairlineWidth,
  },
  insetSeparator: {
    height: StyleSheet.hairlineWidth,
  },
  alertSeparator: {
    marginLeft: 42,
  },
  listSeparator: {
    marginLeft: SPACING.lg,
  },
  emptyBlockText: {
    padding: SPACING.lg,
    fontSize: 14,
  },
  sysCard: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  sysDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'center',
    height: 28,
  },
  sysCell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 14,
    gap: 5,
  },
  sysLabel: {
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  sysValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    maxWidth: '100%',
  },
  sysValue: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  sysUnit: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    marginLeft: 1,
    flexShrink: 0,
  },
  alertRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  alertRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  alertIcon: {
    width: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
  },
  alertRoomWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  alertRoom: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  statGrid: {},
  statRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  statGridCell: {
    flex: 1,
    minWidth: 0,
  },
  statPressable: {
    flex: 1,
  },
  statCellInner: {
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 3,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
    lineHeight: 24,
    fontVariant: ['tabular-nums'],
  },
  statFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginTop: 2,
  },
  statDelta: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statRoomWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 1,
  },
  statRoom: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  barBlock: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
    gap: 8,
  },
  barHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  barLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  barLabel: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 1,
  },
  barRightText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  roomTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  roomTagText: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  listBlock: {},
  listRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
  },
  listRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  listLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '500',
  },
  listRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
    maxWidth: '62%',
  },
  listValue: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  tableBlock: {
    width: '100%',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tableHeaderCell: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tableCell: {
    paddingHorizontal: 8,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  tableCellFirst: {
    paddingLeft: SPACING.lg,
  },
  tableCellLast: {
    paddingRight: SPACING.lg,
  },
  tableCellRight: {
    alignItems: 'flex-end',
  },
  tableHeaderText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  tableCellText: {
    fontSize: 13,
    fontWeight: '500',
  },
  tableTextNumeric: {
    fontVariant: ['tabular-nums'],
    fontFamily: MONO_FONT,
    textAlign: 'right',
  },
  textBlock: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: 8,
  },
  textRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  textIcon: {
    paddingTop: 2,
  },
  blockText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  textRoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  textRoom: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  noticeCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
  },
  noticeBody: {
    gap: SPACING.sm,
  },
  noticeTitle: {
    ...TYPOGRAPHY.headline,
    fontSize: 16,
  },
  noticeDesc: {
    ...TYPOGRAPHY.footnote,
  },
  noticeBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  noticeBtnText: {
    ...TYPOGRAPHY.footnote,
    fontWeight: '600',
  },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
  },
  shardTagBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  shardTagText: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  allCardTrailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  scopeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  scopeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  sysShardRows: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    gap: 7,
  },
  sysShardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sysShardBadgeSlot: {
    minWidth: 34,
    alignItems: 'flex-start',
    flexShrink: 0,
  },
  sysShardCpuWrap: {
    flex: 1,
    minWidth: 0,
  },
  sysShardCpuText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sysShardBucketText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 0,
  },
  allStatLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  allFlexLabel: {
    flex: 1,
    minWidth: 0,
  },
  allBadgeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  allIdenticalBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
  },
  allStatFootDelta: {
    flexShrink: 1,
  },
  aggOpTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    flexShrink: 0,
  },
  aggOpText: {
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  allStatEntries: {
    marginTop: 4,
    gap: 3,
  },
  allStatEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  allStatEntryValueMuted: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  allStatEntryRoomWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  allStatPerShardList: {
    marginTop: 4,
    gap: 6,
  },
  allStatPerShardEntry: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  allStatPerShardBadgeSlot: {
    height: 19,
    justifyContent: 'center',
    flexShrink: 0,
  },
  allStatPerShardBody: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  allStatPerShardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 19,
  },
  allStatPerShardValue: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  allStatPerShardDelta: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  allListLeftWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  allListLeftLabel: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 1,
  },
  allListSubStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 7,
  },
  allListSubChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
  },
  allListSubText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  allListSubRoom: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  allListGroupLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  allListMultiRows: {
    gap: 6,
  },
  allListMultiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  allListMultiRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  allListMultiValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  allFlexValue: {
    flex: 1,
    minWidth: 0,
  },
  tableSourceStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 7,
  },
  tableEmbeddedFirstCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  textShardWrap: {
    paddingTop: 2,
    flexShrink: 0,
  },
});
