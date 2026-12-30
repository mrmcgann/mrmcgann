import Foundation
import Observation
import TyrebiterKit
import UIKit
import UserNotifications

/// Who's signed in on this phone (the website's Session): their /api/me, what they watch, how many notifications they
/// haven't seen, and this phone's alerts. The session itself is kept in the Keychain by the kit's Auth.
@MainActor
@Observable
final class MemberSession {
    enum State: Equatable { case unknown, signedOut, signedIn }

    private(set) var state: State = .unknown
    private(set) var me: Me?
    private(set) var watched: Set<Int64> = []
    var unread = 0
    let api: TyrebiterAPI
    /// This phone's token for Apple's push service, once it has one.
    private var pushToken: String?

    init(api: TyrebiterAPI) { self.api = api }

    var profile: Profile? { me?.profile }
    var signedIn: Bool { state == .signedIn }
    /// The least top-up that authenticates them (from the balance's rules; the website's default until they're read).
    var minTopup: Double = 10

    /// On launch: signed in when there's a session the API still takes.
    func start() async {
        guard await api.auth.signedIn else {
            state = .signedOut
            return
        }
        await load()
    }

    /// /api/me again: after a change, and when the app comes back to the front.
    @discardableResult
    func load() async -> Me? {
        guard await api.auth.signedIn else {
            if state != .signedOut { forget() }
            return nil
        }
        do {
            let m = try await api.me()
            guard m.user != nil else {
                forget()
                return nil
            }
            me = m
            watched = Set(m.watched)
            unread = m.profile?.unread ?? 0
            state = .signedIn
            await Push.badge(unread)
            return m
        } catch let f as APIFailure where f.isSignedOut {
            forget()
        } catch {
            // offline: what's on screen stays, and so does the session
            if state == .unknown { state = .signedIn }
        }
        return me
    }

    /// Signed in just now (a sign-in, a join code, a reset code): who they are, and this phone's alerts.
    func signedInNow() async {
        await load()
        await registerPush()
    }

    func signOut() async {
        if let pushToken { await api.removePush(token: pushToken) }
        await api.signOut()
        forget()
    }

    /// Signed out here: the API says the session's over, or they signed out.
    func forget() {
        me = nil
        watched = []
        unread = 0
        state = .signedOut
        Task { await Push.badge(0) }
    }

    /// What to say when a call didn't work: the API's own words (and signed out when the session's over).
    func words(_ error: Error) -> String {
        if let f = error as? APIFailure {
            if f.isSignedOut { forget() }
            return f.message
        }
        return APIFailure.offline.message
    }

    /// Watching or not, on screen straight away and put back if the API says no. The first watch asks for alerts.
    func toggleWatch(_ id: Int64) async -> String? {
        let on = !watched.contains(id)
        if on { watched.insert(id) } else { watched.remove(id) }
        do {
            try await api.watch(id, on: on)
            if on, await Push.status() == .notDetermined, await Push.ask() { await registerPush() }
            return nil
        } catch {
            if on { watched.remove(id) } else { watched.insert(id) }
            return words(error)
        }
    }

    /// Forgets a listing on the watchlist screen (it's gone from the screen already).
    func unwatched(_ id: Int64) { watched.remove(id) }

    func read() {
        unread = 0
        Task { await Push.badge(0) }
    }

    /// The phone's token for Apple's push service: sent to the API once someone's signed in.
    func gotPushToken(_ token: String) async {
        pushToken = token
        await registerPush()
    }

    func registerPush() async {
        guard let pushToken, signedIn else { return }
        try? await api.registerPush(token: pushToken, platform: "ios", service: Push.service, version: Push.version)
    }
}

/// The phone's alerts: asking for them (in context, never on first launch), Apple's push service, and the number on the
/// app's icon.
@MainActor
enum Push {
    /// A development build's token is for Apple's sandbox; a TestFlight or App Store build's for the live service.
    #if DEBUG
    static let service = "apns_sandbox"
    #else
    static let service = "apns"
    #endif

    static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "2.0.0" }

    /// Whether alerts are allowed, without asking.
    nonisolated static func status() async -> UNAuthorizationStatus {
        await withCheckedContinuation { done in
            UNUserNotificationCenter.current().getNotificationSettings { settings in done.resume(returning: settings.authorizationStatus) }
        }
    }

    /// Asks once (when they first watch something, or from Alerts), then registers with Apple's push service.
    @discardableResult
    static func ask() async -> Bool {
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
        return granted
    }

    /// Registers again on each launch when alerts are already allowed (the token can change), never asking.
    static func refresh() async {
        if await status() == .authorized { UIApplication.shared.registerForRemoteNotifications() }
    }

    static func badge(_ n: Int) async {
        try? await UNUserNotificationCenter.current().setBadgeCount(max(0, n))
    }
}

/// The app's delegate, for what only it hears: this phone's token from Apple, an alert being tapped, and which ways up the
/// screen can be.
@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    private weak var member: MemberSession?
    private weak var nav: Navigator?
    /// Where an alert (or Siri) led before the screens were ready.
    private var waiting: Opening?

    /// Where one leads: its link, or a listing at the step its button is for.
    private enum Opening { case link(String), step(Route) }

    func connect(member: MemberSession, nav: Navigator) {
        self.member = member
        self.nav = nav
        if let next = waiting {
            waiting = nil
            open(next)
        }
        SiriDoor.connect(nav)
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // the buttons under each kind of alert (migration 174)
        if let words = Running.app.words.acts { center.setNotificationCategories(AlertButtons.categories(words)) }
        // and the watch app, which may have opened this one to ask for a pass
        WristLink.shared.start()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { await member?.gotPushToken(token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}

    /// Any way up (the project's own list still holds), but for a 360° spin's camera, which is kept on its side.
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask { OnItsSide.held ? .landscape : .all }

    /// An alert that arrives while the app's open shows as it would anywhere else.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound, .badge]
    }

    /// Tapping an alert opens what it's about, one of its buttons the step it's for; what's typed in one is sent from here,
    /// whether or not the app's open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let link = info["link"] as? String ?? "", act = AlertAct(info: info["act"]), press = AlertPress(rawValue: response.actionIdentifier)
        if let act, press == .write {
            return await AlertButtons.send(act, (response as? UNTextInputNotificationResponse)?.userText ?? "", link: link)
        }
        if let act, let press, let route = act.route(press) {
            await MainActor.run { self.open(.step(route)) }
        } else if !link.isEmpty {
            await MainActor.run { self.open(.link(link)) }
        }
    }

    private func open(_ to: Opening) {
        guard let nav else { waiting = to; return }
        switch to {
        case let .link(link): nav.open(link: link)
        case let .step(route): nav.open(step: route)
        }
    }
}
