import SwiftUI
import UserNotifications
import WebKit

/// Zustand der App und Brücke zur Web-Oberfläche (Gegenstück: web/src/iosApp.ts).
/// Nachrichten an die Seite gehen als Ereignis „mybot-ios“, die Seite schreibt über window.webkit.messageHandlers.mybot.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    @Published var server: URL? = ServerAddress.saved
    @Published var editingServer = false
    @Published var loadError: String?
    @Published var session: SessionState = .checking
    /// Geöffneter Chat (Navigation), z. B. nach einem Tipp auf einen Hinweis
    @Published var path: [String] = []

    enum SessionState: Equatable {
        case checking, loggedOut, loggedIn, offline(String)
    }

    /// Prüft, ob der Server erreichbar ist und dieses Gerät angemeldet ist.
    func checkSession() async {
        guard server != nil else { return }
        if case .loggedIn = session {} else { session = .checking }
        await API.shared.syncCookiesFromWeb()
        do {
            session = try await API.shared.isLoggedIn() ? .loggedIn : .loggedOut
        } catch {
            session = .offline(error.localizedDescription)
        }
    }

    func logout() async {
        try? await API.shared.send("/logout")
        for cookie in HTTPCookieStorage.shared.cookies ?? [] where cookie.name == "mybot" { HTTPCookieStorage.shared.deleteCookie(cookie) }
        let store = WKWebsiteDataStore.default().httpCookieStore
        for cookie in await store.allCookies() where cookie.name == "mybot" { await store.deleteCookie(cookie) }
        session = .loggedOut
    }

    weak var webView: WKWebView?
    /// Chat aus einem Hinweis, der die App gestartet hat, bevor die Seite geladen war.
    var pendingChat: String?

    /// Apple Push geht nur mit bezahltem Apple-Entwicklerkonto; ohne Konto gebaute Apps haben MyBotPush = NO (ios/project.yml).
    let pushAvailable = AppModel.pushAvailableInBundle
    nonisolated static let pushAvailableInBundle = (Bundle.main.object(forInfoDictionaryKey: "MyBotPush") as? String) == "YES"

    private(set) var pushToken: String? = UserDefaults.standard.string(forKey: "pushToken")

    /// Aus Xcode gestartete Apps bekommen Hinweise über Apples Testserver, TestFlight-Apps über den echten.
    #if DEBUG
    let pushEnvironment = "sandbox"
    #else
    let pushEnvironment = "production"
    #endif

    func setServer(_ url: URL) {
        ServerAddress.saved = url
        loadError = nil
        session = .checking
        server = url
        editingServer = false
    }

    /// Erste Adresse beim Laden: mit ?chat=…, wenn ein Hinweis die App geöffnet hat (versteht die Web-App schon).
    func startURL(for server: URL) -> URL {
        guard let chat = pendingChat, var parts = URLComponents(url: server, resolvingAgainstBaseURL: false) else { return server }
        pendingChat = nil
        parts.path = "/"
        parts.queryItems = [URLQueryItem(name: "chat", value: chat)]
        return parts.url ?? server
    }

    /// Wird vor dem Laden jeder Seite ausgeführt: Die Web-App erkennt daran, dass sie in der iPhone-App läuft.
    var bootstrapScript: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        var info: [String: Any] = ["version": version, "pushAvailable": pushAvailable]
        if let token = pushToken { info["push"] = ["token": token, "environment": pushEnvironment] }
        return "window.mybotIos = \(json(info));"
    }

    // MARK: Hinweise

    func enablePush() {
        guard pushAvailable else {
            send(["type": "push-error", "message": "Diese App wurde ohne Apple-Entwicklerkonto gebaut und kann keine Hinweise empfangen."])
            return
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            let problem = error?.localizedDescription
            Task { @MainActor in
                if granted {
                    UIApplication.shared.registerForRemoteNotifications() // Ergebnis kommt im AppDelegate an
                } else if let problem {
                    self.send(["type": "push-error", "message": problem])
                } else {
                    self.send(["type": "push-denied"])
                }
            }
        }
    }

    func pushRegistered(_ token: String) {
        pushToken = token
        UserDefaults.standard.set(token, forKey: "pushToken")
        let push = ["token": token, "environment": pushEnvironment]
        run("if (window.mybotIos) window.mybotIos.push = \(json(push));")
        send(["type": "push-token", "token": token, "environment": pushEnvironment])
    }

    func pushFailed(_ message: String) {
        send(["type": "push-error", "message": "Apple Push nicht verfügbar: \(message)"])
    }

    func openChat(_ chatId: String) {
        path = [chatId]
    }

    // MARK: Brücke

    func handle(message body: Any) {
        guard let message = body as? [String: Any], let type = message["type"] as? String else { return }
        switch type {
        case "push-enable": enablePush()
        case "change-server": editingServer = true
        default: break
        }
    }

    private func send(_ detail: [String: Any]) {
        run("window.dispatchEvent(new CustomEvent('mybot-ios', { detail: \(json(detail)) }));")
    }

    private func run(_ script: String) {
        webView?.evaluateJavaScript(script, completionHandler: nil)
    }

    private func json(_ value: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: value), let text = String(data: data, encoding: .utf8) else { return "{}" }
        return text
    }
}
