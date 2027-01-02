import SwiftUI
import TyrebiterKit

/// A hotspot's colour by its kind (migration 144; the reference site's are set by their type): blue for a feature, urgent for wear
/// or damage, as on the website.
func spotColour(_ s: ListingSpot) -> Color { s.isDamage ? Palette.urgent : Palette.blue }

/// A hotspot's dot on the spin or the inside: its number in the list, in its kind's colour. VoiceOver reaches hotspots
/// through the list (SpotBar), so the dots are for eyes and fingers alone. With nothing to `open` (a business placing one), a
/// tap goes through it to the picture.
struct SpotDot: View {
    let spot: ListingSpot
    let number: Int
    let on: Bool
    let open: (() -> Void)?

    var body: some View {
        Button { open?() } label: {
            Text(String(number))
                .font(Txt.jakarta("ExtraBold", 13, .caption))
                .foregroundStyle(.white)
                .frame(width: 30, height: 30)
                .background(spotColour(spot), in: Circle())
                .overlay(Circle().stroke(.white, lineWidth: 3))
                .shadow(color: .black.opacity(0.35), radius: 4, y: 2)
                .scaleEffect(on ? 1.18 : 1)
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .allowsHitTesting(open != nil)
        .accessibilityHidden(true)
    }
}

/// What a hotspot shows: its kind (in its colour), what it is, more about it, its photo and its video (opened in YouTube,
/// as a listing's is), with Close.
struct SpotCard: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let spot: ListingSpot
    let close: () -> Void

    private var words: SpotWords? { app.shared.words.spots }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                TagView(label: words?.name(spot.kind) ?? spot.kind, colour: spotColour(spot), ink: .white)
                Spacer()
                Button(action: close) {
                    Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).foregroundStyle(Palette.ink)
                        .frame(width: 34, height: 34).background(Palette.panel2, in: Circle())
                }
                .accessibilityLabel(words?.word("close") ?? "Close")
            }
            Text(spot.label).font(Txt.jakarta("Bold", 16, .headline)).foregroundStyle(Palette.ink)
            if let note = spot.note {
                Text(note).font(Txt.jakarta("Medium", 14, .subheadline)).foregroundStyle(Palette.ink2)
            }
            if let photo = spot.photo, URL(string: photo) != nil {
                RemotePhoto(url: photo, placeholder: Palette.panel2)
                .frame(maxWidth: .infinity, maxHeight: 160)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .accessibilityLabel(words?.word("photo", ["label": spot.label]) ?? spot.label)
            }
            if let video = spot.video, let url = VideoWords.watch(video) {
                Button { openURL(url) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "play.fill").font(.system(size: 13, weight: .bold))
                        Text(app.shared.words.video?["watch"] ?? "").font(Txt.jakarta("ExtraBold", 14, .subheadline))
                    }
                    .foregroundStyle(.white).padding(.horizontal, 14).frame(minHeight: 38)
                    .background(Palette.ink, in: PillShape())
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel(words?.video(spot) ?? spot.label)
                .accessibilityHint(app.shared.words.video?["app"] ?? "")
            }
        }
        .padding(14)
        .frame(maxWidth: 340, alignment: .leading)
        .filled(.white, radius: 14)
        .shadow(color: .black.opacity(0.25), radius: 12, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(words?.dot(spot) ?? spot.label)
    }
}

/// The list of a viewer's hotspots, numbered as their dots are: how VoiceOver reaches them (each opens its card, and the
/// viewer turns to it), with Hide hotspots for the dots.
struct SpotBar: View {
    @Environment(AppModel.self) private var app
    let spots: [ListingSpot]
    let label: String
    let open: Int?
    @Binding var shown: Bool
    let pick: (ListingSpot) -> Void

    private var words: SpotWords? { app.shared.words.spots }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array(spots.enumerated()), id: \.element.id) { n, s in
                    Button { pick(s) } label: {
                        HStack(spacing: 7) {
                            Text(String(n + 1)).font(Txt.jakarta("ExtraBold", 12, .caption)).foregroundStyle(.white).noBigger()
                                .frame(width: 24, height: 24).background(spotColour(s), in: Circle())
                            Text(s.label).font(Txt.jakarta("Bold", 13, .caption)).foregroundStyle(Palette.ink).fixedSize()
                        }
                        .padding(.leading, 5).padding(.trailing, 12).frame(minHeight: 36)
                        .background(.white, in: Capsule())
                        .overlay(Capsule().stroke(s.id == open ? Palette.ink : .clear, lineWidth: 2))
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(words?.dot(s) ?? s.label)
                    .accessibilityAddTraits(s.id == open ? .isSelected : [])
                }
                Button(shown ? (words?.word("hide") ?? "") : (words?.word("show") ?? "")) { shown.toggle() }
                    .font(Txt.jakarta("Bold", 13, .caption)).foregroundStyle(.white).buttonStyle(LinkStyle()).underline()
                    .frame(minHeight: 36).padding(.horizontal, 8)
            }
            .padding(.horizontal, 16)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}
