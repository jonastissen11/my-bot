import SwiftUI

/// Hauptbildschirm: Liste aller Chats wie in Nachrichten, darüber Suche; ein Tipp öffnet den Chat.
struct MainView: View {
    @StateObject private var list = ListStore()
    @ObservedObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack(path: $model.path) {
            ChatListView()
                .navigationDestination(for: String.self) { chatId in
                    ChatView(chatId: chatId)
                }
        }
        .environmentObject(list)
        .onAppear { list.watch() }
        .onChange(of: scenePhase) { _, phase in
            // Im Hintergrund die Live-Verbindung trennen (spart Akku), beim Zurückkommen neu verbinden
            if phase == .active { list.watch() } else if phase == .background { list.stopWatching() }
        }
    }
}

struct ChatListView: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @State private var query = ""
    @State private var hits: [SearchResults.Hit] = []
    @State private var showSettings = false
    @State private var showNewGroup = false
    @State private var newSectionFor: Conversation?
    @State private var newSectionName = ""
    @State private var creating = false

    private var filtered: [Conversation] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return list.visible }
        return list.conversations.filter {
            list.title(of: $0).lowercased().contains(q) || $0.preview.lowercased().contains(q)
                || $0.botIds.contains { list.bots[$0]?.role?.lowercased().contains(q) == true }
        }
    }

    var body: some View {
        dialogs(decorated(listContent))
    }

    // In Teile zerlegt, damit der Swift-Compiler die Typen schnell genug prüft.

    private var listContent: some View {
        List {
            if query.isEmpty { chatSections } else { searchSections }
        }
        .listStyle(.insetGrouped)
    }

    @ViewBuilder
    private var searchSections: some View {
        ForEach(filtered) { row($0) }
        if !hits.isEmpty {
            Section("Nachrichten") {
                ForEach(hits) { hit in hitRow(hit) }
            }
        }
    }

    private func hitRow(_ hit: SearchResults.Hit) -> some View {
        Button {
            model.path = [hit.chatId]
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(hit.chatTitle).font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(TimeText.short(hit.createdAt)).font(.caption).foregroundStyle(.secondary)
                }
                Text(hit.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .tint(.primary)
    }

    private var pinned: [Conversation] { list.visible.filter(\.pinned) }

    private func chats(in section: ChatSection) -> [Conversation] {
        list.visible.filter { !$0.pinned && $0.sectionId == section.id }
    }

    private var rest: [Conversation] {
        let ids = Set(list.sections.map(\.id))
        return list.visible.filter { c in !c.pinned && !ids.contains(c.sectionId ?? "") }
    }

    @ViewBuilder
    private var chatSections: some View {
        if !pinned.isEmpty {
            Section("Angeheftet") { ForEach(pinned) { row($0) } }
        }
        ForEach(list.sections) { section in
            if !chats(in: section).isEmpty {
                Section(section.name) { ForEach(chats(in: section)) { row($0) } }
            }
        }
        Section(list.sections.isEmpty && pinned.isEmpty ? "" : "Chats") { ForEach(rest) { row($0) } }
        if !list.hidden.isEmpty {
            Section {
                NavigationLink {
                    HiddenChatsView()
                } label: {
                    Label("Ausgeblendet (\(list.hidden.count))", systemImage: "eye.slash")
                }
            }
        }
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { hits = []; return }
        try? await Task.sleep(for: .milliseconds(300))
        let encoded = q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? q
        let results = try? await API.shared.request("/search?q=\(encoded)", as: SearchResults.self)
        hits = results?.messages ?? []
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button { showSettings = true } label: { Image(systemName: "gearshape") }
                .accessibilityLabel("Einstellungen")
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button { Task { await newBot() } } label: { Label("Neuen Bot erstellen", systemImage: "person.badge.plus") }
                Button { showNewGroup = true } label: { Label("Neue Gruppe", systemImage: "person.3") }
            } label: {
                Image(systemName: creating ? "hourglass" : "square.and.pencil")
            }
            .accessibilityLabel("Neuer Chat")
        }
    }

    private func decorated<V: View>(_ content: V) -> some View {
        content
            .navigationTitle("My Bot")
            .searchable(text: $query, prompt: "Chats und Nachrichten suchen")
            .task(id: query) { await search() }
            .refreshable { await list.reload() }
            .overlay {
                if !list.loaded && list.error == nil { ProgressView() }
            }
            .toolbar { toolbarContent }
    }

    private var askingSection: Binding<Bool> {
        Binding(get: { newSectionFor != nil }, set: { if !$0 { newSectionFor = nil } })
    }

    private func createSection() {
        guard let chat = newSectionFor else { return }
        let name = newSectionName
        newSectionName = ""
        list.perform {
            let section: ChatSection = try await API.shared.request("/sections", method: "POST", body: ["name": name])
            try await API.shared.send("/chats/\(chat.id)", method: "PATCH", body: ["sectionId": section.id])
        }
    }

    private func dialogs<V: View>(_ content: V) -> some View {
        content
            .sheet(isPresented: $showSettings) { SettingsView().environmentObject(list) }
            .sheet(isPresented: $showNewGroup) { NewGroupView().environmentObject(list) }
            .alert("Neuer Bereich", isPresented: askingSection) {
                TextField("Name", text: $newSectionName)
                Button("Abbrechen", role: .cancel) {}
                Button("Anlegen", action: createSection)
            }
            .errorAlert($list.error)
    }

    @ViewBuilder
    private func row(_ c: Conversation) -> some View {
        NavigationLink(value: c.id) {
            ChatRow(conversation: c)
        }
        .swipeActions(edge: .leading) {
            Button { list.patch(c, ["unread": !c.unread]) } label: {
                Label(c.unread ? "Gelesen" : "Ungelesen", systemImage: c.unread ? "envelope.open" : "envelope.badge")
            }
            .tint(.blue)
        }
        .swipeActions(edge: .trailing) {
            Button { list.patch(c, ["pinned": !c.pinned]) } label: {
                Label(c.pinned ? "Lösen" : "Anheften", systemImage: c.pinned ? "pin.slash" : "pin")
            }
            .tint(.orange)
            Button { list.patch(c, ["hidden": !c.hidden]) } label: {
                Label(c.hidden ? "Einblenden" : "Ausblenden", systemImage: c.hidden ? "eye" : "eye.slash")
            }
            .tint(.gray)
        }
        .contextMenu { menu(c) }
    }

    @ViewBuilder
    private func menu(_ c: Conversation) -> some View {
        Button { list.patch(c, ["pinned": !c.pinned]) } label: { Label(c.pinned ? "Lösen" : "Anheften", systemImage: "pin") }
        Button { list.patch(c, ["unread": !c.unread]) } label: { Label(c.unread ? "Als gelesen markieren" : "Als ungelesen markieren", systemImage: "envelope.badge") }
        Menu {
            ForEach(list.sections) { section in
                Button(section.name) { list.patch(c, ["sectionId": section.id]) }
            }
            if c.sectionId != nil {
                Button("Aus dem Bereich nehmen") { list.patch(c, ["sectionId": NSNull()]) }
            }
            Button { newSectionFor = c } label: { Label("Neuer Bereich …", systemImage: "plus") }
        } label: {
            Label("In Bereich verschieben", systemImage: "folder")
        }
        Button { list.patch(c, ["hidden": !c.hidden]) } label: { Label(c.hidden ? "Einblenden" : "Ausblenden", systemImage: "eye.slash") }
        if c.kind == "group" {
            Button(role: .destructive) {
                list.perform { try await API.shared.send("/chats/\(c.id)", method: "DELETE") }
            } label: {
                Label("Gruppe löschen", systemImage: "trash")
            }
        }
    }

    /// Wie in der Web-App: Bot sofort anlegen, sein Chat öffnet sich und er stellt sich vor.
    private func newBot() async {
        creating = true
        defer { creating = false }
        do {
            let providers: [Provider] = try await API.shared.request("/providers")
            let provider = providers.first
            struct Created: Decodable { let id: String; let chatId: String }
            let created: Created = try await API.shared.request("/bots", method: "POST", body: [
                "name": "Neuer Teammate",
                "provider": provider?.id ?? "claude",
                "model": provider?.models.first?.id ?? "",
                "color": BotLook.palette.randomElement() ?? "",
                "shape": ["blob", "rund", "eckig", "tropfen", "wolke", "blume", "stern", "geist"].randomElement() ?? "",
            ])
            await list.reload()
            model.path = [created.chatId]
            try await API.shared.send("/bots/\(created.id)/onboarding")
        } catch {
            list.error = error.localizedDescription
        }
    }
}

struct ChatRow: View {
    @EnvironmentObject private var list: ListStore
    let conversation: Conversation

    var body: some View {
        let bots = conversation.botIds.compactMap { list.bots[$0] }
        HStack(spacing: 12) {
            ZStack(alignment: .bottomTrailing) {
                GroupAvatar(bots: bots, size: 50)
                if bots.count == 1, bots[0].primary == true {
                    Image(systemName: "star.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.yellow)
                        .padding(3)
                        .background(Circle().fill(Color(.systemBackground)))
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(list.title(of: conversation))
                        .font(.body.weight(conversation.unread ? .bold : .semibold))
                        .lineLimit(1)
                    if conversation.kind == "dm", let role = bots.first?.role, !role.isEmpty {
                        Text(role).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Text(TimeText.short(conversation.lastAt))
                        .font(.caption)
                        .foregroundStyle(conversation.unread ? Color.accentColor : .secondary)
                }
                HStack(alignment: .top) {
                    if conversation.running {
                        Label("schreibt …", systemImage: "ellipsis.bubble")
                            .font(.subheadline)
                            .foregroundStyle(Color.accentColor)
                    } else {
                        Text(conversation.preview.isEmpty ? " " : conversation.preview)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 4)
                    if conversation.unread {
                        Circle().fill(Color.accentColor).frame(width: 10, height: 10).padding(.top, 4)
                    }
                }
            }
        }
        .padding(.vertical, 2)
    }
}

struct HiddenChatsView: View {
    @EnvironmentObject private var list: ListStore

    var body: some View {
        List(list.hidden) { c in
            NavigationLink(value: c.id) { ChatRow(conversation: c) }
                .swipeActions {
                    Button { list.patch(c, ["hidden": false]) } label: { Label("Einblenden", systemImage: "eye") }.tint(.blue)
                }
        }
        .navigationTitle("Ausgeblendet")
    }
}

/// Gruppenchat anlegen: mindestens zwei Bots wählen.
struct NewGroupView: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String> = []
    @State private var title = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name der Gruppe (optional)", text: $title)
                }
                Section("Teammates") {
                    ForEach(list.botList) { bot in
                        Button {
                            if selected.contains(bot.id) { selected.remove(bot.id) } else { selected.insert(bot.id) }
                        } label: {
                            HStack {
                                BotAvatar(bot: bot, size: 32)
                                Text(bot.name).foregroundStyle(.primary)
                                Spacer()
                                Image(systemName: selected.contains(bot.id) ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selected.contains(bot.id) ? Color.accentColor : .secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Neue Gruppe")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Erstellen") { Task { await create() } }.disabled(selected.count < 2)
                }
            }
            .errorAlert($error)
        }
    }

    private func create() async {
        struct Created: Decodable { let id: String }
        do {
            var body: [String: Any] = ["botIds": Array(selected)]
            if !title.trimmingCharacters(in: .whitespaces).isEmpty { body["title"] = title }
            let created: Created = try await API.shared.request("/chats", method: "POST", body: body)
            await list.reload()
            dismiss()
            model.path = [created.id]
        } catch {
            self.error = error.localizedDescription
        }
    }
}
