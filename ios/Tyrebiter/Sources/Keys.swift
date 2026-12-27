import SwiftUI
import TyrebiterKit

/// Command and a key, on an iPad with a keyboard: starting a listing, searching, loading what's on screen again (there's no
/// pulling it down with a mouse), back, and the four tabs. iPadOS lists them while Command's held, and in its menu bar. The
/// Android app's are the same, with Ctrl.
struct AppKeys: Commands {
    let app: AppModel
    let nav: Navigator

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button(app.words.header["list"] ?? "") { nav.go(.listItem(id: nil)) }.keyboardShortcut("n")
        }
        CommandMenu("Go") {
            Button("Search") { nav.search() }.keyboardShortcut("f")
            Button("Load it again") { nav.refresh() }.keyboardShortcut("r")
            Button("Back") { nav.back() }.keyboardShortcut("[")
            Divider()
            ForEach(Array(AppTab.allCases.enumerated()), id: \.element) { n, tab in
                Button(tab.title) { nav.select(tab) }.keyboardShortcut(KeyEquivalent(Character("\(n + 1)")))
            }
        }
    }
}
