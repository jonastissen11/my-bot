import SwiftUI

/// Einstellungen wie in der Einstellungen-App: gruppierte Liste, Unterseiten per Pfeil.
struct SettingsView: View {
    @EnvironmentObject private var list: ListStore
    @ObservedObject private var model = AppModel.shared
    @Environment(\.dismiss) private var dismiss

    @State private var settings: AppSettings?
    @State private var userName = ""
    @State private var usage: [String: ProviderUsage?] = [:]
    @State private var pair: PairCode?
    @State private var showApps = false
    @State private var confirmLogout = false
    @State private var roundStarted = false
    @State private var error: String?

    private static let intervals = [(0, "Aus"), (60, "Jede Stunde"), (120, "Alle 2 Stunden"), (240, "Alle 4 Stunden")]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Dein Name", text: $userName)
                        .onSubmit { Task { await save(["userName": userName]) } }
                } header: {
                    Text("Du")
                } footer: {
                    Text("So sprechen dich die Bots an.")
                }

                Section {
                    Picker("Hauptbot", selection: Binding(
                        get: { settings?.primaryBotId ?? "" },
                        set: { id in Task { await save(["primaryBotId": id.isEmpty ? NSNull() : id]) } }
                    )) {
                        Text("Keiner").tag("")
                        ForEach(list.botList) { Text($0.name).tag($0.id) }
                    }
                    if settings?.primaryBotId != nil {
                        Picker("Nachschauen", selection: Binding(
                            get: { settings?.proactiveMinutes ?? 0 },
                            set: { minutes in Task { await save(["proactiveMinutes": minutes]) } }
                        )) {
                            ForEach(Self.intervals, id: \.0) { Text($0.1).tag($0.0) }
                        }
                        Button(roundStarted ? "Rundgang läuft" : "Jetzt nachschauen lassen") {
                            Task {
                                do {
                                    try await API.shared.send("/proactive/run")
                                    roundStarted = true
                                } catch {
                                    self.error = error.localizedDescription
                                }
                            }
                        }
                        .disabled(roundStarted)
                    }
                } header: {
                    Text("Hauptbot")
                } footer: {
                    Text("Der Hauptbot schaut regelmäßig von selbst nach Mails, Terminen und offenen Aufgaben.")
                }

                Section("Teammates") {
                    ForEach(list.botList) { bot in
                        NavigationLink { BotDetailView(botId: bot.id) } label: {
                            HStack(spacing: 12) {
                                BotAvatar(bot: bot, size: 32)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(bot.name)
                                    if let role = bot.role, !role.isEmpty { Text(role).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    }
                }

                Section("Nutzung") {
                    usageRows("Claude", usage["claude"] ?? nil)
                    usageRows("ChatGPT", usage["codex"] ?? nil)
                }

                Section {
                    NavigationLink { SkillsView() } label: { Label("Skills", systemImage: "wand.and.stars") }
                    Button { showApps = true } label: { Label("Apps verbinden", systemImage: "square.grid.2x2") }
                    NavigationLink { UpdatesView() } label: { Label("KI-Programme aktualisieren", systemImage: "arrow.down.circle") }
                    Button {
                        Task {
                            do { pair = try await API.shared.request("/pair", method: "POST") } catch { self.error = error.localizedDescription }
                        }
                    } label: {
                        Label("Weiteres Gerät anmelden", systemImage: "iphone.and.arrow.forward")
                    }
                }

                Section {
                    LabeledContent("Server", value: model.server?.host() ?? "")
                    Button("Server-Adresse ändern") {
                        dismiss()
                        model.editingServer = true
                    }
                    Button("Abmelden", role: .destructive) { confirmLogout = true }
                } footer: {
                    Text("My Bot \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                }
            }
            .navigationTitle("Einstellungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") {
                        Task {
                            if userName != settings?.userName { await save(["userName": userName]) }
                            dismiss()
                        }
                    }
                }
            }
            .task { await load() }
            .sheet(isPresented: $showApps) { WebSheet(path: "/", title: "Apps") }
            .alert("Code für das neue Gerät", isPresented: Binding(get: { pair != nil }, set: { if !$0 { pair = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Gib auf dem neuen Gerät diesen Code ein: \(pair?.code ?? ""). Er gilt ein paar Minuten.")
            }
            .confirmationDialog("Auf diesem iPhone abmelden?", isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Abmelden", role: .destructive) {
                    Task {
                        dismiss()
                        await model.logout()
                    }
                }
            }
            .errorAlert($error)
        }
    }

    @ViewBuilder
    private func usageRows(_ label: String, _ usage: ProviderUsage?) -> some View {
        if let usage, !usage.windows.isEmpty {
            ForEach(usage.windows) { window in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("\(label) · \(window.label)")
                        Spacer()
                        Text("\(Int(window.used.rounded())) %").foregroundStyle(.secondary).monospacedDigit()
                    }
                    ProgressView(value: min(window.used, 100), total: 100)
                        .tint(window.used >= 90 ? .red : window.used >= 70 ? .orange : .accentColor)
                    Text("Wieder frei \(TimeText.relative(window.resetsAt))").font(.caption).foregroundStyle(.secondary)
                }
                .padding(.vertical, 2)
            }
        } else {
            LabeledContent(label, value: "Noch keine Angabe")
        }
    }

    private func load() async {
        do {
            let s: AppSettings = try await API.shared.request("/settings")
            settings = s
            userName = s.userName
            usage = try await API.shared.request("/usage")
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func save(_ body: [String: Any]) async {
        do {
            settings = try await API.shared.request("/settings", method: "PUT", body: body)
            if let name = settings?.userName { userName = name }
            await list.reload()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Updates von Claude Code und Codex im Arbeitsrechner der Bots.
struct UpdatesView: View {
    @State private var status: UpdateStatus?
    @State private var error: String?

    var body: some View {
        List {
            if let status {
                if status.packages.isEmpty {
                    Text("Der Arbeitsrechner ist gerade nicht erreichbar.").foregroundStyle(.secondary)
                }
                ForEach(status.packages) { p in
                    LabeledContent(p.label) {
                        VStack(alignment: .trailing) {
                            Text(p.installed ?? "nicht installiert")
                            if let latest = p.latest, latest != p.installed {
                                Text("neu: \(latest)").font(.caption).foregroundStyle(.orange)
                            }
                        }
                    }
                }
                Section {
                    Button(status.running ? "Wird aktualisiert …" : "Jetzt aktualisieren") {
                        Task {
                            do {
                                try await API.shared.send("/updates/run")
                                try? await Task.sleep(for: .seconds(1))
                                await load()
                            } catch {
                                self.error = error.localizedDescription
                            }
                        }
                    }
                    .disabled(status.running)
                } footer: {
                    Text("Läuft nur, wenn gerade kein Bot arbeitet.")
                }
            } else {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        }
        .navigationTitle("KI-Programme")
        .task { await load() }
        .refreshable { await load() }
        .errorAlert($error)
    }

    private func load() async {
        do { status = try await API.shared.request("/updates") } catch { self.error = error.localizedDescription }
    }
}

/// Eigene Anleitungen, die alle Bots nutzen können („/name“ im Chat).
struct SkillsView: View {
    @State private var skills: [Skill] = []
    @State private var editing: Skill?
    @State private var creating = false
    @State private var error: String?

    var body: some View {
        List {
            ForEach(skills) { skill in
                Button { if skill.app == nil { editing = skill } } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(skill.name).foregroundStyle(.primary)
                            Text("/\(skill.slug)").font(.caption).foregroundStyle(.secondary)
                        }
                        if !skill.description.isEmpty {
                            Text(skill.description).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }
                }
                .swipeActions {
                    if skill.app == nil {
                        Button(role: .destructive) {
                            Task {
                                try? await API.shared.send("/skills/\(skill.id)", method: "DELETE")
                                await load()
                            }
                        } label: { Label("Löschen", systemImage: "trash") }
                    }
                }
            }
        }
        .overlay {
            if skills.isEmpty { ContentUnavailableView("Keine Skills", systemImage: "wand.and.stars", description: Text("Skills sind Anleitungen, die du im Chat mit /name startest.")) }
        }
        .navigationTitle("Skills")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { creating = true } label: { Image(systemName: "plus") }.accessibilityLabel("Neuer Skill")
            }
        }
        .task { await load() }
        .sheet(item: $editing) { skill in SkillEditor(skill: skill) { Task { await load() } } }
        .sheet(isPresented: $creating) { SkillEditor(skill: nil) { Task { await load() } } }
        .errorAlert($error)
    }

    private func load() async {
        do { skills = try await API.shared.request("/skills") } catch { self.error = error.localizedDescription }
    }
}

struct SkillEditor: View {
    let skill: Skill?
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var description = ""
    @State private var instructions = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                    TextField("Kurzbeschreibung", text: $description)
                }
                Section("Anleitung") {
                    TextField("Schritt für Schritt, was der Bot tun soll", text: $instructions, axis: .vertical).lineLimit(6...20)
                }
            }
            .navigationTitle(skill == nil ? "Neuer Skill" : "Skill")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") { Task { await save() } }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if let skill {
                    name = skill.name
                    description = skill.description
                    instructions = skill.instructions
                }
            }
            .errorAlert($error)
        }
    }

    private func save() async {
        let body = ["name": name, "description": description, "instructions": instructions]
        do {
            if let skill {
                try await API.shared.send("/skills/\(skill.id)", method: "PATCH", body: body)
            } else {
                try await API.shared.send("/skills", body: body)
            }
            onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
