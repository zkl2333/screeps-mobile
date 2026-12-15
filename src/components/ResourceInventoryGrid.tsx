import * as Haptics from 'expo-haptics';
import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';

import {formatNumber} from '@core/format';
import {getMarketResourceInfo} from '@core/market';
import {ResourceIcon} from '@/components/ResourceIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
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
  onPressResource?: (resourceType: string, amount: number) => void;
}

export function ResourceInventoryGrid({
  resources,
  amountMode = 'full',
  variant = 'glass',
  onPressResource,
}: ResourceInventoryGridProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark} = useTheme();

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
    const info = getMarketResourceInfo(res.type, locale);
    const baseCellStyle = [
      styles.cell,
      singleColumn ? styles.cellSingle : styles.cellDouble,
      {backgroundColor: cellBg, borderColor: cellBorder},
    ];
    const cellContent = (
      <>
        <ResourceIcon resourceType={res.type} size={singleColumn ? 22 : 20} />

        <Text style={[styles.nameText, {color: nameColor}]} numberOfLines={1} ellipsizeMode="tail">
          {info.shortName}
        </Text>

        <Text
          style={[styles.amountText, {color: palette.textPrimary}]}
          numberOfLines={1}>
          {formatNumber(res.amount, amountMode, locale, compactNumberStylePreference)}
        </Text>
      </>
    );

    if (onPressResource) {
      return (
        <Pressable
          key={res.type}
          accessibilityRole="button"
          accessibilityLabel={t('components.inspectorSheet.resourceDetailA11y', {name: info.name})}
          onPress={() => {
            void Haptics.selectionAsync();
            onPressResource(res.type, res.amount);
          }}
          style={({pressed}) => [
            ...baseCellStyle,
            pressed && {
              backgroundColor: palette.bgPressed,
              transform: [{scale: 0.985}],
            },
          ]}>
          {cellContent}
        </Pressable>
      );
    }

    return (
      <View key={res.type} style={baseCellStyle}>
        {cellContent}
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
