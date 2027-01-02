import SwiftUI
import TyrebiterKit
import UIKit

/// Tyrebiter for iPhone and iPad: native, in Swift with SwiftUI (the way the reference site builds its iOS app).
@main
struct TyrebiterApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase
    @State private var app: AppModel
    @State private var nav = Navigator()
    @State private var member: MemberSession
    /// The listings picked to compare, on this phone only.
    @State private var comparing: Comparing
    /// Where the buyer's delivering to, for search results' shipping (migration 94), on this phone only.
    @State private var deliverTo = DeliverTo()
    /// A business's 360° spins taken with this device, and sending them (build 17).
    @State private var spins: SpinWork

    init() {
        let app = Running.app
        // why it stopped the last time, if it did, before anything else of this time's
        CrashWatch.shared.start(app.api)
        PrivateScreens.shared.watch()
        Txt.heavier = UIAccessibility.isBoldTextEnabled
        let member = MemberSession(api: app.api)
        app.fresh.content = { over in AnyView(FreshStage(over: over).environment(app).environment(member).tint(Palette.blue)) }
        _app = State(initialValue: app)
        _member = State(initialValue: member)
        _comparing = State(initialValue: Comparing(max: app.words.compare?.max ?? 4))
        _spins = State(initialValue: SpinWork(api: app.api))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(nav)
                .environment(member)
                .environment(comparing)
                .environment(deliverTo)
                .environment(spins)
                .tint(Palette.blue)
                .task {
                    nav.site = app.site
                    let steady = app.steady
                    nav.turned = {
                        steady?.turned(to: $0)
                        CrashWatch.shared.turned($0)
                    }
                    // the API's settings for the app (an update it needs, a notice), alongside signing in
                    let app = app
                    Task { await app.loadConfig() }
                    delegate.connect(member: member, nav: nav)
                    await member.start()
                    await Push.refresh()
                }
                .onReceive(NotificationCenter.default.publisher(for: UIAccessibility.boldTextStatusDidChangeNotification)) { _ in
                    Txt.heavier = UIAccessibility.isBoldTextEnabled
                }
                // the cards' prices follow what's on the screen only while somebody's looking
                .onChange(of: phase, initial: true) { app.cards.active = phase == .active }
                // what's across the top while Tyrebiter can't be reached, or what's on the screen isn't new
                .task { app.watchReach() }
                // it can be again: who's logged in and the app's settings, if they never came
                .onChange(of: app.backs) {
                    let member = member
                    let app = app
                    if member.signedIn { Task { await member.load() } }
                    if app.config == nil { Task { await app.loadConfig() } }
                }
                .task { spins.watch() }
                // whoever's logged in now, and any spins of theirs on this device that haven't been sent
                .task(id: member.state) { if member.state != .unknown { await spins.wake() } }
                // and who that is, for the watch app and Siri's saved searches
                .task(id: member.me?.user?.id ?? "\(member.state)") {
                    switch member.state {
                    case .unknown: return
                    case .signedOut: WristLink.shared.tell(nil)
                    // (offline, it isn't known who yet)
                    case .signedIn: if let id = member.me?.user?.id { WristLink.shared.tell(id) }
                    }
                    TyrebiterShortcuts.updateAppShortcutParameters()
                }
                .onChange(of: phase) { _, now in
                    // back to the front: what's new since (the unread count, the balance)
                    let member = member
                    let app = app
                    let spins = spins
                    if now == .active && member.signedIn { Task { await member.load() } }
                    if now == .active { Task { await app.loadConfig() } }
                    if now == .active { Task { await spins.wake() } }
                }
        }
        .commands { AppKeys(app: app, nav: nav) }
    }
}
