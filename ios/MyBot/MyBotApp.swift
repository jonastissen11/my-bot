import SwiftUI

// Native Hülle um die My-Bot-Oberfläche: Die App zeigt die Web-App deines Servers (z. B. Heimserver) und ergänzt,
// was im Browser nicht geht: Mikrofon ohne ständige Nachfrage, Hinweise über Apple Push, Tipp auf einen Hinweis öffnet den Chat.
@main
struct MyBotApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            RootView()
                .preferredColorScheme(.dark) // wie die Web-App: immer dunkel, schwarzer Grund
                .tint(Theme.accent)
        }
    }
}

/// Grundfarbe wie die Web-App (theme-color #101011), damit beim Start nichts weiß aufblitzt.
let appBackground = Color(red: 0x10 / 255, green: 0x10 / 255, blue: 0x11 / 255)
