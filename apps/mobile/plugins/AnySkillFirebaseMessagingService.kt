package com.anyskill.mobile

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import android.app.ActivityManager
import android.media.AudioAttributes
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Routes incoming marketplace matches through a native full-screen notification.
 * All other push types continue through Expo Notifications unchanged.
 */
class AnySkillFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    if (remoteMessage.data["type"] != "MATCHED_REQUEST") {
      super.onMessageReceived(remoteMessage)
      return
    }

    val requestId = remoteMessage.data["requestId"]
    if (requestId.isNullOrBlank()) {
      super.onMessageReceived(remoteMessage)
      return
    }

    // FCM can redeliver a message. Serialize receipt checks and persist only
    // after the message has been handed to Expo or posted natively.
    val preferences = getSharedPreferences(PREFERENCES, MODE_PRIVATE)
    val receiptKey = "matched_request_$requestId"
    val now = System.currentTimeMillis()
    synchronized(preferences) {
      val previousReceipt = preferences.getLong(receiptKey, 0L)
      if (previousReceipt > 0L && now - previousReceipt < DEDUPE_WINDOW_MS) return

      val keyguard = getSystemService(KeyguardManager::class.java)
      if (isAppInForeground() && keyguard?.isKeyguardLocked != true) {
        super.onMessageReceived(remoteMessage)
      } else {
        showIncomingRequest(requestId, remoteMessage.data)
      }

      // Record only after the message has been handed to Expo or posted natively.
      preferences.edit().putLong(receiptKey, now).apply()
    }
  }

  private fun isAppInForeground(): Boolean {
    val processInfo = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(processInfo)
    return processInfo.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  private fun showIncomingRequest(requestId: String, payload: Map<String, String>) {
    val manager = getSystemService(NotificationManager::class.java)
    ensureIncomingChannel(manager)

    val incomingIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      this.data = Uri.parse("anyskill://incoming-request/$requestId")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = PendingIntent.getActivity(
      this,
      requestId.hashCode(),
      incomingIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val title = payload["requestTitle"]?.takeIf { it.isNotBlank() } ?: "Incoming AnySkill request"
    val body = payload["requestBody"]?.takeIf { it.isNotBlank() } ?: "A new service request is waiting for your response."
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_EVENT)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(pendingIntent)
      // Android 14+ may revoke full-screen access for apps that are not
      // eligible calling/alarm apps. Keep a high-priority lock-screen
      // notification as the supported fallback when access is unavailable.
      .setFullScreenIntent(
        pendingIntent.takeIf {
          Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent()
        },
        true
      )
      .setAutoCancel(true)
      .setTimeoutAfter(300_000L)
      .build()

    manager.notify("anyskill-incoming-$requestId", requestId.hashCode(), notification)
  }

  private fun ensureIncomingChannel(manager: NotificationManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Incoming service requests",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "Immediate alerts for new AnySkill service requests."
      lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
      val ringtone = Uri.parse("android.resource://$packageName/raw/incoming_request")
      val audioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
      setSound(ringtone, audioAttributes)
      enableVibration(true)
    }
    manager.createNotificationChannel(channel)
  }

  companion object {
    private const val CHANNEL_ID = "anyskill_incoming_request_alerts_v2"
    private const val PREFERENCES = "anyskill_incoming_requests"
    private const val DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000L
  }
}
