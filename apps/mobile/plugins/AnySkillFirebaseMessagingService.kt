package com.anyskill.mobile

import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Routes incoming marketplace matches through a native high-priority notification.
 * All other push types continue through Expo Notifications unchanged.
 */
class AnySkillFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // Notification payloads are displayed by Android itself when the app is
    // backgrounded or locked. In the foreground, pass them to Expo so its JS
    // handler can open the in-app incoming-request experience without a banner.
    if (remoteMessage.notification != null) {
      super.onMessageReceived(remoteMessage)
      return
    }

    if (remoteMessage.data["type"] != "MATCHED_REQUEST") {
      super.onMessageReceived(remoteMessage)
      return
    }

    val requestId = remoteMessage.data["requestId"]
    if (requestId.isNullOrBlank()) {
      Log.e(TAG, "Rejected MATCHED_REQUEST without a request identifier")
      super.onMessageReceived(remoteMessage)
      return
    }

    val preferences = getSharedPreferences(PREFERENCES, MODE_PRIVATE)
    val receiptKey = "matched_request_$requestId"
    val now = System.currentTimeMillis()
    synchronized(preferences) {
      val previousReceipt = preferences.getLong(receiptKey, 0L)
      if (previousReceipt > 0L && now - previousReceipt < DEDUPE_WINDOW_MS) {
        Log.i(TAG, "Ignored duplicate MATCHED_REQUEST within dedupe window")
        return
      }

      val keyguard = getSystemService(KeyguardManager::class.java)
      val foregroundUnlocked = isAppInForeground() && keyguard?.isKeyguardLocked != true
      try {
        if (foregroundUnlocked) {
          // Expo dispatches the data message to the foreground JS notification
          // listener. App-level polling is the recovery path if JS is starting.
          Log.i(TAG, "MATCHED_REQUEST received while app is foreground and unlocked")
          super.onMessageReceived(remoteMessage)
          preferences.edit().putLong(receiptKey, now).apply()
        } else if (showIncomingRequest(requestId, remoteMessage.data)) {
          preferences.edit().putLong(receiptKey, now).apply()
        } else {
          // Do not suppress a duplicate delivery if FCM sends one. Foreground
          // API reconciliation is a separate recovery path; FCM retry is not guaranteed.
          Log.e(TAG, "MATCHED_REQUEST could not be posted; dedupe record was not written")
        }
      } catch (error: Exception) {
        Log.e(TAG, "MATCHED_REQUEST handling failed; leaving it eligible for redelivery", error)
      }
    }
  }

  private fun isAppInForeground(): Boolean {
    val processInfo = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(processInfo)
    return processInfo.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  private fun showIncomingRequest(requestId: String, payload: Map<String, String>): Boolean {
    val manager = getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) {
      Log.e(TAG, "Notifications are disabled for the app; incoming request cannot be displayed")
      return false
    }

    ensureIncomingChannel(manager)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = manager.getNotificationChannel(CHANNEL_ID)
      if (channel == null || channel.importance == NotificationManager.IMPORTANCE_NONE) {
        Log.e(TAG, "Incoming-request notification channel is missing or blocked")
        return false
      }
      Log.i(
        TAG,
        "Incoming channel ready: importance=${channel.importance}, soundEnabled=${channel.sound != null}, lockscreenVisibility=${channel.lockscreenVisibility}"
      )
    }

    val incomingIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse("anyskill://incoming-request/$requestId")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = PendingIntent.getActivity(
      this,
      requestId.hashCode(),
      incomingIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val fullScreenAllowed = Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent()
    Log.i(TAG, "Posting MATCHED_REQUEST alert; fullScreenAllowed=$fullScreenAllowed, keyguardLocked=${getSystemService(KeyguardManager::class.java)?.isKeyguardLocked}")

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
      // Android 14+ may deny full-screen access to apps outside calling/alarm
      // use cases. The high-priority lock-screen notification remains the fallback.
      .setFullScreenIntent(pendingIntent.takeIf { fullScreenAllowed }, true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setTimeoutAfter(300_000L)
      .build()

    manager.notify("anyskill-incoming-$requestId", requestId.hashCode(), notification)
    Log.i(TAG, "MATCHED_REQUEST notification handed to Android NotificationManager")
    return true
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
    Log.i(TAG, "Created high-importance incoming-request notification channel")
  }

  companion object {
    private const val TAG = "AnySkillIncomingPush"
    private const val CHANNEL_ID = "anyskill_incoming_request_alerts_v2"
    private const val PREFERENCES = "anyskill_incoming_requests"
    private const val DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000L
  }
}
