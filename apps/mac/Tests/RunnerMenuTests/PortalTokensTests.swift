import XCTest
@testable import RunnerMenu

/// The design values from Product Design Lead (PRs 197 and 202), in one place.
final class PortalTokensTests: XCTestCase {
    func testColourTokensMatchTheDesign() {
        let expected: [PortalToken: (UInt32, UInt32)] = [
            .bg: (0x0A0A0B, 0xFDFDFE),
            .surface: (0x262626, 0xFFFFFF),
            .surface2: (0x383838, 0xF7F7F7),
            .border: (0x424242, 0xD7D7D7),
            .border2: (0x585858, 0xC4C4C4),
            .fg: (0xFDFDFE, 0x0A0A0B),
            .muted: (0xA4A4A4, 0x525252),
            .faint: (0x636363, 0x929292),
            .accent: (0xFCFCFC, 0x0A0A0B),
            .danger: (0xED4A49, 0xED4A49),
            .warning: (0xF59E0B, 0x92400E),
            .success: (0x22C55E, 0x22C55E),
            .onDanger: (0x0A0A0B, 0xFDFDFE),
            .onSuccess: (0x0A0A0A, 0x0A0A0A),
        ]
        XCTAssertEqual(Set(expected.keys), Set(PortalToken.allCases))
        for (token, (dark, light)) in expected {
            XCTAssertEqual(token.pair, TokenPair(dark: dark, light: light), token.rawValue)
        }
    }

    func testSizesMatchTheDesign() {
        XCTAssertEqual(PortalSize.menuRowHeight, 27)
        XCTAssertEqual(PortalSize.menuRowRadius, 6)
        XCTAssertEqual(PortalSize.menuRowGap, 2)
        XCTAssertEqual(PortalSize.menuRadius, 12)
        XCTAssertEqual(PortalSize.windowRadius, 12)
        XCTAssertEqual(PortalSize.cardRadius, 10)
        XCTAssertEqual(PortalSize.buttonRadius, 8)
        XCTAssertEqual(PortalSize.buttonPaddingH, 12)
        XCTAssertEqual(PortalSize.buttonPaddingV, 6)
        XCTAssertEqual(PortalSize.dot, 8)
        XCTAssertEqual(PortalSize.mark, 20)
        XCTAssertEqual(PortalSize.markRing, 1.5)
    }

    func testDarkColourIgnoresTheSystemMode() {
        let light = NSAppearance(named: .aqua)!
        var resolved: NSColor?
        light.performAsCurrentDrawingAppearance {
            resolved = NSColor(PortalToken.surface.dark).usingColorSpace(.sRGB)
        }
        XCTAssertEqual((resolved?.redComponent ?? 0) * 255, 0x26, accuracy: 0.5)
    }

    func testMenuViewReadsOnlyDarkValues() throws {
        let source = try String(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/RunnerMenu/RunnerMenuView.swift"), encoding: .utf8)
        XCTAssertFalse(source.contains(".color)"), "The menu stays Dark: use PortalToken.<name>.dark")
        XCTAssertFalse(source.contains("Color(nsColor: .system"))
    }
}
