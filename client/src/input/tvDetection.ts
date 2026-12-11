export type TvModePreference = 'auto' | 'on' | 'off';

const TV_UA_REGEX =
  /android\s*tv|googletv|google\s*tv|aft[a-z0-9]|bravia|smart-?tv|smarttv|tizen|web0s|webos|tv\s*bro|browsehere|odintv|jio\s*pages.*tv|puffin.*tv|onn\.?\s*4k|mibox|shield\s*android\s*tv|chromecast|crkey|leanback|dtv|netcast|viera/i;

/**
 * Detects Google TV / Android TV (including Onn 4K Pro), Fire TV, and Smart TV browsers.
 * Includes a fallback heuristic for Android TV browsers that omit "TV" from their User-Agent:
 * Android without "Mobile", zero touch points, and a wide 16:9-ish landscape viewport.
 */
export function isAutoTvDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (TV_UA_REGEX.test(ua)) return true;

  const isAndroidNonMobile = /android/i.test(ua) && !/mobile/i.test(ua);
  const noTouch = (navigator.maxTouchPoints ?? 0) === 0;
  const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
  const noPointer = window.matchMedia?.('(pointer: none)').matches ?? false;
  const isLandscape = window.innerWidth > window.innerHeight;
  const wideEnough = window.innerWidth >= 800;

  if (isAndroidNonMobile && noTouch && isLandscape && wideEnough) {
    return true;
  }

  // Some TV browsers report generic Linux/Desktop UA with pointer:none
  if (noPointer && noHover && noTouch && isLandscape && wideEnough) {
    return true;
  }

  return false;
}

export function resolveTvMode(preference: TvModePreference): boolean {
  if (preference === 'on') return true;
  if (preference === 'off') return false;
  return isAutoTvDevice();
}
