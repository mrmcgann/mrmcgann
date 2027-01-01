import Foundation
import TyrebiterKit
import WatchConnectivity

/// The iPhone's end of the watch app (register section 128). The watch talks to the API itself, with a pass it's lent from
/// here when it asks: the quarter of an hour's access token this app has, never what gets another one (the kit's `lend`). It's told who's
/// logged in as that changes, so logging out here logs it out there too. Nothing on an iPad, or without the watch app.
@MainActor
final class WristLink: NSObject, WCSessionDelegate {
    static let shared = WristLink()

    /// Who's logged in here: their account number, or empty. Nil until it's known.
    private var who: String?

    /// As the app starts, in front or not: a watch asking for a pass opens it in the background.
    func start() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func tell(_ id: String?) {
        who = id ?? ""
        tellNow()
    }

    private func tellNow() {
        guard let who, WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        try? session.updateApplicationContext(WristReply.tell(who: who))
    }

    // Apple calls these off the main thread

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        let reply = Reply(say: replyHandler)
        guard WristReply.isAsk(message) else { return reply.say(WristReply.offline.message) }
        let refused = WristReply.refused(message)
        Task {
            let lent = await Running.app.api.lend(refused: refused)
            reply.say(lent.message)
        }
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: (any Error)?) {
        Task { @MainActor in self.tellNow() }
    }

    /// The watch app was added (or another watch paired): it's told too.
    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in self.tellNow() }
    }

    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
    /// Changing to another watch.
    nonisolated func sessionDidDeactivate(_ session: WCSession) { session.activate() }

    /// Apple's own answer handler, called once from wherever the answer's made.
    private struct Reply: @unchecked Sendable {
        let say: ([String: Any]) -> Void
    }
}
