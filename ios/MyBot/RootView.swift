import SwiftUI

/// Erster Start: Adresse des Servers eingeben. Danach die Web-App, bei Verbindungsproblemen mit Hinweis darüber.
struct RootView: View {
    @ObservedObject private var model = AppModel.shared

    var body: some View {
        ZStack {
            appBackground.ignoresSafeArea()
            if let server = model.server, !model.editingServer {
                WebView(server: server)
                    .id(server)
                    .ignoresSafeArea()
                if let error = model.loadError {
                    ConnectionProblem(message: error, server: server)
                        .environment(\.colorScheme, .dark)
                }
            } else {
                SetupView()
                    .environment(\.colorScheme, .dark)
            }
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
                .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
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
                model.loadError = nil
                model.webView?.load(URLRequest(url: server))
            }
            .buttonStyle(.borderedProminent)
            Button("Adresse ändern") { model.editingServer = true }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(appBackground.ignoresSafeArea())
    }
}
