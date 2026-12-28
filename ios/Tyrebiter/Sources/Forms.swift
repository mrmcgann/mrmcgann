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
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(error == nil ? Color.clear : Palette.badInk, lineWidth: 1.5))
            if let error, !error.isEmpty {
                Text(error).font(Txt.small).foregroundStyle(Palette.badInk)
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
                .accessibilityLabel(label)
        default:
            TextField(placeholder, text: $text)
                .textContentType(contentType)
                .keyboardType(keyboard)
                .textInputAutocapitalization(capitals)
                .autocorrectionDisabled(kind != .text && kind != .street && kind != .suburb)
                .accessibilityLabel(label)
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
    }
}

/// A row of choices, one picked (chips, as the website's): an amount, a reminder, why someone's here. Swiped along on a phone;
/// on as many lines as they need in a wide window, where a mouse can't swipe.
struct ChipRow<Value: Hashable>: View {
    @Environment(\.appWindow) private var window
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
        if window.side {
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
                .padding(.horizontal, 16)
                .frame(minHeight: 40)
                .soft(on ? colour : nil, in: Capsule())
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
            Text(title).font(Txt.d2).tracking(-1.5).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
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

    var body: some View {
        HStack(spacing: 14) {
            if let icon { Glyph(ico: icon, size: 22).foregroundStyle(tint) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Txt.strong).foregroundStyle(tint)
                if let sub, !sub.isEmpty { Text(sub).font(Txt.small).foregroundStyle(Palette.muted) }
            }
            Spacer(minLength: 8)
            if let badge, badge > 0 {
                Text(Words.count(badge)).font(Txt.jakarta("ExtraBold", 13, .caption)).foregroundStyle(.white)
                    .padding(.horizontal, 8).padding(.vertical, 3).background(Palette.berry, in: Capsule())
            }
            Glyph(ico: .chevron, size: 16).foregroundStyle(Palette.muted)
        }
        .padding(.vertical, 14)
        .contentShape(Rectangle())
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
            Text(copied ? "Copied" : "Copy").font(Txt.label).foregroundStyle(copied ? Palette.okInk : Palette.blue)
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
    static func onTone(_ css: String) -> Color { css == "var(--berry)" ? .white : on(tone(css)) }
}
