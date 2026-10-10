import QuickLook
import SwiftUI

// Kleine Bausteine, die mehrere Bildschirme brauchen.

extension Color {
    init?(hex: String) {
        let text = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
        self.init(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
    }
}

/// Farben wie in der Web-App (web/src/Avatar.tsx): ohne eigene Wahl aus der Bot-ID.
enum BotLook {
    static let defaults = ["#1a73e8", "#e5334b", "#8b6b4a", "#2e9e5b", "#a855f7", "#f59e0b", "#14b8a6", "#ec4899"]
    static let palette = ["#1a73e8", "#0a84ff", "#14b8a6", "#2e9e5b", "#84cc16", "#f59e0b", "#f97316", "#e5334b", "#ec4899", "#a855f7", "#6366f1", "#8b6b4a"]

    static func hash(_ text: String) -> UInt32 {
        var h: UInt32 = 0
        for unit in text.utf16 { h = h &* 31 &+ UInt32(unit) }
        return h
    }

    static func color(_ bot: Bot?) -> Color {
        guard let bot else { return .gray }
        if let c = bot.color, !c.isEmpty, let color = Color(hex: c) { return color }
        return Color(hex: defaults[Int(hash(bot.id) % UInt32(defaults.count))]) ?? .blue
    }
}

/// Rundes Bild des Bots: eigenes Foto, sonst seine Farbe mit dem Anfangsbuchstaben.
struct BotAvatar: View {
    let bot: Bot?
    var size: CGFloat = 40

    var body: some View {
        ZStack {
            Circle().fill(BotLook.color(bot).gradient)
            Text(String(bot?.name.prefix(1) ?? "?").uppercased())
                .font(.system(size: size * 0.42, weight: .semibold, design: .rounded))
                .foregroundStyle(.white)
            if let bot, let url = API.shared.avatarURL(bot) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Color.clear
                }
                .clipShape(Circle())
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Zwei überlappende Avatare für Gruppenchats.
struct GroupAvatar: View {
    let bots: [Bot]
    var size: CGFloat = 48

    var body: some View {
        if bots.count < 2 {
            BotAvatar(bot: bots.first, size: size)
        } else {
            ZStack(alignment: .bottomTrailing) {
                BotAvatar(bot: bots[0], size: size * 0.7)
                    .frame(width: size, height: size, alignment: .topLeading)
                BotAvatar(bot: bots[1], size: size * 0.7)
                    .overlay(Circle().stroke(Color(.systemBackground), lineWidth: 2))
            }
            .frame(width: size, height: size)
        }
    }
}

enum TimeText {
    /// „14:05“ heute, „Gestern“, Wochentag in dieser Woche, sonst Datum.
    static func short(_ ms: Double) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
        if calendar.isDateInYesterday(date) { return "Gestern" }
        if let days = calendar.dateComponents([.day], from: date, to: .now).day, days < 7 {
            return date.formatted(.dateTime.weekday(.wide))
        }
        return date.formatted(.dateTime.day().month(.twoDigits).year(.twoDigits))
    }

    static func full(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .shortened)
    }

    static func relative(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(.relative(presentation: .named))
    }
}

extension View {
    /// Liquid Glass ab iOS 26, darunter Apples Milchglas.
    @ViewBuilder
    func glass<S: Shape>(in shape: S, interactive: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(interactive ? Glass.regular.interactive() : Glass.regular, in: shape)
        } else {
            self.background(.ultraThinMaterial, in: shape)
        }
    }

    /// Fehlermeldung als Hinweis oben.
    func errorAlert(_ error: Binding<String?>) -> some View {
        alert("Hoppla", isPresented: Binding(get: { error.wrappedValue != nil }, set: { if !$0 { error.wrappedValue = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error.wrappedValue ?? "")
        }
    }
}

/// Teile, die es (noch) nur in der Web-Oberfläche gibt (z. B. der Live-Bildschirm eines Bots), als Blatt.
struct WebSheet: View {
    let path: String
    let title: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let server = AppModel.shared.server, let url = URL(string: path, relativeTo: server) {
                    WebView(server: server, start: url.absoluteURL)
                        .ignoresSafeArea(edges: .bottom)
                } else {
                    Text("Keine Server-Adresse")
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
            }
        }
    }
}

/// Dateivorschau von Apple (Bilder, PDF, Text, Office …).
struct FilePreview: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UINavigationController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return UINavigationController(rootViewController: controller)
    }

    func updateUIViewController(_ controller: UINavigationController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
    }
}

/// Öffnet eine Datei vom Server in der Vorschau.
struct OpenFileModifier: ViewModifier {
    @Binding var file: Attachment?
    @State private var local: URL?
    @State private var error: String?

    func body(content: Content) -> some View {
        content
            .onChange(of: file) { _, newValue in
                guard let newValue else { return }
                Task {
                    do {
                        local = try await API.shared.download(newValue.id, name: newValue.name)
                    } catch {
                        self.error = error.localizedDescription
                    }
                    file = nil
                }
            }
            .sheet(item: Binding(get: { local.map(IdentifiedURL.init) }, set: { local = $0?.url })) { item in
                FilePreview(url: item.url).ignoresSafeArea()
            }
            .errorAlert($error)
    }
}

struct IdentifiedURL: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

extension View {
    func opensFile(_ file: Binding<Attachment?>) -> some View { modifier(OpenFileModifier(file: file)) }
}
