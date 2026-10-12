import SwiftUI

/// Erster Start: Adresse des Servers eingeben, dann mit Code anmelden, danach die App.
struct RootView: View {
    @ObservedObject private var model = AppModel.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if let server = model.server, !model.editingServer {
                switch model.session {
                case .checking:
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                case .loggedOut:
                    LoginView()
                case .loggedIn:
                    MainView()
                case .offline(let message):
                    ConnectionProblem(message: message, server: server)
                }
            } else {
                SetupView()
            }
        }
        .task(id: model.server) { await model.checkSession() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, case .offline = model.session { Task { await model.checkSession() } }
        }
    }
}

/// Anmelden mit dem 6-stelligen Code, den ein angemeldetes Gerät unter Einstellungen → Gerät koppeln zeigt.
struct LoginView: View {
    @ObservedObject private var model = AppModel.shared
    @State private var code = ""
    @State private var error: String?
    @State private var busy = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image(systemName: "lock.iphone").font(.system(size: 52)).foregroundStyle(.tint)
            Text("Anmelden").font(.largeTitle.bold())
            Text("Öffne My Bot auf einem Gerät, wo du schon angemeldet bist: Einstellungen → Gerät koppeln → Code erzeugen. Gib den Code hier ein.")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
            TextField("000000", text: $code)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .font(.system(size: 34, weight: .semibold, design: .monospaced))
                .multilineTextAlignment(.center)
                .padding(.vertical, 12)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
                .focused($focused)
                .onChange(of: code) { _, value in
                    let digits = String(value.filter(\.isNumber).prefix(6))
                    if digits != value { code = digits }
                    if digits.count == 6 { Task { await login() } }
                }
            if busy { ProgressView() }
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            Spacer()
            Button("Andere Server-Adresse") { model.editingServer = true }
                .font(.footnote)
        }
        .padding(24)
        .frame(maxWidth: 480)
        .onAppear { focused = true }
    }

    private func login() async {
        busy = true
        defer { busy = false }
        do {
            try await API.shared.send("/login", body: ["code": code])
            await API.shared.syncCookiesToWeb()
            model.session = .loggedIn
        } catch {
            self.error = error.localizedDescription
            code = ""
        }
    }
}

struct SetupView: View {
    @ObservedObject private var model = AppModel.shared
    @State private var text = AppModel.shared.server?.host ?? ""
    @State private var error: String?
    @State private var checking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("My Bot").font(.largeTitle.bold())
            Text("Gib die Adresse deines Servers ein, z. B. heimserver.tail1234.ts.net. Läuft er über Tailscale, muss Tailscale auf dem iPhone eingeschaltet sein.")
                .foregroundStyle(.secondary)
            TextField("heimserver.tail1234.ts.net", text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .textContentType(.URL)
                .submitLabel(.go)
                .onSubmit(connect)
                .padding(12)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red)
            }
            Button(action: connect) {
                Group {
                    if checking { ProgressView() } else { Text("Verbinden") }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(checking || text.isEmpty)
            if model.server != nil {
                Button("Abbrechen") { model.editingServer = false }
                    .frame(maxWidth: .infinity)
            }
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: 520)
    }

    private func connect() {
        guard let url = ServerAddress.normalize(text) else {
            error = "Das ist keine gültige Adresse. Unverschlüsseltes http:// geht nur im eigenen Netz."
            return
        }
        error = nil
        checking = true
        Task {
            defer { checking = false }
            do {
                // Diese Adresse beantwortet jeder My-Bot-Server auch ohne Anmeldung
                var request = URLRequest(url: url.appendingPathComponent("api/login/google/status"))
                request.timeoutInterval = 10
                let (data, _) = try await URLSession.shared.data(for: request)
                guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], json["enabled"] != nil else {
                    error = "Unter dieser Adresse antwortet kein My-Bot-Server."
                    return
                }
                model.setServer(url)
            } catch {
                self.error = "Server nicht erreichbar: \(error.localizedDescription)"
            }
        }
    }
}

struct ConnectionProblem: View {
    let message: String
    let server: URL
    @ObservedObject private var model = AppModel.shared

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.exclamationmark").font(.system(size: 40)).foregroundStyle(.secondary)
            Text("Keine Verbindung zu My Bot").font(.title3.bold())
            Text(message).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Text("Ist Tailscale eingeschaltet und der Server an?").font(.callout).foregroundStyle(.secondary)
            Button("Erneut versuchen") {
                Task { await model.checkSession() }
            }
            .buttonStyle(.borderedProminent)
            Button("Adresse ändern") { model.editingServer = true }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground).ignoresSafeArea())
    }
}
