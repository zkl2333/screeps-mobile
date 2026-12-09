import * as Haptics from 'expo-haptics';
import {usePathname, useRouter} from 'expo-router';
import {Globe, Search, Trophy} from 'lucide-react-native';
import React, {useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {isValidRoomName} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {useAuthStore} from '@/stores/useAuthStore';
import {useOverviewStore} from '@/stores/useOverviewStore';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export default function WorldScreen() {
  const {palette} = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/world';
  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const overview = useOverviewStore(s => s.overview);
  const selectedRoom = useOverviewStore(s => s.selectedRoom);
  const lookupRoom = useOverviewStore(s => s.lookupRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const lookupAndOpenRoom = useOverviewStore(s => s.lookupAndOpenRoom);

  const availableShards = useMemo(() => {
    const list = overview?.shards?.length ? overview.shards : [defaultShard || 'shard0'];
    return [...new Set(list)];
  }, [defaultShard, overview?.shards]);

  const [roomInput, setRoomInput] = useState('');
  const [shard, setShard] = useState(defaultShard || 'shard0');
  const [inputError, setInputError] = useState<string | null>(null);

  const resolvedShard = availableShards.includes(shard) ? shard : (availableShards[0] ?? 'shard0');

  const activeDetailRoom = useMemo(() => {
    if (!selectedRoom) return null;
    const owned = overview?.rooms.find(
      r => r.name === selectedRoom.name && r.shard === selectedRoom.shard,
    );
    if (owned) return owned;
    if (lookupRoom && lookupRoom.name === selectedRoom.name && lookupRoom.shard === selectedRoom.shard) {
      return lookupRoom;
    }
    return null;
  }, [lookupRoom, overview, selectedRoom]);

  const quickRooms = useMemo(() => (overview?.rooms ?? []).slice(0, 6), [overview?.rooms]);

  const handleLookup = async (targetRoomName?: string, targetShard?: string) => {
    if (mode === 'unauthenticated') return;
    const normalized = (targetRoomName ?? roomInput).trim().toUpperCase();
    const useShard = targetShard ?? resolvedShard;
    if (!isValidRoomName(normalized)) {
      setInputError('请输入标准房间名，如 W14N23 或 E23S11');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    setInputError(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await lookupAndOpenRoom(
      {serverUrl, token: token ?? '', userId, mode},
      normalized,
      useShard,
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.largeHeader}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>世界</Text>
          <View style={[styles.stageBadge, {backgroundColor: palette.bgMuted}]}>
            <Text style={[styles.stageBadgeText, {color: palette.textSecondary}]}>阶段 2 预告</Text>
          </View>
        </View>

        <GroupedSection
          title="房间名直查"
          footer="输入任意 Screeps 房间坐标即可查看 50×50 地形缩略图、控制器状态、能量源与建筑概况。">
          <View style={styles.lookupBox}>
            <View style={styles.lookupInputRow}>
              <AppIcon
                sf="magnifyingglass"
                size={16}
                color={palette.textMuted}
                fallback={<Search size={16} color={palette.textMuted} />}
              />
              <TextInput
                value={roomInput}
                onChangeText={text => {
                  setRoomInput(text.toUpperCase());
                  if (inputError) setInputError(null);
                }}
                placeholder="输入房间名（如 W14N23）"
                placeholderTextColor={palette.textMuted}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="search"
                onSubmitEditing={() => void handleLookup()}
                style={[styles.lookupInput, {color: palette.textPrimary}]}
              />
              <Pressable
                accessibilityRole="button"
                disabled={roomDetailLoading}
                onPress={() => void handleLookup()}
                style={({pressed}) => [
                  styles.lookupBtn,
                  {backgroundColor: palette.accent, opacity: pressed || roomDetailLoading ? 0.78 : 1},
                ]}>
                {roomDetailLoading ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text style={[styles.lookupBtnText, {color: palette.accentText}]}>查看</Text>
                )}
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.shardChips}>
              {availableShards.map(sh => {
                const active = sh === resolvedShard;
                return (
                  <Pressable
                    key={sh}
                    accessibilityRole="button"
                    accessibilityState={{selected: active}}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setShard(sh);
                    }}
                    style={[
                      styles.shardChip,
                      {backgroundColor: active ? palette.accentSoft : palette.bgMuted},
                    ]}>
                    <Text
                      style={[
                        styles.shardChipText,
                        {color: active ? palette.accent : palette.textSecondary},
                      ]}>
                      {sh}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {inputError ? (
              <Text style={[styles.errorHint, {color: palette.danger}]}>{inputError}</Text>
            ) : null}
          </View>
        </GroupedSection>

        <GroupedSection title="排行榜与玩家搜索">
          <GroupedRow
            label="排行榜 / 搜玩家"
            subtitle="浏览 GCL、Power 与赛季榜单，查询任意玩家主页与领地缩略图"
            left={
              <AppIcon
                sf="trophy.fill"
                size={18}
                color={palette.accent}
                fallback={<Trophy size={18} color={palette.accent} />}
              />
            }
            showChevron
            isLast
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/leaderboard');
            }}
          />
        </GroupedSection>

        {quickRooms.length > 0 ? (
          <GroupedSection title="快捷直达己方房间">
            {quickRooms.map((room, idx) => (
              <GroupedRow
                key={`${room.shard}:${room.name}`}
                label={`${room.name} · ${room.shard}`}
                value={`RCL ${room.rcl}`}
                showChevron
                isLast={idx === quickRooms.length - 1}
                onPress={() => void handleLookup(room.name, room.shard)}
              />
            ))}
          </GroupedSection>
        ) : null}

        <View style={styles.unavailableView}>
          <AppIcon
            sf="globe.asia.australia"
            size={42}
            weight="light"
            color={palette.textSecondary}
            fallback={<Globe size={42} strokeWidth={1.6} color={palette.textSecondary} />}
          />
          <Text style={[styles.headline, {color: palette.textPrimary}]}>
            世界大地图与 1:1 实时房间视图
          </Text>
          <Text style={[styles.summary, {color: palette.textSecondary}]}>
            阶段 2 将基于官方 roomMap2 与 WebSocket 房间订阅流，呈现可双指缩放的世界版图与逐 tick 实时房间渲染。
          </Text>
        </View>

        <GroupedSection title="阶段 2 能力规划">
          <GroupedRow
            label="全球扇区地图"
            subtitle="按 shard 浏览势力领地、高速公路通道、能量源与矿物分布。"
          />
          <GroupedRow
            label="实时房间画布"
            subtitle="实时渲染母巢、扩展、仓库、终端、塔、城墙、建筑墙壁与 creep 动线。"
          />
          <GroupedRow
            label="RoomVisual 与 MapVisual"
            subtitle="还原脚本输出的矢量路径、防御热力与物流标注。"
            isLast
          />
        </GroupedSection>
      </ScrollView>

      <RoomDetailModal
        visible={isFocused && Boolean(activeDetailRoom)}
        room={activeDetailRoom}
        loading={roomDetailLoading}
        error={roomDetailError}
        onClose={closeRoomDetail}
        onRefresh={() => {
          if (activeDetailRoom && mode !== 'unauthenticated') {
            void refreshRoomDetail(
              {serverUrl, token: token ?? '', mode},
              activeDetailRoom.name,
              activeDetailRoom.shard,
            );
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    gap: SPACING.xl,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  largeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: SPACING.xs,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  stageBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  stageBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  lookupBox: {
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  lookupInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingLeft: 6,
  },
  lookupInput: {
    flex: 1,
    minHeight: 40,
    fontSize: 16,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  lookupBtn: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lookupBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  shardChips: {
    gap: 6,
    paddingTop: 2,
  },
  shardChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  shardChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorHint: {
    fontSize: 12,
    fontWeight: '600',
    paddingLeft: 6,
  },
  unavailableView: {
    alignItems: 'center',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.md,
    gap: SPACING.sm,
  },
  headline: {
    ...TYPOGRAPHY.title2,
    textAlign: 'center',
  },
  summary: {
    ...TYPOGRAPHY.subhead,
    textAlign: 'center',
    lineHeight: 22,
  },
});
