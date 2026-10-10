import Foundation

/// Adresse des My-Bot-Servers (nur Ursprung, ohne Pfad). Wie in der Desktop-App (desktop/remote.cjs): https geht überall,
/// unverschlüsseltes http nur im lokalen Netz, damit das Sitzungs-Cookie nie offen durchs Internet läuft.
enum ServerAddress {
    private static let key = "serverURL"
    private static let privateHost =
        #"^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[^.]+\.local)$"#

    static func normalize(_ input: String) -> URL? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        let hasScheme = text.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) != nil
        guard let parts = URLComponents(string: hasScheme ? text : "https://\(text)"),
              let scheme = parts.scheme?.lowercased(),
              let host = parts.host, !host.isEmpty
        else { return nil }
        var origin = URLComponents()
        origin.scheme = scheme
        origin.host = host
        origin.port = parts.port
        if scheme == "https" { return origin.url }
        if scheme == "http", host.range(of: privateHost, options: [.regularExpression, .caseInsensitive]) != nil { return origin.url }
        return nil
    }

    static var saved: URL? {
        get { UserDefaults.standard.string(forKey: key).flatMap(normalize) }
        set { UserDefaults.standard.set(newValue?.absoluteString, forKey: key) }
    }
}
