import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react-native';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {formatAppVersion, formatDownloadProgress} from '@core/app-update';
import {formatByteSize} from '@core/storage-stats';
import {ProgressBar} from '@/components/ProgressBar';
import {useAppUpdateStore} from '@/stores/useAppUpdateStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export function AppUpdateModal() {
  const {palette, isDark} = useTheme();
  const modalVisible = useAppUpdateStore(s => s.modalVisible);
  const manifest = useAppUpdateStore(s => s.manifest);
  const installedVersionName = useAppUpdateStore(s => s.installedVersionName);
  const installedVersionCode = useAppUpdateStore(s => s.installedVersionCode);
  const supportedAbis = useAppUpdateStore(s => s.supportedAbis);
  const abiCompatible = useAppUpdateStore(s => s.abiCompatible);
  const downloadPhase = useAppUpdateStore(s => s.downloadPhase);
  const downloadProgress = useAppUpdateStore(s => s.downloadProgress);
  const downloadedBytes = useAppUpdateStore(s => s.downloadedBytes);
  const totalBytes = useAppUpdateStore(s => s.totalBytes);
  const errorMessage = useAppUpdateStore(s => s.errorMessage);
  const startUpdate = useAppUpdateStore(s => s.startUpdate);
  const cancelUpdate = useAppUpdateStore(s => s.cancelUpdate);
  const retryInstall = useAppUpdateStore(s => s.retryInstall);
  const remindLater = useAppUpdateStore(s => s.remindLater);
  const dismissModal = useAppUpdateStore(s => s.dismissModal);
  const openReleasePage = useAppUpdateStore(s => s.openReleasePage);

  if (Platform.OS !== 'android' || !manifest) {
    return null;
  }

  const isBusy = downloadPhase === 'downloading' || downloadPhase === 'verifying';
  const percent = Math.round(Math.max(0, Math.min(1, downloadProgress)) * 100);
  const currentVersionLabel = formatAppVersion(installedVersionName, installedVersionCode);
  const targetVersionLabel = formatAppVersion(manifest.versionName, manifest.versionCode);
  const packageSizeLabel = manifest.sizeBytes > 0 ? formatByteSize(manifest.sizeBytes) : null;

  const handlePrimaryAction = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!abiCompatible) {
      void openReleasePage();
      return;
    }
    if (downloadPhase === 'downloading') {
      cancelUpdate();
      return;
    }
    if (downloadPhase === 'needs-permission' || downloadPhase === 'ready') {
      retryInstall();
      return;
    }
    void startUpdate();
  };

  const primaryButtonLabel = !abiCompatible
    ? '打开 GitHub Release 页面'
    : downloadPhase === 'downloading'
      ? '取消下载'
      : downloadPhase === 'verifying'
        ? '校验签名摘要中…'
        : downloadPhase === 'needs-permission' || downloadPhase === 'ready'
          ? '重新拉起安装'
          : downloadPhase === 'error'
            ? '重新下载更新'
            : '立即更新';

  const primaryButtonBg =
    downloadPhase === 'downloading'
      ? palette.danger
      : downloadPhase === 'verifying'
        ? palette.bgTertiary
        : palette.accent;

  const primaryButtonTextColor =
    downloadPhase === 'verifying' ? palette.textSecondary : palette.accentText;

  return (
    <Modal
      visible={modalVisible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!isBusy) {
          dismissModal();
        }
      }}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          disabled={isBusy}
          onPress={dismissModal}
        />

        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.bgCard,
              borderColor: palette.border,
            },
          ]}>
          <View style={styles.headerRow}>
            <View style={[styles.iconBadge, {backgroundColor: palette.accentSoft}]}>
              <ArrowDownToLine size={20} color={palette.accent} />
            </View>
            <View style={styles.headerTextWrap}>
              <Text style={[styles.title, {color: palette.textPrimary}]}>发现新版本</Text>
              <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
                GitHub Releases · SHA-256 校验安装
              </Text>
            </View>
          </View>

          <View style={styles.metaRow}>
            <View style={[styles.versionPill, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.versionPillText, {color: palette.accent}]}>
                {currentVersionLabel} → {targetVersionLabel}
              </Text>
            </View>
            {packageSizeLabel ? (
              <View style={[styles.sizePill, {backgroundColor: palette.bgMuted}]}>
                <Text style={[styles.sizePillText, {color: palette.textSecondary}]}>
                  {packageSizeLabel}
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.notesBox,
              {
                backgroundColor: isDark ? palette.bgTertiary : palette.bgBase,
                borderColor: palette.border,
              },
            ]}>
            <Text style={[styles.notesHeading, {color: palette.textSecondary}]}>更新内容</Text>
            <ScrollView
              style={styles.notesScroll}
              contentContainerStyle={styles.notesContent}
              showsVerticalScrollIndicator={false}>
              {manifest.notes.map((line, index) => (
                <View key={`${index}-${line}`} style={styles.noteLine}>
                  <View style={[styles.noteDot, {backgroundColor: palette.accent}]} />
                  <Text style={[styles.noteText, {color: palette.textPrimary}]}>{line}</Text>
                </View>
              ))}
            </ScrollView>
          </View>

          {!abiCompatible ? (
            <View style={[styles.banner, {backgroundColor: palette.warningSoft}]}>
              <AlertTriangle size={16} color={palette.warning} style={styles.bannerIcon} />
              <Text style={[styles.bannerText, {color: palette.warning}]}>
                当前安装包为 {manifest.abi} 真机架构，与本机架构
                {supportedAbis.length > 0 ? `（${supportedAbis.join(', ')}）` : ''}不匹配，请前往
                GitHub Release 页面下载适配版本。
              </Text>
            </View>
          ) : null}

          {downloadPhase === 'downloading' ? (
            <View style={styles.progressSection}>
              <View style={styles.progressHeader}>
                <Text style={[styles.progressLabel, {color: palette.textPrimary}]}>
                  正在下载安装包…
                </Text>
                <Text style={[styles.progressPercent, {color: palette.accent}]}>
                  {percent}%
                </Text>
              </View>
              <ProgressBar percent={percent} color={palette.accent} height={6} />
              <Text style={[styles.progressBytes, {color: palette.textSecondary}]}>
                {formatDownloadProgress(downloadedBytes, totalBytes || manifest.sizeBytes)}
              </Text>
            </View>
          ) : null}

          {downloadPhase === 'verifying' ? (
            <View style={[styles.banner, {backgroundColor: palette.accentSoft}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <View style={styles.bannerBody}>
                <Text style={[styles.bannerText, {color: palette.accent}]}>
                  正在校验 SHA-256 签名摘要…
                </Text>
              </View>
            </View>
          ) : null}

          {downloadPhase === 'needs-permission' ? (
            <View style={[styles.banner, {backgroundColor: palette.warningSoft}]}>
              <ShieldCheck size={16} color={palette.warning} style={styles.bannerIcon} />
              <Text style={[styles.bannerText, {color: palette.warning}]}>
                请在系统设置中允许安装未知应用，返回后将自动继续安装；也可手动点击下方「重新拉起安装」。
              </Text>
            </View>
          ) : null}

          {downloadPhase === 'ready' ? (
            <View style={[styles.banner, {backgroundColor: palette.successSoft}]}>
              <CheckCircle2 size={16} color={palette.success} style={styles.bannerIcon} />
              <Text style={[styles.bannerText, {color: palette.success}]}>
                安装包已完成 SHA-256 校验，如未弹出系统安装器可点击「重新拉起安装」。
              </Text>
            </View>
          ) : null}

          {downloadPhase === 'error' && errorMessage ? (
            <View style={[styles.banner, {backgroundColor: palette.dangerSoft}]}>
              <AlertTriangle size={16} color={palette.danger} style={styles.bannerIcon} />
              <Text style={[styles.bannerText, {color: palette.danger}]}>{errorMessage}</Text>
            </View>
          ) : null}

          <View style={styles.actionsColumn}>
            <Pressable
              accessibilityRole="button"
              disabled={downloadPhase === 'verifying'}
              onPress={handlePrimaryAction}
              style={({pressed}) => [
                styles.primaryButton,
                {
                  backgroundColor: primaryButtonBg,
                  opacity: downloadPhase === 'verifying' ? 0.7 : pressed ? 0.85 : 1,
                },
              ]}>
              <Text style={[styles.primaryButtonText, {color: primaryButtonTextColor}]}>
                {primaryButtonLabel}
              </Text>
            </Pressable>

            {!isBusy ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  void remindLater();
                }}
                style={({pressed}) => [
                  styles.secondaryButton,
                  {
                    backgroundColor: palette.bgMuted,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}>
                <Text style={[styles.secondaryButtonText, {color: palette.textSecondary}]}>
                  稍后提醒
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="link"
              onPress={() => {
                void Haptics.selectionAsync();
                void openReleasePage();
              }}
              style={({pressed}) => [styles.fallbackLink, {opacity: pressed ? 0.6 : 1}]}>
              <ExternalLink size={13} color={palette.textMuted} />
              <Text style={[styles.fallbackLinkText, {color: palette.textMuted}]}>
                浏览器打开 GitHub Release 下载
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: RADIUS.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...TYPOGRAPHY.headline,
    fontSize: 18,
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  versionPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  versionPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sizePill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  sizePillText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  notesBox: {
    borderRadius: RADIUS.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  notesHeading: {
    ...TYPOGRAPHY.caption,
    fontWeight: '600',
  },
  notesScroll: {
    maxHeight: 150,
  },
  notesContent: {
    gap: 6,
  },
  noteLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  noteDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginTop: 7,
  },
  noteText: {
    ...TYPOGRAPHY.footnote,
    flex: 1,
    lineHeight: 19,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  bannerIcon: {
    marginTop: 2,
  },
  bannerBody: {
    flex: 1,
  },
  bannerText: {
    ...TYPOGRAPHY.footnote,
    flex: 1,
    lineHeight: 18,
  },
  progressSection: {
    gap: 6,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabel: {
    ...TYPOGRAPHY.footnote,
    fontWeight: '600',
  },
  progressPercent: {
    ...TYPOGRAPHY.footnote,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  progressBytes: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  actionsColumn: {
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  primaryButton: {
    minHeight: 44,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  primaryButtonText: {
    ...TYPOGRAPHY.body,
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryButton: {
    minHeight: 42,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  secondaryButtonText: {
    ...TYPOGRAPHY.body,
    fontSize: 15,
    fontWeight: '500',
  },
  fallbackLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  fallbackLinkText: {
    ...TYPOGRAPHY.caption,
  },
});
