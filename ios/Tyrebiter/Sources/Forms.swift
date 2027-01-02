import SwiftUI
import UIKit
import TyrebiterKit

/// A labelled text box with its problem under it, in the website's style (a soft grey box, a red line when it's wrong).
struct FieldBox: View {
    let label: String
    @Binding var text: String
    var error: String?
    var hint: String?
    var kind: Kind = .text
    var placeholder = ""

    @FocusState private var typing: Bool

    enum Kind { case text, email, password, newPassword, phone, number, decimal, code, name, givenName, familyName, street, suburb, postcode, url, plate }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(Txt.label).foregroundStyle(Palette.ink)
            field
                .font(kind == .code ? Txt.jakarta("ExtraBold", 26, .title2) : Txt.body)
                .tracking(kind == .code ? 8 : 0)
                .foregroundStyle(Palette.ink)
                .padding(.horizontal, 16)
                .frame(minHeight: kind == .code ? 60 : 52)
                .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .fieldEdge(wrong: !(error ?? "").isEmpty, typing: typing)
            if let error, !error.isEmpty {
                ProblemLine(text: error)
            } else if let hint, !hint.isEmpty {
                Text(hint).font(Txt.small).foregroundStyle(Palette.muted)
            }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private var field: some View {
        switch kind {
        case .password, .newPassword:
            SecureField(placeholder, text: $text)
                .textContentType(kind == .password ? .password : .newPassword)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($typing)
                .accessibilityLabel(label)
                .accessibilityHint(error ?? "")
        default:
            TextField(placeholder, text: $text)
                .textContentType(contentType)
                .keyboardType(keyboard)
                .textInputAutocapitalization(capitals)
                .autocorrectionDisabled(kind != .text && kind != .street && kind != .suburb)
                .focused($typing)
                .accessibilityLabel(label)
                // (what's wrong with it, whenever they come back to it)
                .accessibilityHint(error ?? "")
        }
    }

    private var contentType: UITextContentType? {
        switch kind {
        case .email: .emailAddress
        case .phone: .telephoneNumber
        case .code: .oneTimeCode
        case .name: .name
        case .givenName: .givenName
        case .familyName: .familyName
        case .street: .fullStreetAddress
        case .suburb: .addressCity
        case .postcode: .postalCode
        case .url: .URL
        default: nil
        }
    }

    private var keyboard: UIKeyboardType {
        switch kind {
        case .email: .emailAddress
        case .phone: .phonePad
        case .number, .code, .postcode: .numberPad
        case .decimal: .decimalPad
        case .url: .URL
        default: .default
        }
    }

    private var capitals: TextInputAutocapitalization {
        switch kind {
        case .email, .password, .newPassword, .code, .url: .never
        case .name, .givenName, .familyName, .street, .suburb: .words
        case .plate: .characters
        default: .sentences
        }
    }
}

/// A box for more than a line of what's typed, in a field's style: taller for somebody whose words are big, so they can see what they've written, and always as
/// tall as what it says before anything's typed, so that's never cut short. `most` is how many characters it takes.
struct TypingBox: View {
    @Environment(\.dynamicTypeSize) private var size
    let label: String
    @Binding var text: String
    let least: CGFloat
    var hint = ""
    var most = Int.max
    /// Whether it's the one being typed in, for a page that puts them in it.
    var typing: FocusState<Bool>.Binding?

    @FocusState private var here: Bool

    var body: some View {
        AsTallAsBoth {
            if let typing { editor.focused(typing) } else { editor }
            if text.isEmpty && !hint.isEmpty {
                // where the first of their own words goes, and said with the box itself
                Text(hint).foregroundStyle(Palette.muted).padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .font(Txt.body)
        .padding(8)
        .soft(in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .fieldEdge(typing: here)
    }

    private var editor: some View {
        TextEditor(text: $text)
            .foregroundStyle(Palette.ink)
            .scrollContentBackground(.hidden)
            .frame(minHeight: max(least, min(least * size.times, 340)))
            .focused($here)
            .onChange(of: text) { _, now in if now.count > most { text = String(now.prefix(most)) } }
            .accessibilityLabel(label)
            .accessibilityHint(hint == label ? "" : hint)
    }
}

/// Things one over the other, all as tall as the tallest of them needs to be.
private struct AsTallAsBoth: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let first = subviews.first?.sizeThatFits(proposal) ?? .zero
        let others = subviews.dropFirst().map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).height }
        return CGSize(width: first.width, height: max(first.height, others.max() ?? 0))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
    }
}

/// What's wrong with the box above it, said as it comes up, after anything else that's being said: a form that's sent back has one for each.
struct ProblemLine: View {
    let text: String

    var body: some View { Text(text).font(Txt.small).foregroundStyle(Palette.badInk).spoken(text, inTurn: true) }
}

/// The question before something that can't be undone, asked on the page where the button for it was. What they pressed has gone, so this is where VoiceOver
/// goes on from: it's read out as it appears, and the answers come next.
struct AskedHere: View {
    let question: String
    let font: Font
    @AccessibilityFocusState private var here: Bool

    init(_ question: String, font: Font = Txt.strong) {
        self.question = question
        self.font = font
    }

    var body: some View {
        Text(question).font(font).foregroundStyle(Palette.ink)
            .accessibilityFocused($here)
            .task(id: question) {
                // (once it's there to go to)
                try? await Task.sleep(for: .milliseconds(300))
                here = true
            }
    }
}

/// A message under a form: done (green) or a problem (red).
struct NoticeBox: View {
    let text: String
    var ok = false

    var body: some View {
        Text(text)
            .font(Txt.muted)
            .foregroundStyle(ok ? Palette.okInk : Palette.badInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .filled(ok ? Palette.okBg : Palette.badBg, radius: 14)
            .accessibilityAddTraits(.isStaticText)
            .spoken(text)
    }
}

extension View {
    /// What's just come up, said by VoiceOver as it does: what went wrong, or that it's done. It's somewhere on the screen, and whoever can't see it would
    /// have no reason to go looking.
    func spoken(_ words: String, inTurn: Bool = false) -> some View { modifier(Spoken(words: words, inTurn: inTurn)) }

    /// The edge of something that's typed in or chosen from, so it can be found: blue while it's the one being typed in, red while what's in it is wrong.
    func fieldEdge(radius: CGFloat = 14, wrong: Bool = false, typing: Bool = false) -> some View {
        overlay {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(wrong ? Palette.badInk : typing ? Palette.blue : Palette.edge, lineWidth: typing ? 2 : wrong ? 1.5 : 1)
                .allowsHitTesting(false)
        }
    }
}

private struct Spoken: ViewModifier {
    let words: String
    let inTurn: Bool

    func body(content: Content) -> some View {
        content
            .onAppear { aloud(words, inTurn: inTurn) }
            .onChange(of: words) { _, now in aloud(now, inTurn: inTurn) }
    }
}

/// Says something to whoever has VoiceOver on, a moment after: what was pressed says so first, and would talk over it. `inTurn`, once anything else has been said.
@MainActor
func aloud(_ words: String, inTurn: Bool = false) {
    guard UIAccessibility.isVoiceOverRunning, !words.isEmpty else { return }
    var said = AttributedString(words)
    said.accessibilitySpeechAnnouncementPriority = inTurn ? .low : .high
    Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(300))
        AccessibilityNotification.Announcement(said).post()
    }
}

/// A row of choices, one picked (chips, as the website's): an amount, a reminder, why someone's here. Swiped along on a phone;
/// on as many lines as they need in a wide window, where a mouse can't swipe.
struct ChipRow<Value: Hashable>: View {
    @Environment(\.appWindow) private var window
    @Environment(\.bigWords) private var big
    let choices: [(value: Value, label: String)]
    let selected: Value
    var colour: Color = Palette.ink
    var onColour: Color = Palette.onInk
    /// straight on the page, not in a box: what doesn't fit goes on to the edge of the screen, past the page's margin
    var edges = false
    let pick: (Value) -> Void

    init(choices: [(value: Value, label: String)], selected: Value, colour: Color = Palette.ink, onColour: Color = Palette.onInk, edges: Bool = false,
         pick: @escaping (Value) -> Void) {
        self.choices = choices
        self.selected = selected
        self.colour = colour
        self.onColour = onColour
        self.edges = edges
        self.pick = pick
    }

    var body: some View {
        // (and for big words, where a phone's row would show one of them at a time)
        if window.side || (big && choices.count <= 12) {
            FlowLayout(spacing: 8) { chips }
        } else {
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { chips } }.scrollClipDisabled(edges)
        }
    }

    private var chips: some View {
        ForEach(choices.indices, id: \.self) { i in
            ChoiceChip(label: choices[i].label, on: choices[i].value == selected, colour: colour, onColour: onColour) { pick(choices[i].value) }
        }
    }
}

/// The same choices on as many lines as they need, so every one is in sight (what kind of car it is).
struct ChipWrap<Value: Hashable>: View {
    let choices: [(value: Value, label: String)]
    let selected: Value
    let pick: (Value) -> Void

    var body: some View {
        FlowLayout(spacing: 8) {
            ForEach(choices.indices, id: \.self) { i in
                ChoiceChip(label: choices[i].label, on: choices[i].value == selected) { pick(choices[i].value) }
            }
        }
    }
}

private struct ChoiceChip: View {
    let label: String
    let on: Bool
    var colour: Color = Palette.ink
    var onColour: Color = Palette.onInk
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            Text(label)
                .font(Txt.label)
                .foregroundStyle(on ? onColour : Palette.ink)
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
                .frame(minHeight: 40)
                .soft(on ? colour : nil, in: PillShape(corner: 20))
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A big heading, then its line, as each member's screen starts.
struct ScreenHead: View {
    let title: String
    var sub: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            WholeWords(title, .d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
            if let sub, !sub.isEmpty { Text(sub).font(Txt.muted).foregroundStyle(Palette.muted) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A box around a part of a screen: the page's own colour with a soft grey edge, or a colour of its own.
struct Panel<Content: View>: View {
    /// none for the page's own colour
    var fill: Color?
    let content: Content

    init(fill: Color? = nil, @ViewBuilder content: () -> Content) {
        self.fill = fill
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .filled(fill ?? Palette.bg, radius: Metrics.soft)
            .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(fill == nil ? Palette.line : Color.clear, lineWidth: 1))
    }
}

/// A row in a menu: its words, maybe a line under them and a count, and a chevron.
struct MenuRow: View {
    let title: String
    var sub: String?
    var icon: Ico?
    var badge: Int?
    var tint: Color = Palette.ink
    @Environment(\.bigWords) private var big

    var body: some View {
        HStack(spacing: 14) {
            if let icon { Glyph(ico: icon, size: 22).foregroundStyle(tint) }
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(title, .strong).foregroundStyle(tint)
                if let sub, !sub.isEmpty { Text(sub).font(Txt.small).foregroundStyle(Palette.muted) }
                // (big words need the whole line: what was at the end of it goes under them)
                if big { count }
            }
            Spacer(minLength: big ? 0 : 8)
            if !big {
                count
                Glyph(ico: .chevron, size: 16).foregroundStyle(Palette.muted)
            }
        }
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private var count: some View {
        if let badge, badge > 0 {
            Text(Words.count(badge)).font(Txt.jakarta("ExtraBold", 13, .caption)).foregroundStyle(Palette.brightInk)
                .padding(.horizontal, 8).padding(.vertical, 3).background(Palette.berry, in: Capsule())
        }
    }
}

/// Copies a value (an amount, a reference, our BSB) and says so for a moment.
struct CopyButton: View {
    let value: String
    let label: String
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.string = value
            copied = true
            Task {
                try? await Task.sleep(for: .seconds(1.8))
                copied = false
            }
        } label: {
            Text(copied ? "Copied" : "Copy").font(Txt.label).foregroundStyle(copied ? Palette.okInk : Palette.blue).fixedSize()
                .padding(.horizontal, 12).frame(minHeight: 34)
                .soft(copied ? Palette.okBg : nil, in: Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(copied ? "Copied" : "Copy \(label.lowercased())")
    }
}

extension Palette {
    /// The website's colour names in its words ("var(--mint)", "#FFFFFF"), as the watchlist's states say them.
    static func tone(_ css: String) -> Color {
        switch css {
        case "var(--mint)": mint
        case "var(--sun)": sun
        case "var(--berry)": berry
        case "var(--lilac)": lilac
        case "var(--sky)": sky
        case "var(--panel2)": panel2
        case "#FFFFFF": bg
        default: panel
        }
    }

    /// Words on that colour.
    static func onTone(_ css: String) -> Color { on(tone(css)) }
}
