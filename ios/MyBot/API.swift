import Foundation
import WebKit

// Verbindung zur Schnittstelle des My-Bot-Servers (dieselbe, die auch die Web-App benutzt, siehe server/src/index.ts).
// Angemeldet wird über das Cookie „mybot“, das sich URLSession und der eingebaute Browser teilen (syncCookies…).

struct Bot: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let role: String?
    let instructions: String?
    let provider: String?
    let model: String?
    let color: String?
    let shape: String?
    let avatar: String?
    let primary: Bool?
}

struct ChatSection: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let position: Int
}

struct Conversation: Codable, Identifiable, Hashable {
    let id: String
    let kind: String
    let title: String
    let pinned: Bool
    let hidden: Bool
    let unread: Bool
    let running: Bool
    let sectionId: String?
    let preview: String
    let lastAt: Double
    let botIds: [String]
}

struct Message: Codable, Identifiable, Hashable {
    let id: String
    let author: String
    let botId: String?
    let content: String
    let source: String?
    let approval: String?
    let attachments: String?
    let question: String?
    let login: String?
    let reactions: String?
    let replyTo: String?
    let createdAt: Double

    enum CodingKeys: String, CodingKey {
        case id, author, content, source, approval, attachments, question, login, reactions
        case botId = "bot_id"
        case replyTo = "reply_to"
        case createdAt = "created_at"
    }
}

struct ChatDetail: Codable {
    let id: String
    let kind: String
    let title: String
    let bots: [Bot]
    let messages: [Message]
}

/// Freigabe-Anfrage eines Bots (z. B. „Mail senden?“).
struct Approval: Codable {
    let text: String
    let status: String
    let result: String?
}

/// Rückfrage eines Bots mit Antwortknöpfen.
struct Question: Codable {
    let text: String
    let options: [String]
    let multiple: Bool
    let custom: Bool
    let status: String
    let answers: [String]?
}

extension Message {
    private func decode<T: Decodable>(_ json: String?) -> T? {
        guard let data = json?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
    var approvalInfo: Approval? { decode(approval) }
    var questionInfo: Question? { decode(question) }
    var loginInfo: LoginRequest? { decode(login) }
    var files: [Attachment] { decode(attachments) ?? [] }
    var reactionList: [String] { decode(reactions) ?? [] }
}

/// Eine Datei an einer Nachricht (hochgeladen oder von einem Bot gezeigt).
struct Attachment: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let size: Int
    let mime: String
    var isImage: Bool { mime.hasPrefix("image/") && mime != "image/svg+xml" }
}

/// Bitte eines Bots, sich in seinem Browser anzumelden (sicheres Formular).
struct LoginRequest: Codable {
    let service: String
    let host: String
    let status: String
    let mode: String?
}

struct LoginField: Codable, Identifiable {
    let id: String
    let label: String
    let type: String
    let required: Bool
}

struct LoginForm: Codable {
    let host: String
    let fields: [LoginField]
}

struct LibraryFile: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let size: Int
    let mime: String
    let chatId: String
    let createdAt: Double
    enum CodingKeys: String, CodingKey {
        case id, name, size, mime, chatId
        case createdAt = "created_at"
    }
}

/// Wann eine Routine läuft (siehe server/src/schedule.ts).
struct RoutineSchedule: Codable, Hashable {
    var type: String
    var minutes: Int?
    var time: String?
    var days: [Int]?
    var at: String?
    var query: String?
    var minutesBefore: Int?
}

struct Routine: Codable, Identifiable, Hashable {
    let id: String
    let botId: String
    let name: String
    let prompt: String
    let schedule: RoutineSchedule
    let scheduleText: String
    let event: Bool
    let webhookUrl: String?
    let enabled: Bool
    let nextRunAt: Double?
    let lastRunAt: Double?
    let lastStatus: String?
    let waiting: Bool
}

struct Provider: Codable, Identifiable {
    struct Model: Codable, Identifiable, Hashable {
        let id: String
        let label: String
    }
    let id: String
    let label: String
    let models: [Model]
}

struct AppSettings: Codable {
    let userName: String
    let primaryBotId: String?
    let proactiveMinutes: Int
}

struct UsageWindow: Codable, Identifiable {
    let id: String
    let label: String
    let used: Double
    let resetsAt: Double
}

struct ProviderUsage: Codable {
    let windows: [UsageWindow]
    let highest: Double
}

struct Skill: Codable, Identifiable, Hashable {
    let id: String
    let slug: String
    let name: String
    let description: String
    let instructions: String
    let app: String?
}

struct SearchResults: Codable {
    struct Hit: Codable, Identifiable {
        let id: String
        let chatId: String
        let chatTitle: String
        let text: String
        let createdAt: Double
    }
    let messages: [Hit]
}

struct PairCode: Codable {
    let code: String
    let expiresAt: Double
}

struct UpdateStatus: Codable {
    struct Package: Codable, Identifiable {
        let npm: String
        let label: String
        let installed: String?
        let latest: String?
        var id: String { npm }
    }
    let packages: [Package]
    let running: Bool
}

struct APIError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

@MainActor
final class API {
    static let shared = API()

    var server: URL? { AppModel.shared.server }
    private let session = URLSession.shared
    private let streamSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 90 // der Server schickt alle 20 Sekunden ein Lebenszeichen
        config.timeoutIntervalForResource = 24 * 3600
        return URLSession(configuration: config)
    }()

    private func url(_ path: String) throws -> URL {
        guard let server, let url = URL(string: "/api\(path)", relativeTo: server) else { throw APIError(status: 0, message: "Keine Server-Adresse") }
        return url
    }

    func request<T: Decodable>(_ path: String, method: String = "GET", body: [String: Any]? = nil, as type: T.Type = T.self) async throws -> T {
        var req = URLRequest(url: try url(path))
        req.httpMethod = method
        req.timeoutInterval = 20
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError(status: status, message: message ?? "Fehler \(status)")
        }
        if T.self == Ignored.self { return Ignored() as! T }
        return try JSONDecoder().decode(T.self, from: data)
    }

    struct Ignored: Decodable {}

    func send(_ path: String, method: String = "POST", body: [String: Any]? = nil) async throws {
        _ = try await request(path, method: method, body: body, as: Ignored.self)
    }

    /// Angemeldet? (401 heißt: Code eingeben)
    func isLoggedIn() async throws -> Bool {
        do {
            try await send("/session", method: "GET")
            return true
        } catch let error as APIError where error.status == 401 {
            return false
        }
    }

    func fileURL(_ id: String) -> URL? { try? url("/uploads/\(id)") }

    /// Lädt rohe Bytes hoch (Datei für eine Nachricht oder Profilbild).
    func upload<T: Decodable>(_ path: String, method: String = "POST", data: Data, as type: T.Type = T.self) async throws -> T {
        var req = URLRequest(url: try url(path))
        req.httpMethod = method
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 120
        let (body, response) = try await session.upload(for: req, from: data)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["error"] as? String
            throw APIError(status: status, message: message ?? "Fehler \(status)")
        }
        return try JSONDecoder().decode(T.self, from: body)
    }

    /// Lädt eine Datei in einen temporären Ordner, damit die Vorschau (QuickLook) sie öffnen kann.
    func download(_ id: String, name: String) async throws -> URL {
        let (data, response) = try await session.data(from: try url("/uploads/\(id)"))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError(status: status, message: "Datei nicht gefunden") }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent(name.replacingOccurrences(of: "/", with: "_"))
        try data.write(to: file)
        return file
    }

    func avatarURL(_ bot: Bot) -> URL? {
        guard let avatar = bot.avatar, !avatar.isEmpty else { return nil }
        return try? url("/bots/\(bot.id)/avatar?v=\(avatar)")
    }

    /// Server-Sent Events: liefert (Ereignis, JSON-Daten), bis die Verbindung endet.
    /// Der Server schreibt jedes Ereignis als „event: …“ und eine einzige „data: …“-Zeile.
    func events(_ path: String) -> AsyncThrowingStream<(String, Data), Error> {
        AsyncThrowingStream { continuation in
            let task = Task { @MainActor in
                do {
                    var req = URLRequest(url: try url(path))
                    req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    let (bytes, response) = try await streamSession.bytes(for: req)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard status == 200 else { throw APIError(status: status, message: "Live-Verbindung abgelehnt (\(status))") }
                    var event = "message"
                    for try await line in bytes.lines {
                        if line.hasPrefix("event:") {
                            event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
                        } else if line.hasPrefix("data:") {
                            continuation.yield((event, Data(line.dropFirst(5).trimmingCharacters(in: .whitespaces).utf8)))
                            event = "message"
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    // MARK: Cookies zwischen eingebautem Browser und URLSession teilen

    func syncCookiesFromWeb() async {
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        for cookie in cookies where cookie.name == "mybot" { HTTPCookieStorage.shared.setCookie(cookie) }
    }

    func syncCookiesToWeb() async {
        guard let server else { return }
        let store = WKWebsiteDataStore.default().httpCookieStore
        for cookie in HTTPCookieStorage.shared.cookies(for: server) ?? [] where cookie.name == "mybot" {
            await store.setCookie(cookie)
        }
    }
}
