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
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'regular',
}: SegmentedControlProps<T>) {
  const {palette, isDark} = useTheme();
  const itemMinHeight = size === 'compact' ? 36 : 40;

  return (
    <View style={[styles.track, {backgroundColor: palette.segmentedBg}]}>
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
  item: {
    flex: 1,
    borderRadius: 8.5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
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
  selectedLabel: {
    fontWeight: '600',
  },
  unselectedLabel: {
    fontWeight: '500',
  },
});
