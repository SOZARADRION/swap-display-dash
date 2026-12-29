package com.minhaempresa.swapdisplaydash

import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject

/** window.AndroidPush na página: registra este celular no Firebase e entrega o identificador dele. */
class PushBridge(private val webView: WebView) {
  /** Responde com o evento "push-id"; o detalhe é null se o Firebase não respondeu. */
  @JavascriptInterface
  fun register() {
    FirebaseMessaging.getInstance().register().onSuccessTask {
      FirebaseInstallations.getInstance().id
    }.addOnCompleteListener { task ->
      val detail = if (task.isSuccessful) JSONObject.quote(task.result) else "null"
      webView.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('push-id', { detail: $detail }))",
        null
      )
    }
  }

  @JavascriptInterface
  fun unregister() {
    FirebaseMessaging.getInstance().unregister()
  }
}
