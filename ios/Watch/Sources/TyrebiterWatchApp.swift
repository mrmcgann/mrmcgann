import SwiftUI
import TyrebiterKit
import UserNotifications
import WatchKit

/// Tyrebiter on an Apple Watch (register section 128), the way the reference site's app was on one: what's happening with their
/// bids, and the few things worth doing from a wrist (bidding again, answering an offer or a question), each asked on its own
/// screen first. It comes with the iPhone app, and it's logged in while that is.
@main
struct TyrebiterWatchApp: App {
    @WKApplicationDelegateAdaptor(WatchDelegate.self) private var delegate

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(Worn.app)
                .tint(Palette.blue)
                // from a watch face, or a link
                .onOpenURL { url in if let place = WristPlace(link: url.absoluteString) { Worn.app.open(place) } }
        }
    }
}

/// What only the app's delegate hears: that it's started, a time to bring its face up to date, and an alert being tapped.
@MainActor
final class WatchDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
    func applicationDidFinishLaunching() {
        UNUserNotificationCenter.current().delegate = self
        PhoneLink.shared.start { who in await Worn.app.heard(who) }
        Self.later()
    }

    /// The watch gives it a moment now and then, whether or not it's being looked at: what its face shows is read again.
    func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
        for task in backgroundTasks {
            switch task {
            case let refresh as WKApplicationRefreshBackgroundTask:
                Task {
                    await Worn.app.load()
                    Self.later()
                    refresh.setTaskCompletedWithSnapshot(false)
                }
            case let snapshot as WKSnapshotRefreshBackgroundTask:
                snapshot.setTaskCompleted(restoredDefaultState: true, estimatedSnapshotExpiration: .distantFuture, userInfo: nil)
            default:
                task.setTaskCompletedWithSnapshot(false)
            }
        }
    }

    /// Asked for half an hour on; the watch says when. (Its pass has run out by then, so the iPhone's asked for another.)
    private static func later() {
        WKApplication.shared().scheduleBackgroundRefresh(withPreferredDate: Date(timeIntervalSinceNow: 1_800), userInfo: nil) { @Sendable _ in }
    }

    /// An alert that arrives while the app's open shows as it would anywhere else.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// Tapping an alert opens what it's about, and one of its buttons the step it's for (what's typed or said in one goes from
    /// the iPhone: AlertButtons.swift).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let press = AlertPress(rawValue: response.actionIdentifier)
        guard let place = AlertAct(info: info["act"]).flatMap({ WristPlace($0, press: press) }) ?? WristPlace(link: info["link"] as? String) else { return }
        await MainActor.run { Worn.app.open(place) }
    }
}
