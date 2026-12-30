import Foundation
import TyrebiterKit
import WatchConnectivity

/// The watch's end of its iPhone (the other's WristLink.swift): asks for a pass to talk to the API with, and hears who's
/// logged in there as that changes.
@MainActor
final class PhoneLink: NSObject, WCSessionDelegate {
    static let shared = PhoneLink()
    /// Told who's logged in on the iPhone: their account number, or empty.
    private var heard: (@MainActor (String) async -> Void)?

    func start(_ heard: @escaping @MainActor (String) async -> Void) {
        self.heard = heard
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Asks for a pass (`refused`: one the API wouldn't take). Nil when the iPhone's out of reach, which opens our app there in
    /// the background when it's near. Belongs to no actor: Apple calls back from a thread of its own.
    nonisolated static func ask(refused: String?) async -> WristReply? {
        let session = WCSession.default
        // the app's only just opened: it takes a moment to find the iPhone
        var looks = 0
        while !session.isReachable, looks < 12 {
            looks += 1
            try? await Task.sleep(for: .milliseconds(250))
        }
        guard session.isReachable else { return nil }
        return await withCheckedContinuation { done in
            session.sendMessage(WristReply.ask(refused: refused),
                                replyHandler: { answer in done.resume(returning: WristReply(message: answer)) },
                                errorHandler: { _ in done.resume(returning: nil) })
        }
    }

    private func hear(_ who: String?) {
        guard let who, let heard else { return }
        Task { await heard(who) }
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: (any Error)?) {
        // what it was last told, which may have come while it was closed
        let who = WristReply.told(session.receivedApplicationContext)
        Task { @MainActor in self.hear(who) }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let who = WristReply.told(context)
        Task { @MainActor in self.hear(who) }
    }
}
