@preconcurrency import AVFoundation
import Combine
import CoreImage
import CoreMotion
import ImageIO
import Observation
import os
import SwiftUI
import TyrebiterKit
import UIKit

// Taking a listing's 360° spin with this device (build 17; register section 121): how it's done, the camera with which way to
// go and what's been taken, and a look at it before it's used. What's taken when is the kit's SpinTaker; sending it is
// SpinWork.swift.

/// What a spin's to be taken of: one of the business's listings, or something that isn't listed yet, by its stock number.
struct SpinOf: Identifiable, Hashable {
    let lot: Int64?
    let title: String
    var stock: String?

    var id: String { lot.map { "\($0)" } ?? "stock \(stock ?? "")" }
}

/// What they chose of a spin once they'd looked at it: its pictures from the view it opens on, and the ticks.
struct SpinTaken {
    let pictures: [URL]
    let reverse: Bool
    let blur: Bool
}

/// Taking a spin, over the whole screen. `folder`: an empty one for its pictures. `use` keeps it to be sent, or throws when
/// there's no room for it. `blur`: whether its background's to be blurred to start with, or nil when it can't be.
struct SpinCameraView: View {
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    let of: SpinOf
    let blur: Bool?
    let w: SpinMakeWords
    let folder: () throws -> URL
    let use: (SpinTaken) async throws -> Void
    let close: () -> Void
    @State private var turntable = false
    @State private var refused = SpinFeed.refused
    @State private var camera: SpinCamera?
    @State private var busy = false
    @State private var error: String?

    /// Whether this device can tell how far round someone's walked, and whether it has a camera on its back.
    private static let sensors = CMMotionManager().isDeviceMotionAvailable
    private static let has = SpinFeed.back != nil

    var body: some View {
        Group {
            if let camera {
                if camera.stage == .taken {
                    SpinLook(taken: camera.taker.pictures, of: of, timed: camera.taker.timed, blur: blur, w: w, busy: busy, error: error, again: again, use: keep, close: leave)
                } else {
                    SpinCameraScreen(camera: camera, w: w) { shut() }
                }
            } else {
                SpinHow(of: of, w: w, camera: Self.has, sensors: Self.sensors, turntable: $turntable, refused: refused, error: error,
                        settings: { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }, open: { Task { await open() } }, close: leave)
            }
        }
        // back from the settings, where they may have allowed it
        .onChange(of: phase) { _, now in if now == .active { refused = SpinFeed.refused } }
        .onDisappear { OnItsSide.letGo() }
    }

    /// The camera, once they've let it be used: iOS asks them the first time.
    private func open() async {
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video) }
        refused = SpinFeed.refused
        if !refused { again() }
    }

    private func again() {
        error = nil
        do {
            camera = SpinCamera(Capture(w.limits), timed: camera?.taker.timed ?? (turntable || !Self.sensors), sensors: Self.sensors, folder: try folder())
            OnItsSide.hold()
        } catch {
            self.error = w.app["notKept"]
        }
    }

    /// Back to how it's done, whatever had been taken gone.
    private func shut() {
        camera?.close()
        camera = nil
        OnItsSide.letGo()
    }

    private func leave() {
        camera?.close()
        OnItsSide.letGo()
        close()
    }

    private func keep(_ taken: SpinTaken) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                try await use(taken)
                leave()
            } catch {
                self.error = w.app["notKept"]
            }
            busy = false
        }
    }
}

/// How it's done, before the camera's opened: walking round it, or something on a turntable.
struct SpinHow: View {
    let of: SpinOf
    let w: SpinMakeWords
    let camera: Bool
    let sensors: Bool
    @Binding var turntable: Bool
    let refused: Bool
    var error: String?
    let settings: () -> Void
    let open: () -> Void
    let close: () -> Void

    private var a: WordSet { w.app }
    private var steps: [String] {
        let how = a.list("how")
        if turntable { return Array(how.dropFirst().prefix(1)) + [a["turntableHow"]] }
        return sensors ? how : how.prefix(2) + [a["steadyHow"]]
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(Words.fill(w.page["makerTitle"], ["title": of.title])).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                if !camera {
                    NoticeBox(text: a["noCamera"])
                } else {
                    ChipWrap(choices: [(false, a["walk"]), (true, a["turntable"])], selected: turntable) { turntable = $0 }
                    VStack(alignment: .leading, spacing: 12) {
                        Text(a["howTitle"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                        Steps(steps: steps)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(18)
                    .filled(Palette.panel, radius: Metrics.soft)
                    if let error { NoticeBox(text: error) }
                    if refused {
                        NoticeBox(text: a["denied"])
                        PillButton(title: a["settings"], wide: true, action: settings)
                    } else {
                        PillButton(title: a["ready"], wide: true, action: open)
                    }
                }
                PillButton(title: a["cancel"], kind: .soft, wide: true, action: close)
            }
            .frame(maxWidth: Spread.form.rawValue, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
    }
}

/// What to do, in order.
struct Steps: View {
    let steps: [String]

    var body: some View {
        ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("\(i + 1).").font(Txt.strong).frame(minWidth: 20, alignment: .leading)
                Text(step).font(Txt.body).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            }
            .foregroundStyle(Palette.ink)
            .accessibilityElement(children: .combine)
        }
    }
}

// MARK: The camera

/// Kept on its side while the camera's open: a spin's pictures are wider than they're tall, whatever the device's own rotation
/// lock says. The only screen in the app that asks (the app's delegate says which ways up it can be: MemberSession.swift).
/// Where an iPad won't turn for an app, the camera says to turn it.
@MainActor
enum OnItsSide {
    private(set) static var held = false
    /// How the screen was before, to go back to.
    private static var before: UIInterfaceOrientation?

    private static var scene: UIWindowScene? {
        let all = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return all.first { $0.activationState == .foregroundActive } ?? all.first
    }

    static func hold() {
        guard !held else { return }
        held = true
        before = scene?.effectiveGeometry.interfaceOrientation
        ask(.landscape)
    }

    static func letGo() {
        guard held else { return }
        held = false
        ask(before?.isLandscape == true ? .landscape : .portrait)
        before = nil
    }

    static func ask(_ sides: UIInterfaceOrientationMask) {
        guard let scene else { return }
        for window in scene.windows {
            var screen = window.rootViewController
            while let now = screen {
                now.setNeedsUpdateOfSupportedInterfaceOrientations()
                screen = now.presentedViewController
            }
        }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: sides)) { _ in }
    }
}

/// What the camera sees, on the screen.
final class SpinSeen: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    private var shown: AVCaptureVideoPreviewLayer? { layer as? AVCaptureVideoPreviewLayer }

    /// Which way the screen's turned now.
    var screen: UIInterfaceOrientation { window?.windowScene?.effectiveGeometry.interfaceOrientation ?? .landscapeRight }

    func show(_ session: AVCaptureSession) {
        // all of the picture, so what's on the screen is what's taken
        shown?.videoGravity = .resizeAspect
        shown?.session = session
    }

    /// The right way up on the screen, however that's turned.
    func turn(_ angle: CGFloat) {
        guard let seen = shown?.connection, seen.videoRotationAngle != angle, seen.isVideoRotationAngleSupported(angle) else { return }
        seen.videoRotationAngle = angle
    }
}

private struct Seen: UIViewRepresentable {
    let view: SpinSeen
    func makeUIView(context: Context) -> SpinSeen { view }
    func updateUIView(_ view: SpinSeen, context: Context) {}
}

/// The camera on the device's back and its motion sensors: the taker's told which way it faces, and the very pictures it asks
/// for are written as they come.
@MainActor
@Observable
final class SpinCamera {
    private(set) var taker: SpinTaker
    /// The taker's, on its own: it changes a few times in a spin, and the taker many times a second.
    private(set) var stage = SpinTaker.Stage.ready
    /// How far out a wider lens goes (0.5, say), or nil when there isn't one, and whether that's the one in use.
    private(set) var widest: Double?
    private(set) var wide = false
    /// Whether the right-hand end of the screen is clear: the front camera's at the other one, as most people hold it.
    private(set) var clear = true
    var failed = false
    let sensors: Bool
    @ObservationIgnored let seen = SpinSeen()
    @ObservationIgnored let feed: SpinFeed
    @ObservationIgnored private let motion = CMMotionManager()
    /// How far round it's turned altogether, when it last said, and how the screen was turned then.
    @ObservationIgnored private var round = 0.0
    @ObservationIgnored private var last: TimeInterval?
    @ObservationIgnored private var angle: CGFloat?
    /// How many times running it's been the other way up from its screen.
    @ObservationIgnored private var over = 0
    @ObservationIgnored private var writing: Task<Void, Never>?
    @ObservationIgnored private var closed = false

    init(_ rules: Capture, timed: Bool, sensors: Bool, folder: URL) {
        taker = SpinTaker(rules, timed: timed, folder: folder)
        feed = SpinFeed(rules.limits)
        self.sensors = sensors
    }

    private func change(_ step: (inout SpinTaker) -> Void) {
        var next = taker
        step(&next)
        while let n = next.next() { feed.ask(SpinFeed.Ask(n: n, file: next.file(n))) }
        taker = next
        if stage != next.stage { stage = next.stage }
    }

    // MARK: Opening and closing it

    func open() async {
        let written = feed.written
        writing = Task { [weak self] in
            for await one in written { self?.change { $0.got(one.n, kept: one.kept) } }
        }
        seen.show(feed.session)
        let opened = await feed.open()
        // they'd gone by the time it opened
        if closed { return }
        failed = !opened.works
        widest = opened.widest
        turned(again: true)
        watch()
    }

    func close() {
        closed = true
        motion.stopDeviceMotionUpdates()
        writing?.cancel()
        feed.close()
    }

    /// The app was put away, or something else has the camera: nothing's taken while it is, and what was being taken goes.
    func pause() {
        motion.stopDeviceMotionUpdates()
        if stage == .counting || stage == .going { change { $0.cancel() } }
    }

    // MARK: Which way it faces

    /// The device's own motion, as one look at it.
    private struct Look: Sendable {
        let up: Sides
        let rate: Sides
        let time: TimeInterval

        init(_ m: CMDeviceMotion) {
            // gravity pulls down: the other way's up
            up = Sides(x: -m.gravity.x, y: -m.gravity.y, z: -m.gravity.z)
            rate = Sides(x: m.rotationRate.x, y: m.rotationRate.y, z: m.rotationRate.z)
            time = m.timestamp
        }
    }

    func watch() {
        guard sensors, !closed, !motion.isDeviceMotionActive else { return }
        last = nil
        motion.deviceMotionUpdateInterval = 1 / 50
        motion.startDeviceMotionUpdates(to: .main) { [weak self] m, _ in
            guard let m else { return }
            let look = Look(m)
            MainActor.assumeIsolated { self?.moved(look) }
        }
    }

    private func moved(_ look: Look) {
        // the time between two looks; after a pause, none
        let since = last.map { look.time - $0 } ?? 0
        let seconds = (0...0.5).contains(since) ? since : 0
        last = look.time
        round += Capture.turned(rate: look.rate, up: look.up, seconds: seconds)
        turned()
        let screen = seen.screen, now = round
        change { $0.moved(round: now, up: look.up, screen: Self.turn(screen), wide: screen.isLandscape, seconds: seconds) }
        // held on its other side: the screen follows, even while the device's rotation is locked
        over = screen.isLandscape && abs(taker.tilt) > 135 ? over + 1 : 0
        if over == 25 { OnItsSide.ask(screen == .landscapeLeft ? .landscapeRight : .landscapeLeft) }
    }

    /// How the screen's turned to stay upright, in degrees, as the rules take it: 90 with the device's top to the left.
    private static func turn(_ screen: UIInterfaceOrientation) -> Int {
        switch screen {
        case .landscapeRight: 90
        case .portraitUpsideDown: 180
        case .landscapeLeft: 270
        default: 0
        }
    }

    /// The pictures the right way up, however the screen's turned (the camera itself is the right way up with the device's top
    /// to the left).
    private func turned(again: Bool = false) {
        let now: CGFloat = switch seen.screen {
        case .landscapeRight: 0
        case .landscapeLeft: 180
        case .portraitUpsideDown: 270
        default: 90
        }
        guard again || now != angle else { return }
        angle = now
        clear = seen.screen != .landscapeLeft
        seen.turn(now)
        feed.turn(now)
    }

    // MARK: What they press, and the time

    func go() { change { if $0.stage == .going { $0.stop() } else { $0.start() } } }
    func stop() { change { $0.stop() } }
    func tick() { change { $0.tick() } }
    func clock() {
        change { $0.clock(ProcessInfo.processInfo.systemUptime) }
        // one that can't say how it moves is still kept the right way up
        if !sensors { turned() }
    }

    func lens(_ out: Bool) {
        guard widest != nil else { return }
        wide = out
        feed.lens(out)
    }
}

/// The camera's session: opened, turned and closed on a queue of its own, and its pictures written on another. Nothing here
/// touches the screen, and what it's asked for and what it's written cross over safely.
final class SpinFeed: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    /// A picture that's wanted: its number, and where it goes.
    struct Ask: Sendable {
        let n: Int
        let file: URL
    }

    /// One that's been written, or couldn't be.
    struct Written: Sendable {
        let n: Int
        let kept: Bool
    }

    /// Whether it opened, and how far out its widest lens goes when that's further than the usual one.
    struct Opened: Sendable {
        var works = false
        var widest: Double?
    }

    let session = AVCaptureSession()
    let written: AsyncStream<Written>
    private let say: AsyncStream<Written>.Continuation
    private let asked = OSAllocatedUnfairLock(initialState: [Ask]())
    private let limits: CaptureLimits
    private let queue = DispatchQueue(label: "au.com.tyrebiter.app.spin", qos: .userInitiated)
    private let writer = DispatchQueue(label: "au.com.tyrebiter.app.spin.pictures", qos: .userInitiated)
    private let output = AVCaptureVideoDataOutput()
    private let painter = CIContext()
    /// The camera, only ever touched on `queue`.
    private var camera: AVCaptureDevice?

    init(_ limits: CaptureLimits) {
        self.limits = limits
        (written, say) = AsyncStream.makeStream(of: Written.self)
    }

    /// The camera on the device's back: with a wider lens, when it has one.
    static var back: AVCaptureDevice? {
        let kinds: [AVCaptureDevice.DeviceType] = [.builtInTripleCamera, .builtInDualWideCamera, .builtInWideAngleCamera]
        return kinds.lazy.compactMap { AVCaptureDevice.default($0, for: .video, position: .back) }.first
    }

    /// They've said the app can't use it (or whoever manages the device has).
    static var refused: Bool { [.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .video)) }

    /// The zoom of its usual lens: one with a wider lens starts from that.
    private static func usual(_ camera: AVCaptureDevice) -> CGFloat { camera.virtualDeviceSwitchOverVideoZoomFactors.first.map { CGFloat(truncating: $0) } ?? 1 }

    func open() async -> Opened {
        await withCheckedContinuation { done in
            queue.async { done.resume(returning: self.begin()) }
        }
    }

    private func begin() -> Opened {
        guard let camera = Self.back, let input = try? AVCaptureDeviceInput(device: camera) else { return Opened() }
        session.beginConfiguration()
        guard session.canAddInput(input), session.canAddOutput(output) else {
            session.commitConfiguration()
            return Opened()
        }
        session.addInput(input)
        // wider than it's tall, 16 to 9: more than a spin's pictures need, and what's on the screen is the same shape
        session.sessionPreset = session.canSetSessionPreset(.hd1920x1080) ? .hd1920x1080 : .high
        output.alwaysDiscardsLateVideoFrames = true
        output.setSampleBufferDelegate(self, queue: writer)
        session.addOutput(output)
        // an iPad showing another app beside this one
        if session.isMultitaskingCameraAccessSupported { session.isMultitaskingCameraAccessEnabled = true }
        session.commitConfiguration()
        self.camera = camera
        zoom(Self.usual(camera))
        session.startRunning()
        let out = 1 / Double(Self.usual(camera))
        return Opened(works: session.isRunning, widest: out < 0.95 ? out : nil)
    }

    /// Never from one lens to another by itself, which would jump in the middle of a spin.
    private func zoom(_ to: CGFloat) {
        guard let camera, (try? camera.lockForConfiguration()) != nil else { return }
        if camera.primaryConstituentDeviceSwitchingBehavior != .unsupported {
            camera.setPrimaryConstituentDeviceSwitchingBehavior(.restricted, restrictedSwitchingBehaviorConditions: .videoZoomChanged)
        }
        camera.videoZoomFactor = min(max(to, camera.minAvailableVideoZoomFactor), camera.maxAvailableVideoZoomFactor)
        camera.unlockForConfiguration()
    }

    func lens(_ out: Bool) {
        queue.async { if let camera = self.camera { self.zoom(out ? 1 : Self.usual(camera)) } }
    }

    func turn(_ angle: CGFloat) {
        queue.async {
            guard let taken = self.output.connection(with: .video), taken.isVideoRotationAngleSupported(angle) else { return }
            taken.videoRotationAngle = angle
        }
    }

    func close() {
        say.finish()
        queue.async { if self.session.isRunning { self.session.stopRunning() } }
    }

    /// The next picture it sees is this one.
    func ask(_ one: Ask) { asked.withLock { $0.append(one) } }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let one = asked.withLock({ $0.isEmpty ? nil : $0.removeFirst() }) else { return }
        say.yield(Written(n: one.n, kept: sampleBuffer.imageBuffer.map { write($0, to: one.file) } ?? false))
    }

    /// One picture, no bigger than a spin's are, with nothing in it but the picture.
    private func write(_ pixels: CVImageBuffer, to file: URL) -> Bool {
        let whole = CIImage(cvImageBuffer: pixels)
        let scale = min(1, CGFloat(limits.longSide) / max(whole.extent.width, whole.extent.height, 1))
        let size = CGSize(width: (whole.extent.width * scale).rounded(), height: (whole.extent.height * scale).rounded())
        let smaller = whole.transformed(by: CGAffineTransform(scaleX: size.width / whole.extent.width, y: size.height / whole.extent.height), highQualityDownsample: true)
        let picture = smaller.cropped(to: CGRect(origin: .zero, size: size))
        guard let colours = CGColorSpace(name: CGColorSpace.sRGB) else { return false }
        let good = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        for quality in [limits.quality, 0.65, 0.5] {
            guard let jpeg = painter.jpegRepresentation(of: picture, colorSpace: colours, options: [good: quality]) else { return false }
            if jpeg.count <= limits.frameBytes { return (try? jpeg.write(to: file)) != nil }
        }
        return false
    }
}

/// The camera, open: the picture, and over it what to do. It's put away whenever the app is.
private struct SpinCameraScreen: View {
    @Environment(\.scenePhase) private var phase
    let camera: SpinCamera
    let w: SpinMakeWords
    let close: () -> Void

    /// What the camera's session says, which can be from any thread.
    private func heard(_ name: Notification.Name) -> some Publisher<Notification, Never> {
        NotificationCenter.default.publisher(for: name, object: camera.feed.session).receive(on: DispatchQueue.main)
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            Seen(view: camera.seen).ignoresSafeArea()
            SpinOverlay(taker: camera.taker, sensors: camera.sensors, widest: camera.widest, wide: camera.wide, failed: camera.failed, clear: camera.clear, w: w,
                        lens: camera.lens, go: camera.go, back: camera.stop, close: close)
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .task { await camera.open() }
        .task {
            // the time, for the clock's pictures and for how long it waits for the last ones
            while !Task.isCancelled {
                camera.clock()
                try? await Task.sleep(for: .milliseconds(20))
            }
        }
        .task(id: camera.stage) {
            while camera.stage == .counting {
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
                camera.tick()
            }
        }
        .onChange(of: phase) { _, now in
            if now == .background { camera.pause() }
            if now == .active { camera.watch() }
        }
        // a call, say, or another app on an iPad has the camera
        .onReceive(heard(AVCaptureSession.wasInterruptedNotification)) { _ in
            camera.pause()
            camera.failed = true
        }
        .onReceive(heard(AVCaptureSession.interruptionEndedNotification)) { _ in
            camera.failed = false
            camera.watch()
        }
        .onReceive(heard(AVCaptureSession.runtimeErrorNotification)) { _ in
            camera.pause()
            camera.failed = true
        }
        // felt as each is taken, so they needn't watch the screen
        .sensoryFeedback(.selection, trigger: camera.taker.taken) { was, now in now > was }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            camera.close()
        }
    }
}

/// What's over the camera: what to do now, big enough to read at arm's length; how level it's held; the pictures taken, as a
/// ring seen from above with where they are on it; the wider lens; and Start, Stop and Cancel.
struct SpinOverlay: View {
    let taker: SpinTaker
    let sensors: Bool
    let widest: Double?
    let wide: Bool
    let failed: Bool
    /// Whether the screen's right-hand end is clear, so what's pressed there can go right out to it.
    var clear = true
    let w: SpinMakeWords
    let lens: (Bool) -> Void
    let go: () -> Void
    let back: () -> Void
    let close: () -> Void

    private struct Say: Equatable {
        let text: String
        let wrong: Bool
    }

    private var a: WordSet { w.app }
    private var going: Bool { taker.stage == .going }
    private var walking: Bool { going && !taker.timed }

    /// What it says now, and whether that's something to put right.
    private var says: Say? {
        if failed { return Say(text: a["cameraFailed"], wrong: true) }
        switch taker.stage {
        case .counting, .finishing, .taken: return nil
        case .going: return walking ? Say(text: w.says[taker.hint.rawValue] ?? "", wrong: taker.hint.isWrong) : Say(text: a[sensors ? "turning" : "walking"], wrong: false)
        case .ready:
            if taker.tooQuick { return Say(text: a["tooQuick"], wrong: true) }
            return taker.side ? nil : Say(text: w.says[LapHint.side.rawValue] ?? "", wrong: true)
        }
    }

    var body: some View {
        GeometryReader { geo in
            let across = geo.size.width > geo.size.height
            // beside the camera's picture rather than over it, as far as a screen on its side goes
            let out = across && clear ? geo.safeAreaInsets.trailing : 0
            ZStack {
                if sensors && !failed { LevelLine(tilt: taker.tilt, level: taker.side && abs(taker.tilt) <= taker.rules.limits.level) }
                if taker.stage == .counting {
                    Text("\(taker.count)").font(Txt.jakarta("ExtraBold", 120, .largeTitle)).foregroundStyle(.white).shadow(radius: 12)
                }
                HStack(alignment: .top, spacing: 12) {
                    PillButton(title: a["cancel"], kind: .white, height: 44, action: close).fixedSize()
                    ZStack(alignment: .top) {
                        Color.clear.frame(height: 1)
                        if let says {
                            Text(says.text).font(Txt.h).foregroundStyle(Palette.ink).multilineTextAlignment(.center)
                                .padding(.horizontal, 20).padding(.vertical, 11)
                                .filled(says.wrong ? Palette.sun : .white, radius: Metrics.soft)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    ZStack(alignment: .topTrailing) {
                        // as wide as Cancel where there's room, so what it says is over the middle of the picture
                        if across { PillButton(title: a["cancel"], kind: .white, height: 44) {}.hidden().accessibilityHidden(true) }
                        if let widest, !going { lensButton(widest).offset(x: out) }
                    }
                }
                .frame(maxHeight: .infinity, alignment: .top)
                // Start and Stop stay where they are, under a thumb, whatever else there is to say
                if across { ring.frame(maxWidth: .infinity, alignment: .trailing).offset(x: out) }
                VStack(spacing: 12) {
                    if taker.enough { PillButton(title: a["back"], kind: .white, height: 48, action: back) }
                    if going {
                        Text(walking ? w.app("round", ["pct": "\(Int(taker.part * 100))"]) : w.pictures(taker.taken))
                            .font(Txt.strong).foregroundStyle(Palette.ink)
                            .padding(.horizontal, 14).padding(.vertical, 7).background(.white.opacity(0.92), in: PillShape())
                    }
                    if !across { ring }
                }
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            .padding(16)
        }
        // over the camera's picture it's the same day and night, and its words stop growing where they'd hide it
        .onBright()
        .noBigger(.accessibility1)
        .onChange(of: says, initial: true) { _, now in say(now?.text) }
        .onChange(of: taker.count) { _, now in if now > 0 { say("\(now)") } }
    }

    private func say(_ text: String?) {
        if let text, !text.isEmpty { aloud(text) }
    }

    private var ring: some View { ShutterRing(taker: taker, failed: failed, start: a["start"], stop: a["stop"], go: go) }

    /// The wider lens, on or off: "0.5×".
    private func lensButton(_ widest: Double) -> some View {
        let zoom = String(format: "%.1f×", widest)
        return Button { lens(!wide) } label: {
            Text(zoom).font(Txt.jakarta("Bold", 15, .body)).foregroundStyle(Palette.ink).noBigger(.xLarge)
                .frame(width: 48, height: 48).background(wide ? Palette.sun : .white, in: Circle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(w.app("lens", ["zoom": zoom]))
        .accessibilityAddTraits(wide ? .isSelected : [])
    }
}

/// How level it's held: the ground's own line, between two marks that turn with the device, and mint while it's level enough.
private struct LevelLine: View {
    let tilt: Double
    let level: Bool

    var body: some View {
        HStack(spacing: 24) {
            mark
            Capsule().fill(level ? Palette.mint : Palette.sun).frame(height: 3).rotationEffect(.degrees(max(-90, min(90, tilt))))
            mark
        }
        .frame(width: 240)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var mark: some View { Capsule().fill(.white).frame(width: 16, height: 3) }
}

/// Start and Stop, in a ring of the spin's pictures as they're seen from above: what's listed in the middle, where they
/// started at the bottom, and round to the right. Each fills in as it's taken, with a dot where they are.
private struct ShutterRing: View {
    let taker: SpinTaker
    let failed: Bool
    let start: String
    let stop: String
    let go: () -> Void

    private var going: Bool { taker.stage == .going }

    var body: some View {
        let can = going || taker.stage == .ready && !failed
        ZStack {
            Canvas { g, size in
                let middle = CGPoint(x: size.width / 2, y: size.height / 2), out = min(size.width, size.height) / 2 - 5
                func place(_ degrees: Double, _ far: CGFloat) -> CGPoint {
                    let r = degrees * .pi / 180
                    return CGPoint(x: middle.x + far * sin(r), y: middle.y + far * cos(r))
                }
                g.fill(Path(ellipseIn: CGRect(origin: .zero, size: size)), with: .color(.black.opacity(0.45)))
                if !taker.timed {
                    let has = taker.has
                    for (k, yes) in has.enumerated() {
                        let degrees = Double(k) * 360 / Double(has.count)
                        let mark = Path { p in
                            p.move(to: place(degrees, out - 11))
                            p.addLine(to: place(degrees, out))
                        }
                        g.stroke(mark, with: .color(yes ? Palette.mint : .white.opacity(0.4)), style: StrokeStyle(lineWidth: 4, lineCap: .round))
                    }
                    if going {
                        let here = place(taker.lap.at, out - 5)
                        g.fill(Path(ellipseIn: CGRect(x: here.x - 7, y: here.y - 7, width: 14, height: 14)), with: .color(.white))
                    }
                }
            }
            .accessibilityHidden(true)
            Button(action: go) {
                Text(going ? stop : start).font(Txt.jakarta("Bold", 18, .body)).foregroundStyle(going ? .white : Palette.ink).noBigger()
                    .frame(width: 84, height: 84).background(going ? Palette.badFill : .white.opacity(can ? 1 : 0.4), in: Circle())
            }
            .buttonStyle(PressStyle())
            .disabled(!can)
        }
        .frame(width: 132, height: 132)
    }
}

// MARK: Looking at it

/// The spin that's just been taken, to turn before it's used: the view it opens on, which way it turns (only by the clock: a
/// walk's always right), and whether its background's blurred.
struct SpinLook: View {
    @Environment(AppModel.self) private var app
    let taken: [URL]
    let of: SpinOf
    let timed: Bool
    let blur: Bool?
    let w: SpinMakeWords
    let busy: Bool
    let error: String?
    let again: () -> Void
    let use: (SpinTaken) -> Void
    let close: () -> Void
    @State private var pictures: SpinPictures
    @State private var frame = 0
    @State private var first = 0
    @State private var set = false
    @State private var reverse = false
    @State private var blurred: Bool

    init(taken: [URL], of: SpinOf, timed: Bool, blur: Bool?, w: SpinMakeWords, busy: Bool, error: String?, again: @escaping () -> Void, use: @escaping (SpinTaken) -> Void,
         close: @escaping () -> Void) {
        self.taken = taken
        self.of = of
        self.timed = timed
        self.blur = blur
        self.w = w
        self.busy = busy
        self.error = error
        self.again = again
        self.use = use
        self.close = close
        _pictures = State(initialValue: SpinPictures(taken))
        _blurred = State(initialValue: blur == true)
    }

    var body: some View {
        TwoParts { _ in
            SpinTurn(pictures, frame: $frame, reverse: reverse, title: of.title)
                .aspectRatio(16 / 9, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
        } second: {
            controls
        }
        .task { await pictures.load() }
    }

    @ViewBuilder
    private var controls: some View {
        let p = w.page
        Text(p["preview"]).font(Txt.body).foregroundStyle(Palette.ink)
        if !pictures.ready { Text(app.shared.words.spin("loading", ["pct": "\(pictures.part)"])).font(Txt.small).foregroundStyle(Palette.muted) }
        if timed { CheckRow(label: p["otherWay"], on: reverse) { reverse.toggle() } }
        PillButton(title: p["first"], kind: .soft, wide: true) {
            first = frame
            set = true
            aloud(p["firstSet"])
        }
        .disabled(busy)
        if set && frame == first { Text(p["firstSet"]).font(Txt.muted).foregroundStyle(Palette.muted) }
        if blur != nil {
            CheckRow(label: w.blur["tick"], on: blurred) { blurred.toggle() }
            Text(w.blur["how"]).font(Txt.small).foregroundStyle(Palette.muted)
        }
        if let error { NoticeBox(text: error) }
        PillButton(title: w.app["use"], wide: true) {
            use(SpinTaken(pictures: Capture.startingAt(taken, first: first), reverse: reverse, blur: blur != nil && blurred))
        }
        .disabled(busy)
        PillButton(title: w.app["again"], kind: .soft, wide: true, action: again).disabled(busy)
        Button(w.app["cancel"], action: close).font(Txt.strong).foregroundStyle(Palette.muted).buttonStyle(LinkStyle()).disabled(busy)
    }
}

/// Two parts of a page over the whole screen: side by side when it's wider than it's tall, the first staying in sight as the
/// second's read, else one under the other. They're the same two either way, so what's been turned or typed stays. The first is
/// told how tall it can be while they're side by side.
struct TwoParts<First: View, Second: View>: View {
    let first: (CGFloat?) -> First
    let second: Second

    init(@ViewBuilder first: @escaping (CGFloat?) -> First, @ViewBuilder second: () -> Second) {
        self.first = first
        self.second = second()
    }

    var body: some View {
        GeometryReader { geo in
            let across = geo.size.width > geo.size.height
            let room = geo.size.width - Metrics.gutter * 2 - 24
            let layout = across ? AnyLayout(HStackLayout(alignment: .top, spacing: 24)) : AnyLayout(VStackLayout(spacing: 16))
            ScrollView {
                layout {
                    first(across ? geo.size.height - 32 : nil)
                        .frame(width: across ? room * 0.6 : nil)
                        .staysInSight(across)
                    VStack(alignment: .leading, spacing: 12) { second }.frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxWidth: across ? .infinity : Spread.page.rawValue)
                .frame(maxWidth: .infinity)
                .coordinateSpace(.named(TwoColumns.page))
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 16)
            }
            .coordinateSpace(.named(TwoColumns.screen))
        }
        .background(Palette.bg)
    }
}
