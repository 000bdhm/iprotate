import Foundation
import WebKit

/// Receives `{id, method, data}` from bridge.js and answers with `_resolve(id, json)`.
final class Bridge: NSObject, WKScriptMessageHandler {
    static let shared = Bridge()

    private weak var webView: WKWebView?

    func attach(_ view: WKWebView) {
        webView = view
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? String,
              let method = body["method"] as? String else { return }
        let data = body["data"] as? [String: Any] ?? [:]
        Engine.shared.handle(method: method, data: data) { [weak self] payload in
            self?.resolve(id: id, payload: payload)
        }
    }

    private func resolve(id: String, payload: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let script = "window.iprotate && window.iprotate._resolve(\(literal(id)), \(literal(json)))"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(script)
        }
    }

    /// JSON string literal, safe to embed in JavaScript source.
    private func literal(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let text = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(text.dropFirst().dropLast())
    }
}
