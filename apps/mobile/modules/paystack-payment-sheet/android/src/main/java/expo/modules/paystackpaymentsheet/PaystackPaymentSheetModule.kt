package expo.modules.paystackpaymentsheet

import android.app.Activity
import android.content.Intent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val PAYSTACK_REQUEST_CODE = 51324

class PaystackPaymentSheetModule : Module() {
  private var pendingPromise: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("PaystackPaymentSheet")

    AsyncFunction("present") { publicKey: String, accessCode: String, promise: Promise ->
      if (pendingPromise != null) {
        promise.reject("ERR_PAYSTACK_IN_PROGRESS", "A Paystack payment sheet is already open.", null)
        return@AsyncFunction
      }

      if (!publicKey.startsWith("pk_test_")) {
        promise.reject("ERR_PAYSTACK_PUBLIC_KEY", "A Paystack Test Mode public key is required.", null)
        return@AsyncFunction
      }

      val activity = appContext.activityProvider?.currentActivity
      if (activity == null || activity.isFinishing) {
        promise.reject("ERR_PAYSTACK_ACTIVITY", "No active Android activity is available.", null)
        return@AsyncFunction
      }

      pendingPromise = promise
      try {
        val intent = Intent(activity, PaystackPaymentActivity::class.java).apply {
          putExtra(PaystackPaymentActivity.EXTRA_PUBLIC_KEY, publicKey)
          putExtra(PaystackPaymentActivity.EXTRA_ACCESS_CODE, accessCode)
        }
        activity.startActivityForResult(intent, PAYSTACK_REQUEST_CODE)
      } catch (error: Throwable) {
        pendingPromise = null
        promise.reject(
          "ERR_PAYSTACK_SHEET",
          error.message ?: "Unable to open Paystack's secure card form.",
          error
        )
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      if (payload.requestCode != PAYSTACK_REQUEST_CODE) return@OnActivityResult
      val promise = pendingPromise ?: return@OnActivityResult
      pendingPromise = null

      val data = payload.data
      if (payload.resultCode != Activity.RESULT_OK || data == null) {
        promise.resolve(mapOf("status" to "cancelled"))
      } else {
        val result = mutableMapOf<String, Any?>(
          "status" to (data.getStringExtra(PaystackPaymentActivity.EXTRA_STATUS) ?: "failed")
        )
        data.getStringExtra(PaystackPaymentActivity.EXTRA_REFERENCE)?.let {
          result["reference"] = it
        }
        data.getStringExtra(PaystackPaymentActivity.EXTRA_MESSAGE)?.let {
          result["message"] = it
        }
        promise.resolve(result)
      }
    }
  }
}