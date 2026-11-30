import AppKit
import SwiftUI

// Design values for the menu bar menu and the setup, pairing and Remove
// windows, from Product Design Lead (Figma: Projects / P07 · Runner app and
// P08 · Mac app; menu 1166:18029/18030, checklist 1166:17944/17945, pairing
// 1166:17982/17983). Every colour and size in those views comes from here.
//
// Peter's decision, 2026-11-29: the menu bar menu stays Dark in both system
// modes, so it reads `PortalToken.dark`. Only the windows follow the system.

/// One colour token as a Dark and Light pair of 0xRRGGBB values.
public struct TokenPair: Equatable, Sendable {
    public let dark: UInt32
    public let light: UInt32

    public init(dark: UInt32, light: UInt32) {
        self.dark = dark
        self.light = light
    }

    public init(both: UInt32) {
        self.init(dark: both, light: both)
    }
}

public enum PortalToken: String, CaseIterable, Sendable {
    /// Text on the accent button.
    case bg = "portal/bg"
    /// Menu and window background.
    case surface = "portal/surface"
    /// Checklist and code cards, Cancel and Pair buttons, menu row hover.
    case surface2 = "portal/surface-2"
    /// Menu dividers, card stroke.
    case border = "portal/border"
    /// Window and menu stroke, Cancel stroke, the to-do ring.
    case border2 = "portal/border-2"
    /// Primary text, menu items, the "now" ring.
    case fg = "portal/fg"
    /// Menu subline, disabled items.
    case muted = "portal/muted"
    /// "Warehaus runner" label, trailing text (On, ⌘Q, version).
    case faint = "portal/faint"
    /// Install and Open Portal again buttons.
    case accent = "portal/accent"
    /// Needs-attention dot, Remove item, Remove button.
    case danger = "portal/danger"
    /// Paused and waiting dot.
    case warning = "portal/warning"
    /// Working dot, done mark fill.
    case success = "status/success"
    /// Exception: text on the Remove runner button.
    case onDanger = "remove-button/text"
    /// Exception: the check inside the done mark, the same in both modes.
    case onSuccess = "done-mark/check"

    public var pair: TokenPair {
        switch self {
        case .bg: return TokenPair(dark: 0x0A0A0B, light: 0xFDFDFE)
        case .surface: return TokenPair(dark: 0x262626, light: 0xFFFFFF)
        case .surface2: return TokenPair(dark: 0x383838, light: 0xF7F7F7)
        case .border: return TokenPair(dark: 0x424242, light: 0xD7D7D7)
        case .border2: return TokenPair(dark: 0x585858, light: 0xC4C4C4)
        case .fg: return TokenPair(dark: 0xFDFDFE, light: 0x0A0A0B)
        case .muted: return TokenPair(dark: 0xA4A4A4, light: 0x525252)
        case .faint: return TokenPair(dark: 0x636363, light: 0x929292)
        case .accent: return TokenPair(dark: 0xFCFCFC, light: 0x0A0A0B)
        case .danger: return TokenPair(both: 0xED4A49)
        case .warning: return TokenPair(dark: 0xF59E0B, light: 0x92400E)
        case .success: return TokenPair(both: 0x22C55E)
        case .onDanger: return TokenPair(dark: 0x0A0A0B, light: 0xFDFDFE)
        case .onSuccess: return TokenPair(both: 0x0A0A0A)
        }
    }

    /// Follows the window's appearance: Dark or Light.
    public var color: Color {
        let pair = pair
        return Color(nsColor: NSColor(name: nil) { appearance in
            NSColor(rgb: appearance.isDark ? pair.dark : pair.light)
        })
    }

    /// The Dark value in every mode. The menu bar menu uses only these.
    public var dark: Color { Color(nsColor: NSColor(rgb: pair.dark)) }
}

/// Sizes in points.
public enum PortalSize {
    public static let menuRowHeight: CGFloat = 27
    public static let menuRowRadius: CGFloat = 6
    public static let menuRowGap: CGFloat = 2
    public static let menuRadius: CGFloat = 12
    public static let windowRadius: CGFloat = 12
    public static let cardRadius: CGFloat = 10
    public static let buttonRadius: CGFloat = 8
    public static let buttonPaddingH: CGFloat = 12
    public static let buttonPaddingV: CGFloat = 6
    public static let dot: CGFloat = 8
    public static let mark: CGFloat = 20
    public static let markRing: CGFloat = 1.5
}

extension NSColor {
    convenience init(rgb: UInt32) {
        self.init(
            srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

extension NSAppearance {
    var isDark: Bool { bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }
}
