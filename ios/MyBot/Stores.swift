import SwiftUI

/// Chat-Liste und Bots; lädt neu, sobald der Server „changed“ meldet (wie die Seitenleiste der Web-App).
@MainActor
final class ListStore: ObservableObject {
    @Published var conversations: [Conversation] = []
    @Published var sections: [ChatSection] = []
    @Published var bots: [String: Bot] = [:]
    @Published var botList: [Bot] = []
    @Published var error: String?
    @Published var loaded = false
    private var watcher: Task<Void, Never>?

    func reload() async {
        do {
            async let list: [Conversation] = API.shared.request("/conversations")
            async let botList: [Bot] = API.shared.request("/bots")
            async let sectionList: [ChatSection] = API.shared.request("/sections")
            let (c, b, sec) = try await (list, botList, sectionList)
            conversations = c.sorted { $0.lastAt > $1.lastAt }
            self.botList = b
            bots = Dictionary(uniqueKeysWithValues: b.map { ($0.id, $0) })
            sections = sec.sorted { $0.position < $1.position }
            error = nil
            loaded = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Hält die Live-Verbindung offen und verbindet nach Abbrüchen neu.
    func watch() {
        watcher?.cancel()
        watcher = Task {
            while !Task.isCancelled {
                await reload()
                do {
                    for try await (event, _) in API.shared.events("/events") {
                        if event == "changed" { await reload() }
                    }
                } catch {}
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    func stopWatching() {
        watcher?.cancel()
        watcher = nil
    }

    func title(of c: Conversation) -> String {
        c.kind == "dm" ? (c.botIds.first.flatMap { bots[$0]?.name } ?? c.title) : c.title
    }

    var visible: [Conversation] { conversations.filter { !$0.hidden } }
    var hidden: [Conversation] { conversations.filter { $0.hidden } }

    func patch(_ c: Conversation, _ body: [String: Any]) {
        Task {
            do {
                try await API.shared.send("/chats/\(c.id)", method: "PATCH", body: body)
                await reload()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    func perform(_ action: @escaping () async throws -> Void) {
        Task {
            do {
                try await action()
                await reload()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// Was der gerade antwortende Bot schon geschrieben hat und womit er beschäftigt ist.
struct Speaker {
    var botId: String
    var text: String
    var activity: String?
}

/// Ein offener Chat: Nachrichten laden, live mitlesen, senden.
@MainActor
final class ChatStore: ObservableObject {
    let chatId: String
    @Published var detail: ChatDetail?
    @Published var running = false
    @Published var speaker: Speaker?
    @Published var error: String?
    private var watcher: Task<Void, Never>?

    init(chatId: String) { self.chatId = chatId }

    var bots: [String: Bot] { Dictionary(uniqueKeysWithValues: (detail?.bots ?? []).map { ($0.id, $0) }) }

    var title: String {
        guard let detail else { return "" }
        return detail.kind == "dm" ? (detail.bots.first?.name ?? detail.title) : detail.title
    }

    func load() async {
        do {
            detail = try await API.shared.request("/chats/\(chatId)")
            error = nil
            try? await API.shared.send("/chats/\(chatId)", method: "PATCH", body: ["unread": false])
        } catch {
            self.error = error.localizedDescription
        }
    }

    func watch() {
        watcher?.cancel()
        watcher = Task {
            while !Task.isCancelled {
                do {
                    for try await (event, data) in API.shared.events("/chats/\(chatId)/stream") {
                        await handle(event, (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:])
                    }
                } catch {}
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    func stopWatching() {
        watcher?.cancel()
        watcher = nil
    }

    private func handle(_ event: String, _ data: [String: Any]) async {
        let botId = data["botId"] as? String ?? ""
        switch event {
        case "snapshot":
            running = data["running"] as? Bool ?? false
            if let s = data["speaker"] as? [String: Any] {
                let steps = s["steps"] as? [[String: Any]] ?? []
                speaker = Speaker(botId: s["botId"] as? String ?? "", text: s["text"] as? String ?? "", activity: steps.last?["title"] as? String)
            } else {
                speaker = nil
            }
            await load()
        case "start":
            running = true
            await load()
        case "turn_start":
            speaker = Speaker(botId: botId, text: "")
        case "delta":
            let text = data["text"] as? String ?? ""
            if speaker == nil { speaker = Speaker(botId: botId, text: "") }
            speaker?.text += text
        case "segment_reset":
            speaker?.text = ""
        case "step":
            let title = (data["step"] as? [String: Any])?["title"] as? String
            if speaker == nil { speaker = Speaker(botId: botId, text: "") }
            speaker?.activity = title
        case "turn_done":
            speaker = nil
            await load()
        case "done":
            running = false
            speaker = nil
            await load()
        case "error":
            error = data["message"] as? String
        default:
            break
        }
    }

    func send(_ text: String, attachments: [String] = [], replyTo: String? = nil) async -> Bool {
        var body: [String: Any] = ["content": text, "attachments": attachments]
        if let replyTo { body["replyTo"] = replyTo }
        do {
            try await API.shared.send("/chats/\(chatId)/messages", body: body)
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    func stop() async {
        try? await API.shared.send("/chats/\(chatId)/stop")
    }

    func decide(_ message: Message, approve: Bool) async {
        do {
            try await API.shared.send("/chats/\(chatId)/approvals/\(message.id)", body: ["decision": approve ? "approve" : "reject"])
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func answer(_ message: Message, answers: [String], custom: String? = nil, dismiss: Bool = false) async {
        var body: [String: Any] = ["answers": answers]
        if let custom, !custom.isEmpty { body["custom"] = custom }
        if dismiss { body = ["dismiss": true] }
        do {
            try await API.shared.send("/chats/\(chatId)/questions/\(message.id)", body: body)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func react(_ message: Message, _ emoji: String) async {
        try? await API.shared.send("/messages/\(message.id)/reactions", body: ["emoji": emoji])
        await load()
    }
}
