import UIKit
import UserNotifications

/// Apple Push: Geräte-Kennzeichen abholen und Tipps auf Hinweise an die Web-App weitergeben.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // Bei jedem Start neu anmelden, wenn Hinweise schon erlaubt sind: Apple kann das Kennzeichen ändern.
        center.getNotificationSettings { settings in
            guard AppModel.pushAvailableInBundle, settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            Task { @MainActor in UIApplication.shared.registerForRemoteNotifications() }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in AppModel.shared.pushRegistered(token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        let message = error.localizedDescription
        Task { @MainActor in AppModel.shared.pushFailed(message) }
    }

    /// Hinweise auch zeigen, wenn die App offen ist (der Server schickt ohnehin nur, wenn keine Oberfläche verbunden ist).
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if let chatId = response.notification.request.content.userInfo["chatId"] as? String {
            Task { @MainActor in AppModel.shared.openChat(chatId) }
        }
        completionHandler()
    }
}
