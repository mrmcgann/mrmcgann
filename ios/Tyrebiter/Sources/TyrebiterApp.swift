import SwiftUI
import TyrebiterKit

/// Tyrebiter for iPhone and iPad: native, in Swift with SwiftUI (the way Trade Me builds its iOS app).
@main
struct TyrebiterApp: App {
    @State private var app = AppModel.live()
    @State private var nav = Navigator()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(nav)
                .tint(Palette.blue)
        }
    }
}
