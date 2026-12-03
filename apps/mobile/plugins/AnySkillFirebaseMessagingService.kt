package com.anyskill.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Routes incoming marketplace matches through a native full-screen notification.
 * All other push types continue through Expo Notifications unchanged.
 */
class AnySkillFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    if (remoteMessage.data["type"] != "MATCHED_REQUEST" || isAppInForeground()) {
      super.onMessageReceived(remoteMessage)
      return
    }

    val requestId = remoteMessage.data["requestId"]
    if (requestId.isNullOrBlank()) {
      super.onMessageReceived(remoteMessage)
      return
    }

    showIncomingRequest(requestId, remoteMessage.data)
  }

  private fun isAppInForeground(): Boolean =
    ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

  private fun showIncomingRequest(requestId: String, data: Map<String, String>) {
    val manager = getSystemService(NotificationManager::class.java)
    ensureIncomingChannel(manager)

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

    val title = data["title"]?.takeIf { it.isNotBlank() } ?: "Incoming AnySkill request"
    val body = data["body"]?.takeIf { it.isNotBlank() } ?: "A new service request is waiting for your response."
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_EVENT)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(pendingIntent)
      .setFullScreenIntent(pendingIntent, true)
      .setOngoing(true)
      .setAutoCancel(true)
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
      setSound(null, null)
      enableVibration(true)
    }
    manager.createNotificationChannel(channel)
  }

  companion object {
    private const val CHANNEL_ID = "incoming_requests"
  }
}
