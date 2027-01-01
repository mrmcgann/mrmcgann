import Foundation
import MetricKit
import TyrebiterKit

/// Hears from iOS why the app stopped the last time, as it opens again, and tells us (the kit's Crash.swift). MetricKit is iOS's own way of saying
/// so: nothing's added to the app that runs as it crashes. Apple's copy, with the code's lines named, is in Xcode's Organizer.
final class CrashWatch: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = CrashWatch()

    private static let key = "tb-page"
    /// The screen it was on when it stopped: read before this time's first one takes its place.
    private let was = UserDefaults.standard.string(forKey: key) ?? "/app"
    private var api: TyrebiterAPI?

    /// (never somebody's own build, which talks to the real site)
    private static let on: Bool = {
        #if DEBUG
        false
        #else
        true
        #endif
    }()

    func start(_ api: TyrebiterAPI) {
        guard Self.on else { return }
        self.api = api
        MXMetricManager.shared.add(self)
    }

    /// Another screen's showing.
    func turned(_ showing: String) {
        if Self.on { UserDefaults.standard.set(Crashes.page(showing), forKey: Self.key) }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let reports = payloads.flatMap { $0.crashDiagnostics ?? [] }.map {
            Crashes.report(signal: $0.signal?.intValue, reason: $0.terminationReason, tree: $0.callStackTree.jsonRepresentation(), page: was,
                           version: "\($0.applicationVersion) (\($0.metaData.applicationBuildVersion))")
        }
        guard let api, !reports.isEmpty else { return }
        Task { for report in reports { await api.crashed(report) } }
    }
}
