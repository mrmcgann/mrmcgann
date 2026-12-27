import CoreLocation
import Foundation

/// Where this phone is, roughly, just once, for Pick-up near me (migration 125; docs/legal-basis.md section 73: the reference site's
/// "Pickup near me", in its apps): Core Location's "while using the app" permission, asked the first time it's tapped, then
/// one location to about a kilometre (never followed, never kept). Only its latitude and longitude come back; the kit
/// rounds them to two decimal places before they leave the phone, and the API finds the nearest suburb.
@MainActor
final class Locator: NSObject {
    static let shared = Locator()

    /// `off`: location's off on the phone, or not allowed for Tyrebiter (the member can turn it on in Settings);
    /// `failed`: the phone couldn't say where it is (no signal, or too long).
    enum Problem: Error { case off, failed }

    private var asking: CheckedContinuation<Void, Never>?
    private var locating: CheckedContinuation<(Double, Double), Error>?
    private var tries = 0
    // made on the main actor, so Core Location answers on the main thread
    private lazy var manager: CLLocationManager = {
        let m = CLLocationManager()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyKilometer
        return m
    }()

    private var allowed: Bool { [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) }

    /// The phone's latitude and longitude, asking for the permission the first time.
    func locate() async throws -> (lat: Double, lng: Double) {
        if manager.authorizationStatus == .notDetermined {
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                asking = c
                manager.requestWhenInUseAuthorization()
            }
        }
        guard allowed else { throw Problem.off }
        // a look still waiting is let go
        finish(nil)
        tries += 1
        let mine = tries
        let point = try await withCheckedThrowingContinuation { (c: CheckedContinuation<(Double, Double), Error>) in
            locating = c
            manager.requestLocation()
            // it gives up after 15 seconds
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(15))
                if self?.tries == mine { self?.finish(nil) }
            }
        }
        return (lat: point.0, lng: point.1)
    }

    private func finish(_ point: (Double, Double)?, problem: Problem = .failed) {
        guard let c = locating else { return }
        locating = nil
        if let point { c.resume(returning: point) } else { c.resume(throwing: problem) }
    }
}

extension Locator: @preconcurrency CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        // called once when it's made (still undecided), then when the member answers
        guard manager.authorizationStatus != .notDetermined, let c = asking else { return }
        asking = nil
        c.resume()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let c = locations.last?.coordinate, CLLocationCoordinate2DIsValid(c) else { return }
        finish((c.latitude, c.longitude))
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finish(nil, problem: (error as? CLError)?.code == .denied ? .off : .failed)
    }
}
