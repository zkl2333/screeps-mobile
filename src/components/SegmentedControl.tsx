import * as Haptics from 'expo-haptics';
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {useTheme} from '@/theme/useTheme';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'regular' | 'compact';
  /** Size segments to their content instead of stretching equally across the container. */
  fitContent?: boolean;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'regular',
  fitContent = false,
}: SegmentedControlProps<T>) {
  const {palette, isDark} = useTheme();
  const itemMinHeight = size === 'compact' ? 36 : 40;

  return (
    <View style={[styles.track, fitContent && styles.fitTrack, {backgroundColor: palette.segmentedBg}]}>
      {options.map(option => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{selected}}
            onPress={() => {
              if (option.value !== value) {
                void Haptics.selectionAsync();
                onChange(option.value);
              }
            }}
            style={[
              styles.item,
              fitContent ? (size === 'compact' ? styles.fitCompactItem : styles.fitItem) : styles.equalItem,
              {minHeight: itemMinHeight},
              selected && [
                styles.selectedItem,
                {backgroundColor: palette.segmentedActive},
                !isDark && styles.lightShadow,
              ],
            ]}>
            <Text
              style={[
                styles.label,
                fitContent && size === 'compact' && styles.fitCompactLabel,
                selected ? styles.selectedLabel : styles.unselectedLabel,
                {color: selected ? palette.textPrimary : palette.textSecondary},
              ]}
              numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 11,
    borderCurve: 'continuous',
    gap: 2,
  },
  fitTrack: {
    alignSelf: 'flex-start',
  },
  item: {
    borderRadius: 8.5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  equalItem: {
    flex: 1,
  },
  fitItem: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: 10,
    minWidth: 40,
  },
  fitCompactItem: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: 8,
    minWidth: 34,
  },
  selectedItem: {},
  lightShadow: {
    shadowColor: '#000000',
    shadowOpacity: 0.1,
    shadowRadius: 3,
    shadowOffset: {width: 0, height: 1},
    elevation: 2,
  },
  label: {
    fontSize: 13,
  },
  fitCompactLabel: {
    fontSize: 12,
  },
  selectedLabel: {
    fontWeight: '600',
  },
  unselectedLabel: {
    fontWeight: '500',
  },
});
