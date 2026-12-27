import { describe, expect, it } from "vitest";
import { saveMethodFor } from "../lib/device";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
const IPAD_OLD = "Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1";
// iPadOS Safari asks for the desktop site by default, so it looks exactly like a Mac apart from the touch screen.
const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("saveMethodFor (1.8w)", () => {
  it("iPhone: the share sheet, in Safari and in other iPhone browsers", () => {
    expect(saveMethodFor({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe("share");
    expect(saveMethodFor({ userAgent: IPHONE_CHROME, maxTouchPoints: 5 })).toBe("share");
  });
  it("iPad: the share sheet, also when its Safari reports a Mac (sideways or not)", () => {
    expect(saveMethodFor({ userAgent: IPAD_OLD, maxTouchPoints: 5 })).toBe("share");
    expect(saveMethodFor({ userAgent: MAC_SAFARI, maxTouchPoints: 5 })).toBe("share");
  });
  it("Android: plain downloads", () => {
    expect(saveMethodFor({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe("download");
  });
  it("a laptop: the computer download, whatever the window width", () => {
    // The width isn't an input at all: a narrow laptop window gets the same answer as a wide one.
    expect(saveMethodFor({ userAgent: MAC_SAFARI, maxTouchPoints: 0 })).toBe("computer");
    expect(saveMethodFor({ userAgent: WINDOWS, maxTouchPoints: 0 })).toBe("computer");
    expect(saveMethodFor({ userAgent: LINUX, maxTouchPoints: 0 })).toBe("computer");
  });
  it("a Windows laptop with a touch screen is still a computer", () => {
    expect(saveMethodFor({ userAgent: WINDOWS, maxTouchPoints: 10 })).toBe("computer");
  });
});
