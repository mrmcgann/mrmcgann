import SwiftUI
import TyrebiterKit

/// Tyrebiter for iPhone and iPad: native, in Swift with SwiftUI (the way Trade Me builds its iOS app).
@main
struct TyrebiterApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase
    @State private var app: AppModel
    @State private var nav = Navigator()
    @State private var member: MemberSession

    init() {
        let app = AppModel.live()
        _app = State(initialValue: app)
        _member = State(initialValue: MemberSession(api: app.api))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(nav)
                .environment(member)
                .tint(Palette.blue)
                .task {
                    nav.site = app.site
                    delegate.connect(member: member, nav: nav)
                    await member.start()
                    await Push.refresh()
                }
                .onChange(of: phase) { _, now in
                    // back to the front: what's new since (the unread count, the balance)
                    let member = member
                    if now == .active && member.signedIn { Task { await member.load() } }
                }
        }
    }
}
