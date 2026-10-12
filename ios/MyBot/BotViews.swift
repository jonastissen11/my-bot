import PhotosUI
import SwiftUI

/// Details eines Bots wie in der Web-App: große Figur mit Stift, Name, Rolle, darunter Details, Bibliothek und Computer.
struct BotDetailView: View {
    let botId: String
    @EnvironmentObject private var list: ListStore
    @Environment(\.dismiss) private var dismiss

    enum Tab: String, CaseIterable { case details = "Details", library = "Bibliothek", computer = "Computer" }

    @State private var tab = Tab.details
    @State private var name = ""
    @State private var role = ""
    @State private var instructions = ""
    @State private var color = ""
    @State private var shape = ""
    @State private var provider = ""
    @State private var model = ""
    @State private var providers: [Provider] = []
    @State private var loaded = false
    @State private var showLook = false
    @State private var showScreen = false
    @State private var confirmDelete = false
    @State private var error: String?
    @State private var saving = false

    private var bot: Bot? { list.bots[botId] }

    /// Vorschau mit den noch nicht gesicherten Änderungen (Farbe, Form).
    private var preview: Bot? {
        guard let bot else { return nil }
        return Bot(id: bot.id, name: name, role: role, instructions: instructions, provider: provider, model: model,
                   color: color, shape: shape, avatar: bot.avatar, primary: bot.primary)
    }

    private var dmChatId: String? {
        list.conversations.first { $0.kind == "dm" && $0.botIds.contains(botId) }?.id
    }

    var body: some View {
        decorated(form)
    }

    private var form: some View {
        Form {
            headerSection
            switch tab {
            case .details: detailSections
            case .library: LibrarySections(query: "bot=\(botId)")
            case .computer: computerSection
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
    }

    private var headerSection: some View {
        Section {
            VStack(spacing: 10) {
                Button { showLook = true } label: {
                    ZStack(alignment: .bottomTrailing) {
                        BotAvatar(bot: preview, size: 104)
                        Image(systemName: "pencil")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 32, height: 32)
                            .background(Theme.surface2, in: Circle())
                            .offset(x: 6, y: 4)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Aussehen ändern")
                Text(name.isEmpty ? "Bot" : name).font(.title.bold())
                Text(role.isEmpty ? "Label hinzufügen" : role)
                    .font(.title3)
                    .foregroundStyle(Theme.muted)
                    .onTapGesture { showLook = true }
                Picker("Ansicht", selection: $tab) {
                    ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .padding(.top, 8)
            }
            .frame(maxWidth: .infinity)
        }
        .listRowBackground(Color.clear)
    }

    @ViewBuilder
    private var detailSections: some View {
        RoutinesSection(botId: botId)
        Section("Anweisungen") {
            TextField("Wie soll sich dieser Teammate verhalten?", text: $instructions, axis: .vertical)
                .lineLimit(4...14)
        }
        Section {
            Toggle(isOn: primaryBinding) { Label("Hauptbot", systemImage: "star") }
        } footer: {
            Text("Der Hauptbot schaut regelmäßig von selbst nach, ob es etwas für dich zu tun gibt.")
        }
        modelSection
        Section {
            NavigationLink { MemoryView(botId: botId) } label: { Label("Gedächtnis", systemImage: "brain") }
        }
        Section {
            Button("Bot löschen", role: .destructive) { confirmDelete = true }
        }
    }

    private var computerSection: some View {
        Section {
            Button { showScreen = true } label: { Label("Bildschirm des Bots öffnen", systemImage: "display") }
                .disabled(dmChatId == nil)
        } footer: {
            Text("Hier siehst du live, was der Bot in seinem Browser macht, und kannst ihn übernehmen.")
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

    private func decorated<V: View>(_ content: V) -> some View {
        content
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { Task { await save() } }.disabled(saving)
                }
            }
            .task { await fill() }
            .onChange(of: provider, providerChanged)
            .sheet(isPresented: $showLook) {
                BotLookEditor(bot: preview, name: $name, role: $role, color: $color, shape: $shape) { Task { await list.reload() } }
            }
            .sheet(isPresented: $showScreen) { WebSheet(path: "/?chat=\(dmChatId ?? "")", title: "Computer") }
            .confirmationDialog("\(bot?.name ?? "Bot") wirklich löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Löschen", role: .destructive) { Task { await deleteBot() } }
            } message: {
                Text("Sein Chat, sein Gedächtnis und seine Dateien werden gelöscht.")
            }
            .errorAlert($error)
    }

    private func fill() async {
        if !loaded, let bot {
            name = bot.name
            role = bot.role ?? ""
            instructions = bot.instructions ?? ""
            color = BotLook.hex(bot)
            shape = bot.shape ?? ""
            provider = bot.provider ?? ""
            model = bot.model ?? ""
            loaded = true
        }
        providers = (try? await API.shared.request("/providers")) ?? []
    }

    private var primaryBinding: Binding<Bool> {
        Binding(get: { bot?.primary == true }, set: { on in Task { await setPrimary(on) } })
    }

    private func setPrimary(_ on: Bool) async {
        let value: Any = on ? botId : NSNull()
        await run { try await API.shared.send("/settings", method: "PUT", body: ["primaryBotId": value]) }
    }

    private func providerChanged(_ old: String, _ new: String) {
        // Neuer Anbieter: sein erstes Modell vorschlagen
        guard loaded, old != new, let models = providers.first(where: { $0.id == new })?.models, let first = models.first else { return }
        if !models.contains(where: { $0.id == model }) { model = first.id }
    }

    private func deleteBot() async {
        await run { try await API.shared.send("/bots/\(botId)", method: "DELETE") }
        AppModel.shared.path = []
        dismiss()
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
                "name": name, "role": role, "instructions": instructions, "color": color, "shape": shape, "provider": provider, "model": model,
            ])
            await list.reload()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Stift an der Figur: Name, Label, Form, Farbe und eigenes Foto (wie das Aufklappmenü in der Web-App).
struct BotLookEditor: View {
    let bot: Bot?
    @Binding var name: String
    @Binding var role: String
    @Binding var color: String
    @Binding var shape: String
    let onPhotoChanged: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var photo: PhotosPickerItem?
    @State private var hasPhoto = false
    @State private var error: String?

    private var preview: Bot? {
        guard let bot else { return nil }
        return Bot(id: bot.id, name: name, role: role, instructions: bot.instructions, provider: bot.provider, model: bot.model,
                   color: color, shape: shape, avatar: hasPhoto ? bot.avatar : nil, primary: bot.primary)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    BotAvatar(bot: preview, size: 96)
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                }
                Section {
                    TextField("Name", text: $name)
                    TextField("Label, z. B. Recherche", text: $role)
                }
                Section("Form") { shapeGrid }
                Section("Farbe") { colorGrid }
                photoSection
            }
            .navigationTitle("Aussehen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
            .onAppear { hasPhoto = bot?.avatar?.isEmpty == false }
            .onChange(of: photo) { _, item in photoPicked(item) }
            .errorAlert($error)
        }
    }

    private var shapeGrid: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 14) {
            ForEach(BotLook.shapes, id: \.id) { item in
                Button { shape = item.id } label: {
                    VStack(spacing: 4) {
                        BotFigure(outline: item.path, color: Color(hex: color) ?? Theme.accent)
                            .frame(width: 46, height: 46)
                            .padding(4)
                            .background(shape == item.id ? Theme.surface2 : Color.clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        Text(item.label).font(.caption2).foregroundStyle(Theme.muted)
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 6)
    }

    private var colorGrid: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 12) {
            ForEach(BotLook.palette, id: \.self) { hex in
                Button { color = hex } label: {
                    Circle()
                        .fill(Color(hex: hex) ?? .gray)
                        .frame(width: 34, height: 34)
                        .overlay {
                            if color.lowercased() == hex.lowercased() {
                                Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(BotLook.textOn(hex))
                            }
                        }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Farbe \(hex)")
            }
        }
        .padding(.vertical, 4)
    }

    private var photoSection: some View {
        Section {
            PhotosPicker(selection: $photo, matching: .images) {
                Label(hasPhoto ? "Anderes Foto …" : "Eigenes Bild …", systemImage: "photo")
            }
            if hasPhoto {
                Button("Zur Figur zurück", role: .destructive) { Task { await removePhoto() } }
            }
        } footer: {
            Text("Ein Foto ersetzt die Figur überall.")
        }
    }

    private func photoPicked(_ item: PhotosPickerItem?) {
        guard let item, let bot else { return }
        photo = nil
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data),
                  let jpeg = image.resized(maxSide: 512).jpegData(compressionQuality: 0.85) else { return }
            do {
                _ = try await API.shared.upload("/bots/\(bot.id)/avatar", method: "PUT", data: jpeg, as: API.Ignored.self)
                hasPhoto = true
                onPhotoChanged()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func removePhoto() async {
        guard let bot else { return }
        do {
            try await API.shared.send("/bots/\(bot.id)/avatar", method: "DELETE")
            hasPhoto = false
            onPhotoChanged()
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

/// Routinen eines Bots als Abschnitt (in den Details und als eigene Seite).
struct RoutinesSection: View {
    let botId: String
    @State private var routines: [Routine] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var editing: Routine?
    @State private var creating = false

    var body: some View {
        Section {
            if loaded && routines.isEmpty {
                Text("Noch keine Routinen. Du kannst dem Teammate auch einfach schreiben, z. B. „Schick mir jeden Morgen um 8 eine Zusammenfassung“.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
            }
            ForEach(routines) { routine in routineRow(routine) }
            Button { creating = true } label: { Label("Neue Routine", systemImage: "plus") }
        } header: {
            Text("Routinen")
        }
        .task { await load() }
        .sheet(item: $editing) { routine in
            RoutineEditor(botId: botId, routine: routine) { Task { await load() } }
        }
        .sheet(isPresented: $creating) {
            RoutineEditor(botId: botId, routine: nil) { Task { await load() } }
        }
        .errorAlert($error)
    }

    private func routineRow(_ routine: Routine) -> some View {
        HStack {
            Button { editing = routine } label: { routineText(routine) }
                .buttonStyle(.plain)
            Toggle("Aktiv", isOn: enabledBinding(routine)).labelsHidden()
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

    private func routineText(_ routine: Routine) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(routine.name).font(.body.weight(.medium)).foregroundStyle(.primary)
            Text(routine.scheduleText).font(.subheadline).foregroundStyle(Theme.muted)
            if routine.waiting {
                Text("Wartet, bis der Bot frei ist").font(.caption).foregroundStyle(.orange)
            } else if let next = routine.nextRunAt {
                Text("Nächster Lauf \(TimeText.relative(next))").font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func enabledBinding(_ routine: Routine) -> Binding<Bool> {
        Binding(get: { routine.enabled }, set: { on in
            Task { await act { try await API.shared.send("/routines/\(routine.id)", method: "PATCH", body: ["enabled": on]) } }
        })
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
/// Bibliothek als eigene Seite (z. B. „Dateien im Chat“).
struct LibraryView: View {
    let query: String
    let title: String
    var modal = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List { LibrarySections(query: query) }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if modal {
                    ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
                }
            }
    }
}

/// Dateien, die Bots gezeigt haben: Bilder als Raster, alles andere als Liste.
struct LibrarySections: View {
    let query: String
    @State private var files: [LibraryFile] = []
    @State private var loaded = false
    @State private var open: Attachment?
    @State private var error: String?

    private var images: [LibraryFile] { files.filter(isImage) }
    private var others: [LibraryFile] { files.filter { !isImage($0) } }

    private func isImage(_ file: LibraryFile) -> Bool { file.mime.hasPrefix("image/") && file.mime != "image/svg+xml" }

    var body: some View {
        Group {
            if loaded && files.isEmpty {
                Section {
                    Text("Noch keine Dateien. Hier erscheint alles, was Bots dir zeigen.")
                        .font(.subheadline)
                        .foregroundStyle(Theme.muted)
                }
            }
            if !images.isEmpty {
                Section("Bilder") { imageGrid }
            }
            if !others.isEmpty {
                Section("Dokumente") {
                    ForEach(others) { file in
                        Button { open = attachment(file) } label: { documentRow(file) }
                    }
                }
            }
        }
        .task { await load() }
        .opensFile($open)
        .errorAlert($error)
    }

    private var imageGrid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 4)], spacing: 4) {
            ForEach(images) { file in
                Button { open = attachment(file) } label: {
                    AsyncImage(url: API.shared.fileURL(file.id)) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Theme.surface2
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

    private func documentRow(_ file: LibraryFile) -> some View {
        HStack {
            Image(systemName: "doc").foregroundStyle(Theme.accent).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name).foregroundStyle(.primary).lineLimit(1)
                Text("\(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)) · \(TimeText.short(file.createdAt))")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
    }

    private func load() async {
        do {
            files = try await API.shared.request("/library?\(query)")
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }

    private func attachment(_ file: LibraryFile) -> Attachment {
        Attachment(id: file.id, name: file.name, size: file.size, mime: file.mime)
    }
}
