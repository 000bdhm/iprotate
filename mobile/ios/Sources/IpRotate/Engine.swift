import CFNetwork
import Foundation
import UIKit

/// The iOS side of the IpRotate API. iOS cannot run the Tor engine or a packet tunnel
/// without the NetworkExtension entitlement (paid Apple Developer Program), so the VPN
/// calls answer `vpn_unavailable` and everything else — settings, proxy pool, proxy
/// tests, history — works the same as on Android.
final class Engine {
    static let shared = Engine()

    private let defaults = UserDefaults.standard

    private var running = false
    private var starting = false
    private var historyRev = 0

    private init() {}

    // MARK: - Dispatch

    func handle(method: String, data: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        switch method {
        case "getState":
            reply(state())
        case "getHistory":
            reply(["ok": true, "entries": [Any]()])
        case "start", "changeIp":
            reply(fail("vpn_unavailable"))
        case "stop":
            running = false
            starting = false
            reply(ok())
        case "saveSettings":
            saveSettings(data)
            reply(ok())
        case "setKillswitch":
            defaults.set(data["enabled"] as? Bool ?? true, forKey: "killswitch")
            reply(ok())
        case "setSplit":
            setSplit(data)
            reply(ok())
        case "openVpnSettings":
            openSettings()
            reply(ok())
        case "clearHistory":
            historyRev += 1
            reply(ok())
        case "addProxies":
            reply(addProxies(data["text"] as? String ?? ""))
        case "removeProxy":
            reply(removeProxy(data["url"] as? String ?? ""))
        case "clearProxies":
            defaults.removeObject(forKey: "proxies")
            defaults.removeObject(forKey: "proxyTests")
            reply(ok())
        case "clearProxyCache":
            defaults.removeObject(forKey: "proxyTests")
            reply(ok())
        case "testProxy":
            testProxy(data["url"] as? String ?? "", reply: reply)
        case "testAllProxies":
            testAllProxies(reply: reply)
        case "listApps":
            // iOS does not let an app enumerate other installed apps.
            reply(["ok": true, "apps": [Any]()])
        default:
            reply(fail("unknown_method"))
        }
    }

    // MARK: - State

    private func state() -> [String: Any] {
        ["platform": "ios",
         "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.1.0",
         "phase": running ? "running" : "idle",
         "running": running,
         "starting": starting,
         "stage": NSNull(),
         "bootstrap": -1,
         "error": NSNull(),
         "mode": defaults.string(forKey: "mode") ?? "tor",
         "interval": defaults.object(forKey: "interval") as? Int ?? 120,
         "killswitch": defaults.object(forKey: "killswitch") as? Bool ?? true,
         "dropOnRotate": defaults.object(forKey: "dropOnRotate") as? Bool ?? false,
         "ip": NSNull(),
         "country": NSNull(),
         "countryCode": NSNull(),
         "city": NSNull(),
         "org": NSNull(),
         "lat": NSNull(),
         "lon": NSNull(),
         "currentProxy": NSNull(),
         "lastRotation": NSNull(),
         "nextRotation": NSNull(),
         "rotations": 0,
         "historyRev": historyRev,
         "proxies": defaults.stringArray(forKey: "proxies") ?? [String](),
         "proxyTests": defaults.dictionary(forKey: "proxyTests") ?? [String: Any](),
         "split": split(),
         "traffic": ["up": 0, "down": 0],
         "system": ["alwaysOn": NSNull(), "lockdown": NSNull()]]
    }

    private func split() -> [String: Any] {
        let stored = defaults.dictionary(forKey: "split") ?? [:]
        return ["enabled": stored["enabled"] as? Bool ?? false,
                "mode": stored["mode"] as? String ?? "exclude",
                "apps": stored["apps"] as? [String] ?? [String]()]
    }

    // MARK: - Settings

    private func saveSettings(_ data: [String: Any]) {
        if let interval = data["interval"] as? Int { defaults.set(interval, forKey: "interval") }
        if let mode = data["mode"] as? String { defaults.set(mode, forKey: "mode") }
        if let drop = data["dropOnRotate"] as? Bool { defaults.set(drop, forKey: "dropOnRotate") }
    }

    private func setSplit(_ data: [String: Any]) {
        var next = split()
        if let enabled = data["enabled"] as? Bool { next["enabled"] = enabled }
        if let mode = data["mode"] as? String { next["mode"] = mode }
        if let apps = data["apps"] as? [String] { next["apps"] = apps }
        defaults.set(next, forKey: "split")
    }

    private func openSettings() {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
            UIApplication.shared.open(url)
        }
    }

    // MARK: - Proxy pool

    private static let address = try! NSRegularExpression(pattern: #"^(\w+://)?[\w.-]+:\d{1,5}$"#)

    private func addProxies(_ text: String) -> [String: Any] {
        var proxies = defaults.stringArray(forKey: "proxies") ?? [String]()
        var added = [String]()
        var rejected = [String]()

        let parts = text.components(separatedBy: CharacterSet(charactersIn: " \n\r\t,;")).filter { !$0.isEmpty }
        for part in parts {
            let range = NSRange(part.startIndex..<part.endIndex, in: part)
            guard Engine.address.firstMatch(in: part, range: range) != nil else {
                rejected.append(part)
                continue
            }
            let url = part.contains("://") ? part : "socks5h://\(part)"
            if !proxies.contains(url) {
                proxies.append(url)
                added.append(url)
            }
        }
        defaults.set(proxies, forKey: "proxies")
        return ["ok": true, "added": added, "rejected": rejected]
    }

    private func removeProxy(_ url: String) -> [String: Any] {
        let proxies = (defaults.stringArray(forKey: "proxies") ?? [String]()).filter { $0 != url }
        defaults.set(proxies, forKey: "proxies")
        var tests = defaults.dictionary(forKey: "proxyTests") ?? [:]
        tests.removeValue(forKey: url)
        defaults.set(tests, forKey: "proxyTests")
        return ok()
    }

    // MARK: - Proxy tests

    private struct Target {
        let scheme: String
        let host: String
        let port: Int
        let authenticated: Bool
    }

    private func target(_ url: String) -> Target? {
        guard let parts = URLComponents(string: url),
              let host = parts.host,
              let port = parts.port else { return nil }
        return Target(scheme: (parts.scheme ?? "socks5h").lowercased(),
                      host: host,
                      port: port,
                      authenticated: parts.user != nil)
    }

    private func testProxy(_ proxy: String, reply: @escaping ([String: Any]) -> Void) {
        let stamp = { Int(Date().timeIntervalSince1970 * 1000) }

        guard let target = target(proxy) else {
            let result: [String: Any] = ["ok": false, "error": "Bad proxy address", "testedAt": stamp()]
            store(proxy, result)
            reply(result)
            return
        }
        if target.authenticated {
            let result: [String: Any] = ["ok": false, "error": "Authenticated proxies are not supported on iPhone", "testedAt": stamp()]
            store(proxy, result)
            reply(result)
            return
        }

        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 20
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        if target.scheme.hasPrefix("socks") {
            configuration.connectionProxyDictionary = [
                "SOCKSEnable": 1,
                "SOCKSProxy": target.host,
                "SOCKSPort": target.port,
            ]
        } else {
            configuration.connectionProxyDictionary = [
                "HTTPSEnable": 1,
                "HTTPSProxy": target.host,
                "HTTPSPort": target.port,
            ]
        }
        let session = URLSession(configuration: configuration)
        let started = Date()
        let services = ["https://ipwho.is/", "https://ipinfo.io/json"]

        func finish(_ result: [String: Any]) {
            session.invalidateAndCancel()
            self.store(proxy, result)
            reply(result)
        }

        func attempt(_ index: Int) {
            guard index < services.count, let endpoint = URL(string: services[index]) else {
                finish(["ok": false, "error": "Connection timed out", "testedAt": stamp()])
                return
            }
            session.dataTask(with: endpoint) { data, _, _ in
                if let data = data, var result = self.parse(data) {
                    result["ok"] = true
                    result["latency"] = Int(Date().timeIntervalSince(started) * 1000)
                    result["testedAt"] = stamp()
                    finish(result)
                } else {
                    attempt(index + 1)
                }
            }.resume()
        }

        attempt(0)
    }

    private func testAllProxies(reply: @escaping ([String: Any]) -> Void) {
        let proxies = defaults.stringArray(forKey: "proxies") ?? [String]()
        var tested = 0
        var working = 0

        func next(_ index: Int) {
            guard index < proxies.count else {
                reply(["ok": true, "testedCount": tested, "workingCount": working])
                return
            }
            testProxy(proxies[index]) { result in
                tested += 1
                if result["ok"] as? Bool == true { working += 1 }
                next(index + 1)
            }
        }

        next(0)
    }

    private func store(_ url: String, _ result: [String: Any]) {
        var tests = defaults.dictionary(forKey: "proxyTests") ?? [:]
        tests[url] = result
        defaults.set(tests, forKey: "proxyTests")
    }

    // MARK: - IP services

    private func parse(_ data: Data) -> [String: Any]? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let success = object["success"] as? Bool, success == false { return nil }
        guard let ip = object["ip"] as? String, Engine.looksLikeIP(ip) else { return nil }

        var result: [String: Any] = ["ip": ip]
        var code = object["country_code"] as? String ?? ""
        var country = object["country"] as? String ?? ""
        if code.isEmpty && country.count == 2 {
            code = country
            country = ""
        }
        if code.count == 2 {
            result["countryCode"] = code.uppercased()
            if country.count < 3 {
                country = Locale(identifier: "en_US").localizedString(forRegionCode: code.uppercased()) ?? ""
            }
        }
        if !country.isEmpty { result["country"] = country }
        if let city = object["city"] as? String, !city.isEmpty { result["city"] = city }
        if let org = object["org"] as? String, !org.isEmpty { result["org"] = org }
        if let connection = object["connection"] as? [String: Any],
           let org = connection["org"] as? String ?? connection["isp"] as? String, !org.isEmpty {
            result["org"] = org
        }

        if let lat = object["latitude"] as? Double, let lon = object["longitude"] as? Double {
            result["lat"] = lat
            result["lon"] = lon
        } else if let loc = object["loc"] as? String {
            let parts = loc.split(separator: ",")
            if parts.count == 2, let lat = Double(parts[0]), let lon = Double(parts[1]) {
                result["lat"] = lat
                result["lon"] = lon
            }
        }
        return result
    }

    static func looksLikeIP(_ value: String) -> Bool {
        if value.range(of: #"^\d{1,3}(\.\d{1,3}){3}$"#, options: .regularExpression) != nil {
            return value.split(separator: ".").allSatisfy { (Int($0) ?? 256) <= 255 }
        }
        return value.count <= 45 && value.contains(":") && value.range(of: #"^[0-9a-fA-F:.]+$"#, options: .regularExpression) != nil
    }

    // MARK: - Replies

    private func ok() -> [String: Any] {
        ["ok": true]
    }

    private func fail(_ error: String) -> [String: Any] {
        ["ok": false, "error": error]
    }
}
