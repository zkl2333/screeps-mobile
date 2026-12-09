import {SymbolView, type SymbolWeight} from 'expo-symbols';
import React from 'react';
import {Platform} from 'react-native';
import type {SFSymbol} from 'sf-symbols-typescript';

interface AppIconProps {
  sf: SFSymbol;
  size?: number;
  color: string;
  weight?: SymbolWeight;
  fallback: React.ReactNode;
}

export function AppIcon({sf, size = 18, color, weight = 'medium', fallback}: AppIconProps) {
  if (Platform.OS !== 'ios') {
    return <>{fallback}</>;
  }

  return (
    <SymbolView
      name={sf}
      size={size}
      tintColor={color}
      weight={weight}
      resizeMode="scaleAspectFit"
      fallback={fallback}
    />
  );
}
