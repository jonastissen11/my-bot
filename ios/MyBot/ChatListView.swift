import SwiftUI

/// Hauptbildschirm wie die Seitenleiste der Web-App: Bot-Figuren, „Gruppen“ und „Privat“, unten Einstellungen und Apps.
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

/// Ein Abschnitt der Liste: die festen („Gruppen“, „Privat“) und eigene Bereiche.
private struct Block: Identifiable {
    let id: String
    let title: String
    let items: [Conversation]
    let section: ChatSection?
}

struct ChatListView: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @State private var showSettings = false
    @State private var showNewChat = false
    @State private var showSearch = false
    @State private var showApps = false
    @State private var confirmLogout = false
    @State private var newSectionFor: Conversation?
    @State private var newSectionName = ""
    @State private var userName = ""
    @AppStorage("collapsedBlocks") private var collapsedRaw = ""

    var body: some View {
        dialogs(decorated(listContent))
    }

    // In Teile zerlegt, damit der Swift-Compiler die Typen schnell genug prüft.

    private var collapsed: Set<String> { Set(collapsedRaw.split(separator: ",").map(String.init)) }

    private func toggle(_ key: String) {
        var set = collapsed
        if set.contains(key) { set.remove(key) } else { set.insert(key) }
        collapsedRaw = set.sorted().joined(separator: ",")
    }

    /// Der Hauptbot steht groß oben (wie bei Grok Bot) und nicht noch einmal in der Liste.
    private var primary: Bot? { list.botList.first { $0.primary == true } }

    private var primaryChat: Conversation? {
        guard let primary else { return nil }
        return list.conversations.first { $0.kind == "dm" && $0.botIds == [primary.id] }
    }

    private var listed: [Conversation] { list.visible.filter { $0.id != primaryChat?.id } }

    private var pinned: [Conversation] { listed.filter(\.pinned) }

    private var blocks: [Block] {
        let rest = listed.filter { !$0.pinned }
        let ids = Set(list.sections.map(\.id))
        let free = rest.filter { !ids.contains($0.sectionId ?? "") }
        var result: [Block] = []
        let groups = free.filter { $0.kind == "group" }
        if !groups.isEmpty { result.append(Block(id: "groups", title: "Gruppen", items: groups, section: nil)) }
        result.append(Block(id: "private", title: "Privat", items: free.filter { $0.kind == "dm" }, section: nil))
        for section in list.sections {
            result.append(Block(id: section.id, title: section.name, items: rest.filter { $0.sectionId == section.id }, section: section))
        }
        return result
    }

    private var listContent: some View {
        List {
            if let primary, let chat = primaryChat { hero(primary, chat) }
            if !pinned.isEmpty { pinnedRow }
            ForEach(blocks) { block in
                Section {
                    if !collapsed.contains(block.id) {
                        ForEach(block.items) { row($0) }
                    }
                } header: {
                    blockHeader(block)
                }
                .listSectionSeparator(.hidden)
            }
            if !list.hidden.isEmpty { hiddenLink }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .environment(\.defaultMinListRowHeight, 10)
    }

    private func hero(_ bot: Bot, _ chat: Conversation) -> some View {
        Button { model.path = [chat.id] } label: {
            VStack(spacing: 10) {
                ZStack(alignment: .bottomTrailing) {
                    BotAvatar(bot: bot, size: 104)
                    Image(systemName: "star.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 26, height: 26)
                        .background(Color.orange, in: Circle())
                        .overlay(Circle().stroke(Theme.background, lineWidth: 4))
                        .offset(x: 2, y: 2)
                }
                Text(bot.name).font(.system(size: 17)).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 8)
            .padding(.bottom, 18)
        }
        .buttonStyle(.plain)
        .contextMenu { menu(chat) }
        .listRowBackground(Theme.background)
        .listRowSeparator(.hidden)
    }

    private func blockHeader(_ block: Block) -> some View {
        Button { withAnimation(.snappy) { toggle(block.id) } } label: {
            HStack(spacing: 8) {
                Text(block.title)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.muted)
                Image(systemName: "chevron.down")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.muted)
                    .rotationEffect(.degrees(collapsed.contains(block.id) ? -90 : 0))
                Spacer()
            }
            .padding(.top, 14)
            .padding(.bottom, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            if let section = block.section {
                Button(role: .destructive) {
                    list.perform { try await API.shared.send("/sections/\(section.id)", method: "DELETE") }
                } label: {
                    Label("Bereich löschen", systemImage: "trash")
                }
            }
        }
    }

    /// Angeheftete Chats als große Figuren oben, wie die Kacheln der Web-App.
    private var pinnedRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 18) {
                ForEach(pinned) { c in
                    Button { model.path = [c.id] } label: { pinnedTile(c) }
                        .buttonStyle(.plain)
                        .contextMenu { menu(c) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Theme.background)
        .listRowSeparator(.hidden)
    }

    private func pinnedTile(_ c: Conversation) -> some View {
        VStack(spacing: 6) {
            ZStack(alignment: .topTrailing) {
                GroupAvatar(bots: c.botIds.compactMap { list.bots[$0] }, size: 64)
                if c.unread { Circle().fill(Theme.accent).frame(width: 12, height: 12) }
            }
            Text(list.title(of: c))
                .font(.caption.weight(.medium))
                .lineLimit(1)
                .frame(maxWidth: 76)
        }
    }

    private var hiddenLink: some View {
        NavigationLink {
            HiddenChatsView()
        } label: {
            Label("Ausgeblendet (\(list.hidden.count))", systemImage: "eye.slash")
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
        }
        .listRowBackground(Theme.background)
        .listRowSeparator(.hidden)
    }

    private func row(_ c: Conversation) -> some View {
        NavigationLink(value: c.id) {
            ChatRow(conversation: c)
        }
        .listRowBackground(Theme.background)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20))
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

    private var initials: String {
        let parts = userName.split(separator: " ").prefix(2)
        let letters = parts.compactMap(\.first).map(String.init).joined()
        return letters.isEmpty ? String(userName.prefix(2)).uppercased() : letters.uppercased()
    }

    /// Links oben wie bei Grok Bot: deine Initialen, dahinter Einstellungen, Apps und Abmelden.
    private var accountMenu: some View {
        Menu {
            Button { showSettings = true } label: { Label("Einstellungen", systemImage: "gearshape") }
            Button { showApps = true } label: { Label("Apps verbinden", systemImage: "square.grid.2x2") }
            Divider()
            Button(role: .destructive) { confirmLogout = true } label: { Label("Abmelden", systemImage: "rectangle.portrait.and.arrow.right") }
        } label: {
            Text(initials.isEmpty ? "?" : initials)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.muted)
        }
        .accessibilityLabel("Konto und Einstellungen")
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) { accountMenu }
        ToolbarItem(placement: .topBarTrailing) {
            Button { showSearch = true } label: { Image(systemName: "magnifyingglass") }
                .accessibilityLabel("Suchen")
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) {
            Button { showNewChat = true } label: { Image(systemName: "plus") }
                .accessibilityLabel("Neuer Chat")
        }
    }

    private func decorated<V: View>(_ content: V) -> some View {
        content
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbarContent }
            .task { await loadName() }
            .refreshable { await list.reload() }
            .overlay {
                if !list.loaded && list.error == nil { ProgressView() }
            }
    }

    private func loadName() async {
        if let settings = try? await API.shared.request("/settings", as: AppSettings.self) { userName = settings.userName }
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
            .sheet(isPresented: $showSettings, onDismiss: { Task { await loadName() } }) { SettingsView().environmentObject(list) }
            .sheet(isPresented: $showNewChat) { NewChatSheet().environmentObject(list) }
            .sheet(isPresented: $showSearch) { SearchSheet().environmentObject(list) }
            .sheet(isPresented: $showApps) { WebSheet(path: "/", title: "Apps verbinden") }
            .alert("Neuer Bereich", isPresented: askingSection) {
                TextField("Name", text: $newSectionName)
                Button("Abbrechen", role: .cancel) {}
                Button("Anlegen", action: createSection)
            }
            .confirmationDialog("Auf diesem iPhone abmelden?", isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Abmelden", role: .destructive) { Task { await model.logout() } }
            }
            .errorAlert($list.error)
    }
}

/// Zeile wie bei Grok Bot: große Figur, Name, darunter die letzte Nachricht, rechts die Zeit.
struct ChatRow: View {
    @EnvironmentObject private var list: ListStore
    let conversation: Conversation

    private var bots: [Bot] { conversation.botIds.compactMap { list.bots[$0] } }

    var body: some View {
        HStack(spacing: 16) {
            GroupAvatar(bots: bots, size: 52)
            VStack(alignment: .leading, spacing: 4) {
                titleLine
                previewLine
            }
        }
        .padding(.vertical, 4)
    }

    private var titleLine: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(list.title(of: conversation))
                .font(.system(size: 18, weight: .semibold))
                .lineLimit(1)
            Spacer(minLength: 6)
            Text(TimeText.short(conversation.lastAt))
                .font(.system(size: 15))
                .foregroundStyle(conversation.unread ? Theme.accent : Theme.muted)
        }
    }

    private var previewLine: some View {
        HStack(spacing: 8) {
            if conversation.running {
                Text("schreibt …").foregroundStyle(Theme.accent)
            } else {
                Text(conversation.preview.isEmpty ? " " : conversation.preview)
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if conversation.unread {
                Circle().fill(Theme.accent).frame(width: 10, height: 10)
            }
        }
        .font(.system(size: 16))
    }
}

struct HiddenChatsView: View {
    @EnvironmentObject private var list: ListStore

    var body: some View {
        List(list.hidden) { c in
            NavigationLink(value: c.id) { ChatRow(conversation: c) }
                .listRowBackground(Theme.background)
                .listRowSeparator(.hidden)
                .swipeActions {
                    Button { list.patch(c, ["hidden": false]) } label: { Label("Einblenden", systemImage: "eye") }.tint(.blue)
                }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Ausgeblendet")
    }
}

/// „+“: Chat starten mit … (wie die Auswahl in der Web-App): neuer Bot, Gruppenchat oder ein vorhandener Bot.
struct NewChatSheet: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var creating = false
    @State private var error: String?

    private var bots: [Bot] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return list.botList.reversed().filter { q.isEmpty || $0.name.lowercased().contains(q) || ($0.role ?? "").lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List {
                if query.isEmpty {
                    Button { Task { await newBot() } } label: {
                        actionRow(creating ? "hourglass" : "plus", "Neuen Bot erstellen")
                    }
                    .disabled(creating)
                    NavigationLink {
                        NewGroupView { chatId in
                            dismiss()
                            model.path = [chatId]
                        }
                    } label: {
                        actionRow("person.2", "Gruppenchat erstellen")
                    }
                }
                ForEach(bots) { bot in
                    Button { open(bot) } label: {
                        HStack(spacing: 14) {
                            BotAvatar(bot: bot, size: 34)
                            Text(bot.name).foregroundStyle(.primary)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Chat starten mit …")
            .navigationTitle("Neuer Chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
            }
            .errorAlert($error)
        }
    }

    private func actionRow(_ icon: String, _ title: String) -> some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .medium))
                .frame(width: 34, height: 34)
                .background(Theme.surface2, in: Circle())
            Text(title)
        }
        .foregroundStyle(.primary)
    }

    private func open(_ bot: Bot) {
        guard let chat = list.conversations.first(where: { $0.kind == "dm" && $0.botIds.contains(bot.id) }) else { return }
        dismiss()
        model.path = [chat.id]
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
                "shape": BotLook.shapes.randomElement()?.id ?? "",
            ])
            await list.reload()
            dismiss()
            model.path = [created.chatId]
            try await API.shared.send("/bots/\(created.id)/onboarding")
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Lupe: Chats und Nachrichten durchsuchen.
struct SearchSheet: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var hits: [SearchResults.Hit] = []

    private var chats: [Conversation] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return [] }
        return list.conversations.filter { c in
            list.title(of: c).lowercased().contains(q) || c.preview.lowercased().contains(q)
                || c.botIds.contains { list.bots[$0]?.role?.lowercased().contains(q) == true }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if !chats.isEmpty {
                    Section("Chats") {
                        ForEach(chats) { c in
                            Button { go(c.id) } label: { ChatRow(conversation: c) }
                        }
                    }
                }
                if !hits.isEmpty {
                    Section("Nachrichten") {
                        ForEach(hits) { hit in
                            Button { go(hit.chatId) } label: { hitRow(hit) }
                        }
                    }
                }
            }
            .listStyle(.plain)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Chats und Nachrichten suchen")
            .task(id: query) { await search() }
            .navigationTitle("Suchen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fertig") { dismiss() } }
            }
        }
    }

    private func hitRow(_ hit: SearchResults.Hit) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(hit.chatTitle).font(.subheadline.weight(.semibold))
                Spacer()
                Text(TimeText.short(hit.createdAt)).font(.caption).foregroundStyle(Theme.muted)
            }
            Text(hit.text).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(2)
        }
        .foregroundStyle(.primary)
    }

    private func go(_ chatId: String) {
        dismiss()
        model.path = [chatId]
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { hits = []; return }
        try? await Task.sleep(for: .milliseconds(300))
        let encoded = q.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? q
        let results = try? await API.shared.request("/search?q=\(encoded)", as: SearchResults.self)
        hits = results?.messages ?? []
    }
}

/// Gruppenchat anlegen: mindestens zwei Bots wählen.
struct NewGroupView: View {
    let onCreated: (String) -> Void
    @EnvironmentObject private var list: ListStore
    @State private var selected: Set<String> = []
    @State private var title = ""
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                TextField("Name der Gruppe (optional)", text: $title)
            }
            Section("Teammates") {
                ForEach(list.botList) { bot in
                    Button { toggle(bot.id) } label: { botRow(bot) }
                }
            }
        }
        .navigationTitle("Gruppenchat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Erstellen") { Task { await create() } }.disabled(selected.count < 2)
            }
        }
        .errorAlert($error)
    }

    private func toggle(_ id: String) {
        if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
    }

    private func botRow(_ bot: Bot) -> some View {
        HStack(spacing: 12) {
            BotAvatar(bot: bot, size: 32)
            Text(bot.name).foregroundStyle(.primary)
            Spacer()
            Image(systemName: selected.contains(bot.id) ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(selected.contains(bot.id) ? Theme.accent : Theme.muted)
        }
    }

    private func create() async {
        struct Created: Decodable { let id: String }
        do {
            var body: [String: Any] = ["botIds": Array(selected)]
            if !title.trimmingCharacters(in: .whitespaces).isEmpty { body["title"] = title }
            let created: Created = try await API.shared.request("/chats", method: "POST", body: body)
            await list.reload()
            onCreated(created.id)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
