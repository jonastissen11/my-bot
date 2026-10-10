import Combine
import SwiftUI
import WebKit

/// Die My-Bot-Oberfläche in einem eingebauten Browser (WKWebView). Cookies bleiben gespeichert, die Anmeldung also auch.
struct WebView: UIViewRepresentable {
    let server: URL
    /// Seite, die zuerst geladen wird (sonst die Startseite des Servers)
    var start: URL? = nil

    func makeCoordinator() -> Coordinator { Coordinator(server: server) }

    func makeUIView(context: Context) -> WKWebView {
        let model = AppModel.shared
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let content = WKUserContentController()
        content.addUserScript(WKUserScript(source: model.bootstrapScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(context.coordinator, name: "mybot")
        config.userContentController = content

        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = UIColor(appBackground)
        web.scrollView.backgroundColor = UIColor(appBackground)
        // Ränder (Notch, Home-Balken) regelt die Web-App selbst über env(safe-area-inset-*), wie als Web-App vom Home-Bildschirm
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsLinkPreview = false
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true } // Safari → Entwickler → iPhone
        #endif
        if start == nil { model.webView = web }
        web.load(URLRequest(url: start ?? model.startURL(for: server)))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "mybot")
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let server: URL

        init(server: URL) { self.server = server }

        private func isOwn(_ url: URL?) -> Bool {
            guard let url else { return false }
            if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return true }
            return url.host == server.host && url.port == server.port
        }

        // MARK: Nachrichten der Web-App

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            let body = message.body
            Task { @MainActor in AppModel.shared.handle(message: body) }
        }

        // MARK: Mikrofon und Kamera: für den eigenen Server ohne Nachfrage (iOS fragt nur beim allerersten Mal)

        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                     type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(origin.host == server.host ? .grant : .prompt)
        }

        // MARK: Links: der eigene Server bleibt in der App, alles andere öffnet Safari

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, action.targetFrame?.isMainFrame == true else { return decisionHandler(.allow) }
            if isOwn(url) { return decisionHandler(.allow) }
            if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" || url.scheme == "tel" {
                UIApplication.shared.open(url)
            }
            decisionHandler(.cancel)
        }

        /// Neue Fenster (target=_blank, window.open): fremde Seiten und die Google-Anmeldung in Safari (Google erlaubt keine
        /// Anmeldung in eingebauten Browsern; die Seite zeigt danach einen Code für die App), eigene Seiten als Blatt in der App.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            let url = action.request.url
            if let url, !isOwn(url) || url.path.hasPrefix("/api/login/google") {
                UIApplication.shared.open(url)
                return nil
            }
            let popup = WKWebView(frame: .zero, configuration: configuration)
            popup.uiDelegate = self
            let sheet = PopupController(web: popup)
            topController(of: webView)?.present(UINavigationController(rootViewController: sheet), animated: true)
            return popup
        }

        func webViewDidClose(_ webView: WKWebView) {
            webView.window?.rootViewController?.presentedViewController?.dismiss(animated: true)
        }

        // MARK: Fehler beim Laden (z. B. Tailscale aus, Server neu gestartet)

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            Task { @MainActor in AppModel.shared.loadError = nil }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let nsError = error as NSError
            if nsError.code == NSURLErrorCancelled { return }
            let message = nsError.localizedDescription
            Task { @MainActor in AppModel.shared.loadError = message }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        // MARK: alert/confirm/prompt der Web-App als iPhone-Dialoge

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping () -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            present(alert, from: webView, otherwise: completionHandler)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping (Bool) -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Abbrechen", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            present(alert, from: webView) { completionHandler(false) }
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: "Abbrechen", style: .cancel) { _ in completionHandler(nil) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
            present(alert, from: webView) { completionHandler(nil) }
        }

        private func present(_ alert: UIAlertController, from webView: WKWebView, otherwise: @escaping () -> Void) {
            guard let top = topController(of: webView) else { return otherwise() }
            top.present(alert, animated: true)
        }

        private func topController(of view: UIView) -> UIViewController? {
            var top = view.window?.rootViewController
            while let next = top?.presentedViewController { top = next }
            return top
        }
    }
}

/// Blatt für Fenster, die die Web-App selbst öffnet (z. B. eine Datei in neuem Tab), mit „Fertig“ oben.
final class PopupController: UIViewController {
    private let web: WKWebView

    init(web: WKWebView) {
        self.web = web
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("nicht benutzt") }

    override func loadView() { view = web }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        web.publisher(for: \.title).receive(on: RunLoop.main).sink { [weak self] title in self?.title = title }.store(in: &subscriptions)
    }

    private var subscriptions: Set<AnyCancellable> = []
}
