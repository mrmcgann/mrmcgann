// swift-tools-version: 6.0
// TyrebiterKit: what the iPhone and watch apps know that isn't drawing — the API's answers, the shared lists and the words.
// Plain Swift, so it builds and tests anywhere (CI runs it on Linux too); the SwiftUI screens live in ../Tyrebiter and ../Watch.
import PackageDescription

let package = Package(
    name: "TyrebiterKit",
    platforms: [.iOS(.v17), .watchOS(.v10), .macOS(.v14)],
    products: [.library(name: "TyrebiterKit", targets: ["TyrebiterKit"])],
    targets: [
        .target(name: "TyrebiterKit"),
        .testTarget(name: "TyrebiterKitTests", dependencies: ["TyrebiterKit"]),
    ]
)
