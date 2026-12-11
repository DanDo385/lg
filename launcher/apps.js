// The home screen's contents, in order. `id` is the webOS app id (`alga app list`).
// An app with `providers` opens a browse screen first; the numbers are TMDB's
// watch-provider ids for the US, used to find titles streaming on that service.
// An app without `providers` (YouTube) opens directly. Prime Video Channels play in
// the Prime Video app, so a channel you subscribe to through Amazon is listed there
// (BritBox Amazon Channel is TMDB's 197).
window.HOME_APPS = [
  { id: "netflix", name: "Netflix", icon: "icons/netflix.png", providers: [8] },
  { id: "youtube.leanback.v4", name: "YouTube", icon: "icons/youtube.png" },
  { id: "amazon", name: "Prime Video", icon: "icons/prime-video.png", providers: [9, 197] }, // Prime Video + BritBox channel
  { id: "com.wbd.stream", name: "HBO Max", icon: "icons/hbo-max.png", providers: [1899] },
  { id: "com.cbs-all-access.webapp.prod", name: "Paramount+", icon: "icons/paramount-plus.png", providers: [2303, 2616] },
  { id: "com.apple.appletv", name: "Apple TV", icon: "icons/apple-tv.png", providers: [350] },
  { id: "com.peacock.tv", name: "Peacock", icon: "icons/peacock.png", providers: [386, 387] }, // Premium, Premium Plus
];

// The quiet row under the grid.
window.HOME_UTILITIES = [
  { id: "com.palm.app.settings", name: "Settings" },
];
