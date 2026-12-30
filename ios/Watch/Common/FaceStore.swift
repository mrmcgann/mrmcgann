import Foundation
import TyrebiterKit
import WidgetKit

/// Where the watch app leaves what its face shows: a file only the two of them can read (their app group), on the watch and
/// nowhere else.
enum FaceStore {
    private static var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.au.com.tyrebiter.app")?.appendingPathComponent("face.json")
    }

    static func load() -> WristFace? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(WristFace.self, from: data)
    }

    /// Kept, and the face asked to draw itself again, when what it shows has changed.
    static func save(_ face: WristFace) {
        guard let file, let data = try? JSONEncoder().encode(face) else { return }
        let was = load()
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        if was?.loggedIn != face.loggedIn || was?.items != face.items { WidgetCenter.shared.reloadAllTimelines() }
    }
}
