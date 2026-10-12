import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Ein Chat wie in Nachrichten: Blasen, Live-Antwort des Bots, unten das Eingabefeld aus Glas.
struct ChatView: View {
    let chatId: String
    @StateObject private var store: ChatStore
    @StateObject private var dictation = Dictation()
    @EnvironmentObject private var list: ListStore
    @Environment(\.scenePhase) private var scenePhase

    @State private var draft = ""
    @State private var dictationBase = ""
    @State private var replyTo: Message?
    @State private var pending: [Attachment] = []
    @State private var uploading = false
    @State private var sending = false
    @State private var openFile: Attachment?
    @State private var showInfo = false
    @State private var showWeb = false
    @State private var showLibrary = false
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var loginFor: Message?
    @FocusState private var focused: Bool

    init(chatId: String) {
        self.chatId = chatId
        _store = StateObject(wrappedValue: ChatStore(chatId: chatId))
    }

    /// Antworten auf Rückfragen und Anmeldungen stehen in ihrer Karte, nicht als eigene Blase (wie in der Web-App).
    private var messages: [Message] {
        (store.detail?.messages ?? []).filter { !($0.source?.hasPrefix("answer:") ?? false) && !($0.source?.hasPrefix("login:") ?? false) }
    }

    var body: some View {
        sheets(lifecycle(messageList.safeAreaInset(edge: .bottom, spacing: 0) { composer }))
    }

    // Der Rumpf ist in Teile zerlegt, sonst braucht der Swift-Compiler zu lange für die Typprüfung.

    private var messageList: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 0) {
                    messageRows
                    liveRow
                    Color.clear.frame(height: 4).id("bottom")
                }
                .padding(.horizontal, 16)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: messages.count) { _, _ in scrollDown(proxy, animated: true) }
            .onChange(of: store.speaker?.text.count) { _, _ in scrollDown(proxy, animated: false) }
            .onChange(of: focused) { _, isFocused in
                guard isFocused else { return }
                Task {
                    try? await Task.sleep(for: .milliseconds(300))
                    scrollDown(proxy, animated: true)
                }
            }
            .overlay {
                if store.detail == nil && store.error == nil { ProgressView() }
            }
        }
    }

    private func scrollDown(_ proxy: ScrollViewProxy, animated: Bool) {
        if animated {
            withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }

    private var messageRows: some View {
        let items = messages
        return ForEach(Array(items.enumerated()), id: \.element.id) { index, message in
            messageRow(message, prev: index > 0 ? items[index - 1] : nil, next: index + 1 < items.count ? items[index + 1] : nil)
        }
    }

    @ViewBuilder
    private func messageRow(_ message: Message, prev: Message?, next: Message?) -> some View {
        if startsBlock(message, after: prev) {
            Text(dayLabel(message.createdAt))
                .font(.system(size: 15))
                .foregroundStyle(Theme.muted)
                .padding(.top, 20)
                .padding(.bottom, 8)
        }
        MessageRow(
            message: message,
            store: store,
            allBots: list.bots,
            quoted: quoted(message),
            firstInGroup: !continues(prev, message),
            lastInGroup: !continues(message, next),
            onReply: { replyTo = message; focused = true },
            onOpenFile: { openFile = $0 },
            onLogin: { loginFor = message },
            onScreen: { showWeb = true },
            userHex: chatHex
        )
        .id(message.id)
    }

    private func quoted(_ message: Message) -> Message? {
        guard let id = message.replyTo else { return nil }
        return store.detail?.messages.first(where: { $0.id == id })
    }

    private func startsBlock(_ message: Message, after prev: Message?) -> Bool {
        guard let prev else { return true }
        return message.createdAt - prev.createdAt > 3_600_000 || !sameDay(message, prev)
    }

    @ViewBuilder
    private var liveRow: some View {
        if let speaker = store.speaker {
            SpeakerBubble(speaker: speaker, bot: store.bots[speaker.botId] ?? list.bots[speaker.botId], group: store.detail?.kind == "group")
                .padding(.top, 6)
        } else if store.running {
            HStack {
                TypingDots()
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Theme.bubble, in: BubbleShape(mine: false))
                Spacer()
            }
            .padding(.leading, store.detail?.kind == "group" ? 38 : 0)
            .padding(.top, 6)
        }
    }

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            Button { showInfo = true } label: { header }
                .buttonStyle(.plain)
                .accessibilityLabel("\(title), Details")
        }
        .sharedBackgroundVisibility(.hidden)
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button { showInfo = true } label: { Label("Details", systemImage: "info.circle") }
                Button { showLibrary = true } label: { Label("Dateien im Chat", systemImage: "folder") }
                Button { showWeb = true } label: { Label("Bildschirm und Web-Ansicht", systemImage: "display") }
            } label: {
                Image(systemName: "ellipsis")
            }
            .accessibilityLabel("Mehr")
        }
    }

    /// Kopf wie bei Grok Bot: Glas-Kapsel mit Figur und Name.
    private var header: some View {
        HStack(spacing: 10) {
            GroupAvatar(bots: store.detail?.bots ?? [], size: 36)
            Text(store.running ? subtitle : title)
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(store.running ? Theme.accent : Color.primary)
                .lineLimit(1)
        }
        .padding(.leading, 6)
        .padding(.trailing, 18)
        .frame(height: 48)
        .glassEffect(.regular.interactive(), in: Capsule())
    }

    /// Farbe deiner Blasen: im Chat mit einem Bot seine Farbe (wie in der Web-App), sonst Blau.
    private var chatHex: String {
        guard let detail = store.detail, detail.kind == "dm", let bot = detail.bots.first else { return "#0a84ff" }
        return BotLook.hex(bot)
    }

    private func lifecycle<V: View>(_ content: V) -> some View {
        content
            .background(Theme.background)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbarContent }
            .task {
                await store.load()
                store.watch()
            }
            .onDisappear {
                store.stopWatching()
                dictation.stop()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { store.watch() } else if phase == .background { store.stopWatching() }
            }
            .onChange(of: list.conversations) { _, _ in
                Task { await store.load() }
            }
    }

    @ViewBuilder
    private var infoSheet: some View {
        NavigationStack {
            if let detail = store.detail, detail.kind == "dm", let bot = detail.bots.first {
                BotDetailView(botId: bot.id)
            } else {
                GroupInfoView(store: store, onScreen: { showInfo = false; showWeb = true }, onFiles: { showInfo = false; showLibrary = true })
            }
        }
        .environmentObject(list)
    }

    private func sheets<V: View>(_ content: V) -> some View {
        content
            .sheet(isPresented: $showInfo) { infoSheet }
            .sheet(isPresented: $showWeb) { WebSheet(path: "/?chat=\(chatId)", title: "Web-Ansicht") }
            .sheet(isPresented: $showLibrary) {
                NavigationStack { LibraryView(query: "chat=\(chatId)", title: "Dateien im Chat", modal: true) }
            }
            .sheet(item: $loginFor) { message in
                LoginFormView(message: message, onDone: reload)
            }
            .photosPicker(isPresented: $showPhotos, selection: $photoItems, maxSelectionCount: 10, matching: .images)
            .onChange(of: photoItems) { _, items in
                guard !items.isEmpty else { return }
                photoItems = []
                Task { await uploadPhotos(items) }
            }
            .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true, onCompletion: imported)
            .opensFile($openFile)
            .errorAlert($store.error)
            .errorAlert($dictation.error)
    }

    private func reload() {
        Task { await store.load() }
    }

    private func imported(_ result: Result<[URL], Error>) {
        guard case let .success(urls) = result else { return }
        Task { await uploadFiles(urls) }
    }

    private var title: String {
        if !store.title.isEmpty { return store.title }
        guard let c = list.conversations.first(where: { $0.id == chatId }) else { return "" }
        return list.title(of: c)
    }

    private var subtitle: String {
        if store.running {
            if let s = store.speaker, let name = (store.bots[s.botId] ?? list.bots[s.botId])?.name {
                return store.detail?.kind == "group" ? "\(name) schreibt …" : "schreibt …"
            }
            return "arbeitet …"
        }
        if store.detail?.kind == "group" { return store.detail?.bots.map(\.name).joined(separator: ", ") ?? "" }
        return store.detail?.bots.first?.role ?? ""
    }

    private func continues(_ a: Message?, _ b: Message?) -> Bool {
        guard let a, let b else { return false }
        return a.author == b.author && a.botId == b.botId && b.createdAt - a.createdAt < 3_600_000 && sameDay(a, b)
    }

    private func sameDay(_ a: Message, _ b: Message) -> Bool {
        Calendar.current.isDate(Date(timeIntervalSince1970: a.createdAt / 1000), inSameDayAs: Date(timeIntervalSince1970: b.createdAt / 1000))
    }

    private func dayLabel(_ ms: Double) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        let time = date.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInToday(date) { return "Heute \(time)" }
        if Calendar.current.isDateInYesterday(date) { return "Gestern \(time)" }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())
    }

    // MARK: Eingabe

    private var canSend: Bool {
        !sending && !uploading && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty)
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if let replyTo { replyBanner(replyTo) }
            if !pending.isEmpty || uploading { pendingFiles }
            // Wie bei Grok Bot: „+“ als eigener Glas-Kreis, daneben die Eingabe als Glas-Kapsel
            HStack(alignment: .bottom, spacing: 10) {
                attachMenu
                HStack(alignment: .bottom, spacing: 4) {
                    inputField
                    if store.running && !canSend { stopButton } else { sendButton }
                }
                .padding(.leading, 12)
                .padding(.trailing, 5)
                .padding(.vertical, 5)
                .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .animation(.snappy, value: replyTo?.id)
        .animation(.snappy, value: pending.count)
    }

    private func replyName(_ message: Message) -> String {
        if message.author == "user" { return "dich" }
        return list.bots[message.botId ?? ""]?.name ?? "Bot"
    }

    private func replyBanner(_ message: Message) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "arrowshape.turn.up.left.fill").foregroundStyle(Color.accentColor)
            VStack(alignment: .leading, spacing: 1) {
                Text("Antwort an \(replyName(message))")
                    .font(.caption.weight(.semibold))
                Text(message.questionInfo?.text ?? message.content)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            Button { replyTo = nil } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
            }
            .accessibilityLabel("Antwort abbrechen")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .glass(in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var pendingFiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(pending) { file in pendingChip(file) }
                if uploading { ProgressView().padding(.horizontal, 8) }
            }
            .padding(.horizontal, 2)
        }
    }

    private func pendingChip(_ file: Attachment) -> some View {
        HStack(spacing: 6) {
            Image(systemName: file.isImage ? "photo" : "doc")
            Text(file.name).lineLimit(1).frame(maxWidth: 140)
            Button { removePending(file) } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
            }
            .accessibilityLabel("Entfernen")
        }
        .font(.footnote)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .glass(in: Capsule())
    }

    private func removePending(_ file: Attachment) {
        pending.removeAll { $0.id == file.id }
        Task { try? await API.shared.send("/uploads/\(file.id)", method: "DELETE") }
    }

    private var attachMenu: some View {
        Menu {
            Button { showPhotos = true } label: { Label("Fotos", systemImage: "photo.on.rectangle") }
            Button { showFiles = true } label: { Label("Dateien", systemImage: "folder") }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 22, weight: .regular))
                .foregroundStyle(.white)
                .frame(width: 56, height: 56)
                .glassEffect(.regular.interactive(), in: Circle())
        }
        .accessibilityLabel("Anhängen")
    }

    private var inputField: some View {
        HStack(alignment: .bottom, spacing: 4) {
            TextField(dictation.isRecording ? "Sprich jetzt …" : placeholder, text: $draft, axis: .vertical)
                .font(.system(size: 18))
                .lineLimit(1...6)
                .focused($focused)
                .padding(.vertical, 11)
            micButton
        }
    }

    private var placeholder: String {
        guard let detail = store.detail else { return "Nachricht" }
        return detail.kind == "dm" ? "Nachricht an \(detail.bots.first?.name ?? "Bot")" : "Nachricht an die Gruppe"
    }

    private var micButton: some View {
        Button(action: toggleDictation) {
            Image(systemName: dictation.isRecording ? "stop.circle.fill" : "mic")
                .font(.system(size: 20))
                .foregroundStyle(dictation.isRecording ? Color.red : Theme.muted)
                .frame(width: 38, height: 46)
                .symbolEffect(.pulse, isActive: dictation.isRecording)
        }
        .accessibilityLabel(dictation.isRecording ? "Diktieren beenden" : "Diktieren")
        .padding(.trailing, 4)
    }

    private func toggleDictation() {
        if !dictation.isRecording { dictationBase = draft }
        dictation.toggle { text in
            draft = dictationBase.isEmpty ? text : dictationBase + " " + text
        }
    }

    private var stopButton: some View {
        Button { Task { await store.stop() } } label: {
            Image(systemName: "stop.fill")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(.black)
                .frame(width: 46, height: 46)
                .background(Circle().fill(Color.white))
        }
        .accessibilityLabel("Bot stoppen")
    }

    /// Weißer Kreis rechts wie bei Grok Bot.
    private var sendButton: some View {
        Button { Task { await send() } } label: {
            Image(systemName: "arrow.up")
                .font(.system(size: 19, weight: .bold))
                .foregroundStyle(.black)
                .frame(width: 46, height: 46)
                .background(Circle().fill(Color.white.opacity(canSend ? 1 : 0.35)))
        }
        .disabled(!canSend)
        .accessibilityLabel("Senden")
    }

    private func send() async {
        guard canSend else { return }
        dictation.stop()
        sending = true
        defer { sending = false }
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let ok = await store.send(text, attachments: pending.map(\.id), replyTo: replyTo?.id)
        if ok {
            draft = ""
            pending = []
            replyTo = nil
            await store.load()
        }
    }

    private func upload(_ data: Data, name: String, mime: String) async {
        let query = "name=\(name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "datei")&type=\(mime.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")"
        do {
            let file: Attachment = try await API.shared.upload("/uploads?\(query)", data: data)
            pending.append(file)
        } catch {
            store.error = error.localizedDescription
        }
    }

    private func uploadPhotos(_ items: [PhotosPickerItem]) async {
        uploading = true
        defer { uploading = false }
        for (index, item) in items.enumerated() {
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            // Als JPEG schicken: HEIC vom iPhone können nicht alle Bots lesen
            if let image = UIImage(data: data), let jpeg = image.jpegData(compressionQuality: 0.85) {
                await upload(jpeg, name: "Foto \(index + 1).jpg", mime: "image/jpeg")
            } else {
                await upload(data, name: "Bild \(index + 1)", mime: "application/octet-stream")
            }
        }
    }

    private func uploadFiles(_ urls: [URL]) async {
        uploading = true
        defer { uploading = false }
        for url in urls {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { continue }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            await upload(data, name: url.lastPathComponent, mime: mime)
        }
    }
}

// MARK: - Eine Nachricht

struct MessageRow: View {
    let message: Message
    @ObservedObject var store: ChatStore
    let allBots: [String: Bot]
    let quoted: Message?
    let firstInGroup: Bool
    let lastInGroup: Bool
    let onReply: () -> Void
    let onOpenFile: (Attachment) -> Void
    let onLogin: () -> Void
    let onScreen: () -> Void
    var userHex = "#0a84ff"

    private var bot: Bot? { message.botId.flatMap { store.bots[$0] ?? allBots[$0] } }
    private var mine: Bool { message.author == "user" }
    private static let reactions = ["👍", "👎", "❤️", "😂", "🎉", "😮", "🙏", "🔥", "✅", "👀"]

    var body: some View {
        if let line = systemLine {
            line
        } else if mine {
            userMessage
        } else {
            botMessage
        }
    }

    // Fehler und Gespräche zwischen Bots: nur eine kleine Zeile in der Mitte
    private var systemLine: AnyView? {
        let source = message.source ?? ""
        func line(_ icon: String, _ text: String, color: Color = Theme.muted) -> AnyView {
            AnyView(
                Label(text, systemImage: icon)
                    .font(.system(size: 15))
                    .foregroundStyle(color)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity)
            )
        }
        let name = { (id: String) in allBots[id]?.name ?? "Bot" }
        if source == "error" { return line("exclamationmark.triangle", "\(bot?.name ?? "Bot") konnte nicht antworten: \(message.content)", color: .orange) }
        if source.hasPrefix("task:") { return line("arrow.down.message", "Nachricht von \(name(String(source.dropFirst(5))))") }
        if source.hasPrefix("reply:") { return line("arrow.up.message", "Antwort gesendet an \(name(String(source.dropFirst(6))))") }
        if source.hasPrefix("result:") { return line("arrow.down.message", "Antwort von \(bot?.name ?? "Bot")") }
        if source.hasPrefix("from-bot:") {
            let parts = source.split(separator: ":")
            let important = parts.last == "1"
            return line(important ? "exclamationmark.bubble" : "arrow.down.message", "\(important ? "Wichtige Nachricht" : "Nachricht") von \(parts.count > 1 ? name(String(parts[1])) : "Bot")")
        }
        return nil
    }

    private var userMessage: some View {
        let routine = message.source?.hasPrefix("routine:") == true ? String(message.source!.dropFirst(8)) : nil
        return HStack {
            Spacer(minLength: 52)
            VStack(alignment: .trailing, spacing: 4) {
                if let routine {
                    Label("Routine „\(routine)“", systemImage: "clock.arrow.circlepath")
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Color.accentColor)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .glass(in: Capsule())
                } else if !message.content.isEmpty {
                    bubble
                }
                files
                reactionRow
            }
        }
        .padding(.top, firstInGroup ? 6 : 2)
    }

    private var botMessage: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if isGroup { avatarColumn }
            VStack(alignment: .leading, spacing: 4) {
                if firstInGroup, isGroup {
                    Text(bot?.name ?? "Bot")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(BotLook.color(bot))
                        .padding(.leading, 12)
                }
                if !message.content.isEmpty { bubble }
                files
                if let q = message.questionInfo { QuestionCard(question: q, onAnswer: answer) }
                if let login = message.loginInfo { loginCard(login) }
                if let approval = message.approvalInfo { approvalCard(approval) }
                reactionRow
            }
            Spacer(minLength: 36)
        }
        .padding(.top, firstInGroup ? 6 : 2)
    }

    private var isGroup: Bool { store.detail?.kind == "group" }

    @ViewBuilder
    private var avatarColumn: some View {
        if lastInGroup {
            BotAvatar(bot: bot, size: 30)
        } else {
            Color.clear.frame(width: 30, height: 1)
        }
    }

    private var bubbleFill: Color { mine ? Theme.userBubble : Theme.bubble }
    private var bubbleText: Color { .white }

    private var bubble: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let quoted {
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 2).frame(width: 3)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(authorName(quoted)).font(.caption.weight(.semibold))
                        Text(quoted.questionInfo?.text ?? quoted.content).font(.caption).lineLimit(2)
                    }
                }
                .opacity(0.8)
                .fixedSize(horizontal: false, vertical: true)
            }
            RichText(text: message.content)
                .font(.system(size: 17))
                .foregroundStyle(bubbleText)
                .tint(mine ? bubbleText : Theme.accent)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(bubbleFill, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .foregroundStyle(bubbleText)
        .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 22, style: .continuous))
        .contextMenu {
            Button(action: onReply) { Label("Antworten", systemImage: "arrowshape.turn.up.left") }
            Button { UIPasteboard.general.string = message.content } label: { Label("Kopieren", systemImage: "doc.on.doc") }
            ShareLink(item: message.content) { Label("Teilen", systemImage: "square.and.arrow.up") }
            Menu {
                ForEach(Self.reactions, id: \.self) { emoji in
                    Button(emoji) { Task { await store.react(message, emoji) } }
                }
            } label: {
                Label("Reagieren", systemImage: "face.smiling")
            }
        }
    }

    @ViewBuilder
    private var files: some View {
        let list = message.files
        if !list.isEmpty {
            VStack(alignment: mine ? .trailing : .leading, spacing: 6) {
                ForEach(list) { file in
                    Button { onOpenFile(file) } label: {
                        if file.isImage, let url = API.shared.fileURL(file.id) {
                            AsyncImage(url: url) { image in
                                image.resizable().scaledToFill()
                            } placeholder: {
                                ZStack { Theme.bubble; ProgressView() }
                            }
                            .frame(width: 220, height: 220)
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        } else {
                            HStack(spacing: 10) {
                                Image(systemName: icon(for: file))
                                    .font(.title2)
                                    .foregroundStyle(Color.accentColor)
                                    .frame(width: 34)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(file.name).font(.subheadline.weight(.medium)).lineLimit(1)
                                    Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .foregroundStyle(.primary)
                            .padding(10)
                            .frame(maxWidth: 260, alignment: .leading)
                            .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Datei \(file.name) öffnen")
                }
            }
        }
    }

    private func answer(_ answers: [String], _ custom: String?, _ dismiss: Bool) {
        Task { await store.answer(message, answers: answers, custom: custom, dismiss: dismiss) }
    }

    private func authorName(_ m: Message) -> String {
        if m.author == "user" { return "Du" }
        return m.botId.flatMap { allBots[$0]?.name } ?? "Bot"
    }

    private func icon(for file: Attachment) -> String {
        if file.mime == "application/pdf" { return "doc.richtext" }
        if file.mime.hasPrefix("audio/") { return "waveform" }
        if file.mime.hasPrefix("video/") { return "film" }
        if file.mime.contains("sheet") || file.mime.contains("csv") || file.mime.contains("excel") { return "tablecells" }
        if file.mime.contains("zip") { return "doc.zipper" }
        return "doc.text"
    }

    @ViewBuilder
    private var reactionRow: some View {
        let list = message.reactionList
        if !list.isEmpty {
            HStack(spacing: 4) {
                ForEach(list, id: \.self) { emoji in
                    Button { Task { await store.react(message, emoji) } } label: {
                        Text(emoji).font(.callout).padding(.horizontal, 8).padding(.vertical, 3)
                    }
                    .buttonStyle(.plain)
                    .glass(in: Capsule(), interactive: true)
                    .accessibilityLabel("Reaktion \(emoji) entfernen")
                }
            }
        }
    }

    private func approvalCard(_ approval: Approval) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(
                approval.status == "pending" ? "Freigabe nötig" : approval.status == "approved" ? "Freigegeben" : "Abgelehnt",
                systemImage: approval.status == "pending" ? "hand.raised" : approval.status == "approved" ? "checkmark.circle.fill" : "xmark.circle.fill"
            )
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(approval.status == "pending" ? Color.orange : approval.status == "approved" ? Color.green : Color.red)
            Text(approval.text).font(.subheadline)
            if let result = approval.result, !result.isEmpty {
                Text(result).font(.caption).foregroundStyle(.secondary)
            }
            if approval.status == "pending" {
                HStack {
                    Button("Genehmigen") { Task { await store.decide(message, approve: true) } }
                        .buttonStyle(.borderedProminent)
                    Button("Ablehnen", role: .destructive) { Task { await store.decide(message, approve: false) } }
                        .buttonStyle(.bordered)
                }
                .controlSize(.regular)
                .padding(.top, 2)
            }
        }
        .padding(14)
        .frame(maxWidth: 300, alignment: .leading)
        .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func loginCard(_ login: LoginRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Anmeldung bei \(login.service)", systemImage: "lock.shield")
                .font(.subheadline.weight(.semibold))
            Text(login.host).font(.caption).foregroundStyle(.secondary)
            switch login.status {
            case "open":
                if login.mode == "screen" {
                    Text("Melde dich direkt am Bildschirm des Bots an und tippe danach auf „Fertig“.").font(.footnote)
                    HStack {
                        Button("Bildschirm öffnen", action: onScreen).buttonStyle(.borderedProminent)
                        Button("Fertig") {
                            Task {
                                try? await API.shared.send("/messages/\(message.id)/login", body: ["done": true])
                                await store.load()
                            }
                        }
                        .buttonStyle(.bordered)
                    }
                } else {
                    Text("Deine Zugangsdaten gehen direkt in den Browser des Bots. Der Bot sieht sie nicht.").font(.footnote)
                    Button("Anmelden", action: onLogin).buttonStyle(.borderedProminent)
                }
                Button("Nicht jetzt", role: .cancel) {
                    Task {
                        try? await API.shared.send("/messages/\(message.id)/login", body: ["dismiss": true])
                        await store.load()
                    }
                }
                .font(.footnote)
            case "done":
                Label("Erledigt", systemImage: "checkmark.circle.fill").font(.footnote).foregroundStyle(.green)
            default:
                Text("Abgebrochen").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(maxWidth: 300, alignment: .leading)
        .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// Rückfrage mit Antwortknöpfen (eine oder mehrere Antworten, optional eigene).
struct QuestionCard: View {
    let question: Question
    let onAnswer: ([String], String?, Bool) -> Void
    @State private var selected: Set<String> = []
    @State private var custom = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(question.text).font(.subheadline.weight(.semibold))
            if question.status == "open" {
                ForEach(question.options, id: \.self) { option in
                    Button {
                        if question.multiple {
                            if selected.contains(option) { selected.remove(option) } else { selected.insert(option) }
                        } else {
                            onAnswer([option], nil, false)
                        }
                    } label: {
                        HStack {
                            if question.multiple {
                                Image(systemName: selected.contains(option) ? "checkmark.circle.fill" : "circle")
                            }
                            Text(option).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                if question.custom {
                    TextField("Eigene Antwort", text: $custom, axis: .vertical)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                HStack {
                    if question.multiple || question.custom {
                        Button("Antworten") { onAnswer(Array(selected), custom, false) }
                            .buttonStyle(.borderedProminent)
                            .disabled(selected.isEmpty && custom.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    Button("Überspringen") { onAnswer([], nil, true) }
                        .buttonStyle(.bordered)
                }
            } else if let answers = question.answers, !answers.isEmpty {
                ForEach(answers, id: \.self) { answer in
                    Label(answer, systemImage: "checkmark").font(.subheadline).foregroundStyle(.secondary)
                }
            } else {
                Text("Übersprungen").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(maxWidth: 320, alignment: .leading)
        .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// Was der Bot gerade schreibt, live.
struct SpeakerBubble: View {
    let speaker: Speaker
    let bot: Bot?
    let group: Bool

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if group { BotAvatar(bot: bot, size: 30) }
            VStack(alignment: .leading, spacing: 4) {
                if group {
                    Text(bot?.name ?? "Bot").font(.caption.weight(.semibold)).foregroundStyle(BotLook.color(bot)).padding(.leading, 12)
                }
                Group {
                    if speaker.text.isEmpty {
                        TypingDots()
                    } else {
                        RichText(text: speaker.text).font(.system(size: 17))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, speaker.text.isEmpty ? 14 : 11)
                .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                if let activity = speaker.activity, !activity.isEmpty {
                    Label(activity, systemImage: "gearshape.2")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .padding(.leading, 12)
                }
            }
            Spacer(minLength: 36)
        }
    }
}

struct TypingDots: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 0.3)) { context in
            let step = Int(context.date.timeIntervalSinceReferenceDate / 0.3) % 3
            HStack(spacing: 5) {
                ForEach(0..<3) { i in
                    Circle()
                        .fill(Color.secondary)
                        .frame(width: 8, height: 8)
                        .opacity(i == step ? 1 : 0.35)
                }
            }
        }
        .accessibilityLabel("schreibt")
    }
}

/// Blase mit stärker gerundeten Ecken, unten zur Seite des Absenders etwas spitzer (wie in Nachrichten).
struct BubbleShape: Shape {
    let mine: Bool

    func path(in rect: CGRect) -> Path {
        let big: CGFloat = 19
        let small: CGFloat = 6
        return Path(roundedRect: rect, cornerRadii: RectangleCornerRadii(
            topLeading: big,
            bottomLeading: mine ? big : small,
            bottomTrailing: mine ? small : big,
            topTrailing: big
        ), style: .continuous)
    }
}

/// Einfaches Markdown: Überschriften, Listen, Codeblöcke und alles Fett/Kursiv/Links innerhalb der Zeilen.
struct RichText: View {
    let text: String

    private enum Block: Hashable {
        case paragraph(String)
        case heading(String)
        case bullet(String, String)
        case code(String)
    }

    private var blocks: [Block] {
        var result: [Block] = []
        var paragraph: [String] = []
        var code: [String]?
        func flush() {
            if !paragraph.isEmpty { result.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
        }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let lines = code {
                    result.append(.code(lines.joined(separator: "\n")))
                    code = nil
                } else {
                    flush()
                    code = []
                }
                continue
            }
            if code != nil { code!.append(raw); continue }
            if line.isEmpty { flush(); continue }
            if line.hasPrefix("#") {
                flush()
                result.append(.heading(line.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces)))
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("• ") {
                flush()
                result.append(.bullet("•", String(line.dropFirst(2))))
            } else if let match = line.firstMatch(of: #/^(\d+)[.)]\s+(.*)$/#) {
                flush()
                result.append(.bullet("\(match.1).", String(match.2)))
            } else if line == "---" || line == "***" {
                flush()
            } else {
                paragraph.append(raw)
            }
        }
        if let lines = code { result.append(.code(lines.joined(separator: "\n"))) }
        flush()
        return result
    }

    private func inline(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case let .paragraph(text):
                    Text(inline(text))
                case let .heading(text):
                    Text(inline(text)).font(.body.weight(.bold))
                case let .bullet(mark, text):
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(mark).monospacedDigit()
                        Text(inline(text))
                    }
                case let .code(text):
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(text).font(.system(.footnote, design: .monospaced))
                    }
                    .padding(8)
                    .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// Sicheres Anmeldeformular: Zugangsdaten gehen direkt in den Browser des Bots.
struct LoginFormView: View {
    let message: Message
    let onDone: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var form: LoginForm?
    @State private var values: [String: String] = [:]
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                if let form {
                    Section {
                        ForEach(form.fields) { field in
                            if field.type == "password" {
                                SecureField(field.label, text: binding(field.id)).textContentType(.password)
                            } else {
                                TextField(field.label, text: binding(field.id))
                                    .textContentType(field.type == "email" ? UITextContentType.emailAddress : UITextContentType.username)
                                    .keyboardType(field.type == "email" ? UIKeyboardType.emailAddress : UIKeyboardType.default)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                            }
                        }
                    } header: {
                        Text(form.host)
                    } footer: {
                        Text("Der Bot sieht deine Eingaben nicht, er bekommt nur Bescheid, dass du fertig bist.")
                    }
                } else if error == nil {
                    HStack { Spacer(); ProgressView(); Spacer() }
                }
            }
            .navigationTitle(message.loginInfo.map { "Bei \($0.service) anmelden" } ?? "Anmelden")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Anmelden") { Task { await submit() } }
                        .disabled(form == nil || busy)
                }
            }
            .task {
                do { form = try await API.shared.request("/messages/\(message.id)/login") } catch { self.error = error.localizedDescription }
            }
            .errorAlert($error)
        }
    }

    private func binding(_ id: String) -> Binding<String> {
        Binding(get: { values[id] ?? "" }, set: { values[id] = $0 })
    }

    private func submit() async {
        guard let form else { return }
        busy = true
        defer { busy = false }
        do {
            try await API.shared.send("/messages/\(message.id)/login", body: ["host": form.host, "values": values])
            onDone()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
