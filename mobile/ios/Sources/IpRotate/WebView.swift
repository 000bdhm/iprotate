import SwiftUI
import UIKit
import WebKit

/// Hosts the same React bundle the Android app ships, with the native bridge injected.
/// Any load failure is shown on screen, so a black screen is never silent.
/// The error label is a UIKit view on purpose: SwiftUI's `@State` needs a SwiftUI runtime
/// type (`LazyState`) that iOS 18 does not have, and the app aborts at launch.
struct ContentView: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView {
        WebShell.make()
    }

    func updateUIView(_ view: UIView, context: Context) {}
}

final class WebShell: UIView {
    private let webView: WKWebView
    private let message = UILabel()
    private let progress = UILabel()
    private var progressObservation: NSKeyValueObservation?
    private var hasError = false

    override init(frame: CGRect) {
        webView = WKWebView(frame: .zero, configuration: WebShell.configuration())
        super.init(frame: frame)
        backgroundColor = WebShell.dark
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        addSubview(webView)

        message.translatesAutoresizingMaskIntoConstraints = false
        message.numberOfLines = 0
        message.textAlignment = .center
        message.textColor = .white
        message.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        message.isHidden = true
        addSubview(message)

        progress.translatesAutoresizingMaskIntoConstraints = false
        progress.textColor = .white
        progress.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
        progress.text = "0%"
        addSubview(progress)
        progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] view, _ in
            self?.updateProgress(view.estimatedProgress)
        }
        LogHandler.shared.shell = self

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
            progress.centerXAnchor.constraint(equalTo: centerXAnchor),
            progress.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -12),
            message.centerYAnchor.constraint(equalTo: centerYAnchor),
            message.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 24),
            message.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -24),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        NSLog("IpRotate diag: shell=\(bounds.size.width)x\(bounds.size.height) web=\(webView.bounds.size.width)x\(webView.bounds.size.height) hidden=\(webView.isHidden)")
    }

    static let scheme = "iprotate"
    static let host = "localhost"
    static let dark = UIColor(red: 9 / 255, green: 9 / 255, blue: 10 / 255, alpha: 1)

    static func make() -> UIView {
        let shell = WebShell(frame: .zero)
        shell.start()
        return shell
    }

    static func configuration() -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(Bridge.shared, name: "iprotate")
        config.userContentController.add(LogHandler.shared, name: "iprotateLog")
        let hook = """
        (function(){
          function s(t){try{window.webkit.messageHandlers.iprotateLog.postMessage(String(t))}catch(e){}}
          window.addEventListener('error',function(e){
            if(e.target&&e.target!==window){s('load failed: '+(e.target.src||e.target.href));return;}
            s('JS error: '+e.message+' @'+String(e.filename||'').split('/').pop()+':'+e.lineno+':'+e.colno);
          },true);
          window.addEventListener('unhandledrejection',function(e){s('Promise: '+(e.reason&&e.reason.stack||e.reason))});
        })();
        """
        config.userContentController.addUserScript(
            WKUserScript(source: hook, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )
        config.setURLSchemeHandler(WebBundleSchemeHandler(), forURLScheme: scheme)

        if let script = Bundle.module.url(forResource: "bridge", withExtension: "js"), let source = try? String(contentsOf: script, encoding: .utf8) {
            config.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        }
        return config
    }

    private func start() {
        webView.isOpaque = false
        webView.backgroundColor = WebShell.dark
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        Bridge.shared.attach(webView)

        if let problem = WebShell.bundleProblem() {
            show(problem, white: false)
            return
        }

        // The bundle is served over `iprotate://` so WebKit treats it as a real origin:
        // ES module scripts are refused when the page itself is opened from `file://`.
        if let url = URL(string: "\(WebShell.scheme)://\(WebShell.host)/index.html") {
            webView.load(URLRequest(url: url))
        } else {
            show("bad web address", white: false)
        }
    }

    fileprivate func show(_ text: String, white: Bool) {
        hasError = true
        message.text = text
        message.isHidden = false
        if white { webView.isHidden = true }
    }

    /// Returns a message when the shipped web files are not in the app bundle.
    static func bundleProblem() -> String? {
        if Bundle.module.url(forResource: "bridge", withExtension: "js") == nil {
            return "bridge.js is missing from the app bundle"
        }
        guard let root = Bundle.module.url(forResource: "web", withExtension: nil) else {
            return "web/ is missing from the app bundle"
        }
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent("index.html").path) else {
            return "web/index.html is missing from the app bundle"
        }
        return nil
    }
}

extension WebShell: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        updateProgress(1)
        if !hasError { message.isHidden = true }
        webView.isHidden = false
        // If the page loaded but nothing was drawn, say so on screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            let probe = "'root=' + document.getElementById('root').children.length"
                + " + ' viewport=' + window.innerWidth + 'x' + window.innerHeight"
                + " + ' bodyBg=' + getComputedStyle(document.body).backgroundColor"
            webView.evaluateJavaScript(probe) { value, error in
                let text = String(describing: value ?? "nil")
                NSLog("IpRotate diag: page %@ error %@", text, String(describing: error))
                if error != nil || (value as? String)?.hasPrefix("root=0") == true {
                    self?.show("empty page: \(text)", white: false)
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        show("navigation: \((error as NSError).domain) \(error.localizedDescription)", white: false)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        show("load: \((error as NSError).domain) \(error.localizedDescription)", white: false)
    }
}

/// Answers `iprotate://localhost/...` from `Bundle.module/web`.
final class WebBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root = Bundle.module.url(forResource: "web", withExtension: nil)
    private var active = Set<ObjectIdentifier>()

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        active.insert(ObjectIdentifier(urlSchemeTask))
        let id = ObjectIdentifier(urlSchemeTask)

        guard let url = urlSchemeTask.request.url else {
            finish(urlSchemeTask, id: id, status: 404, mime: "text/plain", data: Data("No URL".utf8))
            return
        }

        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }

        guard let root, let file = WebBundleSchemeHandler.resolve(path: path, root: root) else {
            finish(urlSchemeTask, id: id, status: 404, mime: "text/plain",
                   data: Data("Not found: \(path)".utf8))
            return
        }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let data = (try? Data(contentsOf: file)) ?? Data()
            self?.finish(urlSchemeTask, id: id, status: data.isEmpty ? 404 : 200,
                         mime: WebBundleSchemeHandler.mimeType(for: file.pathExtension), data: data)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        active.remove(ObjectIdentifier(urlSchemeTask))
    }

    private func finish(_ task: WKURLSchemeTask, id: ObjectIdentifier, status: Int, mime: String, data: Data) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.active.contains(id), let url = task.request.url else { return }
            self.active.remove(id)
            let headers = [
                "Content-Type": mime,
                "Content-Length": String(data.count),
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "no-store",
            ]
            guard let response = HTTPURLResponse(url: url, statusCode: status,
                     httpVersion: "HTTP/1.1", headerFields: headers) else { return }
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        }
    }

    /// Blocks `..` escapes and anything that is not inside the bundle's `web` folder.
    private static func resolve(path: String, root: URL) -> URL? {
        let decoded = path.removingPercentEncoding ?? path
        let relative = decoded.hasPrefix("/") ? String(decoded.dropFirst()) : decoded
        guard !relative.isEmpty else { return nil }
        let candidate = root.appendingPathComponent(relative).standardizedFileURL
        let base = root.standardizedFileURL.path
        guard candidate.path.hasPrefix(base) else { return nil }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory),
              !isDirectory.boolValue else { return nil }
        return candidate
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "map": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "wasm": return "application/wasm"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}

extension WebShell {
    fileprivate func updateProgress(_ value: Double) {
        let percent = Int((value * 100).rounded())
        progress.text = "\(percent)%"
        progress.isHidden = false
        if percent >= 100 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
                self?.progress.isHidden = true
            }
        }
    }

    func showJSError(_ text: String) {
        show(text, white: false)
    }
}

/// Receives JS errors and shows them on screen as soon as they happen.
final class LogHandler: NSObject, WKScriptMessageHandler {
    static let shared = LogHandler()
    weak var shell: WebShell?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let text = String(describing: message.body)
        NSLog("IpRotate diag: %@", text)
        DispatchQueue.main.async { [weak self] in self?.shell?.showJSError(text) }
    }
}
