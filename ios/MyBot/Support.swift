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

/// Farben der Web-App im Apple-Look (web/src/styles.css, html.theme-apple): schwarzer Grund, dunkle Flächen.
enum Theme {
    static let background = Color.black
    static let surface = Color(hex: "#1c1c1e")!
    static let surface2 = Color(hex: "#2c2c2e")!
    static let bubble = Color(hex: "#262628")!
    static let userBubble = Color(hex: "#3a3a3c")!
    static let muted = Color(hex: "#8e8e93")!
    static let accent = Color(hex: "#0a84ff")!
}

/// Farben und Formen wie in der Web-App (web/src/Avatar.tsx): ohne eigene Wahl aus der Bot-ID.
enum BotLook {
    static let defaults = ["#1a73e8", "#e5334b", "#8b6b4a", "#2e9e5b", "#a855f7", "#f59e0b", "#14b8a6", "#ec4899"]
    static let palette = ["#1a73e8", "#0a84ff", "#14b8a6", "#2e9e5b", "#84cc16", "#f59e0b", "#f97316", "#e5334b", "#ec4899", "#a855f7", "#6366f1", "#8b6b4a"]

    static let blobs = [
        "M50 6 C74 6 94 22 94 48 C94 76 74 94 50 94 C26 94 6 78 6 50 C6 24 26 6 50 6Z",
        "M30 10 C52 2 88 8 92 40 C96 70 78 92 50 92 C20 92 4 74 8 46 C10 28 16 14 30 10Z",
        "M50 12 C70 6 96 18 94 50 C92 82 70 94 44 90 C16 86 4 66 8 42 C10 24 30 14 50 12Z",
    ]

    /// Die wählbaren Formen (id, Name, Umriss in einem 100er-Feld).
    static let shapes: [(id: String, label: String, path: String)] = [
        ("blob", "Blob", blobs[0]),
        ("rund", "Rund", "M50 5 C75 5 95 25 95 50 C95 75 75 95 50 95 C25 95 5 75 5 50 C5 25 25 5 50 5Z"),
        ("eckig", "Eckig", "M50 6 C86 6 94 14 94 50 C94 86 86 94 50 94 C14 94 6 86 6 50 C6 14 14 6 50 6Z"),
        ("tropfen", "Tropfen", "M50 4 C60 20 90 42 90 64 C90 84 72 96 50 96 C28 96 10 84 10 64 C10 42 40 20 50 4Z"),
        ("wolke", "Wolke", "M26 84 C12 84 4 74 6 62 C8 50 18 44 26 46 C26 30 38 18 54 20 C68 22 76 32 76 42 C88 42 96 52 94 64 C92 78 82 84 70 84Z"),
        ("blume", "Blume", wavy(bumps: 8, base: 40, depth: 6)),
        ("stern", "Stern", wavy(bumps: 5, base: 37, depth: 9, turn: .pi)),
        ("geist", "Geist", "M50 6 C75 6 90 26 90 50 L90 90 C84 84 78 84 72 90 C66 96 60 96 52 90 C46 84 40 84 34 90 C28 96 20 96 10 90 L10 50 C10 26 25 6 50 6Z"),
    ]

    /// Weiche Form mit Wellen am Rand (Blume, Stern), wie wavy() in der Web-App.
    static func wavy(bumps: Double, base: Double, depth: Double, turn: Double = 0) -> String {
        var points: [String] = []
        for i in 0..<96 {
            let a = Double(i) / 96 * .pi * 2
            let r = base + depth * cos(bumps * a + turn)
            points.append(String(format: "%.1f %.1f", 50 + r * sin(a), 50 - r * cos(a)))
        }
        return "M" + points.joined(separator: " L") + "Z"
    }

    static func hash(_ text: String) -> UInt32 {
        var h: UInt32 = 0
        for unit in text.utf16 { h = h &* 31 &+ UInt32(unit) }
        return h
    }

    static func hex(_ bot: Bot?) -> String {
        guard let bot else { return "#8e8e93" }
        if let c = bot.color, !c.isEmpty, Color(hex: c) != nil { return c }
        return defaults[Int(hash(bot.id) % UInt32(defaults.count))]
    }

    static func color(_ bot: Bot?) -> Color { Color(hex: hex(bot)) ?? .gray }

    /// Schrift auf der Farbe des Bots: dunkel auf hellen Farben, sonst weiß (textOn in der Web-App).
    static func textOn(_ hex: String) -> Color {
        let text = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return .white }
        func channel(_ shift: UInt32) -> Double {
            let c = Double((value >> shift) & 0xff) / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        let light = 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
        return light > 0.45 ? Color(hex: "#111111")! : .white
    }

    static func outline(_ bot: Bot?) -> String {
        if let shape = bot?.shape, let found = shapes.first(where: { $0.id == shape }) { return found.path }
        return blobs[Int(hash(bot?.id ?? "") % UInt32(blobs.count))]
    }
}

/// Umriss aus einem einfachen SVG-Pfad (nur M, L, C, Z mit festen Koordinaten in einem 100er-Feld).
struct SVGShape: Shape {
    let path: String

    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width, rect.height) / 100
        func pt(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: rect.minX + x * scale, y: rect.minY + y * scale) }
        var result = Path()
        var command: Character = "M"
        var numbers: [Double] = []
        func flush() {
            switch command {
            case "M":
                var i = 0
                while i + 1 < numbers.count {
                    if i == 0 { result.move(to: pt(numbers[0], numbers[1])) } else { result.addLine(to: pt(numbers[i], numbers[i + 1])) }
                    i += 2
                }
            case "L":
                var i = 0
                while i + 1 < numbers.count { result.addLine(to: pt(numbers[i], numbers[i + 1])); i += 2 }
            case "C":
                var i = 0
                while i + 5 < numbers.count {
                    result.addCurve(to: pt(numbers[i + 4], numbers[i + 5]), control1: pt(numbers[i], numbers[i + 1]), control2: pt(numbers[i + 2], numbers[i + 3]))
                    i += 6
                }
            default:
                break
            }
            numbers = []
        }
        var token = ""
        for ch in path + " " {
            if ch.isLetter {
                if !token.isEmpty { numbers.append(Double(token) ?? 0); token = "" }
                flush()
                command = ch
                if ch == "Z" || ch == "z" { result.closeSubpath() }
            } else if ch == " " || ch == "," {
                if !token.isEmpty { numbers.append(Double(token) ?? 0); token = "" }
            } else {
                token.append(ch)
            }
        }
        if !token.isEmpty { numbers.append(Double(token) ?? 0) }
        flush()
        return result
    }
}

/// Die Figur eines Bots mit zwei Augen; Farbe und Form einstellbar, sonst aus der Bot-ID. Eigenes Foto ersetzt die Figur.
struct BotAvatar: View {
    let bot: Bot?
    var size: CGFloat = 40

    var body: some View {
        Group {
            if let bot, let url = API.shared.avatarURL(bot) {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    BotFigure(outline: BotLook.outline(bot), color: BotLook.color(bot))
                }
                .clipShape(Circle())
            } else {
                BotFigure(outline: BotLook.outline(bot), color: BotLook.color(bot))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Umriss in der Farbe des Bots und zwei schräge Augen (wie die SVG-Figur der Web-App).
struct BotFigure: View {
    let outline: String
    let color: Color

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height) / 100
            ZStack(alignment: .topLeading) {
                SVGShape(path: outline).fill(color)
                eye(s).rotationEffect(.degrees(-12)).position(x: 40 * s, y: 44 * s)
                eye(s).rotationEffect(.degrees(-12)).position(x: 63 * s, y: 42 * s)
            }
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func eye(_ s: CGFloat) -> some View {
        Ellipse().fill(Color(hex: "#0b1220")!).frame(width: 11 * s, height: 20 * s)
    }
}

/// Mehrere Figuren übereinander wie bei Gruppenchats, der Rest als „+N“.
struct GroupAvatar: View {
    let bots: [Bot]
    var size: CGFloat = 48

    var body: some View {
        if bots.count < 2 {
            BotAvatar(bot: bots.first, size: size)
        } else {
            let mini = (size * 0.6).rounded()
            let spots = [CGPoint(x: 0, y: 0), CGPoint(x: size - mini, y: 0), CGPoint(x: 0, y: size - mini)]
            ZStack(alignment: .topLeading) {
                ForEach(Array(bots.prefix(3).enumerated()), id: \.offset) { index, bot in
                    BotAvatar(bot: bot, size: mini).offset(x: spots[index].x, y: spots[index].y)
                }
                if bots.count > 3 {
                    Text("+\(bots.count - 3)")
                        .font(.system(size: 12, weight: .semibold))
                        .shadow(color: .black, radius: 3)
                        .frame(width: size, height: size, alignment: .bottomTrailing)
                }
            }
            .frame(width: size, height: size, alignment: .topLeading)
        }
    }
}

/// Zahnrad wie das Einstellungen-Symbol von iOS (SettingsIcon in der Web-App).
struct SettingsGlyph: View {
    var size: CGFloat = 36

    private static func gear(_ teeth: Int, outer: Double, root: Double, in rect: CGRect) -> Path {
        let s = rect.width / 100
        let step = Double.pi * 2 / Double(teeth)
        var path = Path()
        for i in 0..<teeth {
            let a = Double(i) * step
            for (n, (da, r)) in [(0.0, root), (0.18, outer), (0.58, outer), (0.76, root)].enumerated() {
                let t = a + da * step
                let p = CGPoint(x: (50 + r * cos(t)) * s, y: (50 + r * sin(t)) * s)
                if i == 0 && n == 0 { path.move(to: p) } else { path.addLine(to: p) }
            }
        }
        path.closeSubpath()
        return path
    }

    var body: some View {
        Canvas { context, canvasSize in
            let rect = CGRect(origin: .zero, size: canvasSize)
            let s = rect.width / 100
            context.fill(Path(roundedRect: rect.insetBy(dx: s, dy: s), cornerRadius: 23 * s, style: .continuous),
                         with: .linearGradient(Gradient(colors: [Color(hex: "#4a4a4e")!, Color(hex: "#232325")!]), startPoint: .zero, endPoint: CGPoint(x: 0, y: rect.height)))
            var ring = Self.gear(36, outer: 41, root: 36.5, in: rect)
            ring.addEllipse(in: CGRect(x: 19.5 * s, y: 19.5 * s, width: 61 * s, height: 61 * s))
            context.fill(ring, with: .linearGradient(Gradient(colors: [Color(hex: "#c9c9ce")!, Color(hex: "#8a8a90")!]), startPoint: .zero, endPoint: CGPoint(x: 0, y: rect.height)), style: FillStyle(eoFill: true))
            var inner = Self.gear(48, outer: 27, root: 25, in: rect)
            inner.addEllipse(in: CGRect(x: 27 * s, y: 27 * s, width: 46 * s, height: 46 * s))
            context.fill(inner, with: .color(Color(hex: "#77777c")!), style: FillStyle(eoFill: true))
            var spokes = Path()
            for end in [CGPoint(x: 50, y: 24), CGPoint(x: 27.5, y: 63), CGPoint(x: 72.5, y: 63)] {
                spokes.move(to: CGPoint(x: 50 * s, y: 50 * s))
                spokes.addLine(to: CGPoint(x: end.x * s, y: end.y * s))
            }
            context.stroke(spokes, with: .color(Color(hex: "#a9a9ae")!), style: StrokeStyle(lineWidth: 5 * s, lineCap: .round))
            context.fill(Path(ellipseIn: CGRect(x: 43 * s, y: 43 * s, width: 14 * s, height: 14 * s)), with: .color(Color(hex: "#a9a9ae")!))
            context.fill(Path(ellipseIn: CGRect(x: 47 * s, y: 47 * s, width: 6 * s, height: 6 * s)), with: .color(Color(hex: "#3a3a3d")!))
        }
        .frame(width: size, height: size)
        .overlay(RoundedRectangle(cornerRadius: size * 0.23, style: .continuous).stroke(Color.white.opacity(0.14), lineWidth: 0.75))
        .accessibilityHidden(true)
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
