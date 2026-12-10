import React from 'react';
import {Platform, StyleSheet, Text, View} from 'react-native';

import {formatNumber} from '@core/format';
import {getMarketResourceInfo, getResourceVisualBadge} from '@core/market';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export interface ResourceInventoryItem {
  type: string;
  amount: number;
}

interface ResourceInventoryGridProps {
  resources: ResourceInventoryItem[];
  amountMode?: 'full' | 'compact';
  variant?: 'glass' | 'card';
}

function getBadgeTextColor(hexColor: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hexColor.trim());
  if (!m) return '#FFFFFF';
  const r = Number.parseInt(m[1].slice(0, 2), 16);
  const g = Number.parseInt(m[1].slice(2, 4), 16);
  const b = Number.parseInt(m[1].slice(4, 6), 16);
  // Perceived luminance check so light yellow/silver badges use crisp dark ink
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#0F172A' : '#FFFFFF';
}

export function ResourceInventoryGrid({
  resources,
  amountMode = 'full',
  variant = 'glass',
}: ResourceInventoryGridProps) {
  const {palette, isDark, appearance} = useTheme();

  if (resources.length === 0) return null;

  const useTwoColumns = resources.length >= 4;
  const cellBg =
    variant === 'glass'
      ? isDark
        ? 'rgba(255, 255, 255, 0.055)'
        : 'rgba(0, 0, 0, 0.04)'
      : isDark
        ? 'rgba(255, 255, 255, 0.05)'
        : 'rgba(60, 60, 67, 0.045)';
  const cellBorder = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(60, 60, 67, 0.10)';
  const nameColor = isDark ? 'rgba(235, 235, 245, 0.78)' : 'rgba(28, 28, 30, 0.74)';

  const renderCell = (res: ResourceInventoryItem, singleColumn: boolean) => {
    const visual = getResourceVisualBadge(res.type, appearance);
    const info = getMarketResourceInfo(res.type);
    const badgeInk = getBadgeTextColor(visual.tint);
    const symbolFontSize = visual.symbol.length >= 5 ? 8.5 : visual.symbol.length === 4 ? 9 : 9.5;

    return (
      <View
        key={res.type}
        style={[
          styles.cell,
          singleColumn ? styles.cellSingle : styles.cellDouble,
          {backgroundColor: cellBg, borderColor: cellBorder},
        ]}>
        <View
          style={[
            styles.symbolBadge,
            singleColumn ? styles.symbolBadgeWide : styles.symbolBadgeCompact,
            {backgroundColor: visual.tint},
          ]}>
          <Text
            style={[styles.symbolText, {color: badgeInk, fontSize: symbolFontSize}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}>
            {visual.symbol}
          </Text>
        </View>

        <Text style={[styles.nameText, {color: nameColor}]} numberOfLines={1} ellipsizeMode="tail">
          {info.shortName}
        </Text>

        <Text
          style={[styles.amountText, {color: palette.textPrimary}]}
          numberOfLines={1}>
          {formatNumber(res.amount, amountMode)}
        </Text>
      </View>
    );
  };

  if (!useTwoColumns) {
    return (
      <View style={styles.singleColWrap}>
        {resources.map(res => renderCell(res, true))}
      </View>
    );
  }

  const rows: Array<[ResourceInventoryItem, ResourceInventoryItem | null]> = [];
  for (let i = 0; i < resources.length; i += 2) {
    rows.push([resources[i], resources[i + 1] ?? null]);
  }

  return (
    <View style={styles.gridWrap}>
      {rows.map(([left, right]) => (
        <View key={left.type} style={styles.gridRow}>
          {renderCell(left, false)}
          {right ? renderCell(right, false) : <View style={styles.cellSpacer} />}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  singleColWrap: {
    gap: 5,
  },
  gridWrap: {
    gap: 5,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cell: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.sm - 2,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  cellSingle: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 8,
  },
  cellDouble: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 5,
  },
  cellSpacer: {
    flex: 1,
  },
  symbolBadge: {
    height: 18,
    borderRadius: 4,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  symbolBadgeWide: {
    minWidth: 42,
  },
  symbolBadgeCompact: {
    minWidth: 36,
  },
  symbolText: {
    fontWeight: '800',
    fontFamily: MONO_FONT,
    letterSpacing: -0.2,
  },
  nameText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '600',
  },
  amountText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 0,
  },
});
