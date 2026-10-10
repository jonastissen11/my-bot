import PhotosUI
import SwiftUI

/// Profil eines Bots wie die Kontaktkarte in Kontakte: Foto, Name, Rolle, Farbe, Modell, Gedächtnis, Routinen, Dateien.
struct BotDetailView: View {
    let botId: String
    @EnvironmentObject private var list: ListStore
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var role = ""
    @State private var instructions = ""
    @State private var color = ""
    @State private var provider = ""
    @State private var model = ""
    @State private var providers: [Provider] = []
    @State private var loaded = false
    @State private var photo: PhotosPickerItem?
    @State private var avatarVersion = 0
    @State private var confirmDelete = false
    @State private var error: String?
    @State private var saving = false

    private var bot: Bot? { list.bots[botId] }

    var body: some View {
        decorated(form)
    }

    private var form: some View {
        Form {
            photoSection

            Section("Name und Rolle") {
                TextField("Name", text: $name)
                TextField("Rolle, z. B. Recherche", text: $role)
            }

            colorSection

            Section {
                Toggle("Hauptbot", isOn: primaryBinding)
            } footer: {
                Text("Der Hauptbot schaut regelmäßig von selbst nach, ob es etwas für dich zu tun gibt.")
            }

            Section("Anweisungen") {
                TextField("Wie soll der Bot arbeiten?", text: $instructions, axis: .vertical)
                    .lineLimit(4...14)
            }

            modelSection

            Section {
                NavigationLink { MemoryView(botId: botId) } label: { Label("Gedächtnis", systemImage: "brain") }
                NavigationLink { RoutinesView(botId: botId) } label: { Label("Routinen", systemImage: "clock.arrow.circlepath") }
                NavigationLink { LibraryView(query: "bot=\(botId)", title: "Dateien") } label: { Label("Dateien", systemImage: "folder") }
            }

            Section {
                Button("Bot löschen", role: .destructive) { confirmDelete = true }
            }
        }
    }

    private func decorated<V: View>(_ content: V) -> some View {
        content
            .navigationTitle(bot?.name ?? "Bot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { Task { await save() } }.disabled(saving)
                }
            }
            .task {
                if !loaded, let bot {
                    name = bot.name
                    role = bot.role ?? ""
                    instructions = bot.instructions ?? ""
                    color = bot.color ?? ""
                    provider = bot.provider ?? ""
                    model = bot.model ?? ""
                    loaded = true
                }
                providers = (try? await API.shared.request("/providers")) ?? []
            }
            .onChange(of: provider, providerChanged)
            .onChange(of: photo) { _, item in photoPicked(item) }
            .confirmationDialog("\(bot?.name ?? "Bot") wirklich löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Löschen", role: .destructive) {
                    Task {
                        await run { try await API.shared.send("/bots/\(botId)", method: "DELETE") }
                        AppModel.shared.path = []
                        dismiss()
                    }
                }
            } message: {
                Text("Sein Chat, sein Gedächtnis und seine Dateien werden gelöscht.")
            }
            .errorAlert($error)
    }

    private var photoSection: some View {
        Section {
            VStack(spacing: 12) {
                BotAvatar(bot: bot, size: 110)
                    .id(avatarVersion)
                PhotosPicker(selection: $photo, matching: .images) {
                    Text(bot?.avatar?.isEmpty == false ? "Foto ändern" : "Foto hinzufügen").font(.subheadline.weight(.medium))
                }
                if bot?.avatar?.isEmpty == false {
                    Button("Foto entfernen", role: .destructive) {
                        Task { await run { try await API.shared.send("/bots/\(botId)/avatar", method: "DELETE") } }
                    }
                    .font(.subheadline)
                }
            }
            .frame(maxWidth: .infinity)
            .listRowBackground(Color.clear)
            .buttonStyle(.borderless)
        }
    }

    private var colorSection: some View {
        Section("Farbe") {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 12) {
                ForEach(BotLook.palette, id: \.self) { hex in
                    Button { color = hex } label: {
                        Circle()
                            .fill(Color(hex: hex) ?? .gray)
                            .frame(width: 34, height: 34)
                            .overlay {
                                if color.lowercased() == hex.lowercased() {
                                    Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.white)
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Farbe \(hex)")
                }
            }
            .padding(.vertical, 4)
        }
    }

    private var modelSection: some View {
        Section("KI-Modell") {
            Picker("Anbieter", selection: $provider) {
                ForEach(providers) { Text($0.label).tag($0.id) }
                if !providers.contains(where: { $0.id == provider }) { Text(provider).tag(provider) }
            }
            Picker("Modell", selection: $model) {
                let models = providers.first { $0.id == provider }?.models ?? []
                ForEach(models) { Text($0.label).tag($0.id) }
                if !models.contains(where: { $0.id == model }) { Text(model.isEmpty ? "Standard" : model).tag(model) }
            }
        }
    }

    private var primaryBinding: Binding<Bool> {
        Binding(get: { bot?.primary == true }, set: { on in Task { await setPrimary(on) } })
    }

    private func setPrimary(_ on: Bool) async {
        let value: Any = on ? botId : NSNull()
        await run { try await API.shared.send("/settings", method: "PUT", body: ["primaryBotId": value]) }
    }

    private func photoPicked(_ item: PhotosPickerItem?) {
        guard let item else { return }
        photo = nil
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data),
                  let jpeg = image.resized(maxSide: 512).jpegData(compressionQuality: 0.85) else { return }
            await run { _ = try await API.shared.upload("/bots/\(botId)/avatar", method: "PUT", data: jpeg, as: API.Ignored.self) }
            avatarVersion += 1
        }
    }

    private func providerChanged(_ old: String, _ new: String) {
        // Neuer Anbieter: sein erstes Modell vorschlagen
        guard loaded, old != new, let models = providers.first(where: { $0.id == new })?.models, let first = models.first else { return }
        if !models.contains(where: { $0.id == model }) { model = first.id }
    }

    private func run(_ action: () async throws -> Void) async {
        do {
            try await action()
            await list.reload()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            try await API.shared.send("/bots/\(botId)", method: "PATCH", body: [
                "name": name, "role": role, "instructions": instructions, "color": color, "provider": provider, "model": model,
            ])
            await list.reload()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

extension UIImage {
    func resized(maxSide: CGFloat) -> UIImage {
        let scale = min(1, maxSide / max(size.width, size.height))
        guard scale < 1 else { return self }
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        return UIGraphicsImageRenderer(size: target).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

/// Was sich der Bot dauerhaft merkt (Textdatei, frei bearbeitbar).
struct MemoryView: View {
    let botId: String
    @State private var content = ""
    @State private var loaded = false
    @State private var error: String?
    @State private var saved = false

    var body: some View {
        TextEditor(text: $content)
            .font(.callout)
            .padding(.horizontal, 12)
            .overlay {
                if !loaded { ProgressView() }
            }
            .navigationTitle("Gedächtnis")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(saved ? "Gespeichert" : "Sichern") {
                        Task {
                            do {
                                try await API.shared.send("/bots/\(botId)/memory", method: "PUT", body: ["content": content])
                                saved = true
                            } catch {
                                self.error = error.localizedDescription
                            }
                        }
                    }
                    .disabled(!loaded)
                }
            }
            .onChange(of: content) { _, _ in if loaded { saved = false } }
            .task {
                struct Memory: Decodable { let content: String }
                do {
                    content = try await API.shared.request("/bots/\(botId)/memory", as: Memory.self).content
                } catch {
                    self.error = error.localizedDescription
                }
                loaded = true
            }
            .errorAlert($error)
    }
}

// MARK: - Routinen

struct RoutinesView: View {
    let botId: String
    @State private var routines: [Routine] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var editing: Routine?
    @State private var creating = false

    var body: some View {
        List {
            if loaded && routines.isEmpty {
                ContentUnavailableView("Keine Routinen", systemImage: "clock.arrow.circlepath", description: Text("Routinen lassen den Bot regelmäßig oder bei Ereignissen von selbst arbeiten."))
            }
            ForEach(routines) { routine in
                HStack {
                    Button { editing = routine } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(routine.name).font(.body.weight(.medium)).foregroundStyle(.primary)
                            Text(routine.scheduleText).font(.subheadline).foregroundStyle(.secondary)
                            if routine.waiting {
                                Text("Wartet, bis der Bot frei ist").font(.caption).foregroundStyle(.orange)
                            } else if let next = routine.nextRunAt {
                                Text("Nächster Lauf \(TimeText.relative(next))").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    Toggle("Aktiv", isOn: Binding(get: { routine.enabled }, set: { on in
                        Task { await act { try await API.shared.send("/routines/\(routine.id)", method: "PATCH", body: ["enabled": on]) } }
                    }))
                    .labelsHidden()
                }
                .swipeActions {
                    Button(role: .destructive) {
                        Task { await act { try await API.shared.send("/routines/\(routine.id)", method: "DELETE") } }
                    } label: { Label("Löschen", systemImage: "trash") }
                    Button {
                        Task { await act { try await API.shared.send("/routines/\(routine.id)/run") } }
                    } label: { Label("Jetzt", systemImage: "play.fill") }
                    .tint(.green)
                }
            }
        }
        .navigationTitle("Routinen")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { creating = true } label: { Image(systemName: "plus") }.accessibilityLabel("Neue Routine")
            }
        }
        .task { await load() }
        .refreshable { await load() }
        .sheet(item: $editing) { routine in
            RoutineEditor(botId: botId, routine: routine) { Task { await load() } }
        }
        .sheet(isPresented: $creating) {
            RoutineEditor(botId: botId, routine: nil) { Task { await load() } }
        }
        .errorAlert($error)
    }

    private func load() async {
        do {
            routines = try await API.shared.request("/bots/\(botId)/routines")
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }

    private func act(_ action: () async throws -> Void) async {
        do {
            try await action()
        } catch {
            self.error = error.localizedDescription
        }
        await load()
    }
}

struct RoutineEditor: View {
    let botId: String
    let routine: Routine?
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var prompt = ""
    @State private var type = "daily"
    @State private var minutes = 60
    @State private var time = Calendar.current.date(bySettingHour: 8, minute: 0, second: 0, of: .now) ?? .now
    @State private var days: Set<Int> = []
    @State private var at = Date.now.addingTimeInterval(3600)
    @State private var query = ""
    @State private var minutesBefore = 10
    @State private var error: String?
    @State private var started = false

    private static let types = [("daily", "Täglich"), ("interval", "Regelmäßig"), ("once", "Einmalig"), ("mail", "Bei neuer Mail"), ("calendar", "Vor Terminen"), ("webhook", "Per Link")]
    private static let weekdays = [(1, "Mo"), (2, "Di"), (3, "Mi"), (4, "Do"), (5, "Fr"), (6, "Sa"), (0, "So")]
    private static let intervals = [(15, "Alle 15 Minuten"), (30, "Alle 30 Minuten"), (60, "Jede Stunde"), (120, "Alle 2 Stunden"), (240, "Alle 4 Stunden"), (720, "Alle 12 Stunden"), (1440, "Jeden Tag")]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name, z. B. Morgen-Briefing", text: $name)
                    TextField("Was soll der Bot tun?", text: $prompt, axis: .vertical).lineLimit(3...10)
                }
                Section("Wann") {
                    Picker("Art", selection: $type) {
                        ForEach(Self.types, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    switch type {
                    case "daily":
                        DatePicker("Uhrzeit", selection: $time, displayedComponents: .hourAndMinute)
                        HStack(spacing: 6) {
                            ForEach(Self.weekdays, id: \.0) { day in
                                let on = days.contains(day.0)
                                Button {
                                    if on { days.remove(day.0) } else { days.insert(day.0) }
                                } label: {
                                    Text(day.1)
                                        .font(.footnote.weight(.semibold))
                                        .frame(maxWidth: .infinity, minHeight: 34)
                                        .background(on ? Color.accentColor : Color(.tertiarySystemFill), in: Circle())
                                        .foregroundStyle(on ? Color.white : Color.primary)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        Text(days.isEmpty ? "Jeden Tag" : "Nur an den markierten Tagen").font(.caption).foregroundStyle(.secondary)
                    case "interval":
                        Picker("Abstand", selection: $minutes) {
                            ForEach(Self.intervals, id: \.0) { Text($0.1).tag($0.0) }
                            if !Self.intervals.contains(where: { $0.0 == minutes }) { Text("Alle \(minutes) Minuten").tag(minutes) }
                        }
                    case "once":
                        DatePicker("Am", selection: $at, in: Date.now..., displayedComponents: [.date, .hourAndMinute])
                    case "mail":
                        TextField("Nur passende Mails, z. B. from:vermieter", text: $query)
                            .textInputAutocapitalization(.never)
                    case "calendar":
                        Stepper("\(minutesBefore) Minuten vorher", value: $minutesBefore, in: 0...240, step: 5)
                    default:
                        if let url = routine?.webhookUrl {
                            Text(url).font(.footnote.monospaced()).textSelection(.enabled)
                            Button("Link kopieren") { UIPasteboard.general.string = url }
                        } else {
                            Text("Nach dem Sichern bekommst du hier einen Link, z. B. für einen iPhone-Kurzbefehl.").font(.footnote)
                        }
                    }
                }
                if let routine {
                    Section {
                        Button(started ? "Gestartet" : "Jetzt ausführen") {
                            Task {
                                do {
                                    try await API.shared.send("/routines/\(routine.id)/run")
                                    started = true
                                } catch {
                                    self.error = error.localizedDescription
                                }
                            }
                        }
                        .disabled(started)
                        Button("Routine löschen", role: .destructive) {
                            Task {
                                try? await API.shared.send("/routines/\(routine.id)", method: "DELETE")
                                onSaved()
                                dismiss()
                            }
                        }
                    }
                }
            }
            .navigationTitle(routine == nil ? "Neue Routine" : "Routine")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") { Task { await save() } }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || prompt.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear(perform: fill)
            .errorAlert($error)
        }
    }

    private func fill() {
        guard let routine else { return }
        name = routine.name
        prompt = routine.prompt
        let s = routine.schedule
        type = s.type
        minutes = s.minutes ?? 60
        if let t = s.time, let parsed = Self.timeFormatter.date(from: t) {
            let parts = Calendar.current.dateComponents([.hour, .minute], from: parsed)
            time = Calendar.current.date(bySettingHour: parts.hour ?? 8, minute: parts.minute ?? 0, second: 0, of: .now) ?? time
        }
        days = Set(s.days ?? [])
        if let a = s.at, let parsed = Self.onceFormatter.date(from: a) { at = parsed }
        query = s.query ?? ""
        minutesBefore = s.minutesBefore ?? 10
    }

    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "HH:mm"
        return f
    }()

    private static let onceFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()

    private var schedule: [String: Any] {
        switch type {
        case "daily": return ["type": type, "time": Self.timeFormatter.string(from: time), "days": days.sorted()]
        case "interval": return ["type": type, "minutes": minutes]
        case "once": return ["type": type, "at": Self.onceFormatter.string(from: at)]
        case "mail": return ["type": type, "query": query]
        case "calendar": return ["type": type, "minutesBefore": minutesBefore]
        default: return ["type": "webhook"]
        }
    }

    private func save() async {
        let body: [String: Any] = ["name": name, "prompt": prompt, "schedule": schedule]
        do {
            if let routine {
                try await API.shared.send("/routines/\(routine.id)", method: "PATCH", body: body)
            } else {
                try await API.shared.send("/bots/\(botId)/routines", body: body)
            }
            onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Gruppen und Dateien

struct GroupInfoView: View {
    @ObservedObject var store: ChatStore
    let onScreen: () -> Void
    let onFiles: () -> Void
    @EnvironmentObject private var list: ListStore
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var confirmDelete = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                VStack(spacing: 10) {
                    GroupAvatar(bots: store.detail?.bots ?? [], size: 90)
                    Text(store.title).font(.title2.weight(.semibold))
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
            Section("Name") {
                TextField("Name der Gruppe", text: $title)
                    .onSubmit { Task { await rename() } }
            }
            Section("Teammates") {
                ForEach(store.detail?.bots ?? []) { bot in
                    NavigationLink { BotDetailView(botId: bot.id) } label: {
                        HStack {
                            BotAvatar(bot: bot, size: 34)
                            VStack(alignment: .leading) {
                                Text(bot.name)
                                if let role = bot.role, !role.isEmpty { Text(role).font(.caption).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }
            Section {
                Button(action: onFiles) { Label("Dateien im Chat", systemImage: "folder") }
                Button(action: onScreen) { Label("In der Web-Ansicht öffnen", systemImage: "safari") }
            }
            Section {
                Button("Gruppe löschen", role: .destructive) { confirmDelete = true }
            }
        }
        .navigationTitle("Gruppe")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Fertig") { Task { await rename(); dismiss() } }
            }
        }
        .onAppear { title = store.title }
        .confirmationDialog("Gruppe wirklich löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                Task {
                    do {
                        try await API.shared.send("/chats/\(store.chatId)", method: "DELETE")
                        await list.reload()
                        AppModel.shared.path = []
                        dismiss()
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
            }
        } message: {
            Text("Die Bots bleiben erhalten, nur dieser Gruppenchat verschwindet.")
        }
        .errorAlert($error)
    }

    private func rename() async {
        let name = title.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, name != store.title else { return }
        try? await API.shared.send("/chats/\(store.chatId)", method: "PATCH", body: ["title": name])
        await store.load()
        await list.reload()
    }
}

/// Bibliothek: Dateien, die Bots gezeigt haben, Bilder als Raster, alles andere als Liste.
struct LibraryView: View {
    let query: String
    let title: String
    var modal = false
    @Environment(\.dismiss) private var dismiss
    @State private var files: [LibraryFile] = []
    @State private var loaded = false
    @State private var open: Attachment?
    @State private var error: String?

    var body: some View {
        let images = files.filter { $0.mime.hasPrefix("image/") && $0.mime != "image/svg+xml" }
        let others = files.filter { !($0.mime.hasPrefix("image/") && $0.mime != "image/svg+xml") }
        List {
            if loaded && files.isEmpty {
                ContentUnavailableView("Noch keine Dateien", systemImage: "folder", description: Text("Hier erscheint alles, was Bots dir zeigen."))
            }
            if !images.isEmpty {
                Section("Bilder") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 4)], spacing: 4) {
                        ForEach(images) { file in
                            Button { open = attachment(file) } label: {
                                AsyncImage(url: API.shared.fileURL(file.id)) { image in
                                    image.resizable().scaledToFill()
                                } placeholder: {
                                    Color(.secondarySystemBackground)
                                }
                                .frame(minWidth: 96, minHeight: 96)
                                .aspectRatio(1, contentMode: .fill)
                                .clipped()
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
                }
            }
            if !others.isEmpty {
                Section("Dokumente") {
                    ForEach(others) { file in
                        Button { open = attachment(file) } label: {
                            HStack {
                                Image(systemName: "doc").foregroundStyle(Color.accentColor).frame(width: 28)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(file.name).foregroundStyle(.primary).lineLimit(1)
                                    Text("\(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)) · \(TimeText.short(file.createdAt))")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if modal {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
        }
        .task {
            do {
                files = try await API.shared.request("/library?\(query)")
            } catch {
                self.error = error.localizedDescription
            }
            loaded = true
        }
        .opensFile($open)
        .errorAlert($error)
    }

    private func attachment(_ file: LibraryFile) -> Attachment {
        Attachment(id: file.id, name: file.name, size: file.size, mime: file.mime)
    }
}
