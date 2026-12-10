package com.zkl2333.screepsclient.updater

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.coroutineContext

private const val PROGRESS_EVENT_NAME = "onDownloadProgress"
private const val UPDATES_SUBDIR = "updates"
private const val FILE_PROVIDER_SUFFIX = ".appupdater.fileprovider"
private const val MAX_REDIRECTS = 8
private const val PROGRESS_THROTTLE_MS = 120L
private const val BUFFER_SIZE_BYTES = 16 * 1024
private val SHA256_REGEX = Regex("^[0-9a-f]{64}$")

class AndroidAppUpdaterModule : Module() {
  private val cancelRequested = AtomicBoolean(false)
  private val downloadInProgress = AtomicBoolean(false)
  private val activeConnectionRef = AtomicReference<HttpURLConnection?>(null)

  override fun definition() = ModuleDefinition {
    Name("AndroidAppUpdater")

    Events(PROGRESS_EVENT_NAME)

    Function("getInstalledVersionInfo") {
      val context = requireContext()
      val packageInfo = getPackageInfoCompat(context)
      val versionName = packageInfo.versionName ?: "0.0.0"
      val versionCode = PackageInfoCompat.getLongVersionCode(packageInfo).toInt()
      mapOf(
        "versionName" to versionName,
        "versionCode" to versionCode,
        "packageName" to context.packageName,
        "supportedAbis" to Build.SUPPORTED_ABIS.toList(),
      )
    }

    Function("canRequestPackageInstalls") {
      val context = requireContext()
      canRequestPackageInstallsInternal(context)
    }

    Function("openUnknownAppSourcesSettings") {
      val context = requireContext()
      openUnknownAppSourcesSettingsInternal(context)
    }

    Function("cancelDownload") {
      cancelRequested.set(true)
      val conn = activeConnectionRef.getAndSet(null)
      if (conn != null) {
        Thread {
          runCatching { conn.disconnect() }
        }.start()
      }
      true
    }

    Function("installApk") { filePath: String ->
      val context = requireContext()
      installApkInternal(context, filePath)
    }

    AsyncFunction("downloadAndVerifyApk").Coroutine {
        url: String,
        versionName: String,
        versionCode: Int,
        expectedSha256: String,
        expectedSizeBytes: Double,
      ->
      val context = requireContext()
      downloadAndVerifyApkInternal(
        context = context,
        downloadUrl = url,
        versionName = versionName,
        versionCode = versionCode,
        expectedSha256 = expectedSha256,
        expectedSizeBytes = expectedSizeBytes.toLong().coerceAtLeast(0L),
      )
    }
  }

  private fun requireContext(): Context {
    return appContext.reactContext
      ?: throw CodedException("NO_CONTEXT", "Android application context is not available.", null)
  }

  private fun getPackageInfoCompat(context: Context): PackageInfo {
    val pm = context.packageManager
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0L))
    } else {
      @Suppress("DEPRECATION")
      pm.getPackageInfo(context.packageName, 0)
    }
  }

  private fun canRequestPackageInstallsInternal(context: Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }

  private fun openUnknownAppSourcesSettingsInternal(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return true
    }
    val intent = Intent(
      Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
      Uri.parse("package:${context.packageName}"),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    return runCatching {
      context.startActivity(intent)
      true
    }.getOrDefault(false)
  }

  private fun installApkInternal(context: Context, filePath: String): String {
    val trimmedPath = filePath.trim()
    if (trimmedPath.isEmpty()) {
      return "FAILED"
    }

    val updatesDir = File(context.cacheDir, UPDATES_SUBDIR).canonicalFile
    val apkFile = runCatching { File(trimmedPath).canonicalFile }.getOrNull() ?: return "FAILED"

    val allowedPrefix = updatesDir.path + File.separator
    if (!apkFile.path.startsWith(allowedPrefix) || !apkFile.isFile || apkFile.length() <= 0L) {
      return "FAILED"
    }

    if (!canRequestPackageInstallsInternal(context)) {
      openUnknownAppSourcesSettingsInternal(context)
      return "NEEDS_PERMISSION"
    }

    return runCatching {
      val uri = FileProvider.getUriForFile(
        context,
        "${context.packageName}$FILE_PROVIDER_SUFFIX",
        apkFile,
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      "LAUNCHED"
    }.getOrDefault("FAILED")
  }

  private suspend fun downloadAndVerifyApkInternal(
    context: Context,
    downloadUrl: String,
    versionName: String,
    versionCode: Int,
    expectedSha256: String,
    expectedSizeBytes: Long,
  ): Map<String, Any> = withContext(Dispatchers.IO) {
    val trimmedUrl = downloadUrl.trim()
    if (!trimmedUrl.startsWith("https://", ignoreCase = true)) {
      throw CodedException("INVALID_URL", "Download URL must use HTTPS.", null)
    }

    val normalizedExpectedSha = expectedSha256.trim().lowercase()
    if (!SHA256_REGEX.matches(normalizedExpectedSha)) {
      throw CodedException("INVALID_SHA256", "Expected SHA-256 must be a 64-character hex string.", null)
    }

    if (versionCode <= 0) {
      throw CodedException("INVALID_VERSION_CODE", "versionCode must be a positive integer.", null)
    }

    if (!downloadInProgress.compareAndSet(false, true)) {
      throw CodedException("DOWNLOAD_IN_PROGRESS", "An APK update download is already in progress.", null)
    }

    cancelRequested.set(false)
    val updatesDir = File(context.cacheDir, UPDATES_SUBDIR).apply { mkdirs() }
    val safeVer = versionName.replace(Regex("[^A-Za-z0-9._-]"), "_")
    val targetFile = File(updatesDir, "screeps-mobile-v$safeVer-b$versionCode.apk")
    val tmpFile = File(updatesDir, "${targetFile.name}.tmp")

    try {
      // Reuse verified cached APK if already downloaded for this exact version & digest
      if (targetFile.isFile && targetFile.length() > 0L) {
        val cachedBytes = targetFile.length()
        emitProgress("verifying", 0.99, cachedBytes, cachedBytes)
        val cachedSha = sha256Hex(targetFile)
        if (cachedSha.equals(normalizedExpectedSha, ignoreCase = true)) {
          emitProgress("ready", 1.0, cachedBytes, cachedBytes)
          return@withContext mapOf(
            "filePath" to targetFile.absolutePath,
            "reusedCache" to true,
          )
        }
        targetFile.delete()
      }

      // Clean up stale APKs and leftover temporary files from older versions
      updatesDir.listFiles()?.forEach { old ->
        if (old.isFile && old.name != targetFile.name) {
          old.delete()
        }
      }
      if (tmpFile.exists()) {
        tmpFile.delete()
      }

      emitProgress("downloading", 0.0, 0L, expectedSizeBytes)
      val conn = openFollowingRedirects(trimmedUrl)
      activeConnectionRef.set(conn)

      try {
        if (cancelRequested.get()) {
          throw CodedException("CANCELLED", "Download cancelled.", null)
        }

        val statusCode = conn.responseCode
        if (statusCode !in 200..299) {
          throw CodedException("HTTP_ERROR", "HTTP_$statusCode", null)
        }

        val totalBytes = conn.contentLengthLong.takeIf { it > 0L } ?: expectedSizeBytes
        val digest = MessageDigest.getInstance("SHA-256")
        var downloadedBytes = 0L
        var lastEmitMs = 0L
        val buffer = ByteArray(BUFFER_SIZE_BYTES)

        conn.inputStream.buffered().use { input ->
          tmpFile.outputStream().buffered().use { output ->
            while (true) {
              if (cancelRequested.get()) {
                throw CodedException("CANCELLED", "Download cancelled.", null)
              }
              coroutineContext.ensureActive()

              val bytesRead = input.read(buffer)
              if (bytesRead <= 0) {
                break
              }
              output.write(buffer, 0, bytesRead)
              digest.update(buffer, 0, bytesRead)
              downloadedBytes += bytesRead

              val nowMs = System.currentTimeMillis()
              if (nowMs - lastEmitMs >= PROGRESS_THROTTLE_MS) {
                lastEmitMs = nowMs
                val progress = if (totalBytes > 0L) {
                  (downloadedBytes.toDouble() / totalBytes.toDouble()).coerceIn(0.0, 0.99)
                } else {
                  0.0
                }
                emitProgress("downloading", progress, downloadedBytes, totalBytes)
              }
            }
          }
        }

        if (cancelRequested.get()) {
          throw CodedException("CANCELLED", "Download cancelled.", null)
        }

        val finalTotal = if (totalBytes > 0L) totalBytes else downloadedBytes
        emitProgress("verifying", 0.99, downloadedBytes, finalTotal)

        val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
        if (!actualSha.equals(normalizedExpectedSha, ignoreCase = true)) {
          tmpFile.delete()
          throw CodedException(
            "SHA256_MISMATCH",
            "SHA256_MISMATCH: expected $normalizedExpectedSha, got $actualSha",
            null,
          )
        }

        if (targetFile.exists()) {
          targetFile.delete()
        }
        if (!tmpFile.renameTo(targetFile)) {
          tmpFile.copyTo(targetFile, overwrite = true)
          tmpFile.delete()
        }

        val finalBytes = targetFile.length()
        emitProgress("ready", 1.0, finalBytes, finalBytes)
        mapOf(
          "filePath" to targetFile.absolutePath,
          "reusedCache" to false,
        )
      } finally {
        activeConnectionRef.compareAndSet(conn, null)
        runCatching { conn.disconnect() }
      }
    } catch (e: CodedException) {
      if (tmpFile.exists()) {
        tmpFile.delete()
      }
      throw e
    } catch (e: CancellationException) {
      if (tmpFile.exists()) {
        tmpFile.delete()
      }
      throw CodedException("CANCELLED", "Download cancelled.", e)
    } catch (t: Throwable) {
      if (tmpFile.exists()) {
        tmpFile.delete()
      }
      if (cancelRequested.get()) {
        throw CodedException("CANCELLED", "Download cancelled.", t)
      }
      throw CodedException("DOWNLOAD_FAILED", t.message ?: t::class.java.simpleName, t)
    } finally {
      activeConnectionRef.set(null)
      downloadInProgress.set(false)
    }
  }

  private fun emitProgress(
    phase: String,
    progress: Double,
    downloadedBytes: Long,
    totalBytes: Long,
  ) {
    sendEvent(
      PROGRESS_EVENT_NAME,
      mapOf(
        "phase" to phase,
        "progress" to progress,
        "downloadedBytes" to downloadedBytes.toDouble(),
        "totalBytes" to totalBytes.toDouble(),
      ),
    )
  }

  private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
    var currentUrl = initialUrl
    repeat(MAX_REDIRECTS) {
      if (cancelRequested.get()) {
        throw CodedException("CANCELLED", "Download cancelled.", null)
      }
      val parsed = URL(currentUrl)
      if (!parsed.protocol.equals("https", ignoreCase = true)) {
        throw CodedException("INVALID_REDIRECT", "Refused non-HTTPS redirect target.", null)
      }
      val conn = (parsed.openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 15_000
        readTimeout = 30_000
        instanceFollowRedirects = false
        setRequestProperty("User-Agent", "ScreepsMobile-Android-Updater/1.0")
        setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
      }
      activeConnectionRef.set(conn)
      val code = conn.responseCode
      if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
        val location = conn.getHeaderField("Location")
        activeConnectionRef.compareAndSet(conn, null)
        conn.disconnect()
        if (location.isNullOrBlank()) {
          throw CodedException("REDIRECT_ERROR", "Redirect response $code missing Location header.", null)
        }
        currentUrl = URL(parsed, location).toString()
      } else {
        return conn
      }
    }
    throw CodedException("TOO_MANY_REDIRECTS", "Exceeded maximum redirects ($MAX_REDIRECTS).", null)
  }

  private fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(BUFFER_SIZE_BYTES)
    file.inputStream().buffered().use { input ->
      while (true) {
        val read = input.read(buffer)
        if (read <= 0) {
          break
        }
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }
}
