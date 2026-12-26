import Foundation
import Testing
@testable import TyrebiterKit

/// Photos at the size they're shown (src/lib/photoSizes.ts; Fastly's Image Optimizer): the width that covers a space and the
/// address asked for, held to the website's answers (app.json's photoPixels and sizedPhoto cases). The Android app's
/// PhotoSizeTest reads the same.
struct PhotoSizeTests {
    @Test func theWidthThatCoversASpace() {
        #expect(MemberWordsTests.list("photoPixels").count >= 8)
        for c in MemberWordsTests.list("photoPixels") {
            #expect(Double(PhotoSizes.pixels(width: c["width"]?.number ?? 0, height: c["height"]?.number ?? 0)) == c["out"]?.number, "\(c)")
        }
    }

    @Test func theAddressAskedForIsTheWebsites() throws {
        let photos = try #require(try Fixture.shared().photos)
        #expect(photos.widths == [160, 320, 480, 640, 960, 1280, 1920])
        #expect(MemberWordsTests.list("sizedPhoto").count >= 16)
        for c in MemberWordsTests.list("sizedPhoto") {
            #expect(photos.sized(c["url"]?.string, pixels: c["pixels"]?.number ?? 0) == c["out"]?.string, "\(c)")
        }
        // a card's 300 x 225 point photo on a 3x screen: 900 x 675 pixels, so the 960-wide photo
        let url = "https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg"
        #expect(photos.sized(url, width: 900, height: 675) == url + "?width=960")
        // a square space taller than a 4:3 photo needs it wider than the space
        #expect(photos.sized(url, width: 300, height: 300) == url + "?width=480")
        #expect(photos.sized(nil, pixels: 300) == nil)
    }
}
