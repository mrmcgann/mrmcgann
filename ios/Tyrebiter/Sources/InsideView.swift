import ImageIO
import MetalKit
import SwiftUI
import TyrebiterKit
import UIKit

/// The program the graphics card runs: the website's (web/src/app/shared/inside-view.ts), in Metal's words, compiled when
/// it's first needed. One triangle over the whole view, and for each point on it the way it looks (up, then round), as a
/// place on the 360° photo: its middle straight ahead, its left and right edges behind, its width wrapping round.
private let insideShader = """
#include <metal_stdlib>
using namespace metal;
struct InsideOut { float4 position [[position]]; float2 p; };
struct InsideAim { float2 f; float yaw; float pitch; };
vertex InsideOut insideVertex(uint id [[vertex_id]]) {
    float2 p = float2(float((id << 1) & 2), float(id & 2)) * 2.0 - 1.0;
    InsideOut o;
    o.position = float4(p, 0.0, 1.0);
    o.p = p;
    return o;
}
fragment half4 insideFragment(InsideOut in [[stage_in]], constant InsideAim &aim [[buffer(0)]], texture2d<half> photo [[texture(0)]]) {
    constexpr sampler s(s_address::repeat, t_address::clamp_to_edge, mag_filter::linear, min_filter::linear);
    float3 d = normalize(float3(in.p.x * aim.f.x, in.p.y * aim.f.y, -1.0));
    float cp = cos(aim.pitch), sp = sin(aim.pitch);
    d = float3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);
    float cy = cos(aim.yaw), sy = sin(aim.yaw);
    d = float3(d.x * cy - d.z * sy, d.y, d.x * sy + d.z * cy);
    return photo.sample(s, float2(0.5 + atan2(d.x, -d.z) / 6.28318531, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265));
}
"""

/// What the program is told each time it draws (InsideAim in its words: 16 bytes).
private struct InsideAim {
    var f: SIMD2<Float>
    var yaw: Float
    var pitch: Float
}

/// The view itself, drawn by the graphics card only when it changes (never on a timer).
final class InsideMetalView: MTKView {
    private var queue: MTLCommandQueue?
    private var pipeline: MTLRenderPipelineState?
    private var texture: MTLTexture?
    private var shown: CGImage?
    var look = InsideLook(yaw: 0, pitch: 0, fov: 75) {
        didSet { if look != oldValue { setNeedsDisplay() } }
    }

    init() {
        super.init(frame: .zero, device: MTLCreateSystemDefaultDevice())
        isPaused = true
        enableSetNeedsDisplay = true
        colorPixelFormat = .bgra8Unorm
        framebufferOnly = true
        clearColor = MTLClearColor(red: 0.12, green: 0.12, blue: 0.13, alpha: 1)
        backgroundColor = .black
        guard let device else { return }
        queue = device.makeCommandQueue()
        guard let library = try? device.makeLibrary(source: insideShader, options: nil) else { return }
        let described = MTLRenderPipelineDescriptor()
        described.vertexFunction = library.makeFunction(name: "insideVertex")
        described.fragmentFunction = library.makeFunction(name: "insideFragment")
        described.colorAttachments[0].pixelFormat = colorPixelFormat
        pipeline = try? device.makeRenderPipelineState(descriptor: described)
    }

    required init(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// The photo on the graphics card, once (the same photo again does nothing), as it is: no colour change on the way.
    func show(_ image: CGImage?) {
        guard image !== shown else { return }
        shown = image
        texture = nil
        if let image, let device {
            let options: [MTKTextureLoader.Option: Any] = [
                .SRGB: false, .origin: MTKTextureLoader.Origin.topLeft, .generateMipmaps: false,
                .textureUsage: NSNumber(value: MTLTextureUsage.shaderRead.rawValue),
                .textureStorageMode: NSNumber(value: MTLStorageMode.private.rawValue),
            ]
            texture = try? MTKTextureLoader(device: device).newTexture(cgImage: image, options: options)
        }
        setNeedsDisplay()
    }

    override func draw(_ rect: CGRect) {
        guard let pipeline, let queue, let texture, let pass = currentRenderPassDescriptor, let drawable = currentDrawable,
              let buffer = queue.makeCommandBuffer(), let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return }
        let f = Inside.focal(fov: look.fov, width: Double(bounds.width), height: Double(bounds.height))
        var aim = InsideAim(f: SIMD2(Float(f.x), Float(f.y)), yaw: Float(look.yaw * .pi / 180), pitch: Float(look.pitch * .pi / 180))
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&aim, length: MemoryLayout<InsideAim>.stride, index: 0)
        encoder.setFragmentTexture(texture, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        buffer.present(drawable)
        buffer.commit()
    }
}

/// The view in SwiftUI: the photo, and where it's looking.
private struct InsideCanvas: UIViewRepresentable {
    let image: CGImage?
    let look: InsideLook

    func makeUIView(context: Context) -> InsideMetalView { InsideMetalView() }

    func updateUIView(_ view: InsideMetalView, context: Context) {
        view.show(image)
        view.look = look
    }
}

/// Where an inside's being looked at, for what's beside it to ask ("Start facing this way") or turn (a hotspot that's being
/// changed), and the photo once it's been read, so turning the device over doesn't read it again.
@MainActor
@Observable
final class InsideLooking {
    var look: InsideLook?
    fileprivate(set) var picture: InsidePicture?

    /// `picture`: one that's been read already (a photo that's just been chosen).
    init(_ picture: InsidePicture? = nil) { self.picture = picture }

    /// Where it's looking now, for an inside that starts facing `heading`.
    func now(_ heading: Int, _ rules: InsideRules) -> InsideLook { look ?? Inside.start(heading: Double(heading), rules: rules) }

    /// Which way that is, in whole degrees round from the photo's middle, as the way it starts facing is kept.
    func heading(_ heading: Int, _ rules: InsideRules) -> Int {
        let yaw = now(heading, rules).yaw.truncatingRemainder(dividingBy: 360)
        return Int((yaw < 0 ? yaw + 360 : yaw).rounded()) % 360
    }
}

/// A listing's 360° photo of the inside (migration 136), the interior spin, in its spin's viewer: looked round
/// by dragging, pinched to zoom (or the zoom buttons), by VoiceOver (it's adjustable, saying where it's facing), or "Look
/// round" (never on its own). It starts facing the business's front. Where the graphics card can't draw it, the photo
/// shows flat, whole. Its hotspots (migration 144) are dots where they are while they're in view (not on the flat photo),
/// and a list over it: the list turns it to face one and opens its card. `bare`: only the photo and its dots (a business
/// making it or its hotspots has the rest beside it), and `tapped` is where on the photo it's tapped.
struct InsidePane: View {
    @Environment(AppModel.self) private var app
    let inside: SpinInside
    let title: String
    var looking: InsideLooking?
    /// The hotspots shown, when they aren't just its own (the one being placed among them), and the one that's picked out.
    var spots: [ListingSpot]?
    var picked: Int?
    var bare = false
    var tapped: ((Double, Double) -> Void)?
    @State private var own = InsideLooking()
    @State private var failed = false
    @State private var dragFrom: InsideLook?
    @State private var zoomFrom: InsideLook?
    @State private var moved = false
    @State private var playing = false
    @State private var attempt = 0
    @State private var openSpot: Int?
    @State private var dotsShown = true

    /// Whether this phone's graphics card can draw the view (it can on every iPhone the app runs on).
    private static let canDraw: Bool = MTLCreateSystemDefaultDevice() != nil

    private var words: SharedWords { app.shared.words }
    private var rules: InsideRules { words.insides }
    private var here: InsideLooking { looking ?? own }
    private var picture: InsidePicture? { here.picture }
    private var now: InsideLook { here.now(inside.heading, rules) }
    private var dots: [ListingSpot] { spots ?? inside.spots }
    private var facing: String { Inside.facingLine(Double(Inside.facing(yaw: now.yaw, heading: Double(inside.heading))), words: words) }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color(white: 0.12)
                if let image = picture?.image {
                    if Self.canDraw {
                        InsideCanvas(image: image, look: now)
                        if dotsShown {
                            ForEach(Array(dots.enumerated()), id: \.element.id) { n, s in
                                if let at = Inside.project(yaw: s.yaw ?? 0, pitch: s.pitch ?? 0, look: now, width: geo.size.width, height: geo.size.height) {
                                    SpotDot(spot: s, number: n + 1, on: s.id == (bare ? picked : openSpot), open: bare ? nil : { playing = false; openSpot = s.id })
                                        .position(x: at.x, y: at.y)
                                }
                            }
                        }
                    } else {
                        Image(decorative: image, scale: 1).resizable().scaledToFit()
                    }
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { at in
                guard let tapped, picture != nil else { return }
                let aim = Inside.aim(x: at.x, y: at.y, look: now, width: geo.size.width, height: geo.size.height, rules: rules)
                tapped(aim.yaw, aim.pitch)
            }
            .gesture(drag(geo.size).simultaneously(with: pinch))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(words.spin("insideLabel", ["title": title]))
            .accessibilityValue(facing)
            .accessibilityHint(words.spin("insideKeys"))
            .accessibilityAdjustableAction { direction in
                guard picture != nil else { return }
                here.look = Inside.turn(now, yaw: direction == .increment ? 30 : -30, pitch: 0, rules: rules)
            }
        }
        .overlay(alignment: .top) {
            if !bare && picture != nil && !inside.spots.isEmpty {
                VStack(spacing: 8) {
                    SpotBar(spots: inside.spots, label: words.spots?.word("inside") ?? "", open: openSpot, shown: $dotsShown) { pick($0) }
                    if let s = inside.spots.first(where: { $0.id == openSpot }) {
                        SpotCard(spot: s) { openSpot = nil }.padding(.horizontal, 16)
                    }
                }
                .padding(.top, 8)
            }
        }
        .overlay(alignment: .bottom) { note }
        .overlay(alignment: .bottomTrailing) {
            if !bare, picture != nil, Self.canDraw {
                VStack(spacing: 8) {
                    zoomButton("+", words.spin("zoomIn"), 1.25)
                    zoomButton("−", words.spin("zoomOut"), 0.8)
                }
                .padding(16)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if !bare, picture != nil, Self.canDraw {
                Button(playing ? words.spin("stopLooking") : words.spin("lookRound")) { moved = true; playing.toggle() }
                    .font(Txt.jakarta("Bold", 14, .subheadline)).foregroundStyle(Palette.ink)
                    .padding(.horizontal, 14).padding(.vertical, 8).background(.white, in: Capsule())
                    .padding(16)
            }
        }
        .task(id: attempt) { await load() }
        .task(id: playing) {
            // turning slowly to the right, until stopped
            while playing && !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 33_000_000)
                here.look = Inside.turn(now, yaw: 0.5, pitch: 0, rules: rules)
            }
        }
    }

    /// A hotspot from the list: turned to face it, and its card opened (again, closed).
    private func pick(_ s: ListingSpot) {
        playing = false
        if openSpot == s.id { openSpot = nil; return }
        if let yaw = s.yaw, let pitch = s.pitch {
            let round = ((yaw - now.yaw).truncatingRemainder(dividingBy: 360) + 540).truncatingRemainder(dividingBy: 360) - 180
            here.look = Inside.turn(now, yaw: round, pitch: pitch - now.pitch, rules: rules)
            moved = true
        }
        openSpot = s.id
    }

    @ViewBuilder private var note: some View {
        if failed {
            VStack(spacing: 10) {
                Text(words.spin("insideFailed"))
                Button(words.spin("insideAgain")) { attempt += 1 }.font(Txt.strong)
            }
            .foregroundStyle(.white)
            .padding(.bottom, 32)
        } else if let text = noteText {
            Text(text)
                .font(Txt.jakarta("Bold", 14, .subheadline)).foregroundStyle(Palette.ink)
                .padding(.horizontal, 14).padding(.vertical, 8).background(.white.opacity(0.92), in: Capsule())
                .padding(.bottom, 80)
        }
    }

    /// Loading, then what the photo is when it shows flat, else "Drag to look around" until it's been moved.
    private var noteText: String? {
        if picture == nil { return words.spin("insideLoading") }
        if !Self.canDraw { return words.spin("flat") }
        return moved || bare ? nil : words.spin("insideHint")
    }

    private func zoomButton(_ label: String, _ name: String, _ factor: Double) -> some View {
        Button { moved = true; here.look = Inside.zoom(now, factor: factor, rules: rules) } label: {
            Text(label).font(Txt.jakarta("Bold", 22, .title3)).foregroundStyle(Palette.ink).frame(width: 44, height: 44).background(.white, in: Circle())
        }
        .accessibilityLabel(name)
    }

    private func drag(_ size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 2).onChanged { v in
            guard picture != nil else { return }
            playing = false
            let from = dragFrom ?? now
            dragFrom = from
            if abs(v.translation.width) + abs(v.translation.height) > 3 { moved = true }
            here.look = Inside.drag(from, dx: v.translation.width, dy: v.translation.height, width: size.width, height: size.height, rules: rules)
        }.onEnded { _ in dragFrom = nil }
    }

    private var pinch: some Gesture {
        MagnifyGesture().onChanged { v in
            guard picture != nil else { return }
            playing = false
            let from = zoomFrom ?? now
            zoomFrom = from
            moved = true
            here.look = Inside.zoom(from, factor: v.magnification, rules: rules)
        }.onEnded { _ in zoomFrom = nil }
    }

    private func load() async {
        if picture != nil { return }
        failed = false
        guard let url = URL(string: inside.url) else { failed = true; return }
        let p = await Self.picture(url)
        if p.image == nil { failed = true } else { here.picture = p }
    }

    /// The photo, fetched and drawn off the main thread (at most 4,096 pixels across, the larger picture's size).
    private nonisolated static func picture(_ url: URL) async -> InsidePicture {
        guard let answer = try? await URLSession.shared.data(from: url) else { return InsidePicture(image: nil) }
        let (data, response) = answer
        guard (response as? HTTPURLResponse)?.statusCode ?? 200 < 400, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return InsidePicture(image: nil) }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                        kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: 4096]
        return InsidePicture(image: CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary))
    }
}

/// A photo drawn off the main thread, handed back to it (a CGImage never changes once made).
struct InsidePicture: @unchecked Sendable {
    let image: CGImage?
}
