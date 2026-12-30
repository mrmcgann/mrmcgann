import Foundation
import TyrebiterKit
import UserNotifications

/// The buttons on an alert (migration 174; register section 128): "Bid again" once they've been outbid, answering a question,
/// replying in a chat, answering an offer. The API says which kind an alert is (its category), and the buttons and their words
/// are shared.json's. They're Apple's own, so they show on the lock screen and on a paired Apple Watch as well: one that opens a
/// screen opens it on whichever of the two it's pressed on, and what's typed (or said to the watch) is sent from here.
enum AlertButtons {
    /// Every kind of alert that has buttons, for the system to know them by.
    static func categories(_ words: AlertActWords) -> Set<UNNotificationCategory> {
        Set(AlertAct.Kind.allCases.map { kind in
            UNNotificationCategory(identifier: kind.rawValue, actions: words.of(kind).map(action), intentIdentifiers: [], options: [])
        })
    }

    private static func action(_ b: AlertButton) -> UNNotificationAction {
        if b.press == .write {
            // only once the device is unlocked: it's posted under their name
            return UNTextInputNotificationAction(identifier: b.press.rawValue, title: b.label, options: [.authenticationRequired],
                                                 textInputButtonTitle: b.send ?? b.label, textInputPlaceholder: b.hint ?? "")
        }
        return UNNotificationAction(identifier: b.press.rawValue, title: b.label, options: b.press == .decline ? [.foreground, .destructive] : [.foreground])
    }

    /// An answer or a message typed in an alert, sent as the member, whether or not the app's open. When it can't be, an alert
    /// says why with what they wrote, so it isn't lost, and opens where it can be sent.
    @MainActor
    static func send(_ act: AlertAct, _ typed: String, link: String) async {
        let app = Running.app
        let words = app.words.acts, text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            guard !text.isEmpty else { throw APIFailure(status: 400, message: words?.said["empty"] ?? "") }
            // (an app that isn't open has half a minute for it)
            try await app.api.send(act, text: text, within: 25)
        } catch {
            let failure = error as? APIFailure ?? .offline
            let why = failure.isSignedOut ? words?.said["logIn"] ?? failure.message : failure.message
            guard let said = words?.failed(act.does, why: why, text: text) else { return }
            let alert = UNMutableNotificationContent()
            alert.title = said.title
            alert.body = said.body
            alert.sound = .default
            alert.userInfo = ["link": link]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: alert, trigger: nil))
        }
    }
}
