package expo.modules.paystackpaymentsheet

import androidx.fragment.app.FragmentActivity
import com.paystack.android.core.Paystack
import com.paystack.android.ui.paymentsheet.PaymentSheet
import com.paystack.android.ui.paymentsheet.PaymentSheetResult
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.queues.Queues

class PaystackPaymentSheetModule : Module() {
  private var pendingPromise: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("PaystackPaymentSheet")

    AsyncFunction("present") { publicKey: String, accessCode: String, promise: Promise ->
      if (pendingPromise != null) {
        promise.reject("ERR_PAYSTACK_IN_PROGRESS", "A Paystack payment sheet is already open.")
        return@AsyncFunction
      }

      if (!publicKey.startsWith("pk_test_")) {
        promise.reject("ERR_PAYSTACK_PUBLIC_KEY", "A Paystack Test Mode public key is required.")
        return@AsyncFunction
      }

      val activity = appContext.activityProvider?.currentActivity as? FragmentActivity
      if (activity == null) {
        promise.reject("ERR_PAYSTACK_ACTIVITY", "No active Android activity is available.")
        return@AsyncFunction
      }

      pendingPromise = promise
      try {
        val paystack = Paystack.builder()
          .setPublicKey(publicKey)
          .setLoggingEnabled(false)
          .build()
        val paymentSheet = PaymentSheet(activity) { result ->
          resolvePaymentResult(result)
        }
        paymentSheet.launch(paystack, accessCode)
      } catch (error: Throwable) {
        pendingPromise = null
        promise.reject(
          "ERR_PAYSTACK_SHEET",
          error.message ?: "Unable to open Paystack's secure card form.",
          error
        )
      }
    }.runOnQueue(Queues.MAIN)
  }

  private fun resolvePaymentResult(result: PaymentSheetResult) {
    val promise = pendingPromise ?: return
    pendingPromise = null

    when (result) {
      PaymentSheetResult.Cancelled -> promise.resolve(
        mapOf("status" to "cancelled")
      )
      is PaymentSheetResult.Completed -> promise.resolve(
        mapOf(
          "status" to "completed",
          "reference" to result.paymentCompletionDetails.reference
        )
      )
      is PaymentSheetResult.Failed -> promise.resolve(
        mapOf(
          "status" to "failed",
          "reference" to result.reference,
          "message" to (result.error.message ?: "Paystack could not complete the card payment.")
        )
      )
    }
  }
}
