import React, {useId} from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  Line,
  LinearGradient,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import {
  getResourceIconSpec,
  hexToRgba,
  resolveThemedColor,
  sanitizeSvgIdPrefix,
  type CompoundIconSpec,
  type CompressedBarIconSpec,
  type CustomGlyphIconSpec,
  type FallbackIconSpec,
  type MineralIconSpec,
  type ResourceIconTheme,
} from '@core/resource-icon-spec';
import {useTheme} from '@/theme/useTheme';

export interface ResourceIconProps {
  resourceType: string;
  size?: number;
  showTierBadge?: boolean;
  appearanceOverride?: ResourceIconTheme;
  style?: StyleProp<ViewStyle>;
}

const COMPRESSED_BAR_OUTER_PATH =
  'M 4.8 7.5 H 35.2 L 38 10.3 V 29.7 L 35.2 32.5 H 4.8 L 2 29.7 V 10.3 Z';

interface IconShellProps {
  size: number;
  color: string;
  isDark: boolean;
  gradId: string;
  extraDefs?: React.ReactNode;
  topAlpha?: number;
  botAlpha?: number;
  borderAlpha?: number;
  rx?: number;
  children: React.ReactNode;
}

function IconShell({
  size,
  color,
  isDark,
  gradId,
  extraDefs,
  topAlpha,
  botAlpha,
  borderAlpha,
  rx = 10.5,
  children,
}: IconShellProps) {
  const resolvedTopAlpha = topAlpha ?? (isDark ? 0.28 : 0.19);
  const resolvedBotAlpha = botAlpha ?? (isDark ? 0.14 : 0.10);
  const resolvedBorderAlpha = borderAlpha ?? (isDark ? 0.42 : 0.30);

  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={color} stopOpacity={resolvedTopAlpha} />
          <Stop offset="100%" stopColor={color} stopOpacity={resolvedBotAlpha} />
        </LinearGradient>
        {extraDefs}
      </Defs>
      <Rect
        x={1}
        y={1}
        width={38}
        height={38}
        rx={rx}
        fill={isDark ? '#13151B' : '#FFFFFF'}
      />
      <Rect
        x={1}
        y={1}
        width={38}
        height={38}
        rx={rx}
        fill={`url(#${gradId})`}
        stroke={hexToRgba(color, resolvedBorderAlpha)}
        strokeWidth={1.25}
      />
      {children}
    </Svg>
  );
}

function renderMineralSvg(spec: MineralIconSpec, size: number, isDark: boolean, uid: string) {
  const c = resolveThemedColor(spec.color, isDark);
  const ringGlow = resolveThemedColor(spec.ringGlow, isDark);
  const gradId = `${uid}_min`;

  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="7" y1="5" x2="33" y2="35" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={c} stopOpacity={isDark ? 0.42 : 0.92} />
          <Stop offset="100%" stopColor={c} stopOpacity={isDark ? 0.18 : 0.78} />
        </LinearGradient>
      </Defs>
      <Circle cx={20} cy={20} r={18} fill={isDark ? '#111319' : c} />
      <Circle
        cx={20}
        cy={20}
        r={18}
        fill={`url(#${gradId})`}
        stroke={ringGlow}
        strokeWidth={2.4}
      />
      {spec.hasDashedInnerRing ? (
        <Circle
          cx={20}
          cy={20}
          r={13.5}
          stroke={isDark ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.55)'}
          strokeWidth={1}
          strokeDasharray={[2.5, 2]}
        />
      ) : null}
      <Path
        d="M9.5 15.5C11.8 10.2 15.6 7.5 20 7.5C24.4 7.5 28.2 10.2 30.5 15.5"
        stroke={`rgba(255,255,255,${isDark ? 0.24 : 0.34})`}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <SvgText
        x={20}
        y={26.2}
        textAnchor="middle"
        fill={isDark ? c : '#FFFFFF'}
        fontSize={18.5}
        fontWeight="900"
        letterSpacing={-0.35}>
        {spec.code}
      </SvgText>
    </Svg>
  );
}

function renderCompoundSvg(spec: CompoundIconSpec, size: number, isDark: boolean, uid: string) {
  const c = resolveThemedColor(spec.color, isDark);
  const gradId = `${uid}_cmp`;
  const len = spec.code.length;
  const fontSize = len >= 5 ? 10.2 : len === 4 ? 11.8 : 15.2;
  const letterSpacing = len >= 5 ? -0.5 : len === 4 ? -0.45 : -0.3;

  const topOpacity = isDark
    ? spec.tier === 'T3'
      ? 0.42
      : spec.tier === 'T2'
        ? 0.34
        : 0.26
    : spec.tier === 'T3'
      ? 0.96
      : 0.88;
  const botOpacity = isDark
    ? spec.tier === 'T3'
      ? 0.2
      : 0.14
    : spec.tier === 'T3'
      ? 0.82
      : 0.72;
  const borderWidth = spec.tier === 'T3' ? 2.1 : spec.tier === 'T2' ? 1.7 : 1.4;
  const yPos = spec.tier === 'T0' ? 25.2 : 25.8;
  const tierBarColor = isDark ? c : '#FFFFFF';
  const t3BarColor = isDark ? '#FF5C77' : '#FFE4E8';

  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={c} stopOpacity={topOpacity} />
          <Stop offset="100%" stopColor={c} stopOpacity={botOpacity} />
        </LinearGradient>
      </Defs>
      <Rect
        x={1.2}
        y={1.2}
        width={37.6}
        height={37.6}
        rx={10.5}
        fill={isDark ? '#12141A' : c}
      />
      <Rect
        x={1.2}
        y={1.2}
        width={37.6}
        height={37.6}
        rx={10.5}
        fill={`url(#${gradId})`}
        stroke={c}
        strokeWidth={borderWidth}
      />
      {spec.tier === 'T1' ? (
        <Rect x={13} y={4.8} width={14} height={2.6} rx={1.3} fill={tierBarColor} opacity={0.9} />
      ) : null}
      {spec.tier === 'T2' ? (
        <>
          <Rect x={9} y={4.8} width={9.5} height={2.6} rx={1.3} fill={tierBarColor} opacity={0.95} />
          <Rect x={21.5} y={4.8} width={9.5} height={2.6} rx={1.3} fill={tierBarColor} opacity={0.95} />
        </>
      ) : null}
      {spec.tier === 'T3' ? (
        <Rect x={7} y={4.6} width={26} height={3.1} rx={1.55} fill={t3BarColor} />
      ) : null}
      <SvgText
        x={20}
        y={yPos}
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize={fontSize}
        fontWeight="900"
        letterSpacing={letterSpacing}>
        {spec.code}
      </SvgText>
    </Svg>
  );
}

function renderCompressedBarSvg(
  spec: CompressedBarIconSpec,
  size: number,
  isDark: boolean,
  uid: string,
) {
  const gradId = `${uid}_cbar`;
  const topHex = isDark ? spec.darkTop : spec.lightTop;
  const botHex = isDark ? spec.darkBot : spec.lightBot;
  const strokeHex = isDark ? spec.darkStroke : spec.lightStroke;
  const earShade = spec.whiteBar ? 'rgba(15, 23, 42, 0.11)' : 'rgba(10, 14, 24, 0.16)';
  const topFacetAlpha = spec.whiteBar ? 0.82 : 0.3;
  const sideHighlightAlpha = spec.whiteBar ? 0.72 : 0.24;
  const grooveAlpha = spec.whiteBar ? 0.3 : 0.42;
  const engraveRim = spec.whiteBar ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.28)';

  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="20" y1="7.5" x2="20" y2="32.5" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={topHex} />
          <Stop offset="100%" stopColor={botHex} />
        </LinearGradient>
      </Defs>
      {/* Main beveled rectangular ingot body */}
      <Path d={COMPRESSED_BAR_OUTER_PATH} fill={`url(#${gradId})`} />
      {/* Left & right chamfered ears */}
      <Path d="M 4.8 7.5 H 8.6 V 32.5 H 4.8 L 2 29.7 V 10.3 Z" fill={earShade} />
      <Path d="M 31.4 7.5 H 35.2 L 38 10.3 V 29.7 L 35.2 32.5 H 31.4 Z" fill={earShade} />
      {/* Top highlight & bottom shadow bevel facets on both ears */}
      <Path
        d="M 4.8 7.5 H 8.6 V 11.8 L 2 10.3 Z"
        fill={`rgba(255,255,255,${sideHighlightAlpha})`}
      />
      <Path d="M 2 29.7 L 8.6 28.2 V 32.5 H 4.8 Z" fill="rgba(10,14,24,0.20)" />
      <Path
        d="M 31.4 7.5 H 35.2 L 38 10.3 L 31.4 11.8 Z"
        fill={`rgba(255,255,255,${sideHighlightAlpha * 0.85})`}
      />
      <Path d="M 31.4 28.2 L 38 29.7 L 35.2 32.5 H 31.4 Z" fill="rgba(10,14,24,0.22)" />
      {/* Center raised plateau top/bottom bevel */}
      <Path
        d="M 8.6 7.5 H 31.4 L 29.8 10.6 H 10.2 Z"
        fill={`rgba(255,255,255,${topFacetAlpha})`}
      />
      <Path d="M 10.2 29.4 H 29.8 L 31.4 32.5 H 8.6 Z" fill="rgba(10,14,24,0.18)" />
      {/* Vertical press grooves */}
      <Line
        x1={8.6}
        y1={8.2}
        x2={8.6}
        y2={31.8}
        stroke={`rgba(10,14,24,${grooveAlpha})`}
        strokeWidth={1.5}
      />
      <Line
        x1={9.9}
        y1={9.6}
        x2={9.9}
        y2={30.4}
        stroke={`rgba(255,255,255,${sideHighlightAlpha})`}
        strokeWidth={0.9}
      />
      <Line
        x1={31.4}
        y1={8.2}
        x2={31.4}
        y2={31.8}
        stroke={`rgba(10,14,24,${grooveAlpha})`}
        strokeWidth={1.5}
      />
      <Line
        x1={30.1}
        y1={9.6}
        x2={30.1}
        y2={30.4}
        stroke={`rgba(255,255,255,${sideHighlightAlpha * 0.8})`}
        strokeWidth={0.9}
      />
      {/* Crisp outer border */}
      <Path
        d={COMPRESSED_BAR_OUTER_PATH}
        stroke={strokeHex}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      {/* Center debossed letter (lower rim reflection + dark engraved glyph) */}
      <SvgText
        x={20}
        y={26.7}
        textAnchor="middle"
        fill={engraveRim}
        fontSize={17.2}
        fontWeight="900"
        letterSpacing={-0.35}>
        {spec.letter}
      </SvgText>
      <SvgText
        x={20}
        y={25.9}
        textAnchor="middle"
        fill={spec.engraveHex}
        fontSize={17.2}
        fontWeight="900"
        letterSpacing={-0.35}>
        {spec.letter}
      </SvgText>
    </Svg>
  );
}

function renderCustomGlyphSvg(
  spec: CustomGlyphIconSpec,
  size: number,
  isDark: boolean,
  uid: string,
) {
  const c = resolveThemedColor(spec.color, isDark);
  const shellGradId = `${uid}_sh`;
  const innerGradId = `${uid}_in`;
  const cutoutFill = isDark ? '#13151B' : '#FFFFFF';

  switch (spec.glyph) {
    // ===== Account items =====
    case 'pixel':
      return (
        <IconShell
          size={size}
          color={c}
          isDark={isDark}
          gradId={shellGradId}
          extraDefs={
            <LinearGradient id={innerGradId} x1="10" y1="10" x2="28" y2="28" gradientUnits="userSpaceOnUse">
              <Stop offset="0%" stopColor="#38BDF8" />
              <Stop offset="52%" stopColor="#818CF8" />
              <Stop offset="100%" stopColor="#C084FC" />
            </LinearGradient>
          }>
          <Rect x={10} y={15.5} width={14.5} height={14.5} rx={3} fill={`url(#${innerGradId})`} />
          <Rect x={13.2} y={18.7} width={5.5} height={5.5} rx={1.2} fill="#FFFFFF" opacity={0.88} />
          <Rect x={21.5} y={9.5} width={7.8} height={7.8} rx={1.8} fill="#38BDF8" />
          <Rect x={26.5} y={19.5} width={5.6} height={5.6} rx={1.4} fill="#C084FC" opacity={0.92} />
          <Rect x={13} y={8.2} width={5.2} height={5.2} rx={1.3} fill="#A5B4FC" opacity={0.85} />
          <Rect x={29.2} y={13.2} width={3.8} height={3.8} rx={1} fill="#67E8F9" opacity={0.82} />
          <Rect x={7.5} y={11.2} width={3.4} height={3.4} rx={0.9} fill="#E879F9" opacity={0.72} />
        </IconShell>
      );

    case 'cpuUnlock': {
      const bright = isDark ? '#6EE7B7' : '#10B981';
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M21 6.8H11.5C8.9 6.8 6.8 8.9 6.8 11.5V28.5C6.8 31.1 8.9 33.2 11.5 33.2H28.5C31.1 33.2 33.2 31.1 33.2 28.5V19"
            stroke={hexToRgba(c, 0.55)}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          <Rect
            x={10.5}
            y={10.5}
            width={19}
            height={19}
            rx={4.2}
            fill={hexToRgba(c, 0.2)}
            stroke={c}
            strokeWidth={2}
          />
          <Path
            d="M16.2 17L13.4 20L16.2 23M23.8 17L26.6 20L23.8 23M21.2 15.8L18.8 24.2"
            stroke={isDark ? '#ECFDF5' : c}
            strokeWidth={1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx={30.5} cy={9.5} r={2.6} fill={bright} />
          <Path
            d="M25.5 9.5H27.5M30.5 12.5V14.5"
            stroke={c}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </IconShell>
      );
    }

    case 'accessKey':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle cx={14.5} cy={16.5} r={6.8} fill={hexToRgba(c, 0.25)} stroke={c} strokeWidth={2.1} />
          <Circle cx={14.5} cy={16.5} r={2.3} fill={c} />
          <Path
            d="M19.8 20.5L31.2 29.5M25.5 25L28.8 21.8M28.8 27.6L32 24.4"
            stroke={c}
            strokeWidth={2.3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </IconShell>
      );

    case 'token':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle cx={20} cy={20} r={12.5} fill={hexToRgba(c, 0.24)} stroke={c} strokeWidth={2} />
          <Circle
            cx={20}
            cy={20}
            r={9.2}
            stroke={hexToRgba(c, 0.72)}
            strokeWidth={1.2}
            strokeDasharray={[2.6, 2]}
          />
          <Path
            d="M20 12.2L22.2 17.6L27.8 20L22.2 22.4L20 27.8L17.8 22.4L12.2 20L17.8 17.6L20 12.2Z"
            fill={c}
          />
        </IconShell>
      );

    // ===== Base resources =====
    case 'energy':
      return (
        <IconShell
          size={size}
          color={c}
          isDark={isDark}
          gradId={shellGradId}
          extraDefs={
            <RadialGradient id={innerGradId} cx="42%" cy="38%" r="60%">
              <Stop offset="0%" stopColor="#FFFCE6" />
              <Stop offset="45%" stopColor={c} />
              <Stop offset="100%" stopColor={isDark ? '#EAB308' : '#B45309'} />
            </RadialGradient>
          }>
          <Circle cx={20} cy={20} r={12.5} fill={hexToRgba(c, 0.22)} />
          <Circle cx={20} cy={20} r={9.5} fill={`url(#${innerGradId})`} stroke={c} strokeWidth={1.4} />
          <Circle cx={16.8} cy={16.5} r={2.3} fill="#FFFFFF" opacity={0.88} />
        </IconShell>
      );

    case 'power':
      return (
        <IconShell
          size={size}
          color={c}
          isDark={isDark}
          gradId={shellGradId}
          extraDefs={
            <RadialGradient id={innerGradId} cx="44%" cy="40%" r="58%">
              <Stop offset="0%" stopColor="#FFE4E8" />
              <Stop offset="35%" stopColor={c} />
              <Stop offset="100%" stopColor="#991B1B" />
            </RadialGradient>
          }>
          <Circle
            cx={20}
            cy={20}
            r={13.2}
            stroke={hexToRgba(c, 0.55)}
            strokeWidth={1.5}
            strokeDasharray={[4.5, 2.5]}
          />
          <Circle cx={20} cy={20} r={9.4} fill={`url(#${innerGradId})`} stroke={c} strokeWidth={1.6} />
          <Path
            d="M20 14.2L21.7 18.3L25.8 20L21.7 21.7L20 25.8L18.3 21.7L14.2 20L18.3 18.3L20 14.2Z"
            fill="#FFFFFF"
            opacity={0.92}
          />
        </IconShell>
      );

    case 'ops': {
      const gold = isDark ? '#FFE055' : '#EAB308';
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 12.5H28M12 20.5H28M12 28.5H20M20 12.5V28.5M28 12.5V20.5"
            stroke={hexToRgba(c, 0.45)}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          <Rect x={16.5} y={9} width={7} height={7} rx={2.1} fill={c} />
          <Rect x={24.5} y={9} width={7} height={7} rx={2.1} fill={c} />
          <Rect x={8.5} y={17} width={7} height={7} rx={2.1} fill={c} />
          <Rect x={16.5} y={17} width={7} height={7} rx={2.1} fill={gold} />
          <Rect x={24.5} y={17} width={7} height={7} rx={2.1} fill={c} />
          <Rect x={8.5} y={25} width={7} height={7} rx={2.1} fill={gold} />
          <Rect x={16.5} y={25} width={7} height={7} rx={2.1} fill={c} />
          <Circle cx={20} cy={20.5} r={1.4} fill="#FFFFFF" opacity={0.9} />
        </IconShell>
      );
    }

    // ===== Compressed energy =====
    case 'battery':
      return (
        <IconShell
          size={size}
          color={c}
          isDark={isDark}
          gradId={shellGradId}
          extraDefs={
            <LinearGradient id={innerGradId} x1="12" y1="10" x2="28" y2="33" gradientUnits="userSpaceOnUse">
              <Stop offset="0%" stopColor={isDark ? '#FFE573' : '#F59E0B'} />
              <Stop offset="100%" stopColor={isDark ? '#EAB308' : '#D97706'} />
            </LinearGradient>
          }>
          <Rect x={16} y={6.2} width={8} height={3.2} rx={1.2} fill={c} />
          <Rect
            x={11.2}
            y={9.8}
            width={17.6}
            height={23.2}
            rx={3.4}
            fill={`url(#${innerGradId})`}
            stroke={c}
            strokeWidth={1.5}
          />
          <Line
            x1={11.5}
            y1={14.2}
            x2={28.5}
            y2={14.2}
            stroke={cutoutFill}
            strokeWidth={1.8}
            opacity={0.55}
          />
          <Path
            d="M21.4 16.4L16.3 23.2H20.1L18.7 29.4L23.9 22.3H20.1L21.4 16.4Z"
            fill={cutoutFill}
          />
        </IconShell>
      );

    // ===== Neutral commodities =====
    case 'composite':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="20,8.5 31.5,14.8 20,21 8.5,14.8"
            fill={hexToRgba(c, 0.45)}
            stroke={c}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Path
            d="M8.5 20.4L20 26.6L31.5 20.4"
            stroke={c}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M8.5 25.8L20 32L31.5 25.8"
            stroke={hexToRgba(c, 0.72)}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </IconShell>
      );

    case 'crystal':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="20,6.5 29,15 25.5,32 14.5,32 11,15"
            fill={hexToRgba(c, 0.28)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Polygon points="20,6.5 29,15 20,19.5 11,15" fill={hexToRgba(c, 0.36)} />
          <Path
            d="M20 6.5V32M11 15L20 19.5L29 15"
            stroke={c}
            strokeWidth={1.4}
            strokeLinejoin="round"
          />
          <Circle cx={29.5} cy={9.5} r={1.4} fill="#FFFFFF" />
        </IconShell>
      );

    case 'liquid':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 7.5C20 7.5 11.2 17.8 11.2 23.6C11.2 28.3 15.1 31.8 20 31.8C24.9 31.8 28.8 28.3 28.8 23.6C28.8 17.8 20 7.5 20 7.5Z"
            fill={hexToRgba(c, 0.34)}
            stroke={c}
            strokeWidth={2}
          />
          <Path
            d="M15 23.5C15.4 26.2 17.3 27.8 19.8 28.2"
            stroke="#FFFFFF"
            strokeWidth={1.8}
            strokeLinecap="round"
            opacity={0.88}
          />
        </IconShell>
      );

    // ===== Mechanical factory chain =====
    case 'metal':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="9,26.5 13.5,14 22.5,10 31,16.5 28.5,28.5 15.5,30.5"
            fill={hexToRgba(c, 0.34)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Polygon points="13.5,14 22.5,10 31,16.5 22,20.5" fill={hexToRgba(c, 0.42)} />
          <Path
            d="M13.5 14L22 20.5L31 16.5M22 20.5L15.5 30.5"
            stroke={c}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        </IconShell>
      );

    case 'alloy':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="8.5,22.5 13.5,14.5 26.5,14.5 21.5,22.5"
            fill={hexToRgba(c, 0.5)}
            stroke={c}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Polygon
            points="14,28.5 19,20.5 31.5,20.5 26.5,28.5"
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Line
            x1={14.5}
            y1={17.5}
            x2={22.5}
            y2={17.5}
            stroke="rgba(255,255,255,0.65)"
            strokeWidth={1.3}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'tube':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M10.5 24.5L23.5 11.5C25.3 9.7 28.5 10.6 29.7 12.6C30.8 14.5 30.2 16.8 28.6 18.4L15.6 31.2"
            fill={hexToRgba(c, 0.24)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Ellipse
            cx={13}
            cy={27.8}
            rx={4.6}
            ry={3.1}
            rotation={-45}
            originX={13}
            originY={27.8}
            fill={cutoutFill}
            stroke={c}
            strokeWidth={2}
          />
          <Ellipse
            cx={13}
            cy={27.8}
            rx={2}
            ry={1.2}
            rotation={-45}
            originX={13}
            originY={27.8}
            fill={hexToRgba(c, 0.7)}
          />
          <Path
            d="M15.8 22.2L24.8 13.2"
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={1.4}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'fixtures':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="20,8.5 30,14.2 30,25.8 20,31.5 10,25.8 10,14.2"
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={2}
            strokeLinejoin="round"
          />
          <Circle cx={20} cy={20} r={5} fill={cutoutFill} stroke={c} strokeWidth={2} />
          <Circle cx={20} cy={20} r={1.8} fill={c} />
        </IconShell>
      );

    case 'frame':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Rect
            x={9.5}
            y={9.5}
            width={21}
            height={21}
            rx={2}
            fill={hexToRgba(c, 0.14)}
            stroke={c}
            strokeWidth={2.1}
          />
          <Path d="M10.5 10.5L29.5 29.5M29.5 10.5L10.5 29.5" stroke={c} strokeWidth={1.6} />
          <Rect
            x={16.5}
            y={16.5}
            width={7}
            height={7}
            rx={1}
            fill={hexToRgba(c, 0.52)}
            stroke={c}
            strokeWidth={1.6}
          />
          <Circle cx={9.5} cy={9.5} r={2} fill={c} />
          <Circle cx={30.5} cy={9.5} r={2} fill={c} />
          <Circle cx={9.5} cy={30.5} r={2} fill={c} />
          <Circle cx={30.5} cy={30.5} r={2} fill={c} />
        </IconShell>
      );

    case 'hydraulics':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path d="M13.5 9H26.5" stroke={c} strokeWidth={2.4} strokeLinecap="round" />
          <Rect
            x={17.5}
            y={9}
            width={5}
            height={8.5}
            fill={hexToRgba(c, 0.45)}
            stroke={c}
            strokeWidth={1.7}
          />
          <Rect
            x={12}
            y={17.5}
            width={16}
            height={14}
            rx={2.5}
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={1.9}
          />
          <Path
            d="M15 22H25M15 26.5H25M28 21.5H31.5V27.5H28"
            stroke={c}
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </IconShell>
      );

    case 'machine':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle cx={16.2} cy={22.2} r={6.6} fill={hexToRgba(c, 0.34)} stroke={c} strokeWidth={2} />
          <Circle cx={16.2} cy={22.2} r={2.5} fill={c} />
          <Path
            d="M16.2 13V15.3M16.2 29.1V31.4M7 22.2H9.3M23.1 22.2H25.4M9.7 15.7L11.4 17.4M21 27L22.7 28.7M22.7 15.7L21 17.4M11.4 27L9.7 28.7"
            stroke={c}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Circle cx={27.2} cy={13.2} r={4.3} fill={hexToRgba(c, 0.28)} stroke={c} strokeWidth={1.8} />
          <Circle cx={27.2} cy={13.2} r={1.6} fill={c} />
        </IconShell>
      );

    // ===== Biological factory chain =====
    case 'biomass':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M11 28.5C11 16 19.5 9.5 30.5 9.5C30.5 20.5 24 28.5 11 28.5Z"
            fill={hexToRgba(c, 0.34)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Path
            d="M10 30L23.5 16.5M17 23H22.5M19.2 20.8V15.5"
            stroke={c}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'cell':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle cx={20} cy={20} r={11} fill={hexToRgba(c, 0.24)} stroke={c} strokeWidth={2} />
          <Circle cx={18.2} cy={18.8} r={4.6} fill={hexToRgba(c, 0.6)} stroke={c} strokeWidth={1.5} />
          <Circle cx={25.2} cy={24.2} r={1.7} fill={c} />
          <Circle cx={25} cy={14.2} r={1.3} fill={c} />
        </IconShell>
      );

    case 'phlegm':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M12.5 20.5C10.5 16.5 13 11 18.5 10.5C24.5 10 29 14 28.5 19.5C28 23.5 29.8 25.5 28.5 28.2C27.2 30.5 23.8 29.8 22.8 27.2C21.8 24.8 19.5 25.2 18.2 27.6C16.8 30.2 12.8 29.8 12.2 26.8C11.8 24.5 13.5 22.5 12.5 20.5Z"
            fill={hexToRgba(c, 0.36)}
            stroke={c}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Circle cx={17.5} cy={16.5} r={2.1} fill="rgba(255,255,255,0.65)" />
          <Circle cx={23.5} cy={20} r={1.4} fill={c} />
        </IconShell>
      );

    case 'tissue':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="15,10 20,13 20,19 15,22 10,19 10,13"
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <Polygon
            points="25,10 30,13 30,19 25,22 20,19 20,13"
            fill={hexToRgba(c, 0.22)}
            stroke={c}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <Polygon
            points="20,19 25,22 25,28 20,31 15,28 15,22"
            fill={hexToRgba(c, 0.42)}
            stroke={c}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <Circle cx={15} cy={16} r={1.3} fill={c} />
          <Circle cx={25} cy={16} r={1.3} fill={c} />
          <Circle cx={20} cy={25} r={1.6} fill={c} />
        </IconShell>
      );

    case 'muscle':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M8.5 20C12 13 16 11.5 20 11.5C24 11.5 28 13 31.5 20C28 27 24 28.5 20 28.5C16 28.5 12 27 8.5 20Z"
            fill={hexToRgba(c, 0.32)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Path
            d="M10.5 20C14.5 16.5 25.5 16.5 29.5 20M10.5 20C14.5 23.5 25.5 23.5 29.5 20M14 14.8C17.5 16 22.5 16 26 14.8M14 25.2C17.5 24 22.5 24 26 25.2"
            stroke={c}
            strokeWidth={1.45}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'organoid':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 11.5C14.5 8.8 9 13 10.2 19.8C11.2 26 16.2 30 20 30C23.8 30 28.8 26 29.8 19.8C31 13 25.5 8.8 20 11.5Z"
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={1.9}
          />
          <Path
            d="M20 12V29.5M14.5 17C16.8 18.8 18.5 18.8 20 17.6M25.5 17C23.2 18.8 21.5 18.8 20 17.6M14.8 23.2C17 24 18.6 23.4 20 22.2M25.2 23.2C23 24 21.4 23.4 20 22.2"
            stroke={c}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'organism':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 8.5C22.2 11 22.2 13.5 20 15M20 31.5C17.8 29 17.8 26.5 20 25M8.5 20C11 17.8 13.5 17.8 15 20M31.5 20C29 22.2 26.5 22.2 25 20M11.8 11.8L15.8 15.8M28.2 28.2L24.2 24.2M28.2 11.8L24.2 15.8M11.8 28.2L15.8 24.2"
            stroke={c}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Circle cx={20} cy={20} r={6.2} fill={hexToRgba(c, 0.42)} stroke={c} strokeWidth={1.9} />
          <Circle cx={20} cy={20} r={2.4} fill="#FFFFFF" />
          <Circle cx={11.5} cy={11.5} r={1.6} fill={c} />
          <Circle cx={28.5} cy={11.5} r={1.6} fill={c} />
          <Circle cx={11.5} cy={28.5} r={1.6} fill={c} />
          <Circle cx={28.5} cy={28.5} r={1.6} fill={c} />
        </IconShell>
      );

    // ===== Electronic factory chain =====
    case 'silicon':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Polygon
            points="20,7.5 31,20 20,32.5 9,20"
            fill={hexToRgba(c, 0.28)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Polygon
            points="20,12.8 26.2,20 20,27.2 13.8,20"
            fill={hexToRgba(c, 0.48)}
            stroke={c}
            strokeWidth={1.3}
          />
          <Path
            d="M15.5 15.5L24.5 24.5M24.5 15.5L15.5 24.5"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth={1.1}
          />
        </IconShell>
      );

    case 'wire':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle cx={19.5} cy={20.5} r={8.8} fill={hexToRgba(c, 0.16)} stroke={c} strokeWidth={2.1} />
          <Circle cx={19.5} cy={20.5} r={4.8} stroke={c} strokeWidth={1.9} />
          <Path d="M27.8 18.5H32M11 23.5H7.5" stroke={c} strokeWidth={2} strokeLinecap="round" />
          <Circle cx={32} cy={18.5} r={1.8} fill="#FFFFFF" stroke={c} strokeWidth={1.3} />
          <Circle cx={7.5} cy={23.5} r={1.8} fill="#FFFFFF" stroke={c} strokeWidth={1.3} />
        </IconShell>
      );

    case 'switch':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Rect
            x={8}
            y={23.5}
            width={24}
            height={5.5}
            rx={2.75}
            fill={hexToRgba(c, 0.24)}
            stroke={c}
            strokeWidth={1.7}
          />
          <Circle cx={13} cy={26.2} r={2} fill={c} />
          <Circle cx={27} cy={26.2} r={2} fill={c} />
          <Path d="M13 24.5L25.5 12" stroke={c} strokeWidth={2.5} strokeLinecap="round" />
          <Circle cx={26.2} cy={11.4} r={2.6} fill="#FFFFFF" stroke={c} strokeWidth={1.7} />
        </IconShell>
      );

    case 'transistor':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M11.5 17C11.5 11.8 15.3 8.5 20 8.5C24.7 8.5 28.5 11.8 28.5 17V21.5H11.5V17Z"
            fill={hexToRgba(c, 0.36)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Line
            x1={15}
            y1={15}
            x2={25}
            y2={15}
            stroke="rgba(255,255,255,0.65)"
            strokeWidth={1.4}
            strokeLinecap="round"
          />
          <Path
            d="M14.5 21.5V31.5M20 21.5V31.5M25.5 21.5V31.5"
            stroke={c}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'microchip':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Rect
            x={11.5}
            y={11.5}
            width={17}
            height={17}
            rx={2.8}
            fill={hexToRgba(c, 0.32)}
            stroke={c}
            strokeWidth={1.9}
          />
          <Rect x={15.5} y={15.5} width={9} height={9} rx={1.4} fill={c} />
          <Rect x={18} y={18} width={4} height={4} rx={0.8} fill="#FFFFFF" opacity={0.85} />
          <Path
            d="M14.5 7.5V11.5M20 7.5V11.5M25.5 7.5V11.5M14.5 28.5V32.5M20 28.5V32.5M25.5 28.5V32.5M7.5 14.5H11.5M7.5 20H11.5M7.5 25.5H11.5M28.5 14.5H32.5M28.5 20H32.5M28.5 25.5H32.5"
            stroke={c}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </IconShell>
      );

    case 'circuit':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Rect
            x={8}
            y={9.5}
            width={24}
            height={21}
            rx={3.2}
            fill={hexToRgba(c, 0.22)}
            stroke={c}
            strokeWidth={1.8}
          />
          <Path
            d="M12.5 15H18L21 18H27M12.5 24.5H17.5L20.5 21.5V25.5H27"
            stroke={c}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx={12.5} cy={15} r={2} fill="#FFFFFF" stroke={c} strokeWidth={1.3} />
          <Circle cx={27} cy={18} r={2} fill={c} />
          <Circle cx={12.5} cy={24.5} r={2} fill={c} />
          <Circle cx={27} cy={25.5} r={2} fill="#FFFFFF" stroke={c} strokeWidth={1.3} />
        </IconShell>
      );

    case 'device':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path d="M25.5 6.5V9.5" stroke={c} strokeWidth={1.9} strokeLinecap="round" />
          <Rect
            x={10}
            y={9.5}
            width={20}
            height={22.5}
            rx={4}
            fill={hexToRgba(c, 0.25)}
            stroke={c}
            strokeWidth={1.9}
          />
          <Rect
            x={13.2}
            y={13}
            width={13.6}
            height={9.2}
            rx={1.8}
            fill={hexToRgba(c, 0.45)}
            stroke={c}
            strokeWidth={1.3}
          />
          <Path
            d="M15.2 18.6L17.8 15.8L20 17.8L23.8 14.8"
            stroke="#FFFFFF"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx={15.2} cy={27} r={1.7} fill={c} />
          <Circle cx={20} cy={27} r={1.7} fill={c} />
          <Circle cx={24.8} cy={27} r={1.7} fill={isDark ? '#30D158' : '#16A34A'} />
        </IconShell>
      );

    // ===== Mystical factory chain =====
    case 'mist':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M9.5 16.5C12.2 13.2 16.8 13.2 20 16C23.2 18.8 27.8 18.8 30.5 15.5"
            stroke={c}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
          <Path
            d="M8.5 22.5C11.8 19.2 17 19.2 20.5 22C24 24.8 28.2 24.8 31.5 21.5"
            stroke={c}
            strokeWidth={2.1}
            strokeLinecap="round"
            opacity={0.88}
          />
          <Path
            d="M12 28C15 25.8 18.8 25.8 21.8 27.6C24.2 29 26.8 28.8 28.8 27.2"
            stroke={c}
            strokeWidth={1.9}
            strokeLinecap="round"
            opacity={0.68}
          />
          <Circle cx={27} cy={11.5} r={1.4} fill="#FFFFFF" opacity={0.85} />
          <Circle cx={13} cy={11.8} r={1.1} fill={c} />
        </IconShell>
      );

    case 'condensate':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 8.5C20 8.5 12.8 17.2 12.8 22.4C12.8 26.4 16 29.5 20 29.5C24 29.5 27.2 26.4 27.2 22.4C27.2 17.2 20 8.5 20 8.5Z"
            fill={hexToRgba(c, 0.34)}
            stroke={c}
            strokeWidth={1.9}
          />
          <Path
            d="M16.2 22.5C16.6 24.8 18 26.2 20 26.5"
            stroke="#FFFFFF"
            strokeWidth={1.5}
            strokeLinecap="round"
            opacity={0.85}
          />
          <Ellipse cx={20} cy={30.2} rx={9.5} ry={2.2} stroke={hexToRgba(c, 0.65)} strokeWidth={1.4} />
        </IconShell>
      );

    case 'concentrate':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Rect
            x={16}
            y={7.5}
            width={8}
            height={3.8}
            rx={1.2}
            fill={hexToRgba(c, 0.3)}
            stroke={c}
            strokeWidth={1.7}
          />
          <Circle cx={20} cy={22.2} r={9.4} fill={hexToRgba(c, 0.22)} stroke={c} strokeWidth={1.9} />
          <Path
            d="M11.8 23.2C14.8 20.8 17.8 24.4 20.2 22.6C22.4 21 25.2 23.8 28.2 23.2C27.2 28.2 23.8 31 20 31C16.2 31 12.8 28.2 11.8 23.2Z"
            fill={hexToRgba(c, 0.62)}
          />
          <Circle cx={17.5} cy={18.2} r={1.4} fill="#FFFFFF" opacity={0.8} />
        </IconShell>
      );

    case 'extract':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M15.5 8.5H24.5L22 17.5H18L15.5 8.5Z"
            fill={hexToRgba(c, 0.38)}
            stroke={c}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <Path
            d="M20 21C20 21 15 26 15 28.6C15 31.2 17.2 33 20 33C22.8 33 25 31.2 25 28.6C25 26 20 21 20 21Z"
            fill={hexToRgba(c, 0.56)}
            stroke={c}
            strokeWidth={1.7}
          />
          <Circle cx={20} cy={28.5} r={1.4} fill="#FFFFFF" />
        </IconShell>
      );

    case 'spirit':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Path
            d="M20 7.5C25.5 13 28 18.2 26 24.2C24.8 27.6 22.2 30 20 32.2C17.8 30 15.2 27.6 14 24.2C12 18.2 14.5 13 20 7.5Z"
            fill={hexToRgba(c, 0.32)}
            stroke={c}
            strokeWidth={1.9}
            strokeLinejoin="round"
          />
          <Path
            d="M20 14.5C22.2 17.6 22.8 20.4 21.8 23.5C21.2 25.2 20.5 26.2 20 27C19.5 26.2 18.8 25.2 18.2 23.5C17.2 20.4 17.8 17.6 20 14.5Z"
            fill={c}
          />
          <Circle cx={20} cy={21} r={1.8} fill="#FFFFFF" />
        </IconShell>
      );

    case 'emanation':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Circle
            cx={20}
            cy={20}
            r={12}
            stroke={hexToRgba(c, 0.65)}
            strokeWidth={1.4}
            strokeDasharray={[3.5, 2.5]}
          />
          <Circle cx={20} cy={20} r={8} stroke={c} strokeWidth={1.7} />
          <Path
            d="M20 12.5L22 18L27.5 20L22 22L20 27.5L18 22L12.5 20L18 18L20 12.5Z"
            fill={c}
          />
          <Circle cx={20} cy={20} r={2.2} fill="#FFFFFF" />
        </IconShell>
      );

    case 'essence':
      return (
        <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
          <Ellipse
            cx={20}
            cy={20}
            rx={12.5}
            ry={5.4}
            rotation={-32}
            originX={20}
            originY={20}
            stroke={hexToRgba(c, 0.8)}
            strokeWidth={1.6}
          />
          <Ellipse
            cx={20}
            cy={20}
            rx={12.5}
            ry={5.4}
            rotation={32}
            originX={20}
            originY={20}
            stroke={hexToRgba(c, 0.8)}
            strokeWidth={1.6}
          />
          <Polygon
            points="20,10.5 25.2,20 20,29.5 14.8,20"
            fill={hexToRgba(c, 0.56)}
            stroke={c}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Circle cx={20} cy={20} r={2.4} fill="#FFFFFF" />
        </IconShell>
      );
  }
}

function renderFallbackSvg(spec: FallbackIconSpec, size: number, isDark: boolean, uid: string) {
  const c = resolveThemedColor(spec.color, isDark);
  const shellGradId = `${uid}_fb`;
  const len = spec.symbol.length;
  const fontSize = len <= 2 ? 15 : len === 3 ? 12.2 : 10.2;

  return (
    <IconShell size={size} color={c} isDark={isDark} gradId={shellGradId}>
      <SvgText
        x={20}
        y={24.8}
        textAnchor="middle"
        fill={isDark ? '#E2E8F0' : '#334155'}
        fontSize={fontSize}
        fontWeight="900"
        letterSpacing={-0.3}>
        {spec.symbol}
      </SvgText>
    </IconShell>
  );
}

function ResourceIconInner({
  resourceType,
  size = 36,
  showTierBadge = false,
  appearanceOverride,
  style,
}: ResourceIconProps) {
  const {palette, isDark: themeIsDark} = useTheme();
  const rawId = useId();
  const uid = sanitizeSvgIdPrefix(rawId);
  const isDark = appearanceOverride ? appearanceOverride === 'dark' : themeIsDark;
  const spec = getResourceIconSpec(resourceType);

  let svgElement: React.ReactNode;
  switch (spec.kind) {
    case 'mineral':
      svgElement = renderMineralSvg(spec, size, isDark, uid);
      break;
    case 'compound':
      svgElement = renderCompoundSvg(spec, size, isDark, uid);
      break;
    case 'compressed_bar':
      svgElement = renderCompressedBarSvg(spec, size, isDark, uid);
      break;
    case 'custom':
      svgElement = renderCustomGlyphSvg(spec, size, isDark, uid);
      break;
    case 'fallback':
      svgElement = renderFallbackSvg(spec, size, isDark, uid);
      break;
  }

  const tierLabel = showTierBadge ? spec.tierBadge : null;
  if (!tierLabel && !style) {
    return <View style={[styles.wrap, {width: size, height: size}]}>{svgElement}</View>;
  }

  return (
    <View style={[styles.wrap, {width: size, height: size}, style]}>
      {svgElement}
      {tierLabel ? (
        <View
          style={[
            styles.tierBadge,
            {
              backgroundColor: palette.bgCard,
              borderColor: palette.borderStrong,
            },
          ]}>
          <Text style={[styles.tierBadgeText, {color: palette.textPrimary}]} numberOfLines={1}>
            {tierLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export const ResourceIcon = React.memo(ResourceIconInner);

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  tierBadge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    paddingHorizontal: 3.5,
    paddingVertical: 1,
    borderRadius: 4.5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tierBadgeText: {
    fontSize: 8.5,
    fontWeight: '800',
    lineHeight: 10,
    fontVariant: ['tabular-nums'],
  },
});
