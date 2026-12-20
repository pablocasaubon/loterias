package es.pablo.loterias

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private var photoCb: String? = null

    private val pickPhoto = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val cb = photoCb ?: return@registerForActivityResult
        photoCb = null
        if (uri == null) reply(cb, false, "cancelado") else readPhoto(cb, uri)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.webViewClient = WebViewClient()
        web.addJavascriptInterface(Bridge(), "Android")
        setContentView(web)
        web.loadUrl("file:///android_asset/index.html")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finish()
        })
    }

    /** Devuelve una respuesta a la página: window.__nativeCb(id, ok, datos) */
    private fun reply(id: String, ok: Boolean, data: String) = main.post {
        web.evaluateJavascript("window.__nativeCb(${JSONObject.quote(id)}, $ok, ${JSONObject.quote(data)})", null)
    }

    private fun scanResult(codes: List<String>, text: String) =
        JSONObject().put("codigos", JSONArray(codes)).put("texto", text).toString()

    /** Lee los códigos (QR y de barras) de una foto; si no hay, lee el texto impreso. */
    private fun readPhoto(cb: String, uri: Uri) {
        val image = try { InputImage.fromFilePath(this, uri) } catch (e: Exception) { reply(cb, false, "No se pudo abrir la foto"); return }
        BarcodeScanning.getClient().process(image)
            .addOnSuccessListener { barcodes ->
                val codes = barcodes.mapNotNull { it.rawValue }
                TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(image)
                    .addOnSuccessListener { reply(cb, true, scanResult(codes, it.text)) }
                    .addOnFailureListener { reply(cb, true, scanResult(codes, "")) }
            }
            .addOnFailureListener { reply(cb, false, "No se pudo leer la foto: ${it.message}") }
    }

    /**
     * Abre una página en un navegador invisible y devuelve su texto. Lo usan las webs
     * oficiales, que no responden a descargas directas pero sí a un navegador normal.
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun hiddenBrowser(cb: String, url: String, expectJson: Boolean) {
        val wv = WebView(this)
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.blockNetworkImage = true
        var done = false
        var tries = 0
        fun finish(ok: Boolean, data: String) {
            if (done) return
            done = true
            reply(cb, ok, data)
            main.post { wv.destroy() }
        }
        fun read() {
            if (done) return
            wv.evaluateJavascript("document.body ? document.body.innerText : ''") { raw ->
                val text = try { JSONArray("[$raw]").getString(0) } catch (e: Exception) { "" }
                val t = text.trim()
                val looksJson = t.startsWith("[") || t.startsWith("{")
                when {
                    !expectJson && t.length > 200 -> finish(true, t)
                    expectJson && looksJson -> finish(true, t)
                    ++tries < 15 -> main.postDelayed({ read() }, 1000)
                    else -> finish(false, if (t.isEmpty()) "la web no respondió" else "respuesta inesperada: ${t.take(120)}")
                }
            }
        }
        wv.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, u: String?) { main.postDelayed({ read() }, 700) }
        }
        main.postDelayed({ finish(false, "tiempo de espera agotado") }, 30000)
        wv.loadUrl(url)
    }

    inner class Bridge {
        /** Cámara: lector de QR y códigos de barras de Google (no necesita permiso de cámara) */
        @JavascriptInterface
        fun scan(cb: String) = main.post {
            GmsBarcodeScanning.getClient(this@MainActivity).startScan()
                .addOnSuccessListener { reply(cb, true, scanResult(listOfNotNull(it.rawValue), "")) }
                .addOnCanceledListener { reply(cb, false, "cancelado") }
                .addOnFailureListener { reply(cb, false, "No se pudo abrir el escáner: ${it.message}") }
        }

        @JavascriptInterface
        fun photo(cb: String) = main.post {
            photoCb = cb
            pickPhoto.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }

        @JavascriptInterface
        fun http(cb: String, url: String) {
            thread {
                try {
                    val c = URL(url).openConnection() as HttpURLConnection
                    c.connectTimeout = 15000
                    c.readTimeout = 20000
                    val code = c.responseCode
                    if (code !in 200..299) throw Exception("HTTP $code")
                    reply(cb, true, c.inputStream.bufferedReader().use { it.readText() })
                } catch (e: Exception) {
                    reply(cb, false, e.message ?: "error de red")
                }
            }
        }

        @JavascriptInterface
        fun browser(cb: String, url: String, expectJson: Boolean) = main.post { hiddenBrowser(cb, url, expectJson) }
    }
}
