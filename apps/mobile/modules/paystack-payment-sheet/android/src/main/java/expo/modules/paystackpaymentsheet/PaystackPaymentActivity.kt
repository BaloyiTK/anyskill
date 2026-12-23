package expo.modules.paystackpaymentsheet

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import com.paystack.android.core.Paystack
import com.paystack.android.ui.paymentsheet.PaymentSheet
import com.paystack.android.ui.paymentsheet.PaymentSheetResult

class PaystackPaymentActivity : FragmentActivity() {
  companion object {
    const val EXTRA_PUBLIC_KEY = "anyskill.paystack.publicKey"
    const val EXTRA_ACCESS_CODE = "anyskill.paystack.accessCode"
    const val EXTRA_STATUS = "anyskill.paystack.status"
    const val EXTRA_REFERENCE = "anyskill.paystack.reference"
    const val EXTRA_MESSAGE = "anyskill.paystack.message"
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(FrameLayout(this))

    val publicKey = intent.getStringExtra(EXTRA_PUBLIC_KEY)
    val accessCode = intent.getStringExtra(EXTRA_ACCESS_CODE)
    if (publicKey.isNullOrBlank() || accessCode.isNullOrBlank()) {
      finishWithResult("failed", message = "Paystack did not receive a valid card-registration session.")
      return
    }

    try {
      val paystack = Paystack.builder()
        .setPublicKey(publicKey)
        .setLoggingEnabled(false)
        .build()

      val paymentSheet = PaymentSheet(this, ::handlePaymentResult)
      paymentSheet.launch(paystack, accessCode)
    } catch (error: Throwable) {
      finishWithResult(
        "failed",
        message = error.message ?: "Unable to open Paystack's secure card form."
      )
    }
  }

  private fun handlePaymentResult(result: PaymentSheetResult) {
    when (result) {
      PaymentSheetResult.Cancelled -> finishWithResult("cancelled")
      is PaymentSheetResult.Completed -> finishWithResult(
        "completed",
        reference = result.paymentCompletionDetails.reference
      )
      is PaymentSheetResult.Failed -> finishWithResult(
        "failed",
        reference = result.reference,
        message = result.error.message ?: "Paystack could not complete the card payment."
      )
    }
  }

  private fun finishWithResult(status: String, reference: String? = null, message: String? = null) {
    val result = Intent().putExtra(EXTRA_STATUS, status)
    if (reference != null) result.putExtra(EXTRA_REFERENCE, reference)
    if (message != null) result.putExtra(EXTRA_MESSAGE, message)
    setResult(Activity.RESULT_OK, result)
    finish()
  }
}